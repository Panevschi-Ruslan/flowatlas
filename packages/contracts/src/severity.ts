/**
 * How bad a finding is, decided in one place and never argued with elsewhere.
 *
 * The kind of disagreement fixes it, and a named rule may only soften it. That
 * asymmetry is the point: a rule exists because JSON is less certain than
 * TypeScript, and less certainty can never make a verdict harsher than the
 * plain reading of the two declarations.
 */
import type { FindingKind, Severity, Side, StripImpact } from './types.js';

const BY_KIND: Record<FindingKind, Severity> = {
  missing_required: 'error',
  type_mismatch: 'error',
  optionality_mismatch: 'warning',
  extra_field: 'info',
};

/** Worst first, so "at least a warning" is a comparison rather than a list. */
export const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Rules that soften a verdict, and how far.
 *
 * A collection JSON cannot carry is reported whatever the two declarations say,
 * so it must not be able to fail a build on its own. A `null` an unvalidated
 * receiver reads where it declared the field optional breaks nothing at run
 * time, and says only that the declaration is imprecise.
 */
const SOFTENED_BY: ReadonlyMap<string, Severity> = new Map([
  ['set-map-json', 'warning'],
  // A `null` arriving where an unvalidated receiver declares the field optional.
  ['null-for-optional', 'warning'],
  // A choice of shapes too wide to walk. Nothing was compared, so nothing was
  // found to disagree, and the row says what was not done rather than claiming
  // a mismatch it never established.
  ['choice-too-wide', 'info'],
  // A response header a caller reads that the procedure's output does not
  // declare (P265): the procedure does not send it, and a middleware or the
  // platform may.
  ['header-not-declared', 'warning'],
  ['converted', 'warning'],
]);

/**
 * The one exception to softening only.
 *
 * A rule that softens stands for JSON being less certain than TypeScript. This
 * one stands for the opposite: the receiver's own validation pipe is recorded on
 * the route, and it removes the field before the handler runs. A field sent and
 * silently thrown away is not waste, it is data the sender believes arrived.
 */
const HARDENED_BY: ReadonlyMap<string, Severity> = new Map([
  ['whitelist-strip', 'warning'],
  // The same pipe told to refuse rather than strip (P388): the request fails with 400.
  ['whitelist-reject', 'error'],
  ['undeclared-refused', 'error'],
  ['undeclared-may-be-refused', 'warning'],
  ['names-differ-by-case', 'warning'],
  ['names-differ-by-case-refused', 'error'],
]);

/**
 * A strip, by what it can cost.
 *
 * The rule says the field is removed; this says what that removal can lose. A
 * handler that reaches no write at all cannot lose anything by dropping a
 * field — a pricing preview reads, answers and persists nothing — so its rows
 * are information and fold into a count.
 *
 * The other two are both warnings, deliberately. R30 expected a field of a
 * document the handler writes to be an error, on the reasoning that `_id` and
 * `createdAt` would fail that test on their own because a client is not the
 * thing that sets them. Measured, they do not fail it: they are declared on
 * the schema like every other field, and promoting `stored` to an error made
 * twenty-five errors of which almost all were a client echoing back a key the
 * server owns. The signal is good enough to sort by and not good enough to
 * stop a build with, and saying otherwise would be the same mistake this
 * ticket was raised about.
 */
const BY_IMPACT: Record<StripImpact, Severity> = {
  stored: 'warning',
  // Nothing was read that could rule the loss in or out, so it stays where
  // `unknown` stood before it was split off it. Demoting it to information
  // would be reading "nobody looked" as "nothing was there" (R43).
  unread: 'warning',
  unknown: 'warning',
  none: 'info',
};

/**
 * The verdict an optionality disagreement starts from, by the end that may
 * leave the field out (P384). A field the sender may leave out and the
 * receiver requires is a request the receiver refuses or misreads: a warning.
 * A field the receiver may go without and the sender always sends breaks
 * nothing at run time; it says only that one declaration is looser than the
 * other, so it is information and never a finding listed among the defects.
 */
const baseOf = (kind: FindingKind, optionalOn: Side | undefined): Severity =>
  kind === 'optionality_mismatch' && optionalOn === 'receiver' ? 'info' : BY_KIND[kind];

export const severityOf = (
  kind: FindingKind,
  rule: string | null,
  impact?: StripImpact,
  optionalOn?: Side,
): Severity => {
  const base = baseOf(kind, optionalOn);
  // `BY_KIND` and `BY_IMPACT` are keyed by a union this project declares, so the
  // compiler has already checked that every key exists and no other can be
  // asked. The two rule tables are keyed by a plain string, which is the shape
  // that answers for `constructor`, so they are `Map`s (R130).
  const hardest = rule === null ? undefined : HARDENED_BY.get(rule);
  // Only a strip is measured by what it can lose (P388): a field refused fails the request whatever the handler writes.
  if (hardest !== undefined && impact !== undefined && rule === 'whitelist-strip') {
    // The impact refines the hardening, and like the hardening it may only
    // reach the level that rule is allowed to reach. Returning it outright
    // would let a measurement quietly soften a verdict the kind had made
    // harsher, which is the one direction this module does not travel.
    const measured = BY_IMPACT[impact];
    return SEVERITY_RANK[measured] < SEVERITY_RANK[hardest] ? hardest : measured;
  }
  if (hardest !== undefined && SEVERITY_RANK[hardest] < SEVERITY_RANK[base]) return hardest;
  const softened = rule === null ? undefined : SOFTENED_BY.get(rule);
  if (softened === undefined) return base;
  return SEVERITY_RANK[softened] > SEVERITY_RANK[base] ? softened : base;
};

/** True when `severity` is at least as bad as `least`. */
export const atLeast = (severity: Severity, least: Severity): boolean =>
  SEVERITY_RANK[severity] <= SEVERITY_RANK[least];
