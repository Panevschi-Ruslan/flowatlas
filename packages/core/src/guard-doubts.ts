/**
 * Which checks in front of a way in are only probable, and why (P437).
 *
 * A `guarded_by` edge that is `static` says that the code was recognised as a
 * check in front of the route that turns away a caller without a credential,
 * and no more: it is no proof that nobody gets past it. One that is `heuristic`
 * says that the code may turn a caller away, and that a way past it was seen or
 * could not be ruled out. An answer that lists the two alike says more than the
 * reading found, so every one of them asks here.
 *
 * Why, and what in front of the route was not read at all, is known to the
 * reader of the framework, which writes it on the entry under `meta.access`:
 * `unsure` on a check, `unread` beside the checks.
 */
import type { GraphEdge } from './model/edges.js';
import { accessOf, type AccessGuard, type AccessReason, type AccessUnread } from './access.js';

/** The word every text says beside such a check. */
export const PROBABLE = 'probable';

/** What is said of one whose reader wrote no reason. */
export const NO_REASON = 'it was not recognised as a check that turns away every caller without a credential';

/**
 * Whether a check is drawn as probable by the reading of the route's own
 * service. One another service runs in front of it (`meta.through`) is declared
 * there, and what is not certain of it is which requests it is for.
 */
export const isProbableGuard = (edge: Pick<GraphEdge, 'type' | 'confidence' | 'meta'>): boolean =>
  edge.type === 'guarded_by' && edge.confidence === 'heuristic' && typeof edge.meta?.['through'] !== 'string';

/** A check's name in a list of them: `requireUser`, or `requireUser (probable)`. */
export const guardNamed = (label: string, probable: boolean): string => (probable ? `${label} (${PROBABLE})` : label);

/** `app/deps:12`, or the file alone. */
const placeSaid = ({ file, line }: { file?: string; line?: number }): string | undefined =>
  file === undefined ? undefined : line === undefined ? file : `${file}:${line}`;

/** One reason, with where it is: `it returns before it refuses (app/deps:12)`. */
export const reasonSaid = (reason: AccessReason): string => {
  const place = placeSaid(reason);
  return place === undefined ? reason.why : `${reason.why} (${place})`;
};

/** Something in front of a route that was not read, with where it is and why. */
export const unreadSaid = (unread: AccessUnread): string => {
  const place = placeSaid(unread);
  return `${unread.what}${place === undefined ? '' : ` at ${place}`}: ${unread.why}`;
};

/** Why a check is only probable, a sentence for each reason; undefined for one that is certain. */
export const doubtsOf = (guard: Pick<AccessGuard, 'confidence' | 'unsure'>): string[] | undefined => {
  if (guard.confidence !== 'heuristic') return undefined;
  const said = (guard.unsure ?? []).map(reasonSaid);
  return said.length === 0 ? [NO_REASON] : said;
};

/** A probable check of one service, and the ways in it is in front of. */
export interface ProbableGuard {
  id: string;
  name: string;
  why: string[];
  entries: string[];
}

/** Something in front of ways in that was not read. */
export interface UnreadFront extends AccessUnread {
  entries: string[];
}

/** What is not certain about the front of a service's ways in. */
export interface GuardDoubts {
  service: string;
  probable: ProbableGuard[];
  unread: UnreadFront[];
}

interface Asked {
  readonly entries: Iterable<{ id: string; repo: string; meta?: Record<string, unknown> }>;
  readonly guardsOf: (entry: string) => readonly GraphEdge[];
  readonly labelOf: (id: string) => string | undefined;
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every probable check and every unread front of a graph, by service: each
 * said once with the ways in it is about, since one function stands in front of
 * many. Empty where every check is certain and nothing says it was not read.
 */
export const guardDoubts = ({ entries, guardsOf, labelOf }: Asked): GuardDoubts[] => {
  const services = new Map<string, { probable: Map<string, ProbableGuard>; unread: Map<string, UnreadFront> }>();
  const of = (service: string): { probable: Map<string, ProbableGuard>; unread: Map<string, UnreadFront> } => {
    const known = services.get(service) ?? { probable: new Map(), unread: new Map() };
    services.set(service, known);
    return known;
  };
  for (const { id, repo, meta } of [...entries].sort((a, b) => byText(a.id, b.id))) {
    const access = accessOf({ ...(meta === undefined ? {} : { meta }) });
    for (const edge of guardsOf(id).filter(isProbableGuard)) {
      const written = access?.guards.find((guard) => guard.id === edge.to);
      const why = doubtsOf({ confidence: 'heuristic', ...(written?.unsure === undefined ? {} : { unsure: written.unsure }) }) ?? [];
      const { probable } = of(repo);
      const found = probable.get(edge.to) ?? { id: edge.to, name: labelOf(edge.to) ?? edge.to, why: [], entries: [] };
      probable.set(edge.to, found);
      found.why = [...new Set([...found.why, ...why])];
      if (!found.entries.includes(id)) found.entries.push(id);
    }
    for (const each of access?.unread ?? []) {
      const { unread } = of(repo);
      const key = unreadSaid(each);
      const found = unread.get(key) ?? { ...each, entries: [] };
      unread.set(key, found);
      if (!found.entries.includes(id)) found.entries.push(id);
    }
  }
  return [...services]
    .sort(([a], [b]) => byText(a, b))
    .map(([service, { probable, unread }]) => ({
      service,
      probable: [...probable.values()].sort((a, b) => byText(a.id, b.id)),
      unread: [...unread].sort(([a], [b]) => byText(a, b)).map(([, each]) => each),
    }));
};
