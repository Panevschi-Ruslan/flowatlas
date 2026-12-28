import { agentQuestionsLine, TEXT_IS_A_GREP } from '@flowatlas/core';
import type { LinkInputs } from '@flowatlas/linker';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { registerPrompts } from './prompts.js';
import { DbHandle, type DbHandleOptions } from './query/db.js';
import { registerResources, type OverviewWriter, type ReasonHint } from './resources.js';
import { registerCantFollow } from './tools/cant-follow.js';
import { registerChanges, type ChangeChecker } from './tools/changes.js';
import { registerChannels } from './tools/channels.js';
import type { ContractChecker, MissingCandidates, PatternTester, ToolContext, TrafficChecker } from './tools/common.js';
import { registerContract } from './tools/contract.js';
import { registerDead } from './tools/dead.js';
import { registerEntries } from './tools/entries.js';
import { registerFindings } from './tools/findings.js';
import { registerFlow } from './tools/flow.js';
import { registerPatterns } from './tools/patterns.js';
import { registerPrompt } from './tools/prompt.js';
import { registerReach } from './tools/reach.js';
import { registerRuntime } from './tools/runtime.js';
import { registerRules } from './tools/rules.js';
import { registerSearch } from './tools/search.js';
import { registerSource } from './tools/source.js';
import { registerSpec } from './tools/spec.js';
import { registerStart } from './tools/start.js';
import { registerTypeUsage } from './tools/type-usage.js';
import { registerTypes } from './tools/types.js';
import { listingSettingsOf, neverListed, noCodeSaid, rulesConfigured, ToolListing } from './tool-listing.js';
import { offeredText } from './offered.js';
import type { ToolName } from './tool-needs.js';

export const SERVER_NAME = 'flowatlas';

/**
 * What a session is told before its first question, and again on every turn
 * after it (P366): a client re-sends the instructions with every request,
 * while a tool's description and input reach the model only once the tool is
 * loaded. So this says what no single tool can - which call answers each
 * question, what every answer's rows and `complete` mean, which tools are
 * listed when, and the inputs every tool shares - and what one tool's answer
 * needs is said on that tool. At most `INSTRUCTIONS_MAX` characters in every
 * variant a server can be started in.
 *
 * Each fact is said once across what a session reads on every request
 * (P427): these lines, the core tools' listing, the block a team's file
 * holds and the skill's description. The habits and the call for each
 * question are said here, which every session with the server gets, and
 * the block keeps the services and the questions in a few words; `verbose`,
 * `detail` and `maxNodes` are said here and listed on no tool.
 *
 * The core tools load upfront too (P380), so their descriptions are re-sent
 * on every turn beside these lines: what one of them says (a channel's `type`
 * and `field`, what `search` finds) is said there, not again here.
 *
 * A question is one call (P382): each line names the call that answers a
 * question, with the name as the question has it, never a chain that starts
 * by looking the id up. The lines every answer needs come first: a client
 * before Claude Code v2.1.296 kept only the first 2,048 characters.
 */
const INSTRUCTION_LINES: readonly string[] = [
  // P396: a constant's value is a grep, so a plain-text question costs no graph call before the grep.
  // P398: narrowly - who sends, handles or calls something (a message type, a route) is the graph's, never a grep.
  `How every repository here connects, joined: ask it, not a search. ${TEXT_IS_A_GREP} Each question is one call:`,
  // The same questions the files `flowatlas agents install` writes list (P227), each with its call (P382).
  agentQuestionsLine(),
  // P422: the habit for an edit said as the guide says it, and the listing line's "all you need", to make room for where a request lands.
  'A symbol is an id, a `Class.method` or a route said aloud ("GET /orders/:id"); `service` picks among same-named ones. Before changing a route, handler, body or payload: impact first.',
  // P427: "independent calls go in one turn" said here, where the block a team's AGENTS.md holds said it again on every turn.
  'Rows of code carry `reach` (alive; maybe: behind an unread call, `gap`, `behind`; unreached; dead; outside: called from outside) and `from`, the nearest way in: no need to check; keep maybe rows for what breaks. `settled` or `complete: true` is the whole answer: stop; else `left` says what was cut. Independent calls go in one turn; up to 20 names in one call: who_calls and impact `symbols`, dead `ids`, find_symbol and search `queries`, get_type `types`.',
  "A row's `id` goes into the next tool as is; `next` names the calls.",
  // P422: find_symbol is the questions line's, for where a request lands. P427: search and list_entries are named alone, their own descriptions loaded upfront.
  'More: search; list_entries; get_source({symbol: id}) a step\'s code; get_type({type: id}) -> type_usage; get_spec({service}); findings() what looks broken; test_pattern a draft rule; start_here a project you do not know.',
  'Run time: hot_paths -> slow_steps or trace_for({entry: id}); undeclared_failures; never_seen.',
  // P427: `verbose`, `detail` and `maxNodes` are said here alone; the listing leaves them out of every tool's input.
  "Inputs most tools take, unlisted: `verbose: true` gives every field (answers are compact); `detail` 0 ids only, 1 (the default) adds file:line, service and kind, 2 a list row's plain facts, one node's all; `maxNodes` caps rows (150 unless said). `service` names where the thing is (a list: the one it keeps); a cut list says `nextOffset`: pass it as `offset`.",
  // P427: the tools not listed said by when they come; start_here names each.
  'Only the tools this project can answer are listed (run-time ones after flowatlas observe, what_changed after flowatlas diff); start_here names the rest in `hidden`. In Claude Code a tool not loaded yet loads by ToolSearch: all you need in one call.',
];

/** The most characters the instructions may run to (P366): they are re-sent on every turn of a session. */
export const INSTRUCTIONS_MAX = 2500;

/** The line that says when each tool appears: naming one there is the point, so it is said whatever is listed. */
const LISTING_LINE = INSTRUCTION_LINES.find((line) => line.startsWith('Only the tools this project can answer')) as string;

/** Said instead of the chains' last step when the server serves no code (P360). */
const NO_CODE_LINE = 'This server serves no code: read a step at the file and line its row gives (`loc`, or its `id` and `line`), in its repository.';

export const INSTRUCTIONS = INSTRUCTION_LINES.join('\n');

/**
 * The instructions for a server that can never list `never` (P360): each
 * chain without the step a session could not take, so the first thing it
 * reads names no tool it will not find, and where code is to be read when
 * no code is served.
 */
export const instructionsFor = (never: ReadonlySet<ToolName>, noCode: string): string => {
  if (never.size === 0) return INSTRUCTIONS;
  const offer = { hidden: never, noCode };
  const lines = INSTRUCTION_LINES.map((line) => (line === LISTING_LINE ? line : offeredText(line, offer))).filter((line) => line !== '');
  return [...lines, ...(never.has('get_source') ? [NO_CODE_LINE] : [])].join('\n');
};

export interface ServerOptions extends DbHandleOptions {
  /** Field-level contract rules, when the contracts package is installed. */
  contractChecker?: ContractChecker;
  /**
   * What `doctor` says about each reason, from the CLI, which this package
   * does not depend on (P96 D4): `flowatlas://reasons` reads it, and falls
   * back on core's cause sentences without it.
   */
  reasonCatalog?: readonly ReasonHint[];
  /** The pattern tester, when the readers are there to run it (P121). */
  patternTester?: PatternTester;
  /** Draws the project's overview for `flowatlas://overview`, from the command line, which owns it (P228). */
  overview?: OverviewWriter;
  /** The directories that look like each repository probably missing, when the command line can look (P122). */
  missingCandidates?: MissingCandidates;
  /** A route's traffic shapes against its code, when the contracts package is installed (P113). */
  trafficChecker?: TrafficChecker;
  version?: string;
  /**
   * List every tool, whatever the project can answer and whatever the
   * configuration's `mcp` block says (`flowatlas mcp --all-tools`, P201).
   */
  allTools?: boolean;
  /**
   * `false` lists no tool to load upfront (`flowatlas mcp --no-always-load`,
   * P380); otherwise the core tools are, unless the configuration's
   * `mcp.alwaysLoad` is `false`.
   */
  alwaysLoad?: boolean;
  /**
   * The core tools to mark upfront, in place of all of them (`flowatlas mcp
   * --upfront`, P392); before the configuration's `mcp.upfront`.
   */
  upfront?: readonly string[];
  /**
   * `false` offers no resources (`flowatlas mcp --no-resources`, P430);
   * otherwise they are offered, unless the configuration's `mcp.resources`
   * is `false`.
   */
  resources?: boolean;
  /** How often, in ms, a connected server looks for a graph, observed file or diff that changed; 0 never. */
  toolsPollMs?: number;
  /**
   * Starts a background build, from the command line, which this package
   * cannot run (P230): called when an answer finds its files changed and the
   * configuration says `mcp.rebuild: on-change`, at most once every
   * `REBUILD_EVERY_MS`.
   */
  rebuild?: () => void;
  /** Compares the working tree with the built graph, from the command line, which builds (P387): `check_change`. */
  changeChecker?: ChangeChecker;
  /** Hashes of the compose files, charts and declared documents as they are now, from the command line, which reads them (R241): `what_changed`. */
  linkInputs?: () => LinkInputs | undefined;
}

/**
 * Whether the server offers its resources (P430): unless the configuration's
 * `mcp.resources` or the command line's `--no-resources` says not. The
 * command line cannot turn on what the configuration turned off, as with
 * `alwaysLoad`.
 */
export const resourcesOffered = (settings: { resources?: boolean } | undefined, given?: boolean): boolean =>
  given !== false && settings?.resources !== false;

/** The shortest time between two background builds the server starts: `build --background` coalesces the rest. */
export const REBUILD_EVERY_MS = 10_000;

/**
 * The server, with every tool registered and those the project can answer
 * listed (P201).
 *
 * Nothing is read here: the database is opened on the first question and
 * reopened if a build replaced it, so a server can start before a graph exists
 * and start answering as soon as one does. Before one exists only the tools
 * that need nothing but a graph are listed - each says to build one - and
 * `test_pattern`, which needs no graph. A configuration whose `mcp` block
 * names a tool there is none of is refused here, naming it.
 */
export const createFlowatlasServer = (options: ServerOptions = {}): McpServer => {
  const handle = new DbHandle(options);
  const rebuild = options.rebuild;
  if (rebuild !== undefined && handle.config?.mcp?.rebuild === 'on-change') {
    let last = 0;
    handle.onStale = () => {
      const now = Date.now();
      if (now - last >= REBUILD_EVERY_MS) {
        last = now;
        rebuild();
      }
      return true;
    };
  }
  const settings = listingSettingsOf(handle.config?.mcp, {
    ...(options.allTools === undefined ? {} : { allTools: options.allTools }),
    ...(options.alwaysLoad === undefined ? {} : { alwaysLoad: options.alwaysLoad }),
    ...(options.upfront === undefined ? {} : { upfront: options.upfront }),
    ...(handle.configPath === undefined ? {} : { configPath: handle.configPath }),
  });

  const never = neverListed(settings, {
    sources: handle.config !== undefined,
    rules: rulesConfigured(handle.config),
    tester: options.patternTester !== undefined,
    changer: options.changeChecker !== undefined,
  });

  const server = new McpServer(
    { name: SERVER_NAME, version: options.version ?? '0.0.0' },
    {
      instructions: instructionsFor(never, noCodeSaid(settings)),
      // The list follows the project, so a client is told when it changes.
      capabilities: { tools: { listChanged: true } },
    },
  );
  const listing = new ToolListing(server, {
    handle,
    settings,
    tester: options.patternTester !== undefined,
    changer: options.changeChecker !== undefined,
    ...(options.toolsPollMs === undefined ? {} : { pollMs: options.toolsPollMs }),
  });
  const context: ToolContext = {
    handle,
    listing,
    ...(options.contractChecker === undefined ? {} : { contractChecker: options.contractChecker }),
    ...(options.patternTester === undefined ? {} : { patternTester: options.patternTester }),
    ...(options.missingCandidates === undefined ? {} : { missingCandidates: options.missingCandidates }),
    ...(options.trafficChecker === undefined ? {} : { trafficChecker: options.trafficChecker }),
    ...(options.changeChecker === undefined ? {} : { changeChecker: options.changeChecker }),
    ...(options.linkInputs === undefined ? {} : { linkInputs: options.linkInputs }),
  };

  listing.capture(() => registerTools(server, context));
  registerPrompts(server, context);
  // Off when either says so (P430): with none registered the server declares no
  // resources capability, so a client adds no tools of its own to list or read them.
  if (resourcesOffered(handle.config?.mcp, options.resources)) {
    registerResources(server, context, options.reasonCatalog, options.overview);
  }

  // A closed connection lets go of the database (P199). On Windows a file held
  // open can be neither removed nor replaced, so a server that kept it after
  // its client left would block the next build's rename and every clean-up of
  // the directory. The next question on a new connection opens it again; the
  // listing stops looking for changes until then.
  const closed = server.server.onclose;
  server.server.onclose = () => {
    listing.stop();
    handle.close();
    closed?.();
  };

  return server;
};

/** Every tool, each with its row in `TOOL_NEEDS` (`tool-needs.ts`). */
const registerTools = (server: McpServer, context: ToolContext): void => {
  registerStart(server, context);
  registerEntries(server, context);
  registerFlow(server, context);
  registerReach(server, context);
  registerChannels(server, context);
  registerTypes(server, context);
  registerContract(server, context);
  registerSource(server, context);
  registerPrompt(server, context);
  registerSearch(server, context);
  registerChanges(server, context);
  registerCantFollow(server, context);
  registerDead(server, context);
  registerFindings(server, context);
  registerTypeUsage(server, context);
  registerRules(server, context);
  registerSpec(server, context);
  registerPatterns(server, context);
  registerRuntime(server, context);
};

/** Runs the server over stdin and stdout, which is how an editor talks to it. */
export const startStdioServer = async (options: ServerOptions = {}): Promise<McpServer> => {
  const server = createFlowatlasServer(options);
  await server.connect(new StdioServerTransport());
  return server;
};
