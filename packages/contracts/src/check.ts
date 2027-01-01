/**
 * The check itself: every boundary in the project, compared.
 *
 * Inside one repository a type is a fact the compiler already checked. Between
 * two repositories it is a claim nobody checks, and this is the only thing in
 * the project that does. What comes out is meant to be read by a person and
 * consumed by three later commands, so it is deterministic to the byte and
 * nothing it could not check is left out of it.
 */
import {
  BUILD_AGAIN_META,
  DATA_REACH,
  formatTypeRef,
  idWithoutCredentials,
  makeTypeId,
  namesKey,
  parseTypeRef,
  readingFor,
  shapeHashOf,
  writtenAt,
  type ProjectGraph,
  type TypeEntry,
  type TypeRefAst,
  type Written,
} from '@flowatlas/core';
import { boundaries, namesAShape, TRANSPORT_BODIES, type Exchange } from './boundary.js';
import { diffRefs, TOO_MANY_TYPES, type CompareOptions, type SharedReadings } from './compare.js';
import { comparedInput } from './compared-input.js';
import { endsOf, inOneState, isUnderOtherName, isWantedUnseen, listedBehind, reachOver, writtenOutOf, type WrittenOut, type Ends, type OneState, type ReachOf } from './declarations.js';
import { segmentsOf } from './field-path.js';
import { findingKey } from './key.js';
import { asLookup } from './lookup.js';
import { describeDiff } from './message.js';
import { severityOf } from './severity.js';
import { whyUnread } from './stated.js';
import { uncheckedNote } from './unchecked.js';
import {
  CONTRACTS_FORMAT_VERSION,
  DEFAULT_DEPTH,
  type CheckOptions,
  type ContractEdgeResult,
  type ContractFinding,
  type ContractReport,
  type ContractStatus,
  type ContractSummary,
  type FieldDiff,
  type GraphLookup,
  type StripImpact,
  type UncheckedEdge,
  type UncheckedReason,
} from './types.js';
import { graphqlFindings } from './graphql.js';

/** The annotation that says a difference here is deliberate. */
const IGNORE_MARKER = 'ContractIgnore';

/** A reference the grammar cannot read, kept whole rather than thrown away. */
const parse = (ref: string): TypeRefAst => {
  try {
    return parseTypeRef(ref);
  } catch {
    return { kind: 'primitive', name: ref };
  }
};

/** The single registry id a reference is, when it is exactly one. */
const idIn = (ast: TypeRefAst): string | undefined => (ast.kind === 'id' && ast.args === undefined ? ast.id : undefined);
const idOf = (ref: string): string | undefined => idIn(parse(ref));

const isTransportBody = (ref: string): boolean => {
  const ast = parse(ref);
  if (ast.kind === 'primitive') return TRANSPORT_BODIES.has(ast.name);
  return ast.kind === 'generic' && TRANSPORT_BODIES.has(ast.name);
};

/**
 * A published value that is only wire bytes - text, bytes, or a union of
 * them (`Uint8Array | string`) - where a client's publish takes encoded
 * bytes (P410): `nc.publish(subject, codec.encode(order))`,
 * `client.publish(topic, JSON.stringify(reading))`.
 */
const isWireOnly = (ref: string): boolean => {
  const ast = parse(ref);
  const bodies = (node: TypeRefAst): boolean =>
    node.kind === 'union' ? node.members.every(bodies) : (node.kind === 'primitive' || node.kind === 'generic') && TRANSPORT_BODIES.has(node.name);
  return bodies(ast);
};

/** Markers the extractor recorded on a symbol, plus any the caller can supply. */
const markersOf = (
  lookup: GraphLookup,
  symbol: string,
  extra: CheckOptions['markersOf'],
): string[] => {
  const recorded = lookup.node(symbol)?.meta?.['markers'];
  const names = Array.isArray(recorded)
    ? recorded
        .map((marker) => (typeof marker === 'object' && marker !== null ? (marker as { name?: unknown }).name : marker))
        .filter((name): name is string => typeof name === 'string')
    : [];
  return names.length > 0 || extra === undefined ? names : [...extra(symbol)];
};

/** Copies from a shared package that two repositories did not read alike. */
interface Skew {
  repo: string;
  structuralHash: string;
}

const skewOf = (entry: TypeEntry | undefined): Skew[] => {
  const versions = entry?.meta?.['versions'];
  return Array.isArray(versions) ? (versions as Skew[]) : [];
};

const entryUnder = (lookup: GraphLookup, ref: string, service: string): TypeEntry | undefined => {
  let ast = parse(ref);
  while (ast.kind === 'array') ast = ast.element;
  if (ast.kind !== 'id') return undefined;
  return readingFor(lookup.type(formatTypeRef(ast)) ?? lookup.type(ast.id), service);
};

interface Verdict {
  status: ContractStatus;
  diffs: FieldDiff[];
  rulesApplied: string[];
  blocked?: { reason: UncheckedReason; subject: string; detail?: string };
  /** What was compared, where it was. */
  ends?: Ends;
  /** All that decided what is said of them, beside the two types. */
  asked?: CompareOptions;
  /** Which ids were read as which others, of the ends and of the same with one state. */
  readAs?: ReadonlyArray<readonly unknown[]>;
  /** The services to build again before the whole of it can be compared. */
  behind?: readonly string[];
  /** The same comparison with one state of what the ends read in two. */
  oneState?: OneState & { readonly diffs: readonly FieldDiff[] };
}

/** Said of a place that nothing was found at, and that the ends read in two states (R262). */
const TWO_STATES = 'two-states:';
const inTwoStates = (path: string): string => `${TWO_STATES}${path === '' ? '.' : path}`;

const isCutShort = (rule: string): boolean => rule.startsWith(`${TOO_MANY_TYPES}:`);

/** Every place a finding is at: two types that are compared once are said at the nearest (R259). */
const placesOf = ({ path, places }: FieldDiff): string[] => [...new Set([path, ...(places?.all ?? [])])];

/** The finding at some of its places alone; nothing where it is at none of them. */
const onlyAt = (diff: FieldDiff, isThere: (place: string) => boolean): FieldDiff[] => {
  const all = placesOf(diff);
  const [path, ...others] = all.filter(isThere);
  if (path === undefined) return [];
  if (others.length === all.length - 1) return [diff];
  const { elsewhere: _elsewhere, ...rest } = diff;
  return [{ ...rest, path, ...(others.length === 0 ? {} : { elsewhere: others.length }), places: { all: [path, ...others], isMore: diff.places?.isMore === true } }];
};

/**
 * What a comparison of ends in two states of the code and one in a single state
 * both found, what only the first did, and where only the second did (R262).
 * The nearest place of the same two types may be another in each. A place that
 * is wrong both times is, whatever is wrong with it: a field of another type in
 * one state may be gone in the other. One field more is a thing of its own.
 */
const inBoth = (inTwo: readonly FieldDiff[], inOne: readonly FieldDiff[]): { both: FieldDiff[]; once: FieldDiff[]; unsaid: FieldDiff[] } => {
  const keyOf = ({ kind }: FieldDiff) => (place: string): string => `${kind === 'extra_field' ? kind : 'wrong'}|${place}`;
  const keysIn = (diffs: readonly FieldDiff[]): ReadonlySet<string> => new Set(diffs.flatMap((diff) => placesOf(diff).map(keyOf(diff))));
  const [two, one] = [keysIn(inTwo), keysIn(inOne)];
  const parts = (diffs: readonly FieldDiff[], isThere: (key: string) => boolean): FieldDiff[] => diffs.flatMap((diff) => onlyAt(diff, (place) => isThere(keyOf(diff)(place))));
  return {
    both: parts(inOne, (key) => two.has(key)),
    once: parts(inTwo, (key) => !one.has(key)),
    unsaid: parts(inOne, (key) => !two.has(key)),
  };
};

/**
 * Whether a route runs a validation pipe that strips undecorated properties.
 *
 * Read from what the build recorded about the route's wrapping: a pipe named
 * `ValidationPipe` configured with `whitelist: true`, wherever it was attached.
 * A pipe whose options could not be read says nothing, and nothing is assumed.
 */
export const stripsUndecorated = (lookup: GraphLookup, entryId: string): boolean =>
  lookup.edgesFrom(entryId, ['guarded_by']).some((edge) => {
    if (edge.meta?.['layer'] !== 'pipe') return false;
    const pipe = lookup.node(edge.to);
    if (pipe === undefined || !pipe.label.startsWith('ValidationPipe')) return false;
    const [options] = Array.isArray(pipe.meta?.['factoryArgs']) ? (pipe.meta['factoryArgs'] as unknown[]) : [];
    return typeof options === 'object' && options !== null && (options as { whitelist?: unknown }).whitelist === true;
  });

/**
 * Whether that pipe refuses a request carrying what it does not whitelist
 * (P388): `forbidNonWhitelisted: true` beside `whitelist: true`. Nest's
 * validation then answers 400 where it would have stripped.
 */
export const rejectsUndecorated = (lookup: GraphLookup, entryId: string): boolean =>
  lookup.edgesFrom(entryId, ['guarded_by']).some((edge) => {
    if (edge.meta?.['layer'] !== 'pipe') return false;
    const pipe = lookup.node(edge.to);
    if (pipe === undefined || !pipe.label.startsWith('ValidationPipe')) return false;
    const [options] = Array.isArray(pipe.meta?.['factoryArgs']) ? (pipe.meta['factoryArgs'] as unknown[]) : [];
    if (typeof options !== 'object' || options === null) return false;
    const said = options as { whitelist?: unknown; forbidNonWhitelisted?: unknown };
    return said.whitelist === true && said.forbidNonWhitelisted === true;
  });

/** What an end of an exchange declares, with all that is known of it at the function that does (R259). */
export const writtenWhole = (lookup: Pick<GraphLookup, 'type'>, { edge, direction, sender, receiver }: Pick<ContractFinding, 'edge' | 'direction' | 'sender' | 'receiver'>, end: 'sender' | 'receiver', ref: string): Written => {
  const { service, symbol } = end === 'sender' ? sender : receiver;
  const isHandler = (direction === 'response') === (end === 'sender');
  return writtenAt((id) => lookup.type(id), service, ref, symbol, { isSent: end === 'sender', isHandler, ...(isHandler ? {} : { call: edge.from }) });
};

/**
 * Why a crossing with a type at both ends was not compared to its end: there are too many types, it is not known which
 * of several is written at an end, or a mismatch is there in one state of what the ends read in two alone (R262).
 */
export type LeftOpen = 'many' | 'place' | 'states';

/** What would be wrong once some services are built again, by its places, and which services those are. */
export interface OnceBuilt {
  readonly at: readonly string[];
  readonly build: readonly string[];
}

/** One crossing of a report, compared or not. */
export interface Crossing extends Pick<Exchange, 'edge' | 'direction' | 'sender' | 'receiver' | 'channel'> {
  readonly left?: LeftOpen;
  /** Set where `left` is `states`. */
  readonly onceBuilt?: OnceBuilt;
  /** All it would be compared by, where it was left open: one that is alike before and after has nothing new in it. */
  readonly input?: () => string;
}

const crossings = new WeakMap<ContractReport, readonly Crossing[]>();

/** Every crossing a report was made of, those that could not be compared among them. */
export const crossingsOf = (report: ContractReport): readonly Crossing[] => crossings.get(report) ?? [];

const UNTYPED_ENDS: ReadonlySet<UncheckedReason> = new Set(['no-type-on-sender', 'no-type-on-receiver']);

/** Whether it is not known which of several types is written at an end, and the other end says something to compare it with. */
const isNotPlaced = (lookup: GraphLookup, exchange: Exchange, verdict: Verdict): boolean => {
  if (exchange.blocked !== undefined || (verdict.blocked !== undefined && !UNTYPED_ENDS.has(verdict.blocked.reason))) return false;
  const ends = (['sender', 'receiver'] as const).map((end) => {
    const ref = exchange[end].typeId;
    return ref === null ? undefined : { ref, whole: writtenWhole(lookup, exchange, end, ref) };
  });
  return ends.every((end) => end !== undefined && (end.whole.may !== undefined || namesAShape(end.whole.ref))) && ends.some((end) => end?.whole.may !== undefined);
};

const crossingOf = (lookup: GraphLookup, exchange: Exchange, verdict: Verdict, options: CheckOptions, onceBuilt?: OnceBuilt): Crossing => {
  const { edge, direction, sender, receiver, channel } = exchange;
  const about = { edge, direction, sender, receiver, ...(channel === undefined ? {} : { channel }) };
  const isCut = verdict.rulesApplied.some(isCutShort);
  const left: LeftOpen | undefined = isCut ? 'many' : isNotPlaced(lookup, exchange, verdict) ? 'place' : onceBuilt === undefined ? undefined : 'states';
  if (left === undefined || excusedBy(lookup, exchange, options) !== null) return about;
  const input = (): string => {
    const refs = [sender.typeId ?? '', receiver.typeId ?? ''] as const;
    return comparedInput((id) => lookup.type(id), refs, [writtenWhole(lookup, exchange, 'sender', refs[0]), writtenWhole(lookup, exchange, 'receiver', refs[1])], [verdict.asked ?? {}, exchange.rulesApplied ?? []], verdict.readAs);
  };
  return { ...about, left, ...(left === 'states' ? { onceBuilt } : {}), input };
};

/**
 * How well the two ends of one exchange agree.
 *
 * The order is the plan's: whether the two are the same declaration at all,
 * then whether they have the same shape, and only then field by field. Each
 * step that answers stops the ones after it, which is what keeps a project with
 * a proper shared package cheap to check.
 */
const judge = (lookup: GraphLookup, reachOf: ReachOf, readings: SharedReadings, exchange: Exchange, options: CheckOptions): Verdict => {
  const nothing = { diffs: [], rulesApplied: [] };
  const sentRef = exchange.sender.typeId ?? undefined;
  const wantRef = exchange.receiver.typeId ?? undefined;

  if (exchange.blocked !== undefined) {
    return { status: 'unchecked', ...nothing, blocked: exchange.blocked };
  }
  const writtenBy = (end: 'sender' | 'receiver', ref: string): string => writtenWhole(lookup, exchange, end, ref).ref;
  // The text of a record is `object`, and what it holds is known where it is written (R259).
  const isShapeAt = (end: 'sender' | 'receiver', ref: string | undefined): ref is string => namesAShape(ref) || (ref !== undefined && namesAShape(writtenBy(end, ref)));
  if (!isShapeAt('sender', sentRef)) {
    return {
      status: 'unchecked',
      ...nothing,
      blocked: { reason: 'no-type-on-sender', subject: exchange.sender.symbol },
    };
  }
  if (!isShapeAt('receiver', wantRef)) {
    return {
      status: 'unchecked',
      ...nothing,
      blocked: { reason: 'no-type-on-receiver', subject: exchange.receiver.symbol },
    };
  }
  // The end that holds the wire form, where nothing turned it back into a shape
  // on the way. Which end that can be is not the same on the two kinds of
  // boundary, and the difference is who deserialises.
  //
  // On a request it is the sender's: the caller serialised before the call, while
  // the handler's declared type is a claim about what the framework handed it
  // already parsed. A handler that declares `string` for a JSON body is making a
  // mistake, and that mismatch is worth reporting rather than excusing.
  //
  // On a channel nothing parses in between. A handler is handed the published
  // value, so one declaring `string` is not disagreeing about a shape - it is the
  // place the shape was lost, usually with a `JSON.parse` on the next line. That
  // only became reachable once a subscription had an entry and its parameter was
  // read at all (R126), and calling it a mismatch would have traded a row that
  // said too little for one that says something false.
  //
  // Neither on a response, and neither when the two agree: two ends that both say
  // `string` have the same contract and it is text.
  if (sentRef !== wantRef) {
    // A publish of encoded bytes to a handler declaring a shape of the
    // registry is the sender's half of the same loss, where a framework's
    // transport parses what arrives before its handler is handed it (P410):
    // the shape went into the bytes on the line before the publish.
    const lost =
      exchange.direction === 'request' && isTransportBody(sentRef)
        ? { party: exchange.sender, ref: sentRef }
        : exchange.direction === 'payload' && isTransportBody(wantRef)
          ? { party: exchange.receiver, ref: wantRef }
          : exchange.direction === 'payload' && isWireOnly(sentRef) && idOf(wantRef) !== undefined
            ? { party: exchange.sender, ref: sentRef }
            : undefined;
    if (lost !== undefined) {
      return {
        status: 'unchecked',
        ...nothing,
        blocked: {
          reason: 'body-already-serialised',
          subject: lost.party.symbol,
          detail: lost.ref,
        },
      };
    }
  }

  for (const party of [exchange.sender, exchange.receiver]) {
    const why = whyUnread(entryUnder(lookup, party.typeId ?? '', party.service));
    if (why !== undefined) return { status: 'unchecked', ...nothing, blocked: { reason: 'type-unread', subject: party.symbol, detail: why } };
  }

  const ends = endsOf(lookup, reachOf, { service: exchange.sender.service, ref: parse(writtenBy('sender', sentRef)) }, { service: exchange.receiver.service, ref: parse(writtenBy('receiver', wantRef)) });
  const sentId = idIn(ends.sent);
  const wantId = idIn(ends.want);
  const sentEntry = sentId === undefined ? undefined : ends.typeOf(sentId);
  const wantEntry = wantId === undefined ? undefined : ends.typeOf(wantId);

  for (const [id, entry] of [
    [sentId, sentEntry],
    [wantId, wantEntry],
  ] as const) {
    if (id === undefined) continue;
    if (entry === undefined) {
      return {
        status: 'unchecked',
        ...nothing,
        blocked: { reason: 'type-missing', subject: exchange.edgeKey, detail: id },
      };
    }
    if (entry.kind === 'external' || entry.kind === 'unknown') {
      return {
        status: 'unchecked',
        ...nothing,
        blocked: { reason: 'type-kind-unsupported', subject: exchange.edgeKey, detail: id },
      };
    }
  }

  const whitelist = exchange.direction === 'request' && stripsUndecorated(lookup, exchange.edge.to);
  // What the exchange left out of the comparison before it began, and why (P265).
  const listed = listedBehind(ends).length === 0 ? [] : [inTwoStates('')];
  const leftOut = [...(exchange.rulesApplied ?? []), ...listed].sort();
  const compare = (status: ContractStatus): Verdict => {
    const asked: CompareOptions = {
      depth: options.depth ?? DEFAULT_DEPTH,
      ...(options.isWhole === true ? { isWhole: true } : {}),
      ...(options.mostPairs === undefined ? {} : { mostPairs: options.mostPairs }),
      ...(options.disableRules === undefined ? {} : { disableRules: options.disableRules }),
      ...(whitelist ? { whitelist } : {}),
      ...(whitelist && rejectsUndecorated(lookup, exchange.edge.to) ? { forbid: true } : {}),
      ...(exchange.sendsNothing === true ? { emptyIsWritten: true } : {}),
      ...(exchange.writtenEmptyAt === undefined ? {} : { emptyWrittenAt: exchange.writtenEmptyAt }),
      ...(exchange.missingRules === undefined ? {} : { missingRules: exchange.missingRules }),
      ...(exchange.converts === undefined ? {} : { converts: exchange.converts }),
      ...(exchange.isWire === undefined ? {} : { isWire: exchange.isWire }),
    };
    const diffsOf = ({ sent, want, typeOf, readAs }: Ends): ReturnType<typeof diffRefs> => diffRefs(sent, want, typeOf, { ...asked, shared: { readings, of: readAs } });
    const compared = diffsOf(ends);
    const one = inOneState(ends);
    const again = one === undefined ? undefined : diffsOf(one.ends);
    // One of the two that was not compared to its end leaves the whole open.
    const more = [...leftOut, ...(again?.rulesApplied ?? []).filter(isCutShort)];
    const readAs = [ends, one?.ends].flatMap((each) => (each === undefined ? [] : each.readAs === '' ? [[]] : (JSON.parse(each.readAs) as unknown[][])));
    return {
      status,
      diffs: compared.diffs,
      rulesApplied: more.length === 0 ? compared.rulesApplied : [...new Set([...compared.rulesApplied, ...more])].sort(),
      ends,
      asked,
      readAs,
      ...(one === undefined || again === undefined ? {} : { oneState: { ...one, diffs: again.diffs } }),
    };
  };

  if (sentId !== undefined && sentId === wantId) {
    // One declaration, imported by both. Drift is impossible — unless the two
    // repositories have different copies of the package it lives in, which the
    // merge records and nothing else reports.
    const versions = skewOf(sentEntry);
    if (versions.length < 2) {
      const shared = sentEntry?.meta?.['sharedPackage'];
      return { status: typeof shared === 'string' ? 'shared' : 'identical', diffs: [], rulesApplied: listed };
    }
    // Not two copies but one file, which some service read before it was written anew (R262).
    const before = sentEntry?.meta?.[BUILD_AGAIN_META] as string[] | undefined;
    const behind = [...new Set([exchange.sender.service, exchange.receiver.service])].filter((service) => before?.includes(service) === true);
    if (before !== undefined && behind.length === 0) return { status: 'shared', ...nothing };
    const seen = versions.map((version) => `${version.repo} ${version.structuralHash}`).join(', ');
    const diff: FieldDiff = {
      kind: 'type_mismatch',
      path: '',
      expected: sentEntry?.name ?? sentId,
      actual: sentEntry?.name ?? sentId,
      rule: null,
      note: before === undefined ? `both ends import it, and the repositories do not hold the same copy of it (${seen})` : `both ends import it, and it was read in two states (${seen})`,
      message: '',
    };
    return {
      status: 'hash_differs',
      diffs: [{ ...diff, message: describeDiff(diff) }],
      rulesApplied: [],
      behind,
    };
  }

  if (
    sentEntry !== undefined &&
    wantEntry !== undefined &&
    shapeHashOf(sentEntry) === shapeHashOf(wantEntry)
  ) {
    // Two declarations with one shape. Still walked when either is annotated,
    // because the hash deliberately ignores what the annotations do (P02).
    return { ...compare('identical') };
  }
  if (formatTypeRef(ends.sent) === formatTypeRef(ends.want)) return { status: 'identical', diffs: [], rulesApplied: leftOut };

  return compare('hash_differs');
};

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorted by where they were found, so two runs print the same document. */
const order = (a: ContractFinding, b: ContractFinding): number =>
  cmp(a.edgeKey, b.edgeKey) ||
  cmp(a.direction, b.direction) ||
  cmp(a.field, b.field) ||
  cmp(a.kind, b.kind) ||
  cmp(a.receiver.symbol, b.receiver.symbol);

const emptySummary = (): ContractSummary => ({
  edges: 0,
  shared: 0,
  identical: 0,
  hash_differs: 0,
  unchecked: 0,
  errors: 0,
  warnings: 0,
  infos: 0,
  ignored: 0,
});

/** Which annotation or setting excuses this exchange, if any does. */
const excusedBy = (
  lookup: GraphLookup,
  exchange: Exchange,
  options: CheckOptions,
): string | null => {
  if (options.honourIgnore === false) return null;
  const { ignoreEdges = [] } = options;
  if (ignoreEdges.includes(exchange.edgeKey)) return 'config:contracts.ignoreEdges';
  // One written with a secret in it is read without (R249), and a graph built before that has it still.
  if (ignoreEdges.length > 0) {
    const key = idWithoutCredentials(exchange.edgeKey);
    if (ignoreEdges.some((kept) => namesKey(kept, key))) return 'config:contracts.ignoreEdges';
  }
  for (const symbol of exchange.symbols) {
    if (markersOf(lookup, symbol, options.markersOf).includes(IGNORE_MARKER)) return symbol;
  }
  return null;
};

/**
 * Every boundary with whether its drift is said to be deliberate (R241): what
 * a comparison made some other way has to ask before it counts one.
 */
export const excusedBoundaries = (source: ProjectGraph | GraphLookup, options: CheckOptions = {}): Array<{ exchange: Exchange; isExcused: boolean }> => {
  const lookup = asLookup(source);
  return boundaries(lookup).map((exchange) => ({ exchange, isExcused: excusedBy(lookup, exchange, options) !== null }));
};

/**
 * The method in a browser application that makes a request nothing reaches.
 *
 * A method nothing in its repository names — not a method, a constructor, an
 * initializer, a template or a function — is not code that runs, and a
 * disagreement found on it is one nobody meets. It is still worth a line, but
 * not a failed build. The graph's own call edges cannot answer this, since they
 * are only drawn from methods, so the extractor asks the compiler and marks the
 * method `unreferenced`; nothing unmarked is ever softened.
 */
const unreachedCaller = (lookup: GraphLookup, exchange: Exchange): string | null => {
  if (exchange.edge.type !== 'hits') return null;
  const [caller] = exchange.symbols;
  if (caller === undefined) return null;
  if (lookup.node(caller)?.meta?.['unreferenced'] !== true) return null;
  // A template names a method without the compiler seeing it; the graph does,
  // so anything reaching the method in the graph keeps the finding an error.
  return lookup.edgesTo(caller).length === 0 ? caller : null;
};

/** Why a finding is no error until some services are built again (R262). Which of two read the earlier state is not always known. */
const behindNote = ([one, other]: readonly string[]): string => {
  if (one === undefined) return '';
  return other === undefined
    ? `; both ends have a type from one file, which ${one} read at an earlier build, when it or a file it leads to was not what it is now: build ${one} again to compare them`
    : `; both ends have a type from one file, which ${one} and ${other} read in two states of it or of a file it leads to: build ${one} and ${other} from one commit to compare them`;
};

/** Why an error may be one of an earlier state all the same: a type written out of a class keeps the fields the class had then (R262). */
const writtenOutNote = ({ of, service, isBoth }: WrittenOut): string =>
  isBoth
    ? `; both services read the file of \`${of}\` in two states: if what ${service} has there is written out of \`${of}\`, build both from one commit`
    : `; ${service} read the file of \`${of}\` at an earlier build: if what it has there is written out of \`${of}\`, build ${service} again`;

const findingOf = (
  exchange: Exchange,
  diff: FieldDiff,
  ignoredBy: string | null,
  unreached: string | null = null,
  impact?: StripImpact,
  { isRenamed = false, isUnseen = false, behind = [], writtenOut }: { isRenamed?: boolean; isUnseen?: boolean; behind?: readonly string[]; writtenOut?: WrittenOut | undefined } = {},
): ContractFinding => ({
  severity:
    (unreached !== null || isRenamed || isUnseen || behind.length > 0 || claimedEnd(exchange) || exchange.guess !== undefined) && severityOf(diff.kind, diff.rule, impact, diff.optionalOn) === 'error'
      ? 'warning'
      : severityOf(diff.kind, diff.rule, impact, diff.optionalOn),
  kind: diff.kind,
  edge: exchange.edge,
  edgeKey: exchange.edgeKey,
  direction: exchange.direction,
  sender: exchange.sender,
  receiver: exchange.receiver,
  typeId: exchange.receiver.typeId ?? exchange.sender.typeId ?? '',
  field: diff.path,
  expected: diff.expected,
  actual: diff.actual,
  rule: diff.rule,
  ...(impact === undefined ? {} : { impact }),
  ...(diff.elsewhere === undefined ? {} : { elsewhere: diff.elsewhere }),
  message:
    describeDiff(diff, {
      sender: exchange.sender.service,
      receiver: exchange.receiver.service,
      // A request is the one direction with an object written at a call site to
      // read from, so it is the one direction where reading a declared type
      // instead is a weaker claim and has to be said as one. A response and a
      // payload have only ever had the declared type, and their wording is not
      // what R34 is about.
      observed: exchange.direction !== 'request' || exchange.sender.writes !== undefined,
      everyCall: exchange.direction !== 'request' || exchange.sender.writesEvery !== false,
    }) +
    (unreached === null ? '' : `; nothing in the project calls ${unreached}`) +
    (isRenamed ? '; both ends have the class, an annotation on it renames this field, and whether a transform runs where it is written decides the name' : '') +
    (isUnseen ? `; ${exchange.receiver.service} has the class from its package's build, which shows no annotations, so one that makes this field optional would not be seen` : '') +
    behindNote(behind) +
    (writtenOut === undefined ? '' : writtenOutNote(writtenOut)) +
    (exchange.via ?? []).map((clause) => `; ${clause}`).join('') +
    (exchange.guess === undefined ? '' : `; ${exchange.guess}`) +
    declaredNote(exchange) +
    claimedNote(exchange),
  ignored: ignoredBy !== null,
  ignoredBy,
});

/** Where a finding stands: in which type of the receiver, and by which places that is reached. */
export interface FoundAt {
  readonly within: string;
  readonly places: readonly string[];
  /** There are more places than are kept. */
  readonly isMore: boolean;
}

const foundAt = new WeakMap<ContractFinding, FoundAt>();

/** Kept beside a finding and not in it, for whoever compares two reports: a list as long as this tells a reader nothing. */
export const foundAtOf = (finding: ContractFinding): FoundAt | undefined => foundAt.get(finding);

const withPlace = (finding: ContractFinding, { within, places }: FieldDiff): ContractFinding => {
  if (within !== undefined && places !== undefined) foundAt.set(finding, { within, places: places.all, isMore: places.isMore });
  return finding;
};

/** Whether either end's type is only what a cast in the code says (P29). */
const claimedEnd = (exchange: Exchange): boolean =>
  exchange.sender.claimed === true || exchange.receiver.claimed === true;

/**
 * The clause that says one end's type is a cast rather than a declaration.
 *
 * A cast is the author's word for what arrives and nothing holds the code to
 * it, so a disagreement with one may be the cast that is wrong rather than
 * the other end. The finding stays, at most a warning, and says why.
 */
const claimedNote = (exchange: Exchange): string => {
  const ends = [exchange.sender, exchange.receiver]
    .filter((end) => end.claimed === true)
    .map((end) => `${end.service}'s type here is a cast in its code, which nothing checks`);
  return ends.length === 0 ? '' : `; ${[...new Set(ends)].join('; ')}`;
};

/**
 * The clause that says one end of this was believed rather than read.
 *
 * On the sentence rather than only in the JSON, because the sentence is what
 * reaches a person: it is what the terminal prints, what the document holds and
 * what an agent is handed, and a reader deciding whether to act on a finding
 * needs to know that half of it is a third party's description of itself.
 * Without it a declared end reads exactly like a read one, which is the one
 * thing this must never do — the tool would be presenting an unverifiable claim
 * in the voice it uses for what it has checked.
 *
 * Both ends, when both were declared, because two documents disagreeing with
 * each other is a statement about two documents and about nothing else.
 */
const declaredNote = (exchange: Exchange): string => {
  const ends = [exchange.sender, exchange.receiver]
    .filter((end) => end.declaredBy !== undefined)
    .map((end) => `${end.service} was declared by ${end.declaredBy as string}, not read`);
  return ends.length === 0 ? '' : `; ${[...new Set(ends)].join('; ')}`;
};



/**
 * Every write a route's handler reaches, and the document each one names.
 *
 * Walked from the entry the same way the guard audit walks it, and stopping at
 * the same distance, so "reaches stored data" means one thing across the tool.
 * The db adapter has already worked out which calls are writes and which
 * entity each one is about; this only collects them.
 *
 * A write is recognised by the node being one, not by it having an edge to a
 * table. A write whose table could not be read has no `queries` edge and was
 * therefore invisible here — and a handler that writes would have been reported
 * as one that cannot lose anything, which is the kind of quiet false comfort
 * this check exists to remove.
 *
 * One walk, answering both questions the impact needs, because walking twice
 * per stripped field is the same traversal repeated for every row on the route.
 */
const writesReachedBy = (
  lookup: GraphLookup,
  entryId: string,
): { any: boolean; documents: TypeEntry[] } => {
  const repo = lookup.node(entryId)?.repo ?? '';
  const documents: TypeEntry[] = [];
  let any = false;
  const seen = new Set<string>([entryId]);
  let frontier = [entryId];
  for (let depth = 0; depth < DATA_REACH && frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of lookup.edgesFrom(id, ['handles', 'calls'])) {
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        next.push(edge.to);
        const node = lookup.node(edge.to);
        if (node?.type !== 'db_query' || node.meta?.['op'] !== 'write') continue;
        any = true;
        // The id the write recorded, which is the reliable answer; the name is
        // the fallback for a graph written before that was kept.
        const byId = node.meta['entityTypeId'];
        const named = node.meta['entityType'];
        const entry =
          typeof byId === 'string' && byId !== ''
            ? lookup.type(byId)
            : typeof named === 'string' && named !== ''
              ? lookup.type(makeTypeId(repo, named))
              : undefined;
        if (entry !== undefined) documents.push(entry);
      }
    }
    frontier = next;
  }
  return { any, documents };
};

/** A key of some shape, with the reference to whatever is under it. */
interface Key {
  name: string;
  type: TypeRefAst;
}

const keysOfEntry = (entry: TypeEntry): Key[] =>
  (entry.fields ?? []).map((each) => ({ name: each.name, type: parse(each.type) }));

/**
 * The keys one step down a path, or nothing when there is no reading them.
 *
 * An array is unwrapped rather than refused: a path through `items[].name` is
 * about the element, and the document written is the element's shape. A shape
 * written inline in the reference answers for itself; a reference to a
 * declaration is looked up; anything else — a union, a primitive, a generic
 * nobody instantiated — is a shape this cannot descend into, which is a
 * different answer from a shape that does not have the key.
 */
const keysUnder = (
  ref: TypeRefAst,
  typeOf: (id: string) => TypeEntry | undefined,
): Key[] | undefined => {
  let ast = ref;
  while (ast.kind === 'array') ast = ast.element;
  if (ast.kind === 'object') return ast.fields.map((each) => ({ name: each.name, type: each.type }));
  if (ast.kind !== 'id' || ast.args !== undefined) return undefined;
  const entry = typeOf(ast.id);
  return entry === undefined ? undefined : keysOfEntry(entry);
};

/** What one document has to say about one path: three answers, not two. */
type Declares = 'declares' | 'absent' | 'unreadable';

const declaresPath = (
  document: TypeEntry,
  segments: readonly string[],
  typeOf: (id: string) => TypeEntry | undefined,
): Declares => {
  let keys = keysOfEntry(document);
  for (let at = 0; at < segments.length; at += 1) {
    const key = keys.find((each) => each.name === segments[at]);
    if (key === undefined) return 'absent';
    if (at === segments.length - 1) return 'declares';
    const next = keysUnder(key.type, typeOf);
    if (next === undefined) return 'unreadable';
    keys = next;
  }
  return 'absent';
};

/**
 * What a field the receiver strips off the body actually costs.
 *
 * Many rows on one project, every one of them true, and among them a bug that
 * had been in production unnoticed: a field one screen sets, another screen
 * groups by, and the DTO does not declare. Finding it meant reading all the
 * others, which is the reading the tool exists to save (R30).
 *
 * Neither test is a name heuristic. `_id` and `createdAt` need no special case:
 * they fail the second test on their own, because the handler does not read
 * them off the body.
 *
 * A nested path is walked rather than refused (R67). It used to answer
 * `unknown`, which is the word for "the documents were read and none of them
 * declares it" and was being used for "nobody compared this against anything" —
 * a fourth thing wearing a third thing's word. The choice was between giving
 * that fourth thing a word of its own and making it stop existing, and it stops
 * existing here: the segments are the keys of one shape after another, and the
 * registry holds every shape a key names. When that was written no row in the
 * corpus reached it, because a whitelisting pipe was only read as stripping at
 * the empty path; the day it would be needed was named as an array body, whose
 * paths read `[].name`. R71 was that day: an array body is compared at `[]`, the
 * markers are dropped by `segmentsOf`, and the walk was waiting and correct.
 */
export const stripImpact = (
  writes: { any: boolean; documents: TypeEntry[] },
  field: string,
  typeOf: (id: string) => TypeEntry | undefined,
): StripImpact => {
  if (!writes.any) return 'none';
  // Something is written and no shape of it was read, so there is nothing to
  // look the field up in. Answering `unknown` here said "nothing it writes
  // declares this field", which is a claim nobody was in a position to make
  // (R43).
  if (writes.documents.length === 0) return 'unread';
  const segments = segmentsOf(field);
  const answers = writes.documents.map((document) => declaresPath(document, segments, typeOf));
  if (answers.includes('declares')) return 'stored';
  // Every document ran out into a shape that could not be read before the path
  // ended, so nothing here has looked at the key at all — which is the same
  // position as having read no document, and says so in the same word.
  return answers.every((answer) => answer === 'unreadable') ? 'unread' : 'unknown';
};

/**
 * Whether a disagreement is about something the call actually puts on the wire.
 *
 * A boundary is compared on two declared types, and a declared type on the
 * sending side says what the call is *permitted* to send. Where an object
 * written in the source says which keys it writes, a key it does not write is
 * not sent, and a sentence about a key nothing sends is not a finding — it is
 * the tool reading a permission as an act (R34).
 *
 * Only for what the sender is being accused of putting there: `extra_field`,
 * and a field the receiver made optional that the sender is said to always
 * send. A field the receiver *requires* is left alone, because a literal that
 * does not write it is an argument for the finding rather than against it.
 *
 * Only at the top of the shape. Below that the keys are the declared type's,
 * and the literal says nothing about them.
 */
const isSent = (exchange: Exchange, diff: FieldDiff): boolean => {
  const writes = exchange.sender.writes;
  if (writes === undefined || exchange.direction !== 'request') return true;
  if (diff.path === '' || diff.path.includes('.') || diff.path.includes('[')) return true;
  const accuses =
    diff.kind === 'extra_field' ||
    (diff.kind === 'optionality_mismatch' && diff.optionalOn === 'receiver');
  return !accuses || writes.includes(diff.path);
};

/**
 * Whether a key sent and not declared is worth a sentence (R172).
 *
 * Not when the receiver reads part of what it is handed and carries the rest
 * on - a workflow, whose later steps read what its first one did not - since it
 * has said nothing about the keys it passes along. Not when the key is one the
 * platform wrapped the message in on the way, which nobody at the sending end
 * wrote. What either does require is still required.
 */
const worthSaying = (exchange: Exchange, diff: FieldDiff): boolean =>
  diff.kind !== 'extra_field' || (exchange.carriesOn !== true && !(exchange.wrapperKeys ?? []).includes(diff.path));

/**
 * Every boundary in a project, checked.
 *
 * Takes the graph in whichever form the caller holds it, so `doctor`, `diff`
 * and `dead` all ask the same question of the same code rather than each
 * growing a version of it.
 */
export const checkContracts = (
  source: ProjectGraph | GraphLookup,
  options: CheckOptions = {},
): ContractReport => {
  const lookup = asLookup(source);
  const edges: ContractEdgeResult[] = [];
  const findings: ContractFinding[] = [];
  const ignored: ContractFinding[] = [];
  const unchecked: UncheckedEdge[] = [];
  const summary = emptySummary();

  /**
   * What each route writes, worked out once.
   *
   * Every stripped field on one route asks the same question of the same
   * handler, and the answer cannot change between two fields of one body.
   */
  const writes = new Map<string, { any: boolean; documents: TypeEntry[] }>();
  const writesOf = (entryId: string): { any: boolean; documents: TypeEntry[] } => {
    const known = writes.get(entryId);
    if (known !== undefined) return known;
    const found = writesReachedBy(lookup, entryId);
    writes.set(entryId, found);
    return found;
  };

  const reachOf = reachOver(lookup);
  const readings: SharedReadings = new Map();
  const met: Crossing[] = [];
  for (const exchange of boundaries(lookup)) {
    const verdict = judge(lookup, reachOf, readings, exchange, options);
    if (verdict.blocked !== undefined) {
      met.push(crossingOf(lookup, exchange, verdict, options));
      const { reason, subject, detail } = verdict.blocked;
      const note = uncheckedNote(reason, subject, exchange.direction, detail, exchange.described === true, exchange.statusUnknown, exchange.procedure === true);
      unchecked.push({
        edge: exchange.edge,
        edgeKey: exchange.edgeKey,
        direction: exchange.direction,
        reason,
        message: note.message,
        hint: note.hint,
      });
      summary.unchecked += 1;
      continue;
    }

    const ignoredBy = excusedBy(lookup, exchange, options);
    const unreached = unreachedCaller(lookup, exchange);
    const isRenamed = ({ kind, path }: FieldDiff, ends: Ends | undefined): boolean =>
      (kind === 'missing_required' || kind === 'extra_field') &&
      ends !== undefined &&
      isUnderOtherName(lookup, ends, segmentsOf(path), kind === 'missing_required' ? 'sender' : 'receiver');
    const said = (diffs: readonly FieldDiff[]): FieldDiff[] => diffs.filter((diff) => isSent(exchange, diff) && worthSaying(exchange, diff));
    const { oneState } = verdict;
    const { both, once, unsaid } = oneState === undefined ? { both: [], once: said(verdict.diffs), unsaid: [] } : inBoth(said(verdict.diffs), said(oneState.diffs));
    const rulesApplied = unsaid.length === 0 ? verdict.rulesApplied : [...new Set([...verdict.rulesApplied, ...unsaid.map(({ path }) => inTwoStates(path))])].sort();
    const status = rulesApplied.some((rule) => rule.startsWith(TWO_STATES)) ? 'hash_differs' : verdict.status;
    interface Judged {
      readonly diff: FieldDiff;
      readonly ends: Ends | undefined;
      readonly behind: readonly string[];
    }
    const judged: Judged[] = [
      // What is there in one state of the code as in two is what a full build finds, and is judged as it (R262).
      ...both.map((diff) => ({ diff, ends: oneState?.ends, behind: [] })),
      ...once.map((diff) => ({ diff, ends: verdict.ends, behind: verdict.behind ?? oneState?.behind ?? [] })),
    ];
    if (both.length > 0) judged.sort((a, b) => cmp(a.diff.path, b.diff.path) || cmp(a.diff.kind, b.diff.kind));
    const foundOf = ({ diff, ends, behind }: Judged): ContractFinding =>
      withPlace(
        findingOf(
          exchange,
          diff,
          ignoredBy,
          unreached,
          // Only a strip has anything to lose, and only the receiving end of a
          // request has a handler to ask about it.
          diff.rule === 'whitelist-strip' && exchange.direction === 'request'
            ? stripImpact(writesOf(exchange.edge.to), diff.path, (id) => lookup.type(id))
            : undefined,
          {
            isRenamed: isRenamed(diff, ends),
            isUnseen: diff.kind === 'missing_required' && ends !== undefined && isWantedUnseen(ends, segmentsOf(diff.path)),
            behind,
            ...(ends === undefined || behind.length > 0 || severityOf(diff.kind, diff.rule, undefined, diff.optionalOn) !== 'error' ? {} : { writtenOut: writtenOutOf(ends, segmentsOf(diff.path)) }),
          },
        ),
        diff,
      );
    const found = judged.map(foundOf);
    const wrongOnceBuilt = unsaid.filter((diff) => foundOf({ diff, ends: oneState?.ends, behind: [] }).severity !== 'info').map(({ path }) => path);
    met.push(crossingOf(lookup, exchange, verdict, options, wrongOnceBuilt.length === 0 ? undefined : { at: [...new Set(wrongOnceBuilt)].sort(), build: oneState?.behind ?? [] }));
    const result: ContractEdgeResult = {
      edge: exchange.edge,
      edgeKey: exchange.edgeKey,
      direction: exchange.direction,
      status,
      sender: exchange.sender,
      receiver: exchange.receiver,
      findings: found,
      rulesApplied,
    };
    edges.push(result);
    summary[status] += 1;
    for (const finding of found) {
      if (finding.ignored) {
        ignored.push(finding);
        summary.ignored += 1;
        continue;
      }
      findings.push(finding);
      if (finding.severity === 'error') summary.errors += 1;
      else if (finding.severity === 'warning') summary.warnings += 1;
      else summary.infos += 1;
    }
  }

  // What a GraphQL request selects, against the schema of the service it reached (P232).
  for (const finding of graphqlFindings(lookup)) {
    if (finding.ignored) continue;
    findings.push(finding);
    summary.errors += 1;
  }

  summary.edges = edges.length;
  const report: ContractReport = {
    contractsFormatVersion: CONTRACTS_FORMAT_VERSION,
    schemaVersion: options.schemaVersion ?? lookup.schemaVersion?.() ?? 0,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    edges,
    findings: findings.sort(order),
    ignored: ignored.sort(order),
    unchecked,
    summary,
  };
  crossings.set(report, met);
  return report;
};

/** Findings that would fail a build: errors, never the excused ones. */
export const errorsOf = (report: ContractReport): ContractFinding[] =>
  report.findings.filter((finding) => finding.severity === 'error');

/** Findings at or above a severity, worst first. */
export const bySeverity = (
  report: ContractReport,
  least: ContractFinding['severity'],
): ContractFinding[] => {
  const rank = { error: 0, warning: 1, info: 2 };
  return report.findings.filter((finding) => rank[finding.severity] <= rank[least]);
};

export { findingKey };
