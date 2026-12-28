/**
 * What an earlier version left in the output directory and a build does not
 * write again: the last `doctor.json` or `diff.json`, the graphs of commits
 * compared before, and those of services this build was not asked for (R249).
 * They quote code and name addresses with the secrets in them, and are cleaned
 * as everything written now is.
 *
 * The output directory may be the project's own (`"output": "."`), so only a
 * file flowatlas wrote is touched: one of the names in `output-files.ts` or a
 * graph in `cache/<commit>/` or `services/<name>/`, that says its format as flowatlas does and is
 * written the way flowatlas writes. No link is followed, neither a file nor a
 * folder. Nothing here fails a build; what could not be cleaned is said.
 *
 * Which files were looked at, and as they were then, is kept in a file of its
 * own and written last. So nothing depends on the build's cache, a run that
 * was stopped is made up by the next, and a file an older version writes
 * again is looked at again.
 */
import { accessSync, chmodSync, constants, lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { serviceDirectoryName, SERVICES_DIRECTORY, writtenWithoutCredentials } from '@flowatlas/core';
import { CACHED_GRAPH, CACHED_META, CACHE_DIR } from '../git/graph-cache.js';
import { BUILD_STAMP } from '../version.js';
import { temporaryFor } from './cache.js';
import { SERVICE_GRAPHS, versionFieldOf } from './output-files.js';

/** What was looked at already. */
export const LEFTOVERS_FILE = 'leftovers.json';
const LEFTOVERS_FORMAT_VERSION = 1;

interface Looked {
  leftoversFormatVersion: number;
  /** The build of the tool that looked: another one may know more secrets. */
  flowatlasVersion: string;
  /** Each file as it was, by its path in the output directory. */
  files: Record<string, string>;
}

/** A file that may hold a secret and was left as it is, with why. */
export interface NotCleaned {
  file: string;
  why: string;
}

type Fields = Record<string, unknown>;

const isVersion = (value: unknown): boolean => Number.isInteger(value) && (value as number) > 0;
const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === 'object' ? (value as Fields) : {});

const lstatOf = (path: string): Stats | undefined => {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
};

const namesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

/** Whether a path, every link on its way followed, is in the output directory. */
const isWithin = (root: string, path: string): boolean => {
  let rest: string;
  try {
    rest = relative(root, realpathSync(path));
  } catch {
    return false;
  }
  return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
};

/** A file to look at, and whether what it holds is flowatlas's. */
interface Candidate {
  readonly path: string;
  readonly isOurs: (value: Fields) => boolean;
}

const isGraph = (value: Fields): boolean => isVersion(value['schemaVersion']) && Array.isArray(value['nodes']) && Array.isArray(value['edges']);

const reportsIn =(root: string): Candidate[] =>
  namesIn(root).flatMap((name) => {
    const field = versionFieldOf(name);
    return field === undefined ? [] : [{ path: join(root, name), isOurs: (value: Fields) => isVersion(value[field]) }];
  });

/** The graphs of commits another build of the tool read, each beside what says so. One this build read is clean. */
const cachedGraphsIn = (root: string): Candidate[] => {
  const cache = join(root, CACHE_DIR);
  if (lstatOf(cache)?.isDirectory() !== true) return [];
  return namesIn(cache).flatMap((sha) => {
    const dir = join(cache, sha);
    const metaPath = join(dir, CACHED_META);
    if (lstatOf(dir)?.isDirectory() !== true || lstatOf(metaPath)?.isFile() !== true) return [];
    try {
      const meta = fieldsOf(JSON.parse(readFileSync(metaPath, 'utf8')));
      if (meta['sha'] !== sha || typeof meta['service'] !== 'string' || typeof meta['flowatlasVersion'] !== 'string' || meta['flowatlasVersion'] === BUILD_STAMP) return [];
    } catch {
      return [];
    }
    return [{ path: join(dir, CACHED_GRAPH), isOurs: isGraph }];
  });
};

/** The graphs of services a build did not read again, `build --service` of another one: each in the folder of the service it says it is of. */
const serviceGraphsIn = (root: string): Candidate[] => {
  const services = join(root, SERVICES_DIRECTORY);
  if (lstatOf(services)?.isDirectory() !== true) return [];
  return namesIn(services).flatMap((name) => {
    const dir = join(services, name);
    if (lstatOf(dir)?.isDirectory() !== true) return [];
    const isOurs = (value: Fields): boolean => isGraph(value) && typeof value['repo'] === 'string' && serviceDirectoryName(value['repo']) === name;
    return SERVICE_GRAPHS.map((file) => ({ path: join(dir, file), isOurs }));
  });
};

/** Whether a text is what flowatlas writes for a value: then writing the value again changes nothing else in it, no number and no order. */
const isAsWritten = (text: string, value: unknown): boolean => text === `${JSON.stringify(value, null, 2)}\n`;

const isWritable = (path: string): boolean => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** Writes a file anew beside itself and puts it in its place, as readable to others as it was. */
const replace = (path: string, text: string, mode: number): void => {
  const temporary = temporaryFor(path);
  try {
    writeFileSync(temporary, text, { encoding: 'utf8', mode, flag: 'wx' });
    chmodSync(temporary, mode);
    renameSync(temporary, path);
  } catch (cause) {
    rmSync(temporary, { force: true });
    throw cause;
  }
};

/** Cleans one file; why it was left where it may hold a secret, or nothing. */
const clean = ({ path, isOurs }: Candidate, mode: number): string | undefined => {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return 'it cannot be read';
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return 'it is not JSON';
  }
  if (!isOurs(fieldsOf(value))) return undefined;
  const cleaned = writtenWithoutCredentials(value);
  if (cleaned === value) return undefined;
  if (!isAsWritten(text, value)) return 'it was changed since flowatlas wrote it';
  if (!isWritable(path)) return 'it cannot be written';
  try {
    replace(path, `${JSON.stringify(cleaned, null, 2)}\n`, mode);
    return undefined;
  } catch {
    return 'it cannot be written';
  }
};

const stampOf = (stat: Stats): string => `${stat.size} ${stat.mtimeMs}`;

/** What was looked at before, by this build of the tool. */
const lookedAt = (path: string): Record<string, string> => {
  try {
    const read = JSON.parse(readFileSync(path, 'utf8')) as Looked;
    return read.leftoversFormatVersion === LEFTOVERS_FORMAT_VERSION && read.flowatlasVersion === BUILD_STAMP ? (fieldsOf(read.files) as Record<string, string>) : {};
  } catch {
    return {};
  }
};

/** Writes what was looked at, over nothing but an earlier one of its own. */
const saveLooked = (path: string, files: Record<string, string>): void => {
  const stat = lstatOf(path);
  try {
    if (stat !== undefined && (!stat.isFile() || !isVersion(fieldsOf(JSON.parse(readFileSync(path, 'utf8')))['leftoversFormatVersion']))) return;
    const looked: Looked = { leftoversFormatVersion: LEFTOVERS_FORMAT_VERSION, flowatlasVersion: BUILD_STAMP, files };
    replace(path, `${JSON.stringify(looked, null, 2)}\n`, stat === undefined ? 0o644 : stat.mode & 0o777);
  } catch {
    // Not kept: the next build looks again.
  }
};

/**
 * Cleans what is left, but for the files in `written`, which this build wrote
 * itself. To be called before a build hashes the graphs it reused: the cache
 * then holds a cleaned one as it is, and nothing looks changed for it.
 */
export const cleanLeftovers = (outputDir: string, written: readonly string[] = []): NotCleaned[] => {
  let root: string;
  try {
    root = realpathSync(outputDir);
  } catch {
    return [];
  }
  const record = join(root, LEFTOVERS_FILE);
  const before = lookedAt(record);
  const now: Record<string, string> = {};
  const left: NotCleaned[] = [];
  const own = new Set(written.map((path) => join(root, relative(outputDir, path))));
  for (const candidate of [...reportsIn(root), ...cachedGraphsIn(root), ...serviceGraphsIn(root)]) {
    if (own.has(candidate.path)) continue;
    const stat = lstatOf(candidate.path);
    if (stat?.isFile() !== true || !isWithin(root, candidate.path)) continue;
    const file = relative(root, candidate.path).split(sep).join('/');
    if (before[file] !== stampOf(stat)) {
      const why = clean(candidate, stat.mode & 0o777);
      if (why !== undefined) {
        left.push({ file, why });
        continue;
      }
    }
    const after = lstatOf(candidate.path);
    if (after !== undefined) now[file] = stampOf(after);
  }
  const isSame = Object.keys(now).length === Object.keys(before).length && Object.entries(now).every(([file, stamp]) => before[file] === stamp);
  if (!isSame) saveLooked(record, now);
  return left;
};

/** The line a build says for what it could not clean, on every build until it is gone. */
export const notCleanedLine = (left: readonly NotCleaned[] | undefined): string | undefined =>
  left === undefined || left.length === 0
    ? undefined
    : `left as ${left.length === 1 ? 'it is' : 'they are'} in the output directory, and may hold a password or a token an earlier version kept: ` +
      `${left.map(({ file, why }) => `${file} (${why})`).join(', ')}; delete ${left.length === 1 ? 'it if it is' : 'those that are'} flowatlas's`;
