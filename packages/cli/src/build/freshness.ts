import { execFileSync } from 'node:child_process';
import { writeFileSync, renameSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { FRESHNESS_FILE, FRESHNESS_FORMAT_VERSION, headOf, inSubmoduleBelow, submodulesApartBelow, type Freshness, type FreshnessService } from '@flowatlas/core';
import { VERSION } from '../version.js';
import type { BuildCache, RepoCache } from './cache.js';
import { isInstalled } from './dependencies.js';
import type { RepoSurvey } from './incremental.js';

/**
 * Whether a tracked file under `dir` differs from HEAD, asked of git once per
 * directory. A submodule the service is read without, moved or edited, is not
 * such a file (R233). Not a checkout, no git, or too slow to say: not dirty,
 * since nothing here can say it is.
 */
const isDirty = (dir: string): boolean => {
  try {
    const apart = submodulesApartBelow(dir).map((each) => `:(exclude,literal)${relative(dir, each).split(sep).join('/')}`);
    const out = execFileSync('git', ['status', '--porcelain', '--untracked-files=no', '--', '.', ...apart], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    });
    return out.trim() !== '';
  } catch {
    return false;
  }
};

/** The version that read a service where it is not this one (R242); the cache names a build of it, with its time. */
const readByOf = ({ readBy }: RepoCache): { readBy?: string | null } => {
  const version = readBy?.replace(/\+\d+$/, '') ?? readBy;
  return version === undefined || version === VERSION ? {} : { readBy: version };
};

/**
 * Writes `freshness.json` beside the database (P230): each service's checkout
 * and every file it was read from, as the cache recorded them, so an answer
 * can say which of the files it cites changed since; and, from the survey,
 * the directories those files are in with how they were chosen (P413), so
 * an answer can say a file was added since. Written whole and moved
 * into place, so a reader never sees half of one. `pulled` is what was taken
 * from the team's graph in place of a reading, and `inputs` hashes of
 * what was linked beside the services' graphs (R236).
 */
export const writeFreshness = (
  outputDir: string,
  builtAt: string,
  cache: BuildCache,
  dirOf: (service: string) => string,
  surveyOf: (service: string) => Pick<RepoSurvey, 'dirs' | 'select' | 'absent'> | undefined = () => undefined,
  pulled: NonNullable<Freshness['pulled']> = {},
  inputs?: NonNullable<Freshness['inputs']>,
): void => {
  const asked = new Map<string, { commit: string | null; branch: string | null; dirty: boolean }>();
  const services: Record<string, FreshnessService> = {};
  for (const [name, repo] of Object.entries(cache.repos).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const dir = dirOf(name);
    let checkout = asked.get(dir);
    if (checkout === undefined) {
      const head = headOf(dir);
      checkout = { ...head, dirty: head.commit !== null && isDirty(dir) };
      asked.set(dir, checkout);
    }
    // Where its files are and how they were chosen (P413), so an answer can say a file was added since.
    const survey = surveyOf(name);
    const inSubmodule = inSubmoduleBelow(dir);
    services[name] = {
      dir,
      ...checkout,
      // With the files an import reached in a submodule below it (R233), outside it (R235) or in no listing of it (R261), which an answer may cite as well.
      files: Object.fromEntries(
        [...Object.entries(repo.packages ?? {}).filter(([file]) => !isInstalled(file) || inSubmodule(resolve(dir, file))), ...Object.entries(repo.files)].map(([file, stamp]) => [
          file,
          [stamp.size, stamp.mtimeMs, stamp.hash],
        ]),
      ),
      ...(survey?.dirs === undefined ? {} : { dirs: survey.dirs }),
      ...(survey?.select === undefined ? {} : { select: survey.select }),
      ...(survey?.absent === undefined ? {} : { absent: survey.absent }),
      ...readByOf(repo),
      ...(repo.readUnder === undefined ? {} : { readUnder: repo.readUnder }),
    };
  }
  const freshness: Freshness = { freshnessFormatVersion: FRESHNESS_FORMAT_VERSION, builtAt, services, ...(Object.keys(pulled).length === 0 ? {} : { pulled }), ...(inputs === undefined ? {} : { inputs }) };
  const path = join(outputDir, FRESHNESS_FILE);
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(freshness)}\n`, 'utf8');
  renameSync(temporary, path);
};
