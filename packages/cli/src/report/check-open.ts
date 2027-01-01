/**
 * What a check could not compare, and whether that decides its answer (R241).
 *
 * `undecided` is for knowledge that got worse against what is deployed: a type
 * that was read there and is not now, a crossing that was read there and is a
 * gap now, a side that could not be read. What nobody knew of what runs, and
 * nobody knows of what ships, is said in a note: a pipeline that stops on it
 * would stop on every deployment.
 */
import type { Exchange } from '@flowatlas/contracts';
import type { GraphNode } from '@flowatlas/core';
import type { CheckPlace, CheckRefusal, DiffReport, SpecChange, SpecUncompared, SpecUseReader } from '@flowatlas/linker';
import { endOfReadingSaid, REQUEST_JOIN_EDGES } from '@flowatlas/linker';
import { compareCrossings, type Gone } from './check-gone.js';
import type { CheckGraph } from './check-verdict.js';
import { withoutNames } from './open-contracts.js';

/** One consumer, caller or publisher of a change of a field, and what it does with it. */
export interface FieldUse {
  change: SpecChange;
  reader: SpecUseReader;
}

/** A boundary as the contracts read it, and whether `@ContractIgnore` or `contracts.ignoreEdges` excuses it. */
export interface Crossing {
  exchange: Pick<Exchange, 'edge' | 'symbols'>;
  isExcused: boolean;
}

type NodeOf = (id: string) => GraphNode | undefined;

export interface OpenOptions {
  /** What the comparison says it could not read at all: `verdictOf`'s. */
  open?: readonly string[];
  /** The crossings that were not compared, with both ends as they run now. */
  unchanged?: readonly SpecUncompared[];
  crossings?: { deployed: readonly Crossing[]; candidate: readonly Crossing[] };
  /** The fields a request declares its answer to have, where it says: what it does not declare it does not read. */
  declared?: (request: string) => readonly string[] | undefined;
}

/** A field without the part it is in, as a contract finding names it: `payload.sku` and `response[].sku` are `sku`. */
export const bare = (field: string): string => field.replace(/\[\]/g, '').replace(/^(?:body|response|payload)(?:\.|$)/, '');

export const checkPlace = (service: string, file: string | undefined, line: number | undefined): CheckPlace | undefined =>
  file === undefined || file === '' ? undefined : { service, file, ...(line === undefined || line === 0 ? {} : { line }) };

export const placeSaid = ({ service, file, line }: CheckPlace): string => `${service} ${file}${line === undefined ? '' : `:${line}`}`;

/** The gap reasons of a request that joins no route: what a new call to nothing deployed is written as. */
export const NO_TARGET_REASONS: ReadonlySet<string> = new Set(['target-route-not-found', 'marker-route-not-found']);

/* ── excused ── */

interface End {
  id?: string;
  service: string;
  file?: string;
  line?: number;
}

const isAt = (node: GraphNode | undefined, end: End): boolean => node !== undefined && end.file !== undefined && node.repo === end.service && node.file === end.file && node.line === end.line;

/**
 * Whether every boundary between one end and the services at the other is
 * excused. The far places narrow it to the ones a change is about, where a
 * service meets the same end in several.
 */
const isExcusedIn = (crossings: readonly Crossing[], nodeOf: NodeOf, near: End, far: readonly End[]): boolean => {
  const services = new Set(far.map((end) => end.service));
  const between = (isNear: (id: string) => boolean, isFar: (id: string) => boolean): Crossing[] =>
    crossings.filter(({ exchange: { edge } }) => (isNear(edge.from) && isFar(edge.to)) || (isNear(edge.to) && isFar(edge.from)));
  const inService = (id: string): boolean => services.has(nodeOf(id)?.repo ?? '');
  const exact = between((id) => id === near.id || isAt(nodeOf(id), near), inService);
  // A consumer of one type of message has no boundary of its own: its channel's, in the same file, is the one.
  const found = exact.length > 0 ? exact : between((id) => nodeOf(id)?.repo === near.service && nodeOf(id)?.file === near.file, inService);
  const narrowed = found.filter(({ exchange: { edge } }) => far.some((end) => isAt(nodeOf(edge.from), end) || isAt(nodeOf(edge.to), end)));
  const asked = narrowed.length > 0 ? narrowed : found;
  return asked.length > 0 && asked.every((crossing) => crossing.isExcused);
};

/** Asked of what ships, and of what runs where the boundary is only there. */
export const excusedBy = (crossings: OpenOptions['crossings'], nodes: { deployed: NodeOf; candidate: NodeOf }) => {
  const isExcused = (near: End, far: readonly End[]): boolean =>
    crossings !== undefined && (isExcusedIn(crossings.candidate, nodes.candidate, near, far) || isExcusedIn(crossings.deployed, nodes.deployed, near, far));
  return {
    use: ({ change, reader }: FieldUse): boolean => {
      const node = nodes.candidate(reader.id) ?? nodes.deployed(reader.id);
      const anchor = change.use?.anchor;
      return isExcused({ id: reader.id, service: reader.service, ...(node?.file === undefined ? {} : { file: node.file }), ...(node?.line === undefined ? {} : { line: node.line }) }, [
        { service: change.service, ...(change.place === null ? {} : { file: change.place.file, ...(change.place.line === undefined ? {} : { line: change.place.line }) }) },
        { service: change.service, ...(anchor?.file === undefined ? {} : { file: anchor.file }), ...(anchor?.line === undefined ? {} : { line: anchor.line }) },
      ]);
    },
    place: isExcused,
  };
};

/* ── what was not compared ── */

const notCompared = (service: string | null, message: string, hint: string): CheckRefusal => ({ reason: 'not-compared', service, message, hint });

/** Whether what the other end does with a field that breaks it is not known. */
const isUnknown = ({ change, reader }: FieldUse, declared: OpenOptions['declared']): boolean => {
  if (reader.level !== 'warning' || change.use?.direction !== 'breaking') return false;
  // Read, and something else that is not sent was read before too: it may be added on the way.
  if (change.kind.endsWith('-read-unsent')) return true;
  if (!['unknown', 'opaque', 'unread'].includes(reader.how)) return false;
  if (!change.kind.startsWith('response-') || reader.how !== 'unknown') return true;
  const fields = declared?.(reader.id);
  if (fields === undefined) return true;
  // The contract compared what it declares; only a field it may do without tells nothing.
  const [top = ''] = bare(change.field ?? '').split(/[.[]/).filter((step) => step !== '');
  return change.kind === 'response-property-removed' && (top === '*' || fields.includes(top));
};

/**
 * Gaps in how the code of one service hangs together: which provider is
 * injected, which method a call lands in, which table a query reads. What it
 * requests, serves, publishes and takes is read whatever they are, where no
 * crossing is gone. Only the words of a note are chosen by it.
 */
const INSIDE_A_SERVICE = /^(?:di|inject-token|call|db|unknown-db|fails)-/;

/** `orders#src/orders.ts:Orders.place` as a reader says it: `orders Orders.place`. */
const methodSaid = (id: string): string => id.replace(/^(?:consumer|producer|http_out):/, '').replace(/#(?:[^:]*:)?/, ' ');

const JOINS: ReadonlySet<string> = new Set([...REQUEST_JOIN_EDGES, 'consumes', 'emits']);

/** Whether the service took the same route or channel in what runs, by whichever of its methods. */
const isKnownThere = (reader: SpecUseReader, sides: { deployed: CheckGraph; candidate: CheckGraph }): boolean => {
  const mine = new Set(sides.deployed.nodes.filter((node) => node.repo === reader.service).map((node) => node.id));
  const farOf = ({ edges }: CheckGraph, isNear: (id: string) => boolean): string[] =>
    edges.filter((edge) => JOINS.has(edge.type)).flatMap((edge) => (isNear(edge.from) ? [edge.to] : isNear(edge.to) ? [edge.from] : []));
  const taken = new Set(farOf(sides.deployed, (id) => mine.has(id)));
  return farOf(sides.candidate, (id) => id === reader.id).some((far) => taken.has(far));
};

const MOST_NAMED = 3;
const listed = (rows: readonly string[]): string => `${rows.slice(0, MOST_NAMED).join(', ')}${rows.length > MOST_NAMED ? `, and ${rows.length - MOST_NAMED} more` : ''}`;
const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/** What was known of what runs and is not of what ships, each a refusal; and what neither says, counted in notes. */
export const openOf = (
  report: DiffReport,
  uses: readonly FieldUse[],
  nodes: { deployed: NodeOf; candidate: NodeOf },
  sides: { deployed: CheckGraph; candidate: CheckGraph },
  options: OpenOptions,
): { refusals: CheckRefusal[]; notes: string[] } => {
  const refusals = (options.open ?? []).map((said) => notCompared(null, said, 'Make it readable, or look at it by hand.'));
  const notes: string[] = [];
  const excused = excusedBy(options.crossings, nodes);

  const untyped: string[] = [];
  const unkept: string[] = [];
  for (const { service, operation, field, side, file, line, users, usedAt, isNew, type, behind, build = [] } of report.spec?.uncompared ?? []) {
    if (excused.place({ service, ...(file === undefined ? {} : { file }), ...(line === undefined ? {} : { line }) }, usedAt ?? users.map((name) => ({ service: name })))) continue;
    const at = checkPlace(service, file, line);
    const said = `\`${operation} ${field}\` in ${at === undefined ? service : placeSaid(at)}`;
    // What runs was read by an earlier flowatlas: that is so of every deployment until the next one, so it stops none.
    if (behind === 'unknown') unkept.push(said);
    else if (behind === 'apart') refusals.push(notCompared(service, `${said} is ${endOfReadingSaid({ behind, ...(type === undefined ? {} : { type }) })}`, 'Make both ends say the same, or look at them by hand.'));
    else if (behind === 'states') refusals.push(notCompared(service, `${said} was not compared with ${users.join(', ')} to its end: that is ${endOfReadingSaid({ behind, ...(type === undefined ? {} : { type }) })}`, `Build ${build.join(' and ')} again${build.length === 1 ? '' : ', from one commit'}.`));
    else if (behind !== undefined) {
      refusals.push(
        notCompared(service, `${said} was not compared with ${users.join(', ')} to its end: that is ${endOfReadingSaid({ behind, ...(type === undefined ? {} : { type }) })}`, 'Give what is nested there a type of its own that flowatlas reads, or look at both ends by hand.'),
      );
    } else if (side !== 'head' || isNew === true) untyped.push(said);
    else {
      refusals.push(
        notCompared(service, `the type of ${said} was read in what runs and is not in what ships, so its fields were not compared with ${users.join(', ')}`, 'Give it a type flowatlas reads, or look at both ends by hand.'),
      );
    }
  }
  if (untyped.length > 0) {
    notes.push(
      `the fields of ${counted(untyped.length, 'crossing')} were not compared, since no type was read there before this deploy either: ${listed([...new Set(untyped)])}. To have them compared, give the body, the answer or the event a declared type at both ends`,
    );
  }
  const never = new Set((options.unchanged ?? []).map(({ operation, field }) => `\`${operation} ${field}\``));
  const unchanged = [...never].filter((said) => !untyped.some((other) => withoutNames(other).startsWith(withoutNames(said))));
  if (unchanged.length > 0) {
    notes.push(
      `${counted(unchanged.length, 'crossing')} ${unchanged.length === 1 ? 'was' : 'were'} not compared, since there are more types than are compared, it is not known which of several is meant, or the two ends read a type in two states of its file; both ends are what runs now: ${listed(unchanged)}. Look at ${unchanged.length === 1 ? 'it' : 'them'} by hand`,
    );
  }
  if (unkept.length > 0) {
    notes.push(
      `${counted(unkept.length, 'place')} where the reading of a type ends ${unkept.length === 1 ? 'was' : 'were'} not compared further, since what runs was read by an earlier flowatlas, which kept nothing of what is behind: ${listed([...new Set(unkept)])}. Build what runs again, or look at it by hand`,
    );
  }

  const unread: string[] = [];
  const guessed: string[] = [];
  const first: string[] = [];
  for (const { change, reader } of uses.filter((use) => isUnknown(use, options.declared))) {
    const at = checkPlace(reader.service, reader.file, reader.line);
    const said = `\`${change.operation} ${change.field}\` in ${at === undefined ? reader.service : placeSaid(at)}`;
    if (!change.kind.endsWith('-read-unsent')) unread.push(said);
    else (isKnownThere(reader, sides) ? guessed : first).push(said);
  }
  if (unread.length > 0) {
    notes.push(`what the other end does with ${counted(unread.length, 'changed field')} is not known, now or before this deploy: ${listed(unread)}. Read or send fields by name there to have them compared`);
  }
  if (guessed.length > 0) {
    notes.push(`nothing seen here sends ${counted(guessed.length, 'field')} that what ships reads, though something not seen may add ${guessed.length === 1 ? 'it' : 'them'} on the way: ${listed(guessed)}`);
  }
  if (first.length > 0) {
    notes.push(`nothing that runs sends ${counted(first.length, 'field')} read by a service that takes the message or the answer for the first time: ${listed(first)}. Deploy what sends ${first.length === 1 ? 'it' : 'them'} first`);
  }

  const compared = compareCrossings(options.crossings, sides, report.joins.lost, [...(report.joins.settled ?? []), ...(report.joins.perhaps ?? [])]);
  const crossing: string[] = [];
  const inside: string[] = [];
  const named = new Map<Gone, { crossing: Crossing; service: string; at: string[] }>();
  for (const gap of compared.gaps) {
    if (NO_TARGET_REASONS.has(gap.reason)) continue;
    const at = checkPlace(gap.service, gap.file, gap.line);
    const said = `${gap.reason} in ${at === undefined ? `${gap.service}, among several` : placeSaid(at)}`;
    // Asked before what the gap is called: a bus cast to `any` is a call that lands nowhere, and a publish that is gone.
    const lost = compared.at(gap, new Set(named.keys()));
    if (lost === undefined) {
      if (gap.isGuess !== true) (INSIDE_A_SERVICE.test(gap.reason) ? inside : crossing).push(said);
    } else {
      const held = named.get(lost.gone) ?? { crossing: lost.crossing, service: gap.service, at: [] };
      named.set(lost.gone, { ...held, at: [...held.at, said] });
    }
  }
  const crossingSaid = ({ exchange: { edge, symbols } }: Crossing): string => {
    const from = nodes.deployed(edge.from);
    const at = from === undefined ? undefined : checkPlace(from.repo, from.file, from.line);
    return `\`${methodSaid(symbols[0] ?? edge.from)}\` with \`${methodSaid(symbols[1] ?? edge.to)}\`${at === undefined ? '' : ` (${placeSaid(at)})`}`;
  };
  for (const { crossing: lost, service, at } of named.values()) {
    refusals.push(
      notCompared(
        service,
        `${crossingSaid(lost)} was read in what runs and is not in what ships, and a new gap may be the place: ${listed(at)}`,
        'Write it so that flowatlas reads it, or look at it by hand.',
      ),
    );
  }
  const gone = compared.gone.filter((each) => !each.isLost && !named.has(each));
  if (gone.length > 0) {
    notes.push(
      `${counted(gone.length, 'crossing')} that ${gone.length === 1 ? 'runs is' : 'run are'} not in what ships, taken out or no longer read: ${listed(gone.map((each) => crossingSaid(each.crossing)))}`,
    );
  }
  if (crossing.length > 0) {
    notes.push(`${counted(crossing.length, 'new place')} where a request, a route or a channel is not read, with nothing that was read there before: ${listed(crossing)}. It was not checked against what runs`);
  }
  if (inside.length > 0) {
    notes.push(`${counted(inside.length, 'new gap')} inside a service, which ${inside.length === 1 ? 'does' : 'do'} not decide this answer though \`what_changed\` does not say \`safe\` past ${inside.length === 1 ? 'it' : 'them'}: ${listed(inside)}`);
  }
  return { refusals, notes };
};
