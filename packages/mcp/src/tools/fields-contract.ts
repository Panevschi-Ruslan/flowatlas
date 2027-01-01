import { notReachedOf, PERHAPS_REACHED_SAID, perhapsReachedOf, guardNamed, isMessageTypeNode, makeMessageTypeId, SELECTION_DIFFERS_META, SELECTS_OTHERS_META, selectionsOf, type GraphNode } from '@flowatlas/core';
import { messageTypeFacts, messageTypesOn, patternSelection, type GraphDb } from '@flowatlas/linker';
import { apartSaid } from '../query/apart.js';
import { resolveChannelRef } from '../query/channel-ref.js';
import { projectDetail } from '../query/detail.js';
import { inPartLeft, reachedIn } from '../query/in-part.js';
import {
  consumerReading,
  fieldNames,
  isWrapping,
  mayLackOf,
  producerSends,
  readsField,
  requestPath,
  shapeFields,
  topField,
  unwrapped,
  unreadIn,
  type FieldSite,
  type Reading,
} from '../query/fields.js';
import { nearNames } from '../query/names.js';
import { withNext } from '../query/next.js';
import type { ReachReader } from '../query/ways-in.js';
import { callOf, completeOf } from './common.js';

/**
 * The fields a crossing carries, set against what each end does with them
 * (P368): a field the receiving code reads and the sending code does not
 * send (`missing`), and one sent and read by nothing (`unused`), each with
 * where. Answered for a channel or one type of message on it, and for the
 * body of a request into a route, whose readers are the handler and every
 * guard, interceptor, pipe and middleware the route runs first.
 */

/** How many ids a row names before it counts the rest. */
const MOST_NAMED = 5;

const byId = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A field read with nothing to send it, at the first place it is read. */
interface Missing {
  field: string;
  id: string;
  line: number;
  /** The senders that do not send it, where some do. */
  notSentBy?: string[];
  /** Why the type the read is compared under is not sure: two sources say the consumer's types differently (P397). */
  unsure?: string;
  /** Every read of it checks first that it is there (P405): a message without it is handled, not a crash. */
  guarded?: true;
  /** The receiver declares that it may be absent (R243). */
  optional?: true;
  /** The code counts on it all the same, with no check: `body.reason!.trim()` (R243). */
  countedOn?: true;
  /** No read of it is plainly unchecked: it was handed to a function first, or a `catch` around it goes on, and what that does was not read (R243). */
  maybeChecked?: true;
  /** What the reading code does where it is absent, where every read is checked (P405): `returns early`, `throws`, `goes on without it`. */
  effect?: string;
}

/** What a reading does without a field, said on a `missing` row (P405). */
const ABSENCE_EFFECT: Readonly<Record<string, string>> = { returns: 'returns early', throws: 'throws' };

/** Each read of `name` a receiver makes, or of a part of it. */
export const sitesOf = (reading: Reading, name: string): FieldSite[] =>
  reading.reads.filter((site) => topField(unwrapped(site.field) ?? site.field) === name || topField(site.field) === name);

/** Whether every read of `name` a receiver makes is checked for presence, and what it does without it (P405). */
const absenceOf = (reading: Reading, name: string): Pick<Missing, 'guarded' | 'effect' | 'countedOn' | 'maybeChecked'> => {
  const sites = sitesOf(reading, name);
  const unchecked = sites.filter((site) => site.guarded !== true);
  if (sites.length === 0 || unchecked.length > 0) {
    return {
      ...(unchecked.some((site) => site.countedOn === true) ? { countedOn: true } : {}),
      ...(unchecked.length > 0 && unchecked.every((site) => site.maybeChecked === true) ? { maybeChecked: true } : {}),
    };
  }
  const exit = sites.find((site) => site.whenAbsent !== undefined)?.whenAbsent;
  return { guarded: true, effect: exit === undefined ? 'goes on without it' : (ABSENCE_EFFECT[exit] ?? exit) };
};

/** The reading code a consumer's types rest on, where two sources say them differently (P397): why, by the code's id. */
const differsByReader = (db: GraphDb, consumers: readonly GraphNode[], type: string | undefined): Map<string, string> => {
  const differs = new Map<string, string>();
  for (const node of consumers) {
    const said = node.meta?.[SELECTION_DIFFERS_META];
    if (typeof said !== 'string') continue;
    for (const read of consumerReading(db, node, type).reads) differs.set(read.id, `${node.label}: ${said}`);
  }
  return differs;
};

/**
 * Whether a consumer of a channel takes a type (P397): one that chooses no
 * type takes them all; one whose every choice is its own handler (its
 * parameter's type, a caller's branch, a choice in its own body) takes only
 * the types it chooses; one that hands types on to other handlers, or every
 * other type the same way, is read for each type, its reads under the
 * choices of others left out by their type.
 */
const takesType = (consumer: GraphNode, type: string): boolean => {
  const selections = selectionsOf(consumer);
  if (selections.length === 0 || consumer.meta?.[SELECTS_OTHERS_META] === true) return true;
  if (selections.some((selection) => selection.consumer !== consumer.id)) return true;
  return selections.some((selection) => selection.type === type);
};

interface Unused {
  field: string;
  sentBy: string[];
}

/** One sender and what it sends, or undefined where its shape was not read. */
interface Sender {
  id: string;
  sends: string[] | undefined;
}

/** One receiver and what it reads. */
interface Receiver {
  id: string;
  label: string;
  reading: Reading;
  /** The senders only something not read may join it to (R254). */
  perhapsFrom?: readonly string[];
  /** The fields it declares it may be handed without. */
  mayLack?: ReadonlySet<string>;
}

/** The fields read and not sent, and sent and never read, between senders and receivers. */
export const compareFields = (
  senders: readonly Sender[],
  receivers: readonly Receiver[],
  field: string | undefined,
  named: (use: { id: string }) => string,
): { missing: Missing[]; unused: Unused[]; left: string[] } => {
  const left: string[] = [];
  const known = senders.filter((sender): sender is { id: string; sends: string[] } => sender.sends !== undefined);
  for (const sender of senders) if (sender.sends === undefined) left.push(`unsure: ${sender.id} sends a shape not read`);
  for (const receiver of receivers) {
    if (!receiver.reading.known) left.push(`unread: ${receiver.label} was not read for the fields it reads`);
    for (const use of receiver.reading.unread) left.push(`unsure: ${named(use)}: ${use.why}, line ${use.line}`);
  }
  const missing: Missing[] = [];
  const seen = new Set<string>();
  const readAnywhere = new Set<string>();
  const sentAnywhere = new Set(known.flatMap((sender) => sender.sends));
  for (const receiver of receivers) {
    for (const site of receiver.reading.reads) {
      // A read through a wrapping no sender sends (`job.data.label`) is a read of the message inside it.
      let name = topField(site.field);
      if (!sentAnywhere.has(name)) {
        const inner = unwrapped(site.field);
        if (inner !== undefined) name = topField(inner);
        else if (isWrapping(name)) continue;
      }
      readAnywhere.add(name);
      if (field !== undefined && !readsField(site.field, field) && name !== field) continue;
      if (seen.has(`${name}|${receiver.id}`) || known.length === 0) continue;
      seen.add(`${name}|${receiver.id}`);
      const lacking = known.filter((sender) => !sender.sends.includes(name)).map((sender) => sender.id);
      if (lacking.length === 0) continue;
      missing.push({
        field: name,
        id: site.id,
        line: site.line,
        ...(lacking.length === known.length ? {} : { notSentBy: lacking.slice(0, MOST_NAMED) }),
        ...(receiver.mayLack?.has(name) === true ? { optional: true as const } : {}),
        ...absenceOf(receiver.reading, name),
        ...(lacking.every((id) => receiver.perhapsFrom?.includes(id)) ? { unsure: PERHAPS_REACHED_SAID } : {}),
      });
    }
  }
  // Only a receiver read in full can say a field goes unread.
  const settled = receivers.length > 0 && receivers.every((receiver) => receiver.reading.known);
  const unused: Unused[] = [];
  if (settled) {
    const by = new Map<string, string[]>();
    for (const sender of known) {
      for (const name of sender.sends) {
        if (readAnywhere.has(name) || (field !== undefined && name !== topField(field))) continue;
        by.set(name, [...(by.get(name) ?? []), sender.id]);
      }
    }
    for (const [name, ids] of [...by].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) unused.push({ field: name, sentBy: ids.slice(0, MOST_NAMED) });
    if (receivers.some((receiver) => receiver.reading.unread.length > 0) && unused.length > 0) {
      left.push('unsure: a receiver hands the value where it is not read, so a field said unused may be read there');
    }
  }
  return { missing, unused, left };
};

/**
 * The channels that carry a type of message written as `value` (P382): an
 * agent that knows the message (`HELP_REQUESTED`) and not the channel it
 * travels on writes it as the channel. The type as written first, then
 * written in another case; by channel id.
 */
export const channelsCarrying = (db: GraphDb, value: string): Array<{ channel: string; type: string }> => {
  const wanted = value.trim();
  if (wanted === '') return [];
  const types = db.nodesByType('channel').filter(isMessageTypeNode);
  const said = (node: GraphNode): string => String(node.meta?.['messageType'] ?? node.label);
  const exact = types.filter((node) => said(node) === wanted);
  const found = exact.length > 0 ? exact : types.filter((node) => said(node).toLowerCase() === wanted.toLowerCase());
  return found
    .map((node) => ({ channel: String(node.meta?.['channel'] ?? ''), type: said(node) }))
    .filter((one) => one.channel !== '' && db.node(one.channel) !== undefined)
    .sort((a, b) => (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : 0));
};

/**
 * `check_contract({channel, type?, field?})`: every publish and every
 * handler of the channel (or of the type), what each sends and reads, and
 * where they disagree.
 */
export const channelContract = (
  db: GraphDb,
  reader: ReachReader,
  // `endsRead`: judged by the ends that were read alone, for a finding about two of them.
  input: { channel: string; type?: string | undefined; field?: string | undefined; maxNodes: number; endsRead?: true },
): object => {
  const found = resolveChannelRef(db, input.channel);
  if (found === undefined || 'candidates' in found) {
    // No channel of that name (P382): the nearest channels, each as the call to make.
    const channels = db.nodesByType('channel').filter((node) => !isMessageTypeNode(node));
    const close = found === undefined ? nearNames(channels, input.channel, 3) : found.candidates;
    // Nothing near: the channels there are, a few, so the next call is one of them and not a search.
    const near = close.length > 0 ? close : [...channels].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, 3);
    return withNext(
      {
        error: found === undefined ? `no channel or type of message ${JSON.stringify(input.channel.trim())}` : `${JSON.stringify(input.channel.trim())} fits ${found.candidates.length} channels; ask for one of them`,
        ...(found === undefined && near.length > 0 ? { [close.length > 0 ? 'near' : 'channels']: near.map((node) => node.id) } : {}),
      },
      near.slice(0, 2).map((node) => callOf('check_contract', { channel: node.id, type: input.type, field: input.field })),
    );
  }
  const parent = isMessageTypeNode(found.node) ? (db.node(String(found.node.meta?.['channel'] ?? '')) ?? found.node) : found.node;
  const wanted = input.type?.trim() || (isMessageTypeNode(found.node) ? String(found.node.meta?.['messageType'] ?? '') : undefined) || undefined;
  const field = input.field?.trim() || undefined;
  const left: string[] = [];
  let producers: GraphNode[];
  let consumers: GraphNode[];
  // The consumers listed (P404): those choosing the type and those whose choice was not read; the ones taking every
  // type alike are compared, and counted.
  let listed: ReadonlySet<string> | undefined;
  if (wanted !== undefined) {
    const typeNode = db.node(makeMessageTypeId(parent.id, wanted));
    if (typeNode === undefined) {
      const types = messageTypesOn(db, parent.id).map((node) => String(node.meta?.['messageType'] ?? node.label));
      return withNext(
        { error: `no type ${JSON.stringify(wanted)} is read on ${parent.label}`, ...(types.length === 0 ? {} : { types }) },
        types.slice(0, 2).map((value) => callOf('check_contract', { channel: parent.id, type: value, field })),
      );
    }
    const facts = messageTypeFacts(db, typeNode);
    producers = [...facts.producers];
    const generic = facts.receivers.filter((receiver) => receiver.takes === 'generic').map((receiver) => receiver.consumer);
    const unreadReceivers = facts.receivers.filter((receiver) => receiver.takes === 'unread').map((receiver) => receiver.consumer);
    consumers = [...new Map([...facts.selectors.map((selector) => selector.consumer), ...generic].map((node) => [node.id, node])).values()];
    listed = new Set([...facts.selectors.map((selector) => selector.consumer.id), ...unreadReceivers.map((node) => node.id)]);
    for (const node of unreadReceivers) if (!consumers.some((each) => each.id === node.id)) consumers.push(node);
    if (facts.unreadProducers.length > 0) left.push(`unsure: ${facts.unreadProducers.length} publish(es) on ${parent.label} send a type not read; any may be ${wanted}`);
    for (const receiver of facts.receivers) if (receiver.takes === 'unread') left.push(`unsure: ${receiver.consumer.label} chooses by a type not read${receiver.why === undefined ? '' : ` (${receiver.why})`}`);
  } else {
    producers = db.edgesTo(parent.id, ['emits']).flatMap((edge) => db.node(edge.from) ?? []);
    consumers = db.edgesFrom(parent.id, ['consumes']).flatMap((edge) => db.node(edge.to) ?? []);
  }
  // A subscription pattern's own channel (P407): its publishes are those of every channel it selects.
  const selection = wanted === undefined ? patternSelection(parent, 'producers') : [];
  const selectedSenders = new Map(
    selection.map((id) => [id, db.edgesTo(id, ['emits']).flatMap((edge) => db.node(edge.from) ?? []).map((node): Sender => ({ id: node.id, sends: producerSends(db, node, id, undefined) }))] as const),
  );
  /** The channel each publish is read on: its selected channel, for a pattern's. */
  const sentOn = new Map<string, string>();
  for (const id of selection) for (const edge of db.edgesTo(id, ['emits'])) if (!sentOn.has(edge.from)) sentOn.set(edge.from, id);
  if (selection.length > 0) {
    const own = new Set([...producers.map((node) => node.id), ...sentOn.keys()]);
    producers = [...own].flatMap((id) => db.node(id) ?? []);
  }
  producers.sort(byId);
  consumers.sort(byId);
  const senders: Sender[] = producers.map((node) => ({ id: node.id, sends: producerSends(db, node, sentOn.get(node.id) ?? parent.id, wanted) }));
  const receivers: Receiver[] = consumers.map((node) => ({
    id: node.id,
    label: node.label,
    reading: consumerReading(db, node, wanted),
    perhapsFrom: db.edgesTo(node.id, ['consumes']).flatMap(perhapsReachedOf),
    mayLack: mayLackOf(db, node.id),
  }));
  const compared =
    selection.length > 0 ? bySelected(selectedSenders, receivers, field, (use) => unreadIn(db, use)) : wanted === undefined ? (byType(db, parent.id, consumers, field) ?? byReached(db, parent.id, senders, receivers, field, (use) => unreadIn(db, use))) : undefined;
  const { missing: compareMissing, unused, left: unsure } = compared ?? compareFields(senders, receivers, field, (use) => unreadIn(db, use));
  const apart = apartSaid(db, parent.id);
  const differs = compared === undefined ? differsByReader(db, consumers, wanted) : new Map<string, string>();
  const missing = compareMissing.map((row: Missing) => {
    const said = differs.get(row.id);
    return said === undefined ? row : { ...row, unsure: said };
  });
  const shownProducers = producers.slice(0, input.maxNodes);
  const listedConsumers = listed === undefined ? consumers.map((node, index) => ({ node, index })) : consumers.flatMap((node, index) => (listed.has(node.id) ? [{ node, index }] : []));
  const takeEvery = consumers.length - listedConsumers.length;
  const shownConsumers = listedConsumers.slice(0, input.maxNodes);
  if (shownProducers.length < producers.length) left.push(`page: ${producers.length - shownProducers.length} more producers; raise maxNodes`);
  if (shownConsumers.length < listedConsumers.length) left.push(`page: ${listedConsumers.length - shownConsumers.length} more consumers; raise maxNodes`);
  const only = (names: readonly string[]): string[] => (field === undefined ? [...names] : names.filter((name) => readsField(name, field)));
  return withNext(
    {
      channel: parent.id,
      ...(wanted === undefined ? {} : { type: wanted }),
      ...(field === undefined ? {} : { field }),
      producers: shownProducers.map((node, index) => {
        const sends = senders[index]?.sends;
        return { ...reader.annotate(projectDetail(node, 1)), ...(sends === undefined ? {} : { sends: only(sends) }) };
      }),
      consumers: shownConsumers.map(({ node, index }) => {
        const reading = receivers[index]!.reading;
        // Handed nothing of the message (P405): said, where an empty list reads as "not read" once compacted.
        if (reading.nothing === true) return { ...reader.annotate(projectDetail(node, 1)), readsNothing: true };
        return { ...reader.annotate(projectDetail(node, 1)), ...(reading.known ? { reads: only(fieldNames(reading)) } : {}) };
      }),
      // Consumers taking every type alike: compared with the rest, not listed (P404).
      ...(takeEvery === 0 ? {} : { takeEveryType: takeEvery }),
      missing,
      unused,
      ...(apart === undefined ? {} : { note: apart }),
      // An end in a service read in part may send or read what no end here does (R265).
      ...completeOf([...unsure, ...left, ...(input.endsRead === true ? [] : inPartLeft(db, reachedIn(db, [parent]))), ...reader.left()]),
    },
    wanted === undefined ? [] : [callOf('who_consumes', { channel: parent.id, type: wanted, field })],
  );
};

/**
 * A subscription pattern's channel (P407), compared channel by channel: what
 * its handlers read is set against what the publishes of each channel it
 * selects send, and a field one of them never sends says which channel. A
 * field sent and read by none of the pattern's handlers is not said unused:
 * the selected channel's own handlers may read it.
 */
const bySelected = (
  selected: ReadonlyMap<string, readonly Sender[]>,
  receivers: readonly Receiver[],
  field: string | undefined,
  named: (use: { id: string }) => string,
): { missing: Array<Missing & { channel: string }>; unused: Unused[]; left: string[] } => {
  const missing: Array<Missing & { channel: string }> = [];
  const left = new Set<string>();
  for (const [channel, senders] of selected) {
    const compared = compareFields(senders, receivers, field, named);
    for (const row of compared.missing) missing.push({ ...row, channel });
    for (const said of compared.left) left.add(said);
  }
  return { missing, unused: [], left: [...left] };
};

/** The far ends each end of a channel does not reach (R254), for the ends of one side. */
const apartOn = (db: GraphDb, channel: string, side: 'emits' | 'consumes'): Map<string, readonly string[]> =>
  new Map(
    (side === 'emits' ? db.edgesTo(channel, [side]) : db.edgesFrom(channel, [side])).flatMap((edge) => {
      const far = notReachedOf(edge);
      return far.length === 0 ? [] : [[side === 'emits' ? edge.from : edge.to, far] as const];
    }),
  );

/** Ends that reach the same far ends, together. */
const alike = <End extends { id: string }>(ends: readonly End[], apart: ReadonlyMap<string, readonly string[]>): Array<{ ends: End[]; away: ReadonlySet<string> }> => {
  const groups = new Map<string, { ends: End[]; away: ReadonlySet<string> }>();
  for (const end of ends) {
    const away = apart.get(end.id) ?? [];
    const key = [...away].sort().join('\n');
    const group = groups.get(key) ?? { ends: [], away: new Set(away) };
    group.ends.push(end);
    groups.set(key, group);
  }
  return [...groups.values()];
};

/**
 * A channel some of whose ends no message passes between (R254): what a
 * handler reads is set only against the publishes that reach it, and what a
 * publish sends only against the handlers it reaches. Undefined where every
 * publish reaches every handler.
 */
const byReached = (
  db: GraphDb,
  channel: string,
  senders: readonly Sender[],
  receivers: readonly Receiver[],
  field: string | undefined,
  named: (use: { id: string }) => string,
): { missing: Missing[]; unused: Unused[]; left: string[] } | undefined => {
  const unfed = apartOn(db, channel, 'consumes');
  if (unfed.size === 0) return undefined;
  const read = alike(receivers, unfed).map(({ ends, away }) => compareFields(senders.filter(({ id }) => !away.has(id)), ends, field, named));
  const sent = alike(senders, apartOn(db, channel, 'emits')).map(({ ends, away }) => compareFields(ends, receivers.filter(({ id }) => !away.has(id)), field, named));
  const unused = new Map<string, string[]>();
  for (const { field: name, sentBy } of sent.flatMap((each) => each.unused)) unused.set(name, [...(unused.get(name) ?? []), ...sentBy]);
  return {
    missing: read.flatMap((each) => each.missing),
    unused: [...unused].map(([name, sentBy]) => ({ field: name, sentBy: sentBy.slice(0, MOST_NAMED) })),
    left: [...new Set([...read, ...sent].flatMap((each) => each.left))],
  };
};

/**
 * A channel that carries types of message, compared type by type: what a
 * handler reads under one type is set only against what publishes that type
 * send. Undefined for a channel that carries no types read.
 */
const byType = (
  db: GraphDb,
  channel: string,
  consumers: readonly GraphNode[],
  field: string | undefined,
): { missing: Array<Missing & { type?: string }>; unused: Array<Unused & { type?: string }>; left: string[] } | undefined => {
  const types = messageTypesOn(db, channel);
  if (types.length === 0) return undefined;
  const missing: Array<Missing & { type?: string }> = [];
  const unused: Array<Unused & { type?: string }> = [];
  const left = new Set<string>();
  const seen = new Set<string>();
  for (const typeNode of types) {
    const facts = messageTypeFacts(db, typeNode);
    const value = facts.value;
    // The channel's own handlers, and those that take this type alone without a chooser among them.
    const own = new Set(consumers.map((node) => node.id));
    const takers = [
      // A handler whose type is chosen is compared only under the types it is chosen for (P397).
      ...consumers.filter((node) => takesType(node, value)),
      ...facts.selectors.filter((selector) => !own.has(selector.selectedBy ?? '') && !own.has(selector.consumer.id)).map((selector) => selector.consumer),
    ];
    const differs = differsByReader(db, takers, value);
    const compared = compareFields(
      facts.producers.map((node) => ({ id: node.id, sends: producerSends(db, node, channel, value) })),
      takers.map((node) => ({ id: node.id, label: node.label, reading: consumerReading(db, node, value), mayLack: mayLackOf(db, node.id) })),
      field,
      (use) => unreadIn(db, use),
    );
    for (const row of compared.missing) {
      const key = `${row.field}|${row.id}|${row.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const unsure = differs.get(row.id);
      missing.push({ type: value, ...row, ...(unsure === undefined ? {} : { unsure }) });
    }
    for (const row of compared.unused) unused.push({ type: value, ...row });
    for (const said of compared.left) left.add(said);
  }
  const untyped = db.edgesTo(channel, ['emits']).filter((edge) => {
    const said = db.node(edge.from)?.meta?.['messageTypes'];
    return !Array.isArray(said) || said.length === 0;
  }).length;
  if (untyped > 0) left.add(`unsure: ${untyped} publish(es) on the channel send a type not read, not compared`);
  return { missing, unused, left: [...left] };
};

/** One read of the body on a request's path: the field, where, the layer it runs in, and how sure. */
interface BodyRead {
  field: string;
  id: string;
  line: number;
  layer: string;
  /** The check that reads it is only probable (P437). */
  confidence?: 'heuristic';
  sureness?: string;
}

/**
 * What the code a request to `entry` runs through reads of its body: the
 * handler and every guard, interceptor, pipe and middleware before it.
 */
export const bodyReadsOf = (db: GraphDb, entry: string, field: string | undefined): { reads: BodyRead[]; names: string[]; left: string[]; reading: Reading } => {
  const reads: BodyRead[] = [];
  const left: string[] = [];
  const all: Reading = { known: true, reads: [], unread: [] };
  for (const step of requestPath(db, entry)) {
    const isProbable = step.confidence !== undefined;
    const label = guardNamed(db.node(step.id)?.label ?? step.id, isProbable);
    if (!step.reading.known) {
      left.push(`unread: ${step.layer} ${label} was not read for the fields it reads`);
      all.known = false;
      continue;
    }
    // The method the use is in, not only the class a guard's rows are written on (P374).
    for (const use of step.reading.unread) left.push(`unsure: ${step.layer} ${guardNamed(unreadIn(db, use), isProbable)}: ${use.why}, line ${use.line}`);
    all.reads.push(...step.reading.reads);
    all.unread.push(...step.reading.unread);
    for (const site of step.reading.reads) {
      if (field !== undefined && !readsField(site.field, field)) continue;
      reads.push({ field: site.field, id: site.id, line: site.line, layer: step.layer, ...(step.confidence === undefined ? {} : { confidence: step.confidence }), ...(site.sureness === undefined ? {} : { sureness: site.sureness }) });
    }
  }
  return { reads, names: fieldNames(all), left, reading: all };
};

/** A field the caller sends and the code on the route's path that reads it: a guard's, a pipe's, the handler's. */
export interface SentRead {
  field: string;
  id: string;
  line: number;
  layer?: string;
  confidence?: 'heuristic';
  sureness?: string;
}

/**
 * What a request sends as the body, against what the route's path reads of it,
 * and where each field sent is read (R226): a field sent and read is no
 * difference, so the comparison said nothing of it, and "which code reads the
 * field this caller sends" - a guard reading it where the handler takes none -
 * was searched for across the repositories though the graph held it.
 */
export const requestFields = (
  db: GraphDb,
  caller: { id: string; params?: readonly string[] | undefined },
  entry: string,
  field: string | undefined,
): { missing: Missing[]; unused: Unused[]; read: SentRead[]; left: string[] } | undefined => {
  const sends = shapeFields(db, caller.params?.[0]);
  const path = bodyReadsOf(db, entry, undefined);
  if (sends === undefined) return path.reading.reads.length === 0 ? undefined : { missing: [], unused: [], read: [], left: [`unsure: the body ${caller.id} sends is a shape not read`] };
  const compared = compareFields([{ id: caller.id, sends }], [{ id: entry, label: db.node(entry)?.label ?? entry, reading: path.reading, mayLack: mayLackOf(db, entry) }], field, (use) => unreadIn(db, use));
  const said = new Set<string>();
  const read: SentRead[] = [];
  for (const site of path.reads) {
    const name = topField(site.field);
    if (!sends.includes(name) || (field !== undefined && name !== field) || said.has(`${name}|${site.id}|${site.line}`)) continue;
    said.add(`${name}|${site.id}|${site.line}`);
    read.push({ field: name, id: site.id, line: site.line, ...(site.layer === undefined ? {} : { layer: site.layer }), ...(site.confidence === undefined ? {} : { confidence: site.confidence }), ...(site.sureness === undefined ? {} : { sureness: site.sureness }) });
  }
  return { ...compared, read, left: [...new Set([...compared.left, ...path.left])] };
};
