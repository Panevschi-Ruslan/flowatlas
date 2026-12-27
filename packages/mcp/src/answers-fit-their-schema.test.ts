import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FRESHNESS_FILE, FRESHNESS_FORMAT_VERSION, type Freshness, type GraphNode, type ProjectGraph } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from './server.js';

/**
 * Every answer fits the output schema its tool lists (R237).
 *
 * The MCP SDK's client checks a structured answer against the schema the tool
 * listed, and hands its caller an error in place of an answer that holds a
 * field the schema does not name. `stale` was such a field on every tool with
 * a schema, so a question asked just after an edit was answered with an error.
 *
 * Nothing here names a tool: the list is the server's, the questions are made
 * from each tool's own inputs with values taken from the graph, and the judge
 * is the SDK's own client. So a tool added later is asked too, and one that
 * takes an input no value is known for fails until `valuesFor` has some.
 */
const ROOT = resolve(import.meta.dirname, '../../..');
/** Projects whose answers differ: a whole one, code no build could follow, and channels a pattern matches. */
const PROJECTS = ['multi-repo', 'cant-follow', 'custom-bus-patterns'];

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-fit-'));
const clients: Client[] = [];
afterAll(async () => {
  for (const client of clients) await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

const graphOf = (project: string): ProjectGraph => JSON.parse(readFileSync(join(ROOT, 'fixtures', project, '.flowatlas', 'project-graph.json'), 'utf8')) as ProjectGraph;

/**
 * A server over a copy of a project's graph, and the SDK's client with the
 * tools listed, so it checks every answer. Stale: every file the graph read
 * is gone and each service holds one it never read, so an answer says
 * `stale` and `unread`, and `rebuilding` on both.
 */
const connect = async (project: string, graph: ProjectGraph, stale: boolean): Promise<{ client: Client; tools: Tool[] }> => {
  const root = join(scratch, project, stale ? 'stale' : 'fresh');
  const out = join(root, '.flowatlas');
  mkdirSync(out, { recursive: true });
  copyFileSync(join(ROOT, 'fixtures', project, '.flowatlas', 'graph.db'), join(out, 'graph.db'));
  const services: Freshness['services'] = {};
  for (const { name } of graph.services) {
    const dir = join(root, name);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'added-since.ts'), 'export const added = 1;\n');
    const files = graph.nodes.flatMap((node) => (node.repo === name && node.file !== undefined ? [node.file] : []));
    services[name] = { dir, commit: null, branch: null, dirty: false, files: Object.fromEntries(files.map((file) => [file, [1, 1, 'as it was read']])), dirs: { '.': 1, src: 1 }, select: {}, absent: { 'libs/kept': 'git submodule update --init -- libs/kept' } };
  }
  if (stale) {
    const freshness: Freshness = { freshnessFormatVersion: FRESHNESS_FORMAT_VERSION, builtAt: '2026-12-01T10:00:00.000Z', services };
    writeFileSync(join(out, FRESHNESS_FILE), JSON.stringify(freshness));
  }
  const configPath = join(root, 'flowatlas.config.json');
  writeFileSync(configPath, JSON.stringify({ services: graph.services.map(({ name, type }) => ({ name, repo: `./${name}`, type })), output: '.flowatlas', mcp: { rebuild: 'on-change' } }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({
    configPath,
    allTools: true,
    toolsPollMs: 0,
    rebuild: () => undefined,
    patternTester: async () => ({ rules: [] }),
    changeChecker: async () => ({ error: 'nothing is built here' }),
  });
  await server.connect(serverSide);
  const client = new Client({ name: 'strict', version: '0' });
  await client.connect(clientSide);
  clients.push(client);
  return { client, tools: (await client.listTools()).tools };
};

type Schema = Record<string, unknown> & { properties?: Record<string, Schema>; items?: Schema; enum?: unknown[]; type?: string };
type Args = Record<string, unknown>;

/** The first node of each type and kind, so every shape of row is asked about. */
const samplesOf = (nodes: readonly GraphNode[]): GraphNode[] => [
  ...new Map([...nodes].reverse().map((node) => [`${node.type} ${node.kind ?? ''}`, node])).values(),
];

const NOWHERE = 'NothingIsCalledThis';

/** Values for an input by its name, taken from the graph: found, said by a name several things share, and found nowhere. */
const valuesFor = (graph: ProjectGraph): ((name: string, schema: Schema) => unknown[] | undefined) => {
  const samples = samplesOf(graph.nodes);
  const ids = samples.map((node) => node.id);
  const labels = samples.map((node) => node.label);
  /** `create` of `OrdersService.create`: what several classes may have. */
  const members = labels.flatMap((label) => (/^\w+\.\w+$/.test(label) ? [label.split('.')[1] as string] : [])).slice(0, 4);
  const services = graph.services.map((service) => service.name);
  const channels = graph.nodes.filter((node) => node.type === 'channel').map((node) => node.label).slice(0, 8);
  const types = Object.keys(graph.types).slice(0, 4);
  const symbols = [...ids, ...members, NOWHERE];
  const words = ['order', 'the', ...members, ...labels.slice(0, 8), NOWHERE];
  const named: Record<string, unknown[]> = {
    service: [...services, 'nowhere'],
    services,
    callersIn: services.slice(0, 1),
    in: services.slice(0, 1),
    symbol: symbols,
    id: symbols,
    entry: symbols,
    edge: symbols,
    from: symbols,
    to: symbols,
    channel: [...channels, ...channels.map((label) => label.split('#')[0]), NOWHERE],
    type: [...types, ...types.map((id) => id.split('#')[1]), ...channels.flatMap((label) => label.split('#').slice(1)), NOWHERE],
    field: ['id', 'type', NOWHERE],
    query: words,
    pathPrefix: ['/'],
    path: ['/'],
    cause: [...new Set(graph.unresolved.map((row) => row.reason as string))].slice(0, 4),
    kind: [...new Set(graph.unresolved.map((row) => row.reason as string))].slice(0, 4),
    package: [...new Set(graph.nodes.flatMap((node) => (typeof node.meta?.package === 'string' ? [node.meta.package] : [])))].slice(0, 2),
    file: ['diff.json'],
    base: ['HEAD'],
    rule: [NOWHERE],
    since: ['7d'],
    yaml: ['- pattern: x'],
    code: ['x()'],
  };
  const several: Record<string, string> = { symbols: 'symbol', ids: 'id', queries: 'query', channels: 'channel', types: 'type' };
  return (name, schema) => {
    if (schema.enum !== undefined) return schema.enum;
    if (schema.type === 'boolean') return [true, false];
    // Bounds: the variants below ask for one row, and for the next page.
    if (schema.type === 'integer') return name === 'limit' || name === 'top' || name === 'samples' || name === 'depth' ? [1] : [];
    if (schema.type === 'array') {
      if (schema.items?.enum !== undefined) return schema.items.enum.map((value) => [value]);
      const one = named[several[name] ?? ''];
      // Several at once: found, and one found nowhere beside them.
      if (one !== undefined) return [one.slice(0, 3), [...one.slice(0, 1), NOWHERE]];
      return named[name] === undefined ? undefined : [named[name]];
    }
    return named[name];
  };
};

/** The ways one question is asked: compact and whole, every level of detail, one row and the page after it. */
const VARIANTS: readonly Args[] = [{}, { verbose: true }, { detail: 0 }, { detail: 2 }, { detail: 2, verbose: true }, { maxNodes: 1 }, { maxNodes: 1, offset: 1, verbose: true }];

/** The fields of an answer its schema does not name, by where they are: what the client's own message leaves out. */
const undeclaredIn = (root: Schema, value: unknown): string[] => {
  const walk = (schema: Schema | undefined, at: unknown, path: string): string[] => {
    if (schema === undefined) return [];
    if (typeof schema.$ref === 'string') return walk((root.definitions as Record<string, Schema>)[schema.$ref.split('/').at(-1) as string], at, path);
    if (Array.isArray(schema.allOf)) return (schema.allOf as Schema[]).flatMap((part) => walk(part, at, path));
    if (Array.isArray(schema.anyOf)) return (schema.anyOf as Schema[]).map((part) => walk(part, at, path)).sort((a, b) => a.length - b.length)[0] ?? [];
    if (Array.isArray(at)) return at.flatMap((item) => walk(schema.items, item, `${path}[]`));
    if (typeof at !== 'object' || at === null) return [];
    return Object.entries(at).flatMap(([key, held]) => {
      const declared = schema.properties?.[key];
      if (declared !== undefined) return walk(declared, held, `${path}.${key}`);
      return schema.additionalProperties === false ? [`${path}.${key}`] : [];
    });
  };
  return [...new Set(walk(root, value, ''))];
};

interface Asked {
  /** What the client refused, by tool and field, each with the first question that did. */
  refused: Map<string, string>;
  /** The tools whose schema was held against an answer, and those that said they were stale or unread. */
  checked: Set<string>;
  marked: Set<string>;
  /** Tools with an input there is no value for. */
  unknown: string[];
  asked: number;
}

const askEverything = async (project: string, stale: boolean): Promise<Asked> => {
  const graph = graphOf(project);
  const { client, tools } = await connect(project, graph, stale);
  const values = valuesFor(graph);
  const run: Asked = { refused: new Map(), checked: new Set(), marked: new Set(), unknown: [], asked: 0 };

  /** Asks one question in the ways given, and says whether it was answered with anything but an error. */
  const ask = async (tool: Tool, args: Args, variants: readonly Args[]): Promise<boolean> => {
    let answered = false;
    for (const variant of variants) {
      const params = { name: tool.name, arguments: { ...args, ...variant } };
      run.asked += 1;
      try {
        const reply = await client.callTool(params);
        if (reply.isError === true) continue;
        answered = true;
        const answer = reply.structuredContent as Args | undefined;
        if (tool.outputSchema === undefined) continue;
        run.checked.add(tool.name);
        if (answer?.stale !== undefined || (typeof answer?.unread === 'object' && answer.unread !== null)) run.marked.add(tool.name);
      } catch (cause) {
        // Asked again without the check, to say which field it was.
        const reply = await client.request({ method: 'tools/call', params }, CallToolResultSchema);
        const fields = tool.outputSchema === undefined ? [] : undeclaredIn(tool.outputSchema as Schema, reply.structuredContent);
        const said = `${tool.name}: ${fields.length === 0 ? (cause as Error).message : fields.join(', ')}`;
        if (!run.refused.has(said)) run.refused.set(said, JSON.stringify(params.arguments));
        answered = true;
      }
    }
    return answered;
  };

  for (const tool of tools) {
    const inputs = Object.entries((tool.inputSchema.properties ?? {}) as Record<string, Schema>);
    const required = tool.inputSchema.required ?? [];
    const pools = inputs.map(([name, schema]) => [name, values(name, schema)] as const);
    run.unknown.push(...pools.flatMap(([name, pool]) => (pool === undefined ? [`${tool.name}.${name}`] : [])));
    // Each input alone, beside what the tool requires; then the first questions answered, each with every other input.
    const base = Object.fromEntries(required.slice(1).map((name) => [name, pools.find(([known]) => known === name)?.[1]?.[0]]));
    const subjects: Args[] = [];
    const alone: Args[] = [...(required.length === 0 ? [{}] : []), ...pools.flatMap(([name, pool]) => (required.length > 0 && name !== required[0] ? [] : (pool ?? []).map((value) => ({ ...base, [name]: value }))))];
    // A tool that lists no schema can be refused nothing: asked a little. One that gains a schema is asked all of it.
    if (tool.outputSchema === undefined) {
      for (const args of alone.slice(0, 2)) await ask(tool, args, VARIANTS.slice(0, 1));
      continue;
    }
    // The first two questions answered are asked every way; the others each one way, in turn.
    let turn = 0;
    const inTurn = (): Args[] => [VARIANTS[turn++ % VARIANTS.length] as Args];
    for (const args of alone) if (await ask(tool, args, subjects.length < 2 ? VARIANTS : inTurn())) subjects.push(args);
    for (const subject of subjects.slice(0, 2)) {
      for (const [name, pool] of pools) for (const value of name in subject ? [] : (pool ?? []).slice(0, 3)) await ask(tool, { ...subject, [name]: value }, inTurn());
    }
  }
  return run;
};

describe('every structured answer fits the output schema its tool lists, as the SDK’s client checks it (R237)', () => {
  for (const project of PROJECTS) {
    for (const stale of [true, false]) {
      it(`${project}, ${stale ? 'its files changed since the build' : 'as built'}`, async () => {
        const run = await askEverything(project, stale);
        expect(run.unknown, 'an input with no value to ask it with: add some to valuesFor').toEqual([]);
        expect(Object.fromEntries(run.refused)).toEqual({});
        expect(run.asked).toBeGreaterThan(200);
        // Nothing passes by never being checked: on the whole project every tool with a schema answers, and says what moved.
        if (project !== 'multi-repo') return;
        const { tools } = await clients.at(-1)!.listTools();
        const held = tools.filter((tool) => tool.outputSchema !== undefined).map((tool) => tool.name);
        expect([...run.checked].sort()).toEqual([...held].sort());
        expect([...run.marked].sort()).toEqual(stale ? [...held].sort() : []);
      }, 120_000);
    }
  }

  it('names in unread a submodule that was not checked out (R233)', async () => {
    const { client } = await connect('multi-repo', graphOf('multi-repo'), true);
    for (const [name, args] of [['dead', {}], ['findings', {}], ['cant_follow', {}], ['search', { query: 'order' }], ['find_symbol', { query: 'order' }], ['list_entries', {}]] as const) {
      const { structuredContent } = await client.callTool({ name, arguments: args });
      expect(structuredContent, name).toMatchObject({ unread: { absent: expect.arrayContaining([expect.stringMatching(/\/libs\/kept$/)]), fix: expect.stringContaining('git submodule update --init -- libs/kept') } });
    }
  });
});
