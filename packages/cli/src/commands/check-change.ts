/**
 * `flowatlas check-change [--base <ref>]` - what the working tree breaks
 * across repositories, before it is committed (P387).
 *
 * `flowatlas diff` builds two revisions in detached checkouts and writes a
 * document; `what_changed` reads that document, so a session had to run the
 * diff first or not know. This compares the working tree with the graph
 * already built: only the services whose files changed since the build are
 * read again, every other one is the built graph's on both sides, and the
 * answer is `diff`'s - calls and channel ends that lost what they joined, new
 * contract errors, new findings and gaps, the ways in the changed code
 * reaches - with the verdict `what_changed` gives and what could not be
 * checked. With `--base` the other side is that ref, read for the same
 * services, in place of the built graph.
 *
 * The graph server's `check_change` runs this in a process of its own and
 * stops it at a bound, since a build blocks whatever runs it.
 */
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isWithinDir, loadConfig, readFreshness, submodulesOf, submodulesSetApartBelow, uninitialisedIn, type Freshness, type LoadedConfig, type ProjectGraph, type RepoGraph, type ServiceConfig } from '@flowatlas/core';
import { openGraphDb, type DiffSource, type DiffWarning, type LinkReport } from '@flowatlas/linker';
import { CHECK_CHANGE_SECONDS, checkChangeAnswer, type ChangeCheck, type ChangeChecker, type ChangeCheckInput } from '@flowatlas/mcp';
import { Option, type Command } from 'commander';
import { cannotRun } from '../exit.js';
import { endRun, temporaryDir } from '../made-by-run.js';
import { buildAtRef, textAtRef, walkedLibraries, type BuildAtRefResult } from '../git/build-at-ref.js';
import { changedSince, comparedProject, enclosingOf, type ComparedProject } from '../git/folder-at-ref.js';
import { packagesNotRead, packagesNotReadSince } from '../git/local-packages.js';
import { libraryNotCheckedOut } from '../git/libraries-at-ref.js';
import { commitAtRef, extentOf, forgetRepository } from '../git/superproject.js';
import { real } from '../git/worktree.js';
import { ownBin } from '../own-path.js';
import { processIo, type QueryIo } from '../query/answer.js';
import { documentFileOf, isDeclared } from '../build/declared.js';
import { PULLED_DIR, pulledServiceGraphPath } from '../team/bundle.js';
import { isCheckedOut, isElsewhere, pulledCopyPath, pulledRecordOf, pulledWarning, readPulledGraph, type PulledRecord } from '../team/stand-in.js';
import { serviceGraphPath, sinceBuild, type SinceBuild } from './build.js';
import { compareBuilt, DEFAULT_MAX_FLOWS } from './diff.js';
import { sequenceDetailOf } from './flow.js';

export interface CheckChangeOptions {
  config?: string;
  base?: string;
  service?: string[];
  format?: string;
  /** Seconds before the run gives up; the server's bound is its own. */
  timeout?: string;
  /** The comparison itself as JSON (`ChangeCheck`), for the graph server. */
  raw?: boolean;
  maxNodes?: string;
}

/** How the base side is named in the answer when it is the graph already built. */
export const BUILT_SIDE = 'built graph';

/**
 * The pulled graph the build linked for a service, and what is known of it:
 * the copy it kept. A build from before R236 kept none and said nothing, so
 * the pulled graph is taken, if none was pulled since; one that was may differ
 * from what is in the built graph, and the comparison would show that as a
 * change made here.
 */
const pulledInto = (loaded: LoadedConfig, service: ServiceConfig, freshness: Freshness | undefined, isLinked: boolean): { path: string; record: PulledRecord } | undefined => {
  const { name } = service;
  const said = freshness?.pulled?.[name];
  const kept = pulledCopyPath(loaded.outputDir, name);
  if (said !== undefined && existsSync(kept)) return { path: kept, record: said };
  if (freshness === undefined || isDeclared(service) || freshness.services[name] !== undefined || !isLinked) return undefined;
  const record = pulledRecordOf(loaded.outputDir, name);
  if (said === undefined && record !== undefined && record.pulledAt <= freshness.builtAt) return { path: pulledServiceGraphPath(loaded.outputDir, name), record };
  // Checked out since: it is read, and compared with what the build has of it.
  if (isCheckedOut(loaded, service)) return undefined;
  throw cannotRun(`${name} was taken from the team's graph, and that graph is no longer here: run flowatlas build --on-pulled first`);
};

/**
 * The built graph as one side of a comparison: the project graph, the link
 * report and each service's own graph as the last build wrote them, and a
 * copy of its database, so the comparison never holds the file a server or a
 * build is using. A service the build took from the team's pulled graph (P236)
 * is that graph, as the build kept it, and `pulled` says so (R236): left out,
 * the other side would be linked without it.
 */
export const builtSide = (loaded: LoadedConfig, workDir: string): BuildAtRefResult & { pulled: Record<string, PulledRecord> } => {
  const dir = loaded.outputDir;
  const graphPath = join(dir, 'project-graph.json');
  if (!existsSync(graphPath) || !existsSync(join(dir, 'graph.db'))) {
    const onPulled = existsSync(join(dir, PULLED_DIR, 'graph.db'));
    throw cannotRun(`no graph is built in ${dir}: run flowatlas build${onPulled ? ' --on-pulled' : ''} first`, onPulled ? ['Or compare with the team\'s graph alone: flowatlas diff --pulled.'] : []);
  }
  const graph = JSON.parse(readFileSync(graphPath, 'utf8')) as ProjectGraph;
  const report = JSON.parse(readFileSync(join(dir, 'link-report.json'), 'utf8')) as LinkReport;
  const freshness = readFreshness(join(dir, 'graph.db'));
  const repoGraphs: Record<string, RepoGraph> = {};
  const sources: Record<string, DiffSource> = {};
  const pulled: Record<string, PulledRecord> = {};
  const linked = new Set(graph.nodes.map((node) => node.repo));
  const starts = Object.fromEntries(Object.entries(freshness?.services ?? {}).map(([name, known]) => [name, known.select?.starts ?? {}]));
  for (const service of loaded.config.services) {
    const taken = pulledInto(loaded, service, freshness, linked.has(service.name));
    if (taken !== undefined) pulled[service.name] = taken.record;
    // One the build read no file of has no graph of its own, whatever is written there: a directory that was not on disk
    // is built as an empty service, and an earlier build may have left another graph.
    const readHere = freshness === undefined || isDeclared(service) || Object.keys(freshness.services[service.name]?.files ?? {}).length > 0;
    const path = taken?.path ?? (readHere ? serviceGraphPath(dir, service.name) : undefined);
    if (path !== undefined && existsSync(path)) {
      repoGraphs[service.name] = taken === undefined ? (JSON.parse(readFileSync(path, 'utf8')) as RepoGraph) : readPulledGraph(path, 'flowatlas pull, then flowatlas build --on-pulled,');
    }
    sources[service.name] = { sha: taken?.record.commit ?? freshness?.services[service.name]?.commit ?? null, ref: BUILT_SIDE, cached: true, nodeModules: 'present' };
  }
  const dbPath = join(workDir, 'built.db');
  const db = openGraphDb(join(dir, 'graph.db'), { readonly: true });
  try {
    db.copyTo(dbPath);
  } finally {
    db.close();
  }
  return { graph, report, repoGraphs, dbPath, sources, warnings: [], uncompared: [], starts, worktrees: [], ms: 0, pulled };
};

const git = (dir: string, args: readonly string[]): string | undefined => {
  try {
    return execFileSync('git', [...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 });
  } catch {
    return undefined;
  }
};

/**
 * The files git lists as new under a service's directory, relative to it, and
 * the ones in the submodules that are part of it, which git lists only when
 * asked in each (R233).
 */
const newFiles = (dir: string): string[] => {
  const apart = submodulesSetApartBelow(dir);
  const parts = submodulesOf(dir).filter((submodule) => submodule.checkedOut && !apart.some((each) => isWithinDir(submodule.dir, each)));
  return [{ dir, path: '' }, ...parts.map((submodule) => ({ dir: submodule.dir, path: `${submodule.path}/` }))].flatMap((at) =>
    (git(at.dir, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.']) ?? '')
      .split('\0')
      .filter((file) => file !== '')
      .map((file) => `${at.path}${file}`),
  );
};

/**
 * The services a build would read again now, by its own plan (R236): a file
 * it read that changed or went, one it would read that is new - untracked,
 * staged, committed since or ignored by git - an install, a setting of how it
 * is read. A document a service is read from counts as its file.
 */
export const changedSinceBuild = (loaded: LoadedConfig, since: SinceBuild = sinceBuild(loaded)): { changed: string[]; unchecked: string[] } => ({
  changed: loaded.config.services.flatMap((service) => {
    if (isDeclared(service)) return since.documentsMoved.has(service.name) ? [service.name] : [];
    const dir = loaded.repoDir(service);
    // Not on disk: whether the built graph stands for it is asked of that graph. A submodule with no checkout is
    // read, and the reading says it is not there (R233).
    return existsSync(dir) && (uninitialisedIn(dir) !== undefined || since.moved.has(service.name)) ? [service.name] : [];
  }),
  unchecked: [],
});

/**
 * The services that differ from `base`: tracked changes against it, or a file
 * git lists as new, or files it reads outside its own directory, which that
 * does not show. A submodule is compared with the commit the superproject records at `base`
 * (R233), so one checked out elsewhere with a clean tree has changed; one with
 * no commit to compare is read, and the reading says why.
 */
const changedSinceRef = (loaded: LoadedConfig, base: string, since: SinceBuild): { changed: string[]; unchecked: string[] } => {
  const extent = extentOf(loaded);
  const changed: string[] = [];
  const unchecked: string[] = [];
  const places = loaded.config.services.flatMap((service) => (isDeclared(service) ? [] : (enclosingOf(loaded.repoDir(service)) ?? [])));
  const outside = new Map<string, boolean>();
  /** Whether something of a monorepo changed that is in no service's folder (R235): a local package, the workspace's manifest, a compose file. */
  const isSharedMoved = (top: string, sha: string): boolean => {
    const folders = places.flatMap((place) => (place.top === top ? [place.folder] : []));
    if (folders.every((folder) => folder === '')) return false;
    const known = outside.get(top) ?? changedSince(loaded, top, sha).some((file) => !/\.mdx?$/i.test(file) && !folders.some((folder) => folder !== '' && file.startsWith(`${folder}/`)));
    outside.set(top, known);
    return known;
  };
  for (const service of loaded.config.services) {
    if (isDeclared(service)) {
      const file = documentFileOf(service, loaded.rootDir);
      const then = textAtRef(file, base);
      if (then !== undefined && then !== readFileSync(file, 'utf8')) changed.push(service.name);
      continue;
    }
    const dir = loaded.repoDir(service);
    // Not on disk: whether the built graph stands for it is asked of that graph (R236).
    if (!existsSync(dir)) continue;
    if (uninitialisedIn(dir) !== undefined) {
      changed.push(service.name);
      continue;
    }
    const at = commitAtRef(dir, base, extent);
    if (at.kind !== 'commit' && at.kind !== 'own-ref' && at.kind !== 'no-such-ref') {
      changed.push(service.name);
      continue;
    }
    // `git diff` otherwise writes the index back once it has seen which files only had their time changed, and that
    // runs the repository's `post-index-change` hook. Counted by lines, such a file is none, as it would be then.
    const diff = at.kind === 'no-such-ref' ? undefined : git(dir, ['-c', 'diff.autoRefreshIndex=false', 'diff', '--numstat', at.sha, '--', '.']);
    if (diff === undefined) {
      changed.push(service.name);
      unchecked.push(`${service.name}: git could not compare it with ${base}, so it was read at the working tree and at ${base} as far as each goes`);
      continue;
    }
    // A package it reads beside its own directory is not in that diff, so such a service is read on both sides (R236).
    const isWider = since.files.get(service.name)?.some((file) => file.startsWith('../')) === true;
    const top = enclosingOf(dir)?.top;
    if (isWider || (top !== undefined && at.kind !== 'no-such-ref' && isSharedMoved(top, at.sha)) ||diff.trim() !== '' || newFiles(dir).length > 0) changed.push(service.name);
  }
  return { changed, unchecked };
};

/** Why the built graph is not what a build would write of the same files, by what its record says (R236). */
const OTHER_BUILD: Readonly<Partial<Record<NonNullable<SinceBuild['problem']>, readonly string[]>>> = {
  config: ['the configuration changed since the build, so the built graph is not what it reads now: run flowatlas build, then ask again'],
  extractor: ['the graph was built by another version of flowatlas, which may read the same code differently: run flowatlas build, then ask again'],
  schema: ['the graph was built by another version of flowatlas, which may read the same code differently: run flowatlas build, then ask again'],
};

/**
 * The comparison: the services that changed read from the working tree, the
 * other side the built graph (or `base` for the same services), compared as
 * `diff` compares two sides.
 */
export const checkWorkingTree = async (loaded: LoadedConfig, input: Omit<ChangeCheckInput, 'timeoutMs'> & { maxNodes?: number }): Promise<ChangeCheck> => {
  forgetRepository();
  const started = Date.now();
  const known = loaded.config.services.map((service) => service.name);
  const unknown = (input.services ?? []).filter((name) => !known.includes(name));
  if (unknown.length > 0) throw cannotRun(`no service named ${unknown.map((name) => JSON.stringify(name)).join(', ')}; the services are ${known.join(', ')}`);
  const { dir: workDir, remove } = temporaryDir('flowatlas-check-change-');
  try {
    const built = builtSide(loaded, workDir);
    const since = sinceBuild(loaded);
    const named = input.services !== undefined && input.services.length > 0 ? input.services : undefined;
    const seen = input.base === undefined ? changedSinceBuild(loaded, since) : changedSinceRef(loaded, input.base, since);
    // Asked about some of them: the others that changed are the same on both sides, so what they break is not in the answer.
    const beside = named === undefined ? [] : seen.changed.filter((name) => !named.includes(name));
    const found =
      named === undefined
        ? seen
        : {
            changed: [...named],
            unchecked: beside.map((name) => `${name} changed too and was not judged, since only ${named.join(', ')} was asked about: what it breaks is not in this answer. Ask again without naming services`),
          };
    // A library that is not here, or is at a path that is not read, may have moved with nothing here seeing it, so its
    // service is never said to be as it was (R233).
    if (named === undefined) {
      const dirs = loaded.config.services.map((service) => real(loaded.repoDir(service)));
      loaded.config.services.forEach((service, at) => {
        const { name } = service;
        const own = dirs[at] as string;
        if (!found.changed.includes(name) && libraryNotCheckedOut(own, dirs.filter((dir) => !isWithinDir(own, dir)), walkedLibraries(loaded, service)) !== undefined) found.changed.push(name);
      });
    }
    // A service that is not here is the built graph's on both sides, when it has one and no change took the service
    // away; any other is asked for like one that changed, and the reading says it is not there (R236).
    const pulled: DiffWarning[] = [];
    for (const service of loaded.config.services) {
      const { name } = service;
      // There, with a file of it, or a type nothing reads; an empty directory is no checkout.
      const isHere = existsSync(loaded.repoDir(service)) && (since.files.get(name)?.length ?? 1) > 0;
      if (isDeclared(service) || isHere || uninitialisedIn(loaded.repoDir(service)) !== undefined) continue;
      const refs = [input.base, readFreshness(join(loaded.outputDir, 'graph.db'))?.services[name]?.commit].flatMap((ref) => ref ?? []);
      const stands = built.repoGraphs[name] !== undefined && isElsewhere(loaded, service, refs);
      found.changed = [...found.changed.filter((each) => each !== name), ...(stands ? [] : [name])];
      const record = built.pulled[name];
      if (stands && record !== undefined) pulled.push(pulledWarning(service, record));
      else if (stands) found.unchecked.push(`${name}: ${service.repo} is not on disk, so it is the built graph's on both sides`);
    }
    const isIn = (names: readonly string[], isTaken = true) => <T>(rows: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(rows).filter(([name]) => names.includes(name) === isTaken));
    // Taken out of the configuration since the base (R235): on that side alone, so a call into one is seen to be lost.
    const compared: ComparedProject = input.base === undefined ? loaded : comparedProject(loaded, [input.base]);
    const dropped = [...(compared.dropped?.keys() ?? [])];
    if (named === undefined) found.changed.push(...dropped);
    else found.unchecked.push(...dropped.map((name) => `${name} was taken out of the configuration since ${input.base}, and only ${named.join(', ')} was asked about: what that breaks is not in this answer. Ask again without naming services`));
    // Nothing to compare: no service changed, and what a link reads beside them is as the build had it.
    const isSame = found.changed.length === 0 && (input.base !== undefined || !since.inputsMoved);
    // A service that is not one of the changed ones is the same on both sides, and that is as it is now, never as an
    // older build read it (R236): a call it gained since is one the change may break. Against the built graph alone
    // the ones that moved are the changed ones, and this is a service that graph does not have.
    const isOld = (name: string): boolean =>
      since.moved.has(name) || (since.problem !== undefined && since.files.has(name)) || built.repoGraphs[name] === undefined;
    const asNow = isSame
      ? []
      : loaded.config.services
          .filter((service) => !isDeclared(service) && !found.changed.includes(service.name) && (since.files.get(service.name)?.length ?? 0) > 0)
          .map((service) => service.name)
          .filter(input.base === undefined && named === undefined ? (name) => built.repoGraphs[name] === undefined : isOld);
    // Against the built graph, a service it does not have is not one that changed: everything in it would read as added.
    if (input.base === undefined && named === undefined && !isSame) {
      for (const name of found.changed.filter((each) => since.files.has(each) && built.repoGraphs[each] === undefined && (since.files.get(each) as string[]).length > 0)) asNow.push(name);
      found.changed = found.changed.filter((name) => !asNow.includes(name));
    }
    const documents = loaded.config.services.filter(isDeclared).map((service) => service.name);
    const read = [...found.changed, ...asNow];
    const others = isIn([...read, ...documents], false);
    const shared = { workDir, cacheDir: loaded.outputDir };
    const head = isSame
      ? built
      : await buildAtRef(compared, null, {
          ...shared,
          ...(input.base === undefined ? { standIn: built, starts: built.starts ?? {}, builds: Object.fromEntries([...since.reached].map(([name, { outside }]) => [name, outside.built ?? []])) } : { against: input.base }),
          side: 'head',
          services: [...read, ...documents],
          inherit: others(built.repoGraphs),
          inheritSources: others(built.sources),
        });
    // One the working tree could not be read whole for is one graph on both sides (R233).
    const both = isIn([...asNow, ...head.uncompared]);
    const inherit = { inherit: { ...others(built.repoGraphs), ...both(head.repoGraphs) }, inheritSources: { ...others(built.sources), ...both(head.sources) } };
    const base =
      isSame || (input.base === undefined && asNow.length === 0)
        ? built
        : input.base === undefined
          ? await buildAtRef(loaded, null, { ...shared, side: 'base', services: [], inherit: { ...built.repoGraphs, ...inherit.inherit }, inheritSources: { ...built.sources, ...inherit.inheritSources } })
          : await buildAtRef(compared, input.base, {
              ...shared,
              side: 'base',
              services: [...found.changed, ...documents].filter((name) => !head.uncompared.includes(name)),
              standIn: head,
              ...inherit,
            });
    // Against the built graph this is asked where no service is read again too: what it takes types from in a build is no
    // file of its reading.
    const packages = input.base === undefined ? packagesNotReadSince(loaded, since) : isSame ? [] : packagesNotRead(compared, base, head);
    // Against the built graph a build under another configuration is another reading, whatever the files say.
    const notNow = input.base === undefined && since.problem !== undefined ? (OTHER_BUILD[since.problem] ?? []) : [];
    const report = compareBuilt({
      loaded: compared,
      base,
      head,
      baseRef: input.base ?? BUILT_SIDE,
      headRef: null,
      limits: { maxEntries: 150, maxNodes: input.maxNodes ?? 100, maxFlows: DEFAULT_MAX_FLOWS },
      sequenceDetail: sequenceDetailOf(undefined),
      generatedAt: new Date().toISOString(),
      started,
      warnings: [...pulled, ...packages],
    });
    // The working tree is asked first, and a service it could not give is not asked of the base.
    const notRead = { head: head.uncompared, base: base.uncompared };
    return {
      report,
      read: found.changed,
      ...(asNow.length === 0 ? {} : { readAsNow: asNow }),
      unchecked: found.unchecked,
      ...(notNow.length === 0 ? {} : { notNow: [...notNow] }),
      notRead,
      ms: Date.now() - started,
    };
  } finally {
    remove();
  }
};

/**
 * The checker the graph server is handed (P387): this command, with
 * `--raw`, in a process of its own, killed at the bound. What it could not
 * finish is an error naming the bound and the services it was reading.
 */
export const changeCheckerFor = (configPath: () => string | undefined): ChangeChecker => async (input) => {
  const config = configPath();
  if (config === undefined) return { error: 'check_change needs the configuration, so it knows each repository; start the server with --config' };
  const args = [ownBin(import.meta.url), 'check-change', '--raw', '--config', config];
  if (input.base !== undefined) args.push('--base', input.base);
  for (const service of input.services ?? []) args.push('--service', service);
  return new Promise((done) => {
    execFile(process.execPath, args, { timeout: input.timeoutMs, maxBuffer: 256 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error !== null) {
        const killed = (error as { killed?: boolean }).killed === true;
        done(
          killed
            ? {
                error: `check_change stopped after ${Math.round(input.timeoutMs / 1000)}s, before the changed services were read and compared`,
                unchecked: ['everything: ask again with a larger timeoutSeconds, or name fewer services, or run flowatlas check-change'],
              }
            : { error: String(stderr).trim().split('\n').filter((line) => line !== '').slice(-3).join(' ') || error.message },
        );
        return;
      }
      try {
        done(JSON.parse(stdout) as ChangeCheck);
      } catch (cause) {
        done({ error: `check_change could not read the comparison: ${cause instanceof Error ? cause.message : String(cause)}` });
      }
    });
  });
};

const say = (check: ChangeCheck, maxNodes: number): string => {
  const answer = checkChangeAnswer(check, { maxNodes, detail: 1 }) as Record<string, unknown> & {
    verdict?: string;
    because?: string[];
    compared: string;
    read: string[];
    readAsNow?: string[];
    ms: number;
    vanishedTargets?: Array<{ caller: string; target: string; now: string }>;
    breaks: Array<{ message: string }>;
    newFindings?: Array<{ kind: string; id: string; message?: string }>;
    retest?: Array<{ id: string; label?: string }>;
    left?: string[];
  };
  const lines = [
    `${answer.verdict ?? 'unknown'}: ${answer.compared}`,
    ...(answer.because ?? []).map((reason) => `  - ${reason}`),
    `read again: ${answer.read.length === 0 ? 'nothing changed since the build' : answer.read.join(', ')} (${(answer.ms / 1000).toFixed(1)}s)`,
    ...(answer.readAsNow === undefined ? [] : [`read as they are now, the same on both sides: ${answer.readAsNow.join(', ')}`]),
  ];
  const list = <T>(title: string, rows: readonly T[] | undefined, line: (row: T) => string): void => {
    if (rows === undefined || rows.length === 0) return;
    lines.push(`${title} (${rows.length}):`, ...rows.map((row) => `  ${line(row)}`));
  };
  list('lost what they joined', answer.vanishedTargets, (row) => `${row.caller} -> ${row.target}: ${row.now}`);
  list('new contract errors', answer.breaks, (row) => row.message);
  list('new findings', answer.newFindings, (row) => `${row.kind} ${row.id}${row.message === undefined ? '' : `: ${row.message}`}`);
  list('ways in the change reaches', answer.retest, (row) => row.label ?? row.id);
  list('not checked', answer.left, (row) => row);
  return `${lines.join('\n')}\n`;
};

/** Runs the check and prints it: the comparison (`--raw`), the answer as JSON, or as text. */
export const runCheckChange = async (options: CheckChangeOptions, io: QueryIo = processIo): Promise<ChangeCheck> => {
  const loaded = loadConfig(options.config ?? process.cwd());
  if (options.format !== undefined && options.format !== 'text' && options.format !== 'json') throw cannotRun(`--format must be text or json, not ${JSON.stringify(options.format)}`);
  const maxNodes = options.maxNodes === undefined ? 20 : Number(options.maxNodes);
  if (!Number.isInteger(maxNodes) || maxNodes < 1) throw cannotRun(`--max-nodes must be a whole number of at least 1, not ${JSON.stringify(options.maxNodes)}`);
  const seconds = options.timeout === undefined ? undefined : Number(options.timeout);
  if (seconds !== undefined && !(seconds > 0)) throw cannotRun(`--timeout must be a number of seconds, not ${JSON.stringify(options.timeout)}`);
  const deadline =
    seconds === undefined
      ? undefined
      : setTimeout(() => {
          io.err(`flowatlas check-change: stopped after ${seconds}s, before the changed services were read and compared\n`);
          void endRun(() => process.exit(2));
        }, seconds * 1000);
  deadline?.unref();
  try {
    const check = await checkWorkingTree(loaded, {
      ...(options.base === undefined ? {} : { base: options.base }),
      ...(options.service === undefined ? {} : { services: options.service }),
    });
    if (options.raw === true) io.out(`${JSON.stringify(check)}\n`);
    else if (options.format === 'json') io.out(`${JSON.stringify(checkChangeAnswer(check, { maxNodes }), null, 2)}\n`);
    else io.out(say(check, maxNodes));
    return check;
  } finally {
    if (deadline !== undefined) clearTimeout(deadline);
  }
};

export const registerCheckChange = (program: Command): void => {
  program
    .command('check-change')
    .description('what the working tree breaks across repositories, against the built graph (or --base), before it is committed')
    .option('--config <path>', 'configuration file (default: found from the working directory)')
    .option('--base <ref>', 'compare with this git ref in place of the built graph')
    .option('--service <name...>', 'read only these services again (default: those whose files changed since the build)')
    .option('--format <format>', 'text or json', 'text')
    .option('--max-nodes <n>', 'most rows of each list', '20')
    .option('--timeout <seconds>', `give up after this long (the graph server stops at ${CHECK_CHANGE_SECONDS}s unless asked)`)
    .addOption(new Option('--raw', 'the comparison as JSON, for the graph server').hideHelp())
    .action(async (options: CheckChangeOptions) => {
      await runCheckChange(options);
    });
};
