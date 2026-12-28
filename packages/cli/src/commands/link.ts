import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import {
  CONFIG_FILENAME,
  DEFAULT_OUTPUT,
  FlowatlasError,
  loadConfig,
  parseConfig,
  readPackageJson,
  readResolvedPackageJson,
  type FlowatlasConfig,
  type ServiceConfig,
  workspaceApplicationOf,
} from '@flowatlas/core';
import type { Command } from 'commander';
import { isNotUtf8 } from '../not-utf8.js';
import { CliError, EXIT } from '../exit.js';
import { declaresDeployment, guessType, isPlainBrowserCode, PLAIN_BROWSER_TYPE, typeOfDirectory, UNKNOWN_TYPE } from '../stacks.js';
import { describedProject } from '../workspace-projects.js';
import { runMissingCommand } from './doctor.js';
import { repoPathFor, suggestName } from './init.js';
import { PYTHON_SERVICE_TYPE, pythonLinesOf, pythonProjectAt, unreadPythonRefusal } from '../python-projects.js';
import { installMcp, MCP_FILE, SERVER_KEY } from './mcp.js';

export interface LinkOptions {
  /** Where the configuration is, or should be written. */
  config?: string;
  /** Do not register the graph server in the repositories. */
  mcp?: boolean;
  /** Say what would change and change nothing. */
  dryRun?: boolean;
  print?: (message: string) => void;
}

export interface LinkResult {
  configPath: string;
  config: FlowatlasConfig;
  added: ServiceConfig[];
  already: ServiceConfig[];
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** An empty project, for the first `link` in a directory that has no config. */
const emptyConfig = (): FlowatlasConfig =>
  parseConfig({ services: [], sharedPackages: [], output: DEFAULT_OUTPUT });

/**
 * Reads the configuration, or invents an empty one.
 *
 * `link` is how a project starts as well as how it grows, so a missing
 * configuration is the first call rather than a mistake. Repository paths are
 * not checked here: one of them is about to be added.
 */
const openProject = (configPath: string): { config: FlowatlasConfig; existed: boolean } => {
  if (!existsSync(configPath)) return { config: emptyConfig(), existed: false };
  // It is written back whole (R238).
  if (isNotUtf8(configPath)) throw new FlowatlasError('config-invalid', `${configPath} is not UTF-8`, 'Save it as UTF-8 and run this again.');
  const loaded = loadConfig(configPath, { checkRepos: false });
  return { config: loaded.config, existed: true };
};

/**
 * An application of a workspace that keeps one manifest for everything (R180):
 * `apps/orders` with a tsconfig that extends the root's and no `package.json`.
 *
 * Taken when the core says the directory is such an application and either the
 * workspace's own description names it as one (`nest-cli.json`, `angular.json`,
 * `workspace.json`, a `project.json`), or the root's manifest declares a
 * framework a reader reads. The name is the one the description gives it, or the
 * one a stub manifest of its own declares (R186), or the directory's; never the
 * root's, which every application of the workspace would share. The type
 * is the root's, which is where an application of such a workspace declares its
 * dependencies.
 */
const describeApplication = (dir: string): { name: string; type: string } | undefined => {
  const application = workspaceApplicationOf(dir);
  if (application === undefined) return undefined;
  const described = describedProject(application);
  if (described !== undefined && !described.application) return undefined;
  const type = guessType(readResolvedPackageJson(dir) ?? {});
  if (described === undefined && type === UNKNOWN_TYPE) return undefined;
  // A stub manifest of its own (R186) names it when no description does.
  const own = readPackageJson(dir);
  return { name: described?.name ?? (own === undefined ? basename(dir) : suggestName(own, dir)), type };
};

/**
 * What a repository should be called and what it is, read from its manifest.
 *
 * The name is the package's own, always. The type is guessed from its own
 * manifest first and only then from the workspace around it: a package that
 * declares a framework is that framework, whatever the monorepo it sits in has
 * in its tooling, while a leaf manifest that is a name and a version says
 * nothing at all and the workspace is the only thing left to ask.
 */
const describe = (dir: string, names: Iterable<string>): { name: string; type: string } => {
  const application = describeApplication(dir);
  if (application !== undefined) return application;
  const pkg = readPackageJson(dir) ?? (declaresDeployment(dir) ? {} : undefined);
  // Pages and the scripts they load, with nothing to build them (P284): a
  // front end of its own, read for the requests its scripts send.
  if (pkg === undefined && isPlainBrowserCode(dir)) return { name: basename(dir), type: PLAIN_BROWSER_TYPE };
  if (pkg === undefined) {
    const python = pythonProjectAt(dir);
    if (python?.isRead === true) return { name: python.name, type: PYTHON_SERVICE_TYPE };
    if (python !== undefined) {
      const { message, hint } = unreadPythonRefusal(python, names);
      throw new FlowatlasError('not-a-repository', message, hint);
    }
    throw new FlowatlasError(
      'not-a-repository',
      `${dir} has no package.json and no Python manifest, is no application of a workspace, has no Terraform that declares a function or a route, and is no directory of pages and the scripts they load`,
      'Point at the root of a repository (the directory holding its package.json, its pyproject.toml or requirements.txt, or its Terraform), at an application of a workspace: a directory with a tsconfig of its own that extends the root\'s, or at a directory of plain browser code: .html pages and .js scripts.',
    );
  }
  const declared = guessType(pkg);
  const widened = declared === UNKNOWN_TYPE ? guessType(readResolvedPackageJson(dir) ?? pkg) : declared;
  const type = widened === UNKNOWN_TYPE ? typeOfDirectory(dir, pkg) : widened;
  return { name: suggestName(pkg, dir), type };
};

/**
 * Puts repositories into one project.
 *
 * The unit that matters is the set: a service only means something next to the
 * ones it talks to. Naming them here rather than scanning for them is what
 * makes a project explicit, and adding the sixth repository later a command
 * rather than an edit.
 */
export const linkRepos = (paths: readonly string[], options: LinkOptions = {}): LinkResult => {
  const print = options.print ?? ((message: string) => process.stdout.write(`${message}\n`));
  const configPath = resolve(options.config ?? join(process.cwd(), CONFIG_FILENAME));
  const configDir = resolve(configPath, '..');
  const { config, existed } = openProject(configPath);

  const byPath = new Map(
    config.services.map((service) => [
      isAbsolute(service.repo) ? service.repo : resolve(configDir, service.repo),
      service,
    ]),
  );
  const byName = new Map(config.services.map((service) => [service.name, service]));

  const added: ServiceConfig[] = [];
  const already: ServiceConfig[] = [];

  for (const given of paths) {
    const dir = resolve(given);
    if (!existsSync(dir)) {
      throw new FlowatlasError('no-such-repository', `${dir} does not exist`, 'Check the path.');
    }

    const existing = byPath.get(dir);
    if (existing !== undefined) {
      already.push(existing);
      continue;
    }

    const { name: suggested, type } = describe(dir, byName.keys());
    // Two repositories can share a package name; the directory settles it, and a number where that is taken too (P437).
    let name = byName.has(suggested) ? `${suggested}-${basename(dir)}` : suggested;
    for (let nth = 2; byName.has(name); nth += 1) name = `${suggested}-${basename(dir)}-${nth}`;
    const service: ServiceConfig = { name, repo: repoPathFor(configDir, dir), type };
    byName.set(name, service);
    byPath.set(dir, service);
    added.push(service);
  }

  // One directory may be two services, each under its own name (P437), so not the values of `byPath`.
  const services = [...config.services, ...added].sort((a, b) => cmp(a.name, b.name));
  const next = parseConfig({ ...config, services });

  if (options.dryRun !== true) {
    writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }

  const verb = options.dryRun === true ? 'would join' : existed ? 'joined' : 'started';
  if (added.length === 0) print('Nothing new to join.');
  else print(`${verb} ${added.length} repositor${added.length === 1 ? 'y' : 'ies'}:`);
  for (const service of added) print(`  ${service.name.padEnd(16)} ${service.repo}  ${service.type}`);
  for (const service of already) print(`  ${service.name.padEnd(16)} already in the project`);

  const taken = new Set(byName.keys());
  for (const line of added.flatMap((service) => pythonLinesOf(resolve(configDir, service.repo), service.repo, service.type, UNKNOWN_TYPE, taken))) print(line);

  const unknown = added.filter((service) => service.type === UNKNOWN_TYPE);
  if (unknown.length > 0) {
    print(`Could not tell the type of: ${unknown.map((s) => s.name).join(', ')}.`);
    print('Set it by hand if you know it; an unknown type is read by no extractor.');
  }

  print(`The project is now ${services.map((service) => service.name).join(', ')}.`);

  if (options.mcp !== false && options.dryRun !== true && services.length > 0) {
    print('Registering the graph server:');
    try {
      installMcp({ config: configPath, print });
    } catch (cause) {
      print(`Could not register it: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  if (added.length > 0 && options.dryRun !== true) print('Run `flowatlas build` to read them.');

  return { configPath, config: next, added, already };
};

export interface SuggestedOptions extends LinkOptions {
  /** The database the suggestion is read from (default: the configured one). */
  db?: string;
  /** More directories to look in, one level down, as `doctor --scan`. */
  scan?: string[];
  /** Most repositories to consider, as `doctor --missing --top` (default 5). */
  top?: string;
}

export interface SuggestedResult {
  /** The directories linked, or that would be with `--dry-run`, absolute. */
  chosen: string[];
  /** Tokens with more than one directory that fits, left for the person to choose. */
  undecided: string[];
  link?: LinkResult;
}

/**
 * `flowatlas link --suggested` (P122): what `doctor --missing` names, printed
 * first, then `link` on the one directory that fits each repository. Where two
 * fit, neither is chosen: the person names the path, or narrows the search
 * with `--scan`. Nothing else is decided here; the link is the ordinary one,
 * and `--dry-run` says what it would change.
 */
export const linkSuggested = (options: SuggestedOptions = {}): SuggestedResult => {
  const print = options.print ?? ((message: string) => process.stdout.write(`${message}\n`));
  const configPath = resolve(options.config ?? join(process.cwd(), CONFIG_FILENAME));
  if (!existsSync(configPath)) {
    throw new CliError(`no configuration at ${configPath}`, EXIT.cannotRun, [
      'A suggestion is read from a built project: run flowatlas link <repo...> and flowatlas build first.',
    ]);
  }
  const configDir = resolve(configPath, '..');
  const { missing } = runMissingCommand(
    {
      config: configPath,
      ...(options.db === undefined ? {} : { db: options.db }),
      ...(options.scan === undefined ? {} : { scan: options.scan }),
      ...(options.top === undefined ? {} : { top: options.top }),
    },
    { out: (text: string) => print(text.replace(/\n$/, '')), err: () => {} },
  );
  const chosen: string[] = [];
  const undecided: string[] = [];
  for (const entry of missing) {
    // One that nothing reads is named above with its way in, and is no choice of a repository to link (P437).
    const [only, ...others] = entry.candidates.filter(({ unread }) => unread === undefined);
    if (only === undefined) continue;
    if (others.length > 0) {
      undecided.push(entry.token);
      print(`"${entry.token}": ${others.length + 1} directories fit, so none is linked; link the one it is, or narrow the search with --scan.`);
      continue;
    }
    const dir = resolve(configDir, only.path);
    if (!chosen.includes(dir)) chosen.push(dir);
  }
  if (chosen.length === 0) {
    print('Nothing to link.');
    return { chosen, undecided };
  }
  const link = linkRepos(chosen, { ...options, config: configPath, print });
  return { chosen, undecided, link };
};

export interface UnlinkResult {
  configPath: string;
  removed: ServiceConfig[];
}

/** Takes the flowatlas entry out of a repository, leaving any others alone. */
const forgetServer = (repoDir: string): boolean => {
  const path = join(repoDir, MCP_FILE);
  if (!existsSync(path) || isNotUtf8(path)) return false;
  let file: { mcpServers?: Record<string, unknown> };
  try {
    file = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> };
  } catch {
    return false;
  }
  if (file.mcpServers?.[SERVER_KEY] === undefined) return false;
  delete file.mcpServers[SERVER_KEY];
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  return true;
};

/**
 * Takes repositories out of the project.
 *
 * Named rather than pathed, because by now they have names, and because
 * removing one is usually a decision about the project rather than about a
 * directory.
 */
export const unlinkRepos = (names: readonly string[], options: LinkOptions = {}): UnlinkResult => {
  const print = options.print ?? ((message: string) => process.stdout.write(`${message}\n`));
  const configPath = resolve(options.config ?? join(process.cwd(), CONFIG_FILENAME));
  const configDir = resolve(configPath, '..');
  const { config } = openProject(configPath);

  const wanted = new Set(names);
  const removed = config.services.filter((service) => wanted.has(service.name));
  const missing = [...wanted].filter(
    (name) => !config.services.some((service) => service.name === name),
  );
  if (missing.length > 0) {
    throw new FlowatlasError(
      'no-such-service',
      `not in this project: ${missing.join(', ')}`,
      `The project is ${config.services.map((service) => service.name).join(', ')}.`,
    );
  }

  const next = parseConfig({
    ...config,
    services: config.services.filter((service) => !wanted.has(service.name)),
  });

  if (options.dryRun !== true) {
    writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    const dirOf = (service: ServiceConfig): string => (isAbsolute(service.repo) ? service.repo : resolve(configDir, service.repo));
    // A directory another service still is keeps its server (P437).
    const kept = new Set(next.services.filter((service) => service.repo !== undefined).map(dirOf));
    for (const service of removed) {
      const dir = dirOf(service);
      if (kept.has(dir)) continue;
      if (forgetServer(dir)) print(`  unregistered  ${join(dir, MCP_FILE)}`);
      else if (isNotUtf8(join(dir, MCP_FILE))) print(`  not UTF-8, so not changed  ${join(dir, MCP_FILE)}`);
    }
  }

  print(`${options.dryRun === true ? 'would remove' : 'removed'} ${removed.map((s) => s.name).join(', ')}.`);
  print(
    next.services.length === 0
      ? 'The project is now empty.'
      : `The project is now ${next.services.map((service) => service.name).join(', ')}.`,
  );
  return { configPath, removed };
};

export const registerLink = (program: Command): void => {
  program
    .command('link')
    .argument('[repo...]', 'paths to the repositories that belong together')
    .description('put repositories into one project, and register the graph server in each')
    .option('--config <path>', `configuration file (default: ./${CONFIG_FILENAME})`)
    .option('--no-mcp', 'do not register the graph server')
    .option('--dry-run', 'say what would change and change nothing')
    .option('--suggested', 'link the directory that fits each repository flowatlas doctor --missing names')
    .option('--db <path>', 'with --suggested: database to read (default: the configured one)')
    .option(
      '--scan <dir>',
      'with --suggested: also look in this directory, one level down (repeatable)',
      (value: string, all: string[] = []) => [...all, value],
    )
    .action((repos: string[], options: SuggestedOptions & { suggested?: boolean }) => {
      if (options.suggested === true) {
        if (repos.length > 0) throw new CliError('--suggested chooses the paths itself; pass paths or --suggested, not both', EXIT.cannotRun);
        linkSuggested(options);
        return;
      }
      if (repos.length === 0) throw new CliError('name the repositories to link, or pass --suggested', EXIT.cannotRun);
      linkRepos(repos, options);
    });

  program
    .command('unlink')
    .argument('<name...>', 'names of the services to remove')
    .description('take repositories out of the project')
    .option('--config <path>', `configuration file (default: ./${CONFIG_FILENAME})`)
    .option('--dry-run', 'say what would change and change nothing')
    .action((names: string[], options: LinkOptions) => {
      unlinkRepos(names, options);
    });
};
