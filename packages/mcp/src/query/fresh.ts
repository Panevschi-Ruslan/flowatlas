import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { PULLED_DIR } from './db.js';
import {
  behindLine,
  bringingAll,
  checkoutLine,
  checkoutsBehind,
  checkoutsMoved,
  citedFiles,
  freshnessPathFor,
  readFreshness,
  staleOf,
  unreadByService,
  unreadIn,
  unreadLine,
  type Freshness,
  type Stale,
  type Unread,
  type UnreadService,
} from '@flowatlas/core';

/** What the server knows of one database's freshness file, read again when the file changes. */
interface Read {
  mtimeMs: number;
  freshness: Freshness | undefined;
}

const reads = new Map<string, Read>();

/**
 * The freshness a build wrote beside the database at `dbPath`, read again only
 * when its timestamp moves: every answer asks, and a rebuild writes a new one.
 */
export const freshnessBeside = (dbPath: string): Freshness | undefined => {
  const path = freshnessPathFor(dbPath);
  let mtimeMs: number;
  try {
    mtimeMs = statSync(path).mtimeMs;
  } catch {
    reads.delete(path);
    return undefined;
  }
  const known = reads.get(path);
  if (known !== undefined && known.mtimeMs === mtimeMs) return known.freshness;
  const freshness = readFreshness(dbPath);
  reads.set(path, { mtimeMs, freshness });
  return freshness;
};

/** `stale` as an answer says it: which of its files changed since the build, and what to do. */
export type StaleRef = Stale & { fix: string; rebuilding?: true };

/**
 * Whether the files an answer cites changed since the graph was built (P230):
 * `stale` beside the answer when any did, and nothing when none did, so a
 * fresh answer does not grow (D2).
 */
export const staleFor = (dbPath: string, answer: object): StaleRef | undefined => {
  const stale = staleOf(freshnessBeside(dbPath), citedFiles(answer));
  return stale === undefined ? undefined : { ...stale, fix: 'run flowatlas build' };
};

/** `unread` as an answer says it: source files added since the build that the graph never read, and what to do. */
export type UnreadRef = Omit<Unread, 'bring' | 'unnamed'> & { fix: string; rebuilding?: true };

/** What a tool was asked, as far as which services its answer draws on: kept for the call by the tool listing. */
export interface Asked {
  tool?: string;
  service?: string;
  callersIn?: string;
}

const asking = new AsyncLocalStorage<Asked>();

/** Runs one tool call with what it was asked at hand, for `unread` to know which services it draws on (P413). */
export const askedAs = <T>(asked: Asked, run: () => T): T => asking.run(asked, run);

/**
 * The tools whose answer is about what reaches a thing, or what nothing does
 * (P413 D3): a caller added in any service is the one they would have named,
 * so every service is looked at unless `callersIn` keeps one.
 */
const REACH_TOOLS: ReadonlySet<string> = new Set(['who_calls', 'impact', 'dead', 'findings', 'who_emits', 'who_consumes', 'cant_follow']);

/** The tools that say unread files in a line of their own (`start_here.added`), not as `unread`. */
const SAYS_UNREAD_ITSELF: ReadonlySet<string> = new Set(['start_here']);

/** How long one look for unread files stands (P413): a burst of calls stats the directories once. */
export const UNREAD_RECHECK_MS = 2000;

const unreadLooks = new Map<string, { at: number; freshness: Freshness | undefined; found: UnreadService[] }>();

/**
 * The services holding source files added since the build, beside the
 * database at `dbPath`, looked for at most once every `UNREAD_RECHECK_MS`
 * and again at once when a build writes new freshness. None for the team's
 * pulled graph (P236): nothing here says what its checkouts hold.
 */
export const unreadBeside = (dbPath: string, now = Date.now()): UnreadService[] => {
  if (basename(dirname(dbPath)) === PULLED_DIR) return [];
  const freshness = freshnessBeside(dbPath);
  const known = unreadLooks.get(dbPath);
  if (known !== undefined && known.freshness === freshness && now - known.at < UNREAD_RECHECK_MS) return known.found;
  const found = unreadByService(freshness);
  unreadLooks.set(dbPath, { at: now, freshness, found });
  return found;
};

/**
 * The first file of each service that was written, added or taken away after
 * `since`, of the services in `names` (R236): what a comparison made then has
 * not seen. A file that went is dated by the folder it was in. None for a
 * service the build here did not read, since nothing says what its files are.
 */
export const movedAfter = (dbPath: string, since: number, names: readonly string[]): Array<{ service: string; file: string }> => {
  const freshness = freshnessBeside(dbPath);
  if (freshness === undefined || basename(dirname(dbPath)) === PULLED_DIR) return [];
  // Looked for now, not as `unreadBeside` last found it: an edit of a second ago counts.
  const added = new Map(unreadByService(freshness).map(({ service, files }) => [service, files]));
  const timeOf = (path: string): number | undefined => {
    try {
      return statSync(path).mtimeMs;
    } catch {
      return undefined;
    }
  };
  const nearest = (path: string): number => {
    for (let at = dirname(path); at !== dirname(at); at = dirname(at)) {
      const time = timeOf(at);
      if (time !== undefined) return time;
    }
    return 0;
  };
  return names.flatMap((service) => {
    const known = freshness.services[service];
    if (known === undefined || timeOf(known.dir) === undefined) return [];
    const file = [...Object.keys(known.files), ...(added.get(service) ?? [])].find((each) => {
      const path = resolve(known.dir, each);
      return (timeOf(path) ?? nearest(path)) > since;
    });
    return file === undefined ? [] : [{ service, file }];
  });
};

/**
 * The services an answer draws on (P413 §4): those of the files it cites and
 * those it was asked about; every one (undefined) for a question about what
 * reaches a thing, or an answer that cites and names nothing, as a "not found"
 * or an empty list does.
 */
const servicesDrawnOn = (answer: object, asked: Asked): ReadonlySet<string> | undefined => {
  if (asked.tool !== undefined && REACH_TOOLS.has(asked.tool) && asked.callersIn === undefined) return undefined;
  const services = new Set(citedFiles(answer).map((cited) => cited.service));
  if (asked.service !== undefined) services.add(asked.service);
  if (asked.callersIn !== undefined) services.add(asked.callersIn);
  return services.size === 0 ? undefined : services;
};

/**
 * Whether a service the answer draws on holds a source file added since the
 * build (P413): `unread` beside the answer when one does, and nothing
 * otherwise, so a current answer does not grow (P230 D2).
 */
export const unreadFor = (dbPath: string, answer: object, asked: Asked = asking.getStore() ?? {}): UnreadRef | undefined => {
  const found = unreadBeside(dbPath);
  if (found.length === 0) return undefined;
  const unread = unreadIn(freshnessBeside(dbPath), found, servicesDrawnOn(answer, asked));
  if (unread === undefined) return undefined;
  const { bring, unnamed, ...said } = unread;
  return { ...said, fix: bringingAll(unread) ?? 'run flowatlas build' };
};

/**
 * The answer with `stale` beside it when its files moved, `unread` when a
 * service it draws on gained a source file since the build, and `rebuilding`
 * on each when that started a background build (`mcp.rebuild: on-change`);
 * the answer itself otherwise. An error says `unread` too, since "not found"
 * is an answer about absence, and never `stale`, citing nothing.
 */
export const withStale = (handle: { path: string; onStale?: (() => boolean) | undefined }, answer: object, asked: Asked = asking.getStore() ?? {}): object => {
  const failed = typeof (answer as { error?: unknown }).error === 'string';
  const stale = failed ? undefined : staleFor(handle.path, answer);
  const itself = (asked.tool !== undefined && SAYS_UNREAD_ITSELF.has(asked.tool)) || 'unread' in answer;
  const unread = itself ? undefined : unreadFor(handle.path, answer, asked);
  if (stale === undefined && unread === undefined) return answer;
  // A build does not bring a submodule that is not checked out, so one missing starts none.
  const rebuilding = (stale !== undefined || (unread?.files ?? 0) > 0) && handle.onStale?.() === true;
  const marked = <T extends object>(said: T): T | (T & { rebuilding: true }) => (rebuilding ? { ...said, rebuilding: true as const } : said);
  return {
    ...answer,
    ...(stale === undefined ? {} : { stale: marked(stale) }),
    ...(unread === undefined ? {} : { unread: marked(unread) }),
  };
};

/** One line per service whose checkout moved since the build: another commit, or another branch. */
export const checkoutLines = (dbPath: string): string[] => checkoutsMoved(freshnessBeside(dbPath)).map(checkoutLine);

/** One line per service holding source files added since the build that the graph never read (P413). */
export const unreadLines = (dbPath: string): string[] => unreadBeside(dbPath).map(unreadLine);

/**
 * One line per checkout behind its upstream branch as of the last fetch
 * (P414), naming the services in it, those of `service` alone when one is
 * given. Never a fetch: git counts from the remote-tracking ref it holds. None
 * for the team's pulled graph, which names its own commit (P236).
 */
export const behindLines = (dbPath: string, service?: string): string[] => {
  if (basename(dirname(dbPath)) === PULLED_DIR) return [];
  return checkoutsBehind(freshnessBeside(dbPath))
    .filter((item) => service === undefined || item.services.includes(service))
    .map((item) => behindLine(item));
};

/**
 * When the graph asked is the team's (P236), where it came from and when it
 * was built, in one line: an answer from CI's main is never passed off as one
 * from this checkout. Undefined for a graph built here.
 */
export const pulledLine = (dbPath: string): string | undefined => {
  if (basename(dirname(dbPath)) !== PULLED_DIR) return undefined;
  try {
    const source = JSON.parse(readFileSync(join(dirname(dbPath), 'source.json'), 'utf8')) as {
      source: string;
      pulledAt: string;
      manifest?: { builtAt?: string; flowatlasVersion?: string };
    };
    return `the team's graph, pulled from ${source.source} ${source.pulledAt.slice(0, 16).replace('T', ' ')}, built ${source.manifest?.builtAt?.slice(0, 16).replace('T', ' ') ?? 'at an unknown time'}`;
  } catch {
    return "the team's graph (flowatlas pull)";
  }
};
