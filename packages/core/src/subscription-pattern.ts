/**
 * A subscription by a pattern (P407): a consumer that takes every channel whose
 * name a pattern selects, rather than one channel by its name.
 *
 * A reader that sees such a subscription writes the pattern once, in the one
 * neutral shape stated here, on the consumer's `consumes` edge from the channel
 * it drew for the pattern (and on that channel); the linker joins the consumer
 * to every channel of the same scope whose name the pattern selects. Core
 * never learns which transport a pattern came from: each transport's spelling
 * is a row of values in its reader - which character separates the segments
 * of a name, which word stands for one segment and which for several, where
 * the several may stand, whether they may stand for none - and the one walk
 * here reads them all.
 *
 * A channel's name may itself have a part the reader could not read, written
 * `*` (UNREAD_PART). That `*` is never a pattern: a pattern is what a reader
 * marked as one, by origin, never a name that happens to hold the character.
 * Matched against a pattern, an unread part is "anything": where some value of
 * it fits the pattern and some does not, the answer is a maybe, saying so.
 */

/**
 * On a channel drawn for a pattern a consumer subscribes by, and on the
 * consumer's `consumes` edge from it: the {@link SubscriptionPattern}.
 */
export const SUBSCRIBED_PATTERN_META = 'subscribedPattern';

/**
 * On a channel drawn for a pattern a publish is sent to - a bus that hands a
 * publish to every listener whose channel the pattern selects - and on the
 * producer's `emits` edge onto it: the {@link SubscriptionPattern}.
 */
export const PUBLISHED_PATTERN_META = 'publishedPattern';

/**
 * On a channel no pattern ever selects, whatever its name holds (P408): why,
 * in words. A channel addressed by a token the transport compares by identity
 * rather than by name - a symbol - is matched by no wildcard, so its name,
 * spelled out for the graph, is never walked against one.
 */
export const NOT_SELECTED_BY_PATTERN_META = 'notSelectedByPattern';

/** On a pattern's channel, once the linker has joined it: the channel ids the pattern selects. */
export const PATTERN_SELECTS_META = 'patternSelects';

/** The `via` on an edge joining a pattern's consumer (or publish) to a channel it selects. */
export const PATTERN_VIA = 'pattern';

/**
 * The `via` in place of {@link PATTERN_VIA} where the subscription takes every
 * channel of its scope whatever the name (P411): a fan-out, which hands every
 * publish to every binding of it and reads no name at all.
 */
export const FANOUT_VIA = 'fanout';

/** Whether an edge's `via` says it was joined through a pattern: by the name it selects, or by a fan-out. */
export const isPatternVia = (via: unknown): boolean => via === PATTERN_VIA || via === FANOUT_VIA;

/** The mark a channel's name carries where a part of it was not read. */
export const UNREAD_PART = '*';

/**
 * What a pattern selects among: the channels one transport carries. The
 * linker compares these fields with the producers and consumers at either end
 * of a channel and nothing else.
 */
export interface PatternScope {
  /** The name of the transport's description, as producers and consumers carry it under `meta.adapter`. */
  readonly adapter: string;
  /** The exchange the subscription is bound on, where the transport routes by one. */
  readonly exchange?: string;
  /** The service whose channels it selects, where the bus is in-process. */
  readonly service?: string;
}

interface PatternBase {
  readonly scope: PatternScope;
  /**
   * Why the reader is not sure patterns are on where this was written - the
   * setting that turns them on not read. A join it makes is then `heuristic`,
   * saying this.
   */
  readonly assumed?: string;
  /**
   * {@link FANOUT_VIA} where the subscription takes every channel of its
   * scope whatever the name (P411); the pattern is then one that selects
   * every name, and the join says the fan-out rather than the pattern.
   */
  readonly via?: typeof FANOUT_VIA;
}

/** A name split into segments, some segments wildcards. */
export interface SegmentsPattern extends PatternBase {
  readonly kind: 'segments';
  readonly text: string;
  /** The one character separating segments. */
  readonly delimiter: string;
  /** The segment that matches exactly one segment. */
  readonly one: string;
  /** The segment that matches several segments. */
  readonly many?: string;
  /** Where `many` may stand: anywhere, or only last. */
  readonly manyAt: 'anywhere' | 'end';
  /** Whether `many` may match no segment at all (with the separator before it). */
  readonly manyMayBeEmpty: boolean;
  /** A first segment starting with this is never matched by a wildcard. */
  readonly hiddenFirst?: string;
}

/** A pattern over characters: `*`, `?`, `[..]`, `[^..]` and `\` escapes. */
export interface GlobPattern extends PatternBase {
  readonly kind: 'glob';
  readonly text: string;
}

/** A regular expression, as the code writes it. */
export interface RegexPattern extends PatternBase {
  readonly kind: 'regex';
  readonly source: string;
  readonly flags: string;
}

export type SubscriptionPattern = SegmentsPattern | GlobPattern | RegexPattern;

/** Whether a channel's name is selected by a pattern, and why. */
export type SubscriptionMatch =
  | { readonly matches: true; readonly because: string }
  | { readonly matches: false }
  | { readonly maybe: true; readonly because: string };

/** The pattern as the code writes it. */
export const patternText = (pattern: SubscriptionPattern): string =>
  pattern.kind === 'regex' ? `/${pattern.source}/${pattern.flags}` : pattern.text;

/** The scope as words: `of shop-bus`, `of shop-bus on exchange orders in service shop`. */
export const scopeSaid = (scope: PatternScope): string =>
  `of ${scope.adapter}` +
  (scope.exchange === undefined ? '' : ` on exchange ${scope.exchange}`) +
  (scope.service === undefined ? '' : ` in service ${scope.service}`);

/** Whether a value read from a graph is a pattern in this shape. */
export const isSubscriptionPattern = (value: unknown): value is SubscriptionPattern => {
  if (value === null || typeof value !== 'object') return false;
  const pattern = value as Record<string, unknown>;
  const scope = pattern['scope'] as Record<string, unknown> | undefined;
  if (scope === null || typeof scope !== 'object' || typeof scope['adapter'] !== 'string') return false;
  if (pattern['kind'] === 'regex') return typeof pattern['source'] === 'string' && typeof pattern['flags'] === 'string';
  if (pattern['kind'] === 'glob') return typeof pattern['text'] === 'string';
  return (
    pattern['kind'] === 'segments' &&
    typeof pattern['text'] === 'string' &&
    typeof pattern['delimiter'] === 'string' &&
    typeof pattern['one'] === 'string' &&
    (pattern['manyAt'] === 'anywhere' || pattern['manyAt'] === 'end') &&
    typeof pattern['manyMayBeEmpty'] === 'boolean'
  );
};

// ---------------------------------------------------------------------------
// The walk. Every kind but a regular expression is read into one small
// automaton over characters; a name, its unread parts included, is walked
// against it. Bounded: a walk that would visit more states than this answers
// a maybe rather than run on.

const MOST_STATES = 20_000;

/** A set of characters, by code point ranges, or everything but them. */
interface CharSet {
  readonly ranges: ReadonlyArray<readonly [number, number]>;
  readonly negated: boolean;
}

const ANY: CharSet = { ranges: [], negated: true };
const only = (char: string): CharSet => {
  const code = char.codePointAt(0) as number;
  return { ranges: [[code, code]], negated: false };
};
const allBut = (char: string): CharSet => ({ ...only(char), negated: true });

const holds = (set: CharSet, code: number): boolean => set.ranges.some(([lo, hi]) => code >= lo && code <= hi) !== set.negated;

type Shape =
  | { readonly t: 'char'; readonly set: CharSet }
  | { readonly t: 'seq'; readonly items: readonly Shape[] }
  | { readonly t: 'star'; readonly item: Shape }
  | { readonly t: 'opt'; readonly item: Shape };

const literal = (text: string): Shape => ({ t: 'seq', items: [...text].map((char) => ({ t: 'char', set: only(char) })) });
const star = (item: Shape): Shape => ({ t: 'star', item });
const plus = (item: Shape): Shape => ({ t: 'seq', items: [item, star(item)] });
const seq = (...items: Shape[]): Shape => ({ t: 'seq', items });
const opt = (item: Shape): Shape => ({ t: 'opt', item });
const anyChar: Shape = { t: 'char', set: ANY };

interface Automaton {
  readonly edges: Array<Array<{ set: CharSet; to: number }>>;
  readonly empty: number[][];
  readonly start: number;
  readonly accept: number;
}

const build = (shape: Shape): Automaton => {
  const edges: Array<Array<{ set: CharSet; to: number }>> = [];
  const empty: number[][] = [];
  const state = (): number => {
    edges.push([]);
    empty.push([]);
    return edges.length - 1;
  };
  const fragment = (node: Shape): [number, number] => {
    const from = state();
    if (node.t === 'char') {
      const to = state();
      edges[from]!.push({ set: node.set, to });
      return [from, to];
    }
    if (node.t === 'seq') {
      let at = from;
      for (const item of node.items) {
        const [inner, out] = fragment(item);
        empty[at]!.push(inner);
        at = out;
      }
      return [from, at];
    }
    const [inner, out] = fragment(node.item);
    const to = state();
    empty[from]!.push(inner, to);
    empty[out]!.push(to);
    if (node.t === 'star') empty[out]!.push(inner);
    return [from, to];
  };
  const [start, accept] = fragment(shape);
  return { edges, empty, start, accept };
};

const closure = (automaton: Automaton, states: Iterable<number>): Set<number> => {
  const seen = new Set<number>(states);
  const stack = [...seen];
  while (stack.length > 0) {
    const at = stack.pop() as number;
    for (const next of automaton.empty[at]!) {
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(next);
    }
  }
  return seen;
};

const step = (automaton: Automaton, states: ReadonlySet<number>, code: number): Set<number> => {
  const next: number[] = [];
  for (const at of states) for (const edge of automaton.edges[at]!) if (holds(edge.set, code)) next.push(edge.to);
  return closure(automaton, next);
};

/**
 * One character for each run of characters every set in the automaton treats
 * alike: what an unread part may hold, as far as the pattern can tell.
 */
const representatives = (automaton: Automaton): number[] => {
  const points = new Set<number>([0]);
  for (const out of automaton.edges) {
    for (const edge of out) {
      for (const [lo, hi] of edge.set.ranges) {
        points.add(lo);
        points.add(hi + 1);
      }
    }
  }
  return [...points].sort((a, b) => a - b);
};

type Piece = { readonly text: string } | { readonly unread: true };

/** A name, its unread parts apart: `order.*.done` is `order.`, an unread part, `.done`. */
const piecesOf = (name: string): Piece[] => {
  const pieces: Piece[] = [];
  name.split(UNREAD_PART).forEach((text, index) => {
    if (index > 0) pieces.push({ unread: true });
    if (text !== '') pieces.push({ text });
  });
  return pieces;
};

/** Code points of a name in order, an unread part as `undefined`. */
const unitsOf = (pieces: readonly Piece[]): Array<number | undefined> =>
  pieces.flatMap((piece) => ('unread' in piece ? [undefined] : [...piece.text].map((char) => char.codePointAt(0) as number)));

/**
 * Whether some value of each unread part makes the name fit (`some`), and
 * whether every value does (`every`); `undefined` where the walk ran out of
 * room.
 */
const fits = (automaton: Automaton, units: ReadonlyArray<number | undefined>): { some: boolean; every: boolean } | undefined => {
  const chars = representatives(automaton);
  const keyOf = (index: number, states: ReadonlySet<number>): string => `${index}|${[...states].sort((a, b) => a - b).join(',')}`;
  const seen = new Set<string>();
  const queue: Array<{ index: number; states: Set<number> }> = [{ index: 0, states: closure(automaton, [automaton.start]) }];
  let some = false;
  let every = true;
  while (queue.length > 0) {
    const { index, states } = queue.shift()!;
    const key = keyOf(index, states);
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > MOST_STATES) return undefined;
    if (index === units.length) {
      if (states.has(automaton.accept)) some = true;
      else every = false;
      continue;
    }
    const unit = units[index];
    if (unit !== undefined) {
      const next = step(automaton, states, unit);
      // A name that leaves the pattern has no way back: no value of a later unread part makes it fit.
      if (next.size === 0) every = false;
      else queue.push({ index: index + 1, states: next });
      continue;
    }
    // An unread part: it ends here, or holds one more character of any kind.
    queue.push({ index: index + 1, states });
    for (const code of chars) {
      const next = step(automaton, states, code);
      if (next.size === 0) every = false;
      else queue.push({ index, states: next });
    }
  }
  return { some, every };
};

// ---------------------------------------------------------------------------
// Reading each kind.

const segmentsShape = (pattern: SegmentsPattern): Shape => {
  const segments = pattern.text.split(pattern.delimiter);
  const delimiter = literal(pattern.delimiter);
  const oneSegment = star({ t: 'char', set: allBut(pattern.delimiter) });
  const items: Shape[] = [];
  let joinNext = false;
  segments.forEach((segment, index) => {
    const isMany = pattern.many !== undefined && segment === pattern.many;
    if (isMany && pattern.manyMayBeEmpty) {
      if (segments.length === 1) items.push(star(anyChar));
      else if (index === 0) {
        // `#.b`: nothing, or several segments and the separator, before `b`.
        items.push(opt(seq(star(anyChar), delimiter)));
        joinNext = true;
        return;
      } else items.push(opt(seq(delimiter, star(anyChar))));
      joinNext = false;
      return;
    }
    if (index > 0 && !joinNext) items.push(delimiter);
    joinNext = false;
    if (isMany) items.push(plus(anyChar));
    else if (segment === pattern.one) items.push(oneSegment);
    else items.push(literal(segment));
  });
  return seq(...items);
};

/** A glob read into a shape; `[` with no closing `]` is the character itself. */
const globShape = (text: string): Shape => {
  const chars = [...text];
  const items: Shape[] = [];
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]!;
    if (char === '*') items.push(star(anyChar));
    else if (char === '?') items.push(anyChar);
    else if (char === '\\' && index + 1 < chars.length) items.push(literal(chars[++index]!));
    else if (char === '[') {
      const close = classEnd(chars, index);
      if (close === undefined) {
        items.push(literal(char));
        continue;
      }
      items.push({ t: 'char', set: classSet(chars.slice(index + 1, close)) });
      index = close;
    } else items.push(literal(char));
  }
  return seq(...items);
};

const classEnd = (chars: readonly string[], open: number): number | undefined => {
  for (let index = open + 1; index < chars.length; index += 1) {
    if (chars[index] === '\\') index += 1;
    else if (chars[index] === ']' && index > open + 1 + (chars[open + 1] === '^' ? 1 : 0)) return index;
  }
  return undefined;
};

const classSet = (inside: readonly string[]): CharSet => {
  const negated = inside[0] === '^';
  const body = negated ? inside.slice(1) : inside;
  const ranges: Array<[number, number]> = [];
  for (let index = 0; index < body.length; index += 1) {
    let char = body[index]!;
    if (char === '\\' && index + 1 < body.length) char = body[++index]!;
    const lo = char.codePointAt(0) as number;
    if (body[index + 1] === '-' && index + 2 < body.length) {
      let end = body[index + 2]!;
      index += 2;
      if (end === '\\' && index + 1 < body.length) end = body[++index]!;
      const hi = end.codePointAt(0) as number;
      ranges.push(lo <= hi ? [lo, hi] : [hi, lo]);
    } else ranges.push([lo, lo]);
  }
  return { ranges, negated };
};

/** The flags a regular expression is run with: `g` and `y` would make one test depend on the last. */
const runFlags = (flags: string): string => flags.replace(/[gy]/g, '');

/** Each regular expression compiled once (P407 D4), by its source and flags: the error where it does not compile. */
const COMPILED = new Map<string, RegExp | Error>();

/** A regular expression a pattern writes, compiled once however many names it is run over. */
const compiledOf = (pattern: RegexPattern): RegExp | Error => {
  const key = `${pattern.flags}/${pattern.source}`;
  let compiled = COMPILED.get(key);
  if (compiled === undefined) {
    try {
      compiled = new RegExp(pattern.source, runFlags(pattern.flags));
    } catch (error) {
      compiled = error as Error;
    }
    COMPILED.set(key, compiled);
  }
  return compiled;
};

/**
 * Why a pattern cannot be read, or `undefined` where it can: a segments
 * pattern whose separator is not one character or whose several-segment
 * wildcard stands where the transport forbids it, a regular expression that
 * does not compile.
 */
export const patternProblem = (pattern: SubscriptionPattern): string | undefined => {
  if (pattern.kind === 'regex') {
    const compiled = compiledOf(pattern);
    return compiled instanceof Error ? `the regular expression ${patternText(pattern)} does not compile: ${compiled.message}` : undefined;
  }
  if (pattern.kind === 'glob') return undefined;
  if ([...pattern.delimiter].length !== 1) return `the separator ${JSON.stringify(pattern.delimiter)} is not one character`;
  if (pattern.one === '' || pattern.many === '') return 'a wildcard is spelled as nothing';
  if (pattern.many !== undefined && pattern.manyAt === 'end') {
    const segments = pattern.text.split(pattern.delimiter);
    if (segments.slice(0, -1).includes(pattern.many)) {
      return `${pattern.many} stands before the last segment of ${pattern.text}, where it may only stand last`;
    }
  }
  return undefined;
};

/** Whether the first segment of a segments pattern is a wildcard, which a hidden first segment is never matched by. */
const wildcardFirst = (pattern: SegmentsPattern): boolean => {
  const first = pattern.text.split(pattern.delimiter)[0];
  return first === pattern.one || (pattern.many !== undefined && first === pattern.many);
};

/**
 * Whether a hidden first segment keeps the name out: `no` where it does,
 * `maybe` where an unread part at the start could make it, `yes` otherwise.
 */
const hiddenFrom = (pattern: SegmentsPattern, pieces: readonly Piece[]): 'no' | 'maybe' | 'yes' => {
  const hidden = pattern.hiddenFirst;
  if (hidden === undefined || hidden === '' || !wildcardFirst(pattern)) return 'yes';
  const first = pieces[0];
  const prefix = first === undefined || 'unread' in first ? '' : first.text;
  const whole = pieces.length <= 1 && (first === undefined || !('unread' in first));
  if (prefix.startsWith(hidden)) return 'no';
  if (whole || prefix.length >= hidden.length || !hidden.startsWith(prefix)) return 'yes';
  return 'maybe';
};

/** Values an unread part is tried with against a regular expression, which cannot be walked. */
const REGEX_TRIALS = ['', 'x', '0', 'x.x', 'x-x', 'x_x', 'x/x', 'x:x'];

const regexMatch = (name: string, pattern: RegexPattern, pieces: readonly Piece[]): SubscriptionMatch => {
  const test = compiledOf(pattern);
  if (test instanceof Error) return { matches: false };
  const text = patternText(pattern);
  if (!pieces.some((piece) => 'unread' in piece)) {
    return test.test(name) ? { matches: true, because: `${JSON.stringify(name)} matches ${text}` } : { matches: false };
  }
  // A regular expression is not walked against a part not read: a few values
  // are tried, and a name that fits with one is a maybe, never a match.
  const fitting = REGEX_TRIALS.find((trial) => test.test(pieces.map((piece) => ('unread' in piece ? trial : piece.text)).join('')));
  return fitting === undefined
    ? { matches: false }
    : { maybe: true, because: `a part of ${JSON.stringify(name)} is not read (${UNREAD_PART}); with some values it matches ${text}` };
};

/**
 * Whether a channel's name is selected by a pattern.
 *
 * `name` is the channel's name as the graph keeps it, each part not read
 * written `*`. A name read whole is selected or not; one with a part not read
 * is selected where every value of the part fits, may be selected where some
 * value does (`maybe`, saying which part), and is not where none does. A
 * pattern that cannot be read (`patternProblem`) selects nothing.
 */
export const matchSubscription = (name: string, pattern: SubscriptionPattern): SubscriptionMatch => {
  if (patternProblem(pattern) !== undefined) return { matches: false };
  const pieces = piecesOf(name);
  if (pattern.kind === 'regex') return regexMatch(name, pattern, pieces);
  const hidden = pattern.kind === 'segments' ? hiddenFrom(pattern, pieces) : 'yes';
  if (hidden === 'no') return { matches: false };
  const automaton = build(pattern.kind === 'segments' ? segmentsShape(pattern) : globShape(pattern.text));
  const text = patternText(pattern);
  const unread = pieces.some((piece) => 'unread' in piece);
  const fit = fits(automaton, unitsOf(pieces));
  const maybe: SubscriptionMatch = {
    maybe: true,
    because: `a part of ${JSON.stringify(name)} is not read (${UNREAD_PART}); some values of it fit ${text} and some do not`,
  };
  if (fit === undefined) return unread ? maybe : { matches: false };
  if (!fit.some) return { matches: false };
  if (!unread) return { matches: true, because: `${JSON.stringify(name)} fits ${text}` };
  if (!fit.every || hidden === 'maybe') return maybe;
  return { matches: true, because: `every value of the part of ${JSON.stringify(name)} not read (${UNREAD_PART}) fits ${text}` };
};

/** Whether a match is a maybe. */
export const isMaybeMatch = (match: SubscriptionMatch): match is { readonly maybe: true; readonly because: string } => 'maybe' in match;

/** Whether a pattern selects the name, surely or maybe. */
export const isSelected = (match: SubscriptionMatch): match is Exclude<SubscriptionMatch, { readonly matches: false }> =>
  'maybe' in match || match.matches;
