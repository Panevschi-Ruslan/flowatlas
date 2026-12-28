import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareTraffic, createContractChecker, type ContractFinding, type TrafficComparison } from '@flowatlas/contracts';
import { loadConfig, type EntryShapes, type GraphEdge, type LoadedConfig } from '@flowatlas/core';
import { testPatternText } from '../patterns/test.js';
import type { GraphDb } from '@flowatlas/linker';
import type { Command } from 'commander';
import { KNOWN_REASONS, kindHint } from '../doctor/hints.js';
import { overviewOf } from '../overview/overview.js';
import { renderOverview } from '../overview/render.js';
import { isNotUtf8 } from '../not-utf8.js';
import { ownBin } from '../own-path.js';
import { VERSION } from '../version.js';
import { linkInputsNow } from './build.js';
import { changeCheckerFor } from './check-change.js';

export const MCP_FILE = '.mcp.json';

/** The name the server is registered under, in every repository it is added to. */
export const SERVER_KEY = 'flowatlas';

interface ServerEntry {
  command: string;
  args: string[];
}

/** Whatever else a repository already asked for; never disturbed. */
interface McpFile {
  mcpServers?: Record<string, unknown>;
  [key: string]: unknown;
}

const binPath = (): string =>
  ownBin(import.meta.url);

/** True when `flowatlas` is on the path, so the entry can just say `flowatlas`. */
export const isOnPath = (probe: () => void = () => execFileSync('flowatlas', ['--version'])): boolean => {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
};

/**
 * How a repository should start the server.
 *
 * An installed command is written as the bare name, which survives this
 * checkout moving. Without one, the absolute path to the binary is the only
 * thing that works, and writing it by hand is what this command exists to
 * avoid.
 */
export const serverEntry = (configPath: string, onPath: boolean): ServerEntry =>
  onPath
    ? { command: SERVER_KEY, args: ['mcp', '--config', configPath] }
    : { command: process.execPath, args: [binPath(), 'mcp', '--config', configPath] };

/**
 * Puts the server into a repository's configuration.
 *
 * Merged rather than written over: a repository may already have servers of its
 * own, and losing them to a convenience command would be worse than having to
 * paste one in by hand.
 */
export const withServer = (existing: string | undefined, entry: ServerEntry): string => {
  let file: McpFile = {};
  if (existing !== undefined && existing.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(existing);
      if (typeof parsed === 'object' && parsed !== null) file = parsed as McpFile;
    } catch {
      throw new Error(`${MCP_FILE} is not valid JSON; fix or remove it and run this again`);
    }
  }
  file.mcpServers = { ...file.mcpServers, [SERVER_KEY]: entry };
  return `${JSON.stringify(file, null, 2)}\n`;
};

export interface InstallOptions {
  config?: string;
  /** Only this service. Every configured one by default. */
  repo?: string;
  /** Say what would be written and write nothing. */
  dryRun?: boolean;
  print?: (message: string) => void;
}

export interface Installed {
  service: string;
  path: string;
  /** False when the file already said exactly this. */
  changed: boolean;
}

/**
 * Registers the server in every repository of the project.
 *
 * The point is that a session in any one of them can ask about all of them, so
 * the useful unit is all of them at once, and the path each entry needs is
 * something the configuration already knows.
 */
export const installMcp = (options: InstallOptions = {}): Installed[] => {
  const print = options.print ?? ((message: string) => process.stdout.write(`${message}\n`));
  const loaded = loadConfig(options.config ?? process.cwd());
  const entry = serverEntry(loaded.configPath, isOnPath());

  const services =
    options.repo === undefined
      ? loaded.config.services
      : loaded.config.services.filter((service) => service.name === options.repo);
  if (services.length === 0) {
    throw new Error(`no service named ${JSON.stringify(String(options.repo))} in ${loaded.configPath}`);
  }

  // Before the first is written, so that the run writes all or none.
  for (const service of services) {
    const path = join(loaded.repoDir(service), MCP_FILE);
    if (isNotUtf8(path)) throw new Error(`${path} is not UTF-8; save it as UTF-8 and run this again`);
  }

  const done: Installed[] = [];
  for (const service of services) {
    const path = join(loaded.repoDir(service), MCP_FILE);
    const existing = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
    const next = withServer(existing, entry);
    const changed = next !== existing;
    if (changed && options.dryRun !== true) writeFileSync(path, next, 'utf8');
    done.push({ service: service.name, path, changed });
  }

  const verb = options.dryRun === true ? 'would write' : 'wrote';
  for (const item of done) {
    print(`  ${item.changed ? verb : 'unchanged'}  ${item.path}`);
  }
  print(
    entry.command === SERVER_KEY
      ? 'Each one starts the server with `flowatlas mcp`.'
      : 'Each one starts the server from this checkout, so it works with nothing installed. ' +
          'Install the command so `flowatlas` is on the path and run this again to write that instead.',
  );
  return done;
};

/**
 * Field-level answers for `check_contract`, over whichever graph is open.
 *
 * The server can say on its own whether two hashes agree; which field disagrees
 * needs the contract checker, and the server does not depend on it. Handing it
 * in here is what makes `flowatlas mcp` the wired path (D6). The report is
 * computed once per database and thrown away when a rebuild replaces the file,
 * so an agent asking about a second edge waits for nothing.
 */
export const contractsHook = (
  open: () => GraphDb | undefined,
): ((input: Parameters<ReturnType<typeof createContractChecker>>[0]) => ContractFinding[]) => {
  let cached: { db: GraphDb; ask: ReturnType<typeof createContractChecker> } | undefined;
  return (input) => {
    const db = open();
    if (db === undefined) return [];
    if (cached === undefined || cached.db !== db) cached = { db, ask: createContractChecker(db) };
    return cached.ask(input);
  };
};

/**
 * A route's traffic shapes against its code, for `check_contract` and
 * `get_flow` (P113): the server does not depend on the contracts package, so
 * it is handed this, as it is the contract checker.
 */
export const trafficHook =
  (open: () => GraphDb | undefined) =>
  (input: { entry: string; shapes: EntryShapes; caller?: GraphEdge }): TrafficComparison | undefined => {
    const db = open();
    return db === undefined
      ? undefined
      : compareTraffic(input.entry, input.shapes, db, input.caller === undefined ? {} : { caller: input.caller });
  };

/**
 * What `doctor` says about every reason it knows, for the server's
 * `flowatlas://reasons` (P96 D4): the server does not depend on the CLI, so the
 * catalogue is handed in, as the contracts checker is.
 */
export const reasonCatalog = (): Array<{ reason: string; hint?: string }> =>
  KNOWN_REASONS.map((reason) => {
    const hint = kindHint(reason);
    return hint === undefined ? { reason } : { reason, hint };
  });

/**
 * Serves the graph to an editor over stdin and stdout, or registers itself.
 *
 * Registration only for the serving half: the server lives in its own package
 * and is loaded when the command runs, so nothing about it is paid for by the
 * other commands.
 */

/**
 * The pattern tester `test_pattern` runs (P121): rules as YAML, read beside the
 * configuration's own descriptions, and a service's program when one is named.
 */
const patternTesterFor = (config: string | undefined) => async (input: { yaml: string; code?: string; service?: string }) => {
  let loaded: LoadedConfig | undefined;
  try {
    loaded = loadConfig(config ?? process.cwd(), { checkRepos: false });
  } catch {
    loaded = undefined;
  }
  const service = input.service === undefined ? undefined : loaded?.config.services.find((each) => each.name === input.service);
  if (input.service !== undefined && (loaded === undefined || service === undefined)) {
    return { rules: [], error: `no service named ${JSON.stringify(input.service)}` };
  }
  return testPatternText(
    input,
    loaded === undefined
      ? undefined
      : {
          config: loaded.config,
          ...(service === undefined ? {} : { service: { service, repoDir: loaded.repoDir(service), configDir: loaded.rootDir } }),
        },
  );
};

export const registerMcp = (program: Command): void => {
  program
    .command('mcp')
    .description('serve the project graph to an agent over stdio')
    .option('--config <path>', 'configuration file (default: found from the working directory)')
    .option('--db <path>', 'database to read (default: the configured one)')
    .option('--install', `write ${MCP_FILE} into every repository of the project`)
    .option('--repo <name>', 'with --install, only this service')
    .option('--dry-run', 'with --install, say what would change and write nothing')
    .option('--all-tools', 'list every tool, not only those the project can answer')
    .option('--no-always-load', 'list no tool to load upfront: Claude Code defers every tool, the core ones too')
    .option('--upfront <tools>', 'only these core tools load upfront, comma-separated (who_calls,impact,search,get_flow); the rest load by ToolSearch')
    .option('--no-resources', 'offer no resources: a client adds no tools of its own to list or read them')
    .action(
      async (options: {
        config?: string;
        db?: string;
        install?: boolean;
        repo?: string;
        dryRun?: boolean;
        allTools?: boolean;
        alwaysLoad?: boolean;
        upfront?: string;
        resources?: boolean;
      }) => {
        if (options.install === true) {
          installMcp({
            ...(options.config === undefined ? {} : { config: options.config }),
            ...(options.repo === undefined ? {} : { repo: options.repo }),
            ...(options.dryRun === undefined ? {} : { dryRun: options.dryRun }),
          });
          return;
        }

        // The team's graph first, when the configuration asks (P236): a failed pull
        // never stops the server, which answers from what it has and says why.
        await pullOnStart(options.config);
        const { DbHandle, startStdioServer } = await import('@flowatlas/mcp');
        // Loaded here, not at the top: the finder reaches `init`, which reaches this file.
        const { missingCandidatesFor } = await import('../doctor/missing.js');
        const where = {
          ...(options.config === undefined ? {} : { configPath: options.config }),
          ...(options.db === undefined ? {} : { dbPath: options.db }),
          ...(options.config === undefined && options.db === undefined
            ? { configPath: process.cwd() }
            : {}),
        };
        // A handle of its own, so the checker reads the same file the tools do
        // and reopens with it, without reaching into the server's.
        const handle = new DbHandle(where);
        await startStdioServer({
          ...where,
          // What `initialize` answers as serverInfo.version: the command a user
          // installed, not the private package the server is compiled from (P86 D3).
          version: VERSION,
          reasonCatalog: reasonCatalog(),
          // The project's overview for flowatlas://overview (P228): the model is the command line's.
          overview: (db, at) => renderOverview(overviewOf(db, at)),
          contractChecker: contractsHook(() => {
            const opened = handle.open();
            return 'error' in opened ? undefined : opened.db;
          }),
          trafficChecker: trafficHook(() => {
            const opened = handle.open();
            return 'error' in opened ? undefined : opened.db;
          }),
          patternTester: patternTesterFor(options.config),
          // A background build, for `mcp.rebuild: on-change` (P230); the server decides when.
          rebuild: () => {
            const configPath = handle.configPath;
            if (configPath === undefined) return;
            spawn(process.execPath, [binPath(), 'build', '--background', '--config', configPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          },
          // The working tree against the built graph, for check_change (P387): built by this command, in a process of its own.
          changeChecker: changeCheckerFor(() => handle.configPath),
          linkInputs: () => linkInputsNow(handle.configPath),
          ...missingCandidatesFor(options.config),
          ...(options.allTools === true ? { allTools: true } : {}),
          // Commander reads `--no-always-load` as `alwaysLoad: false`, and true otherwise.
          ...(options.alwaysLoad === false ? { alwaysLoad: false } : {}),
          ...(options.upfront === undefined ? {} : { upfront: upfrontList(options.upfront) }),
          // `--no-resources` reads as `resources: false` (P430); off when it or the configuration's `mcp.resources` says so.
          ...(options.resources === false ? { resources: false } : {}),
        });
      },
    );
};

/** `--upfront who_calls,impact`: the names, as the server checks them (P392). */
export const upfrontList = (text: string): string[] =>
  text
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');

/**
 * `mcp.pull: on-start` (P236): the team's graph, pulled before the server
 * starts, a conditional request when nothing is new. What it says goes to
 * stderr, which a client keeps as the server's log; stdout is the protocol's.
 */
const pullOnStart = async (config: string | undefined): Promise<void> => {
  let loaded: LoadedConfig;
  try {
    loaded = loadConfig(config ?? process.cwd());
  } catch {
    return;
  }
  if (loaded.config.mcp?.pull !== 'on-start' || loaded.config.remote === undefined) return;
  const { runPull } = await import('./team.js');
  try {
    await runPull(undefined, { config: loaded.configPath }, { out: () => {}, err: (text) => void process.stderr.write(text) });
  } catch (cause) {
    process.stderr.write(`flowatlas: could not pull the team's graph: ${cause instanceof Error ? cause.message : String(cause)}\n`);
  }
};
