import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readGraphFile, resolveNodeId } from '../../../../scripts/fixture-nodes.mjs';
import { createFlowatlasServer, INSTRUCTIONS, INSTRUCTIONS_MAX } from '../server.js';
import { UPFRONT_DESCRIPTION_MAX } from '../upfront.js';
import { MAX_ASKED } from './common.js';
import type { FlowNode } from '../query/types.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXTURE = join(ROOT, 'fixtures', 'multi-repo');
const CONFIG = join(FIXTURE, 'flowatlas.config.json');

/**
 * The graph the server is about to answer from, read as data.
 *
 * The questions below are about requests, and a request's id carries the line
 * it was written at. Asking for it by the client method that makes it means
 * adding a line to a fixture moves the snapshots, which are regenerated, and
 * moves nothing here.
 */
const graph = readGraphFile(join(FIXTURE, '.flowatlas', 'project-graph.json'));

/** The one request the named client method makes. */
const requestIn = (method: string): string =>
  resolveNodeId(graph, { type: 'http_out', calledBy: method });

let client: Client;

const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
  const response = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as {
    content: Array<{ text: string }>;
  };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  // Every tool (P201): the questions below are about each of them, listed for this graph or not.
  const server = createFlowatlasServer({ configPath: CONFIG, allTools: true });
  await server.connect(serverSide);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
});

/** Every node in a tree, so an assertion can be made about all of them. */
const flatten = (node: FlowNode): FlowNode[] => [
  node,
  ...node.children.flatMap((child) => flatten(child)),
];

describe('the tools a session is offered', () => {
  it('are exactly the twenty-seven the project promises', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'cant_follow',
      'check_change',
      'check_contract',
      'check_rules',
      'dead',
      'describe_for_prompt',
      'find_symbol',
      'findings',
      'get_flow',
      'get_source',
      'get_spec',
      'get_type',
      'hot_paths',
      'impact',
      'list_entries',
      'never_seen',
      'search',
      'slow_steps',
      'start_here',
      'test_pattern',
      'trace_for',
      'type_usage',
      'undeclared_failures',
      'what_changed',
      'who_calls',
      'who_consumes',
      'who_emits',
    ]);
  });

  it('each describe what they are for', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) expect(tool.description?.length ?? 0).toBeGreaterThan(40);
  });

  it('are all read-only, closed-world and idempotent, each with a title', async () => {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      expect(tool.annotations, tool.name).toEqual({ readOnlyHint: true, openWorldHint: false, idempotentHint: true });
      expect(tool.title, tool.name).toBeTruthy();
    }
  });

  /**
   * What an assistant reads before its first call (P93): each tool's name,
   * description and input schema, which is what a client hands the model.
   * Output schemas, titles and annotations are for the client and go in the
   * second, wider ceiling, so neither part can creep back unnoticed.
   *
   * Raised by P95, which added three tools (`dead`, `findings`,
   * `type_usage`) and a `scope`: 7,977 and 20,900 before, 9,595 and 27,382
   * after, with the text of the new tools cut first. The part a model reads
   * grew by what the three tools say and the inputs they take; the rest is
   * their output schemas, which the client checks every answer against.
   * P96 gave `what_changed` its `verdict` and said so in its description:
   * 9,659 and 27,446, inside both ceilings. P120 gave `start_here`'s
   * output schema `staleDocs`: 9,659 and 27,476. Its prompts and resources are
   * listed apart (`prompts/list`, `resources/list`) and cost the tool list
   * nothing.
   *
   * Raised again by P121, which added `test_pattern` (three inputs, no output
   * schema) and one clause of the instructions: about 450 characters read,
   * about 500 in all. With P96 beside it, 10,100 and 28,037. With P120's
   * `staleDocs` beside it, 10,100 and 28,067.
   *
   * Raised by P105, which added three tools (`slow_steps`, `hot_paths`,
   * `trace_for`): 9,595 and 27,382 before, 10,802 and 29,040 after. Each
   * says one short sentence and takes only the bounds it needs, with no
   * output schema; how the three chain is said once in the instructions,
   * which are not part of this count. Three tools' names, inputs and the
   * schema header the SDK writes for each cannot fit in the hundred
   * characters left, so both ceilings move by what the three cost and the
   * same margin as before.
   *
   * Raised by P106, which added one tool (`undeclared_failures`): 10,802 and
   * 29,040 before, 11,259 and 29,649 after. It says one short sentence and
   * takes the four bounds the ticket names (`service`, `minCount`, `minHits`,
   * `limit`), with no output schema; the fields it adds to `get_flow` and
   * `describe_for_prompt` are in answers, not in the list. The 457
   * characters of one tool cannot fit in the hundred left, so both ceilings
   * move by what it costs and the same margin as before.
   *
   * The two lines met (P121 with P120 and P96 beside it on one side, P105
   * and P106 on the other): twenty-three tools, 11,764 and 30,334, each
   * ceiling the measured size rounded up to the next 50.
   *
   * Raised by P110, which added one tool (`never_seen`) and the blind-spot
   * groups `cant_follow` lists under `seen-not-in-code`: 11,259 and 29,649
   * before, 11,696 and 30,274 after. The tool says one short sentence and
   * takes the five bounds the ticket names (`since`, `service`, `kind`,
   * `confidence`, `limit`), with no output schema; `cant_follow`'s schema
   * gained one loosely typed list (`seen`), and the evidence `dead` adds and
   * `confirmedBy` on `get_flow` and `who_calls` are in answers, not in the
   * list. 437 characters of one tool cannot fit in the ninety left, so both
   * ceilings move by what it costs and the same margin as before.
   *
   * The two lines met again (P110 with P109 and P108 on one side; P141, P112
   * and the docs and page tickets on the other): twenty-four tools, 12,201
   * and 30,959, each ceiling the measured size rounded up to the next 50.
   *
   * Raised by P122, the full list only: `start_here`'s output schema gained
   * `missingRepos` (the repositories probably missing, by name, with the
   * directories that look like each), about 200 characters a client checks
   * answers against and no model reads, and `describe_for_prompt`'s `id`
   * says it takes `file:line` (11 characters read). 11,775 and 30,550: the
   * read ceiling holds, the full one moves to the next 50 above.
   *
   * The two lines met once more (P122 on one side; P108 to P110, P134, P142 and
   * P143 on the other): twenty-four tools, 12,212 and 31,175, each ceiling
   * the measured size rounded up to the next 50.
   *
   * And again (P113 on one side, whose `check_contract` takes an entry id and
   * says it carries `traffic`, 16 characters; P111, P122, P134 and P142 on the
   * other): twenty-four tools, 12,228 and 31,191, each ceiling the measured
   * size rounded up to the next 50, so neither moves.
   * Raised by P114, which adds the tool its ticket asks for, `check_rules`
   * (inputs `rule`, `service`, `maxNodes`, `offset`, a one-line description),
   * and the optional `rules` counts on `start_here`'s output schema: 10,063
   * and 28,200 after, from 9,659 and 27,446, ceilings set about a hundred over
   * as before. A tool cannot be added inside 41 characters, and nothing in
   * the others could give back 400 without losing a parameter's meaning.
   * P117 fits inside them: `what_changed` took `file` (a check document) and
   * said so in its description, and `start_here`'s output schema gained
   * `checks`, one line rather than a record because a record does not fit:
   * 10,092 and 28,256.
   *
   * Raised by P118, which adds the tool its ticket asks for, `get_spec`
   * (inputs `service`, `kind`, `path`, `maxChars`, a one-line description, no
   * output schema: the answer is a document's text, which a schema would only
   * call a string), and `withSpec` on `describe_for_prompt`: 10,564 and 28,880,
   * from 10,092 and 28,256, ceilings set just over. What `path` takes is said
   * once in the instructions rather than on the input. Neither fits inside the
   * eight characters P117 left, and nothing in the others could give back 470
   * without losing a parameter's meaning.
   *
   * The two lines met (P114 to P119 and P193 to P197 on one side, 10,600 and
   * 28,900; P120, P121, P105 to P113, P122 and the page tickets on the other,
   * 12,250 and 31,200): twenty-six tools, 13,133 and 32,625, each ceiling the
   * measured size rounded up to the next 50.
   *
   * P201 lists only the tools a project can answer, and this is every tool
   * (`allTools`), so these ceilings stay the whole list's. `start_here`'s
   * output schema gained `hidden` (the tools not listed, as one line), 27
   * characters a client checks answers against and no model reads: 13,133
   * and 32,652, the read ceiling holds and the full one moves to the next 50
   * above. What a project without an observed file or rules is offered is
   * measured below.
   *
   * P229 gave `get_flow` its `to` (the shortest ways to a node, instead of a
   * path tool of its own): one clause on the description and the input, its
   * meaning said once in the instructions. 13,192 read and 32,711 in all (19
   * tools: 10,140 and 28,602), and the ceilings move
   * to the next 50 above, here and below.
   *
   * P230 and P236 gave `start_here`'s output schema `moved` (a checkout on
   * another commit than the graph) and `pulled` (the graph is the team's): one
   * line each, which a client checks answers against and no model reads.
   * 13,192 read as before; 32,764 and 28,655 in all, the full ceilings to the
   * next 50.
   *
   * P360 gave the output schemas of `who_emits`, `who_consumes` and `dead`
   * `channelUsed` (the channel a name written with placeholders denotes), one
   * field each that a client checks answers against and no model reads; what
   * a channel argument accepts is said once in the instructions. 13,192 read
   * as before; 32,867 and 28,758 in all, the full ceilings to the next 50.
   *
   * P358 gave `who_emits` and `who_consumes` a `type` (one type of message on
   * the channel) and `search` the kind `messages`, what each takes said once
   * in the instructions; their output schemas gained the type asked, the
   * types a channel carries, `unselected` with its `sureness`, the publishes
   * whose type was not read, and on each handler where and how it chose the
   * type. 13,344 read and 33,964 in all (19 tools: 10,292 and 29,855), the
   * ceilings to the next 50, here and below.
   *
   * Lowered by P366, which lists the shared inputs (`detail`, `maxNodes`,
   * `offset`, `service`) with their type alone, their meaning and defaults
   * said once in the instructions, and drops the `$schema` header the SDK
   * writes on each input schema; the descriptions took what the instructions
   * no longer say about one tool. 11,296 read and 31,916 in all, from 13,344
   * and 33,964; the ceilings at the next 50 above.
   *
   * Then P365 gave every tool but `get_source` `verbose` (28 characters a tool),
   * and listed output schemas that require no field, since a compact answer
   * may leave any out: 12,021 read and 31,642 in all after both; the ceilings just above.
   *
   * And P364 let `dead`, `find_symbol`, `search`, `get_type` and `who_calls`
   * take several inputs at once (`ids`, `queries`, `types`, `symbols`, each
   * an undescribed list of at most 20, said once in the instructions),
   * and gave the output schemas `reach`, `from`, `ways` and `walkCut` on the
   * rows of code, `complete` and `left` on the lists and `answers` for
   * several: measured after all three, the ceilings just above, here and below.
   *
   * Then P367 said in impact's description what it lists now (the ways in
   * on the calling side with `via`, the `maybe` rows) and that detail 1 is
   * enough, and gave the rows of code `gap` and `behind` and the five words of
   * `reach` in the output schemas: 12,443 read and 34,470 in all, 30,734 for
   * the nineteen tools below; the ceilings moved to them, rounded up to the
   * next 50.
   *
   * Then P368 gave `who_emits` and `who_consumes` a `field`, `check_contract`
   * a `channel`, a `type`, a `field` and a description of what it answers on
   * a route and on a channel, `search` the kind `fields`, and the output
   * schemas `field`, `readIn`, `reads` and `sends`: 12,855 read and 35,179 in
   * all, 31,443 for the nineteen tools below; the ceilings moved by that, to
   * the next 50.
   *
   * And P372 gave `impact` its `channel` input and said `throughChannels` in its
   * description: 12,555 read, 34,582 in all, 30,846 for the nineteen tools; the ceilings
   * moved to them, rounded up to the next 50 (the second with room for the
   * next). Measured with both: 12,967 read, 35,291 in all, 31,555 for the
   * nineteen tools; the ceilings just above.
   *
   * P375 gave `list_entries` `in` (a class, a method or a file: its own ways in)
   * and `reach` (one verdict), and said in the descriptions of `impact`, `dead`
   * and `list_entries` what `by` and `rowsVia` are, that `dead` on a class or a
   * file judges each way in it declares, and that `in` lists a class's own:
   * 13,312 read, 36,070 in all, 32,334 for the nineteen tools; the ceilings moved to them,
   * rounded up to the next 50.
   *
   * P378 let `impact`'s `channel` name a consumer of `throughChannels` too, for
   * all of its channels, and said so on the input: 13,344 read, 36,102 in all,
   * 32,366 for the nineteen tools; the last two ceilings moved to the next 50.
   * P377 said in the output schemas of `find_symbol` and `get_source` where a
   * method's requests land (`requests`, `requestsUnjoined`, `requestsMore`),
   * and in `get_flow`'s `entry` that it takes any name: 13,314 read, 36,564 in
   * all, 32,828 for the nineteen tools. Together with P378, 32,852 for the
   * nineteen, the ceiling moved to the next 50.
   *
   * P380 marks the nine core tools to load upfront (`_meta`, 30 characters
   * each, not read by the model), lists no lower bound that says nothing
   * (`minItems: 1`, `minLength: 1`, `minimum: 0` or `1`) and shortens the
   * descriptions of `search`, `list_entries`, `who_consumes`,
   * `check_contract` and `dead`: 12,904 read, 36,488 in all (36,146 without
   * the marks), 32,848 for the nineteen; the ceilings moved to the next 50
   * above.
   *
   * P387 added one tool, `check_change`, listed only where the command line
   * hands the server its checker (never upfront): one sentence, two inputs
   * undescribed beside the shared bounds, and the output schema it shares
   * with `what_changed`: 13,451 read, 37,176 in all; both ceilings moved to
   * the next 50 above.
   */
  /**
   * The instructions are re-sent on every turn (P366): 6,435 characters
   * before, 2,131 after, with room under the ceiling for a line or two that
   * describes a field every answer carries. P380 left out what the core
   * tools, loaded upfront beside them, say themselves: 2,493 to 2,384.
   *
   * P382 says each question with its one call, where chains began by looking
   * the id up, and checks every variant a server starts in: started on a
   * database alone, with no code to serve and its own last line, it sent
   * 2,535 characters, past the ceiling no test measured it against. Now
   * 2,341 from a configuration (2,368 with the pattern tester, 2,384 before), 2,428 from a database alone, 2,455 from a
   * database with the pattern tester. P420 names `dead` with a service and a
   * kind for what is dead: 2,367 to 2,388 from a configuration, 2,454 to
   * 2,475 at the longest. The line every answer needs (`reach`,
   * `complete`, the plural keys) is in the first 2,048 characters, all a
   * client before Claude Code v2.1.296 kept. P427 says there what the block
   * in AGENTS.md said again (independent calls in one turn) and what the
   * listing no longer lists (`verbose`, `detail`, `maxNodes`, the plural
   * keys' 20), and names search and list_entries alone and the tools not
   * listed by when they come: 2,392 to 2,338 with the pattern tester, 2,479
   * to 2,425 at the longest.
   */
  it('come with instructions that fit their ceiling in every variant, a call for each question, and no lookup first (P382)', async () => {
    expect(INSTRUCTIONS.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
    expect(INSTRUCTIONS_MAX).toBeLessThan(UPFRONT_DESCRIPTION_MAX);
    expect(client.getInstructions()).toBe(INSTRUCTIONS);
    // P420: what is dead is one call with the service and a kind, where an agent listed the ways in first.
    for (const said of ['who calls this: who_calls({symbol})', 'what is dead: dead({service, kind} or {id})', 'does each side send what the other reads: check_contract', 'a route said aloud', 'impact first', 'loads by ToolSearch', 'Only the tools this project can answer', '`detail` 0', 'start_here a project you do not know'])
      expect(INSTRUCTIONS).toContain(said);
    for (const gone of ['find_symbol -> who_calls', 'list_entries -> get_flow', 'Begin with']) expect(INSTRUCTIONS).not.toContain(gone);
    // P427: the habit the block a team's AGENTS.md no longer repeats, and the plural keys' bound the listing no longer says.
    expect(INSTRUCTIONS).toContain(`Independent calls go in one turn; up to ${MAX_ASKED} names in one call: who_calls and impact \`symbols\``);
    expect(INSTRUCTIONS.indexOf('`complete: true` is the whole answer')).toBeLessThan(2048 - 200);
    expect(INSTRUCTIONS.indexOf('get_type `types`')).toBeLessThan(2048);
    const db = join(FIXTURE, '.flowatlas', 'graph.db');
    const variants: Array<[string, Parameters<typeof createFlowatlasServer>[0]]> = [
      ['a configuration with the tester', { configPath: CONFIG, patternTester: async () => ({ rules: [] }) }],
      ['a database alone', { dbPath: db }],
      ['a database alone with the tester', { dbPath: db, patternTester: async () => ({ rules: [] }) }],
    ];
    for (const [name, options] of variants) {
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await createFlowatlasServer({ toolsPollMs: 0, ...options }).connect(serverSide);
      const other = new Client({ name: 'test', version: '0' });
      await other.connect(clientSide);
      try {
        const said = other.getInstructions() ?? '';
        expect(said.length, name).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
        if (name.startsWith('a database')) {
          expect(said, name).toContain('This server serves no code');
          expect(said, name).not.toContain('get_source');
        }
      } finally {
        await other.close();
      }
    }
  });

  /**
   * P381 grew them by the inputs that say several or filter (impact's
   * `symbols`, who_calls' and impact's `callersIn`, who_consumes' and
   * who_emits' `channels`, list_entries' `called`) and by the output schemas
   * that answer several channels and say `callers` and `throughDead`, the core
   * descriptions trimmed so the upfront listing stays under its ceiling.
   *
   * What a model reads of the listing is each tool's name, description and
   * input schema; an output schema never reaches it (Claude Code hands it
   * the structured content, not the schema it fits), so the ceilings measure
   * what is read, and the output schemas have a ceiling of their own for the
   * client. P382 gave get_source `whole` and `verbose` and dropped its output
   * schema, and named a route and a type alone on check_contract: 13,011
   * read (12,904 before) and 18,896 of output schemas, each ceiling the next
   * 50 above.
   */
  it('cost less to read than they did', async () => {
    const { tools } = await client.listTools();
    const read = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
    // P381 to P391 together (check_change, impact's symbols and callersIn, list_entries' called, answer fields): 13,626 read.
    // P395 gives findings `severity`, its contract warnings counted unless asked: 13,731.
    // P427 lists no `detail`, `maxNodes` or `verbose` that says only its type, nor the plural keys' 20, and only the
    // kinds of way in the graph holds: 11,872.
    expect(read.length).toBeLessThan(11900);
    const output = JSON.stringify(tools.map(({ name, outputSchema }) => ({ name, outputSchema })));
    // P384 findings, P387 check_change and P391 answer fields: 20,225 of output schemas, which the model never reads.
    // P393 says where a row's code ends (`endLine`), how to confirm a maybe (`confirm`, in every reached row) and one
    // `requests` list: 21,457, which the model never reads either. P395's findings `warnings`: 21,561.
    // P403 declares on every output schema what the boundary may add (a size cut's `complete`, `left`, `next`,
    // `nextOffset`, and `settled` on who_consumes and who_emits) and who_consumes' `selectionUnread`: 22,409.
    // P404 gives who_consumes and who_emits `alsoOn` (the other channels a type is sent on) and `selectionUnread` a
    // place's `service`, `in` and `handedBy`: 22,975, which the model never reads.
    // P405 names each `alsoOn` reader with its line (`senders` in who_emits), counts the rest in `alsoOnRest`, and adds
    // `readsNothing` to who_consumes and its rows and `rawPath` to list_entries' rows: 23,551, which the model never reads.
    // P406 says on a row the tables its method writes (`writes`) and on a dead route its declared path: 23,657.
    // P407 says on who_consumes' and who_emits' rows how a pattern joined them (`via`, `pattern`, `maybe`), and on a
    // pattern's channel the pattern and the channels it `selects`; P413 and P414 give start_here `added` and `behind`,
    // one line each. The model never reads output schemas. R204 keeps how a handler reached through a pattern
    // chooses its type under `selectedVia` on who_consumes' rows: 24,506. P419 declares dead's `judged` and `reasons`,
    // which a compact list says: 24,786. P423 declares `lands` on search's and find_symbol's rows: 24,888. P425
    // declares a row's `unread` and `settled` on find_symbol and search: 24,971. R223 declares findings' `notesAre`,
    // what its notes are in words: 25,000. R237 declares `stale` and `unread` on all eleven, whole, since a client that
    // checks answers refused every one given after an edit: 30,071. R233 declares `absent` in `unread` on the same
    // eleven, the submodules that are not checked out: 30,643. P441 declares `hint` on a place of cant_follow, where
    // the places of one cause do not all say the same: 30,668, the ceiling to the next 50.
    expect(output.length).toBeLessThan(30700);
  });

  /**
   * What every tool shares is said once (P366): a shared input keeps only its
   * type, and only where its bounds are the shared ones; a tool whose bound
   * differs says what differs. The full schema still checks every call.
   *
   * P427 leaves out `detail`, `maxNodes` and `verbose` where they say nothing
   * but their type: the instructions say them, and every tool still takes
   * them. `offset` (a cut answer's `next` pages with it) and `service` stay
   * listed by type.
   */
  it('list the shared inputs by type alone, leave out those the instructions say alone, and list what differs from them', async () => {
    const { tools } = await client.listTools();
    const input = (name: string) => tools.find((tool) => tool.name === name)?.inputSchema as { $schema?: string; properties: Record<string, unknown> };
    for (const tool of tools) expect((tool.inputSchema as { $schema?: string }).$schema).toBeUndefined();
    expect(input('list_entries').properties).toMatchObject({ offset: { type: 'integer' }, service: { type: 'string' } });
    for (const tool of tools) for (const unlisted of ['detail', 'verbose']) expect(input(tool.name).properties[unlisted], `${tool.name} ${unlisted}`).toBeUndefined();
    expect(input('list_entries').properties['maxNodes']).toBeUndefined();
    expect(input('get_flow').properties['maxNodes']).toEqual({ default: 60, type: 'integer' });
    expect(input('trace_for').properties['maxNodes']).toEqual({ default: 60, type: 'integer', maximum: 200 });
    for (const said of ['`verbose: true`', '`detail` 0', '`maxNodes` caps rows (150 unless said)', 'pass it as `offset`']) expect(INSTRUCTIONS).toContain(said);
    // Unlisted, still checked against the full schema, and still taken.
    const refused = await client.callTool({ name: 'list_entries', arguments: { detail: 9 } });
    expect(refused.isError).toBe(true);
    const taken = await client.callTool({ name: 'list_entries', arguments: { detail: 0, maxNodes: 2 } });
    expect(taken.isError).toBeFalsy();
    expect((JSON.parse((taken.content as Array<{ text: string }>)[0]!.text) as { entries: unknown[] }).entries.length).toBeLessThanOrEqual(2);
  });

  /**
   * The kinds of way in list_entries lists are the graph's own (P427): the
   * full schema names every kind any reader makes, most of them in no one
   * project. A kind the graph does not hold is still taken, and answers no
   * row.
   */
  it('list only the kinds of way in the graph holds on list_entries, and still take any kind', async () => {
    const { tools } = await client.listTools();
    const kind = (tools.find((tool) => tool.name === 'list_entries')?.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties['kind'];
    const held = [...new Set((graph.nodes as ReadonlyArray<{ type: string; kind?: string }>).filter((node) => node.type === 'entry').map((node) => node.kind))].sort();
    expect([...(kind?.enum ?? [])].sort()).toEqual(held);
    expect(held).not.toContain('scene_step');
    const answered = await client.callTool({ name: 'list_entries', arguments: { kind: 'scene_step' } });
    expect(answered.isError).toBeFalsy();
  });

  /**
   * The list a project with no observed file, no rules and no diff is
   * offered, as `flowatlas mcp` serves it (with the pattern tester): the
   * multi-repo graph without the five run-time tools, `check_rules` and
   * `what_changed` (P201). Nineteen tools, 10,081 and 28,543 against the
   * whole list's 13,133 and 32,652, each ceiling the measured size rounded
   * up to the next 50.
   */
  it('cost less again where the project cannot answer every tool (P201)', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createFlowatlasServer({ configPath: CONFIG, toolsPollMs: 0, patternTester: async () => ({ rules: [] }) }).connect(serverSide);
    const plain = new Client({ name: 'test', version: '0' });
    await plain.connect(clientSide);
    try {
      const { tools } = await plain.listTools();
      expect(tools).toHaveLength(19);
      const read = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
      // What the model reads of the nineteen (P382): 10,428, where this measured the output schemas too.
      // With P381 to P391: 10,496 read; with findings' `severity` (P395), 10,601.
      // P427, the shared inputs the instructions say alone left out: 9,120.
      expect(read.length).toBeLessThan(9150);
    } finally {
      await plain.close();
    }
  });

  it('declare an output schema where the shape of the answer is settled', async () => {
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => tool.outputSchema !== undefined).map((tool) => tool.name).sort()).toEqual([
      'cant_follow',
      'dead',
      'find_symbol',
      'findings',
      'get_type',
      'list_entries',
      'search',
      'start_here',
      'type_usage',
      'who_consumes',
      'who_emits',
    ]);
  });

  /** Every recorded answer, of every suite, against the schema of the tool that gave it. */
  it('answer every snapshot in the shape their output schema declares', async () => {
    const { tools } = await client.listTools();
    const validator = new AjvJsonSchemaValidator();
    const schemas = new Map(tools.flatMap((tool) => (tool.outputSchema === undefined ? [] : [[tool.name, validator.getValidator(tool.outputSchema)] as const])));
    let checked = 0;
    for (const suite of ['multi-repo', 'nest-check-through-helper', 'loops-worth-fixing', 'cant-follow', 'multi-repo-plumbing']) {
      const dir = join(ROOT, 'fixtures', suite, 'expected.mcp');
      for (const file of readdirSync(dir)) {
        const validate = schemas.get(file.split('.')[0]!);
        const answer = JSON.parse(readFileSync(join(dir, file), 'utf8'));
        if (validate === undefined || 'error' in answer) continue;
        const result = validate(answer);
        expect(result.valid, `${suite}/${file}: ${result.errorMessage ?? ''}`).toBe(true);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(10);
    // Strict, so a field nobody declared fails rather than slipping through.
    expect(schemas.get('list_entries')!({ entries: [], total: 0, extra: 1 }).valid).toBe(false);
  });

  it('carry the answer as structuredContent too, the same document as the text', async () => {
    const reply = (await client.callTool({ name: 'list_entries', arguments: { verbose: true, maxNodes: 2 } })) as {
      content: Array<{ text: string }>;
      structuredContent?: unknown;
    };
    expect(reply.content[0]!.text).not.toContain('\n');
    expect(reply.structuredContent).toEqual(JSON.parse(reply.content[0]!.text));
  });
});

describe('reading a list a page at a time', () => {
  it('says where the next page starts, and that page holds the next rows', async () => {
    const all = await call('list_entries', {});
    const first = await call('list_entries', { maxNodes: 2 });
    expect(first.nextOffset).toBe(2);
    expect(first.total).toBe(all.total);
    expect(first.next[0]).toBe('list_entries({maxNodes: 2, offset: 2})');
    const second = await call('list_entries', { maxNodes: 2, offset: 2 });
    expect(second.entries.map((entry: { id: string }) => entry.id)).toEqual(
      all.entries.slice(2, 4).map((entry: { id: string }) => entry.id),
    );
    expect(second.nextOffset).toBe(4);
  });

  it('answers a page past the end with no rows, the total, and no next page', async () => {
    const past = await call('list_entries', { offset: 500 });
    expect(past.entries).toEqual([]);
    expect(past.total).toBeGreaterThan(0);
    expect(past.nextOffset).toBeUndefined();
    expect(past.truncated).toBeUndefined();
  });

  it('pages find_symbol, impact and the ends of a channel the same way', async () => {
    const found = await call('find_symbol', { query: 'orders', maxNodes: 1 });
    expect(found.nextOffset).toBe(1);
    expect((await call('find_symbol', { query: 'orders', maxNodes: 1, offset: 1 })).matches[0].id).not.toBe(found.matches[0].id);
    const symbol = 'orders#src/orders/orders.service.ts:OrdersService.findOne';
    const impact = await call('impact', { symbol, maxNodes: 1 });
    // Billing's call reaches it too (P209): its three ways in, and the two that reach billing. The web's
    // chain ends are written nowhere else in it (P370): counted as unreached, not listed. `POST /orders`, which
    // reaches billing only through `order.created`, is counted under throughChannels (P372).
    expect(impact).toMatchObject({ total: 6, nextOffset: 1 });
    expect(impact.next[0]).toBe(`impact({symbol: ${JSON.stringify(symbol)}, maxNodes: 1, offset: 1})`);
    const emits = await call('who_emits', { channel: 'order.created', offset: 1 });
    expect(emits).toMatchObject({ producers: [], total: 1 });
  });

  it('pages search by kind, asking again only for the kinds that had more', async () => {
    const first = await call('search', { query: 'orders', limit: 1 });
    const cut = Object.keys(first.counts).filter((kind) => first.counts[kind] > 1);
    expect(cut.length).toBeGreaterThan(0);
    expect(first.nextOffset).toBe(1);
    expect(first.next[0]).toBe(`search({query: "orders", kinds: ${JSON.stringify(cut)}, limit: 1, offset: 1})`);
    const second = await call('search', { query: 'orders', limit: 1, offset: 1, kinds: cut });
    expect(second.results[cut[0]!][0].id).not.toBe(first.results[cut[0]!][0].id);
  });
});

describe('finding a way in', () => {
  it('lists the routes of one service', async () => {
    const listed = await call('list_entries', { service: 'billing' });
    expect(listed.entries.map((entry: { id: string }) => entry.id)).toEqual([
      'entry:billing:event:invoice.requested',
      'entry:billing:event:order.created',
      'entry:billing:http:GET:/invoices/:param',
      'entry:billing:http:POST:/invoices',
    ]);
  });

  it('narrows by kind and by path', async () => {
    const byKind = await call('list_entries', { service: 'billing', kind: 'http' });
    expect(byKind.entries).toHaveLength(2);
    const byPath = await call('list_entries', { pathPrefix: '/invoices' });
    expect(byPath.entries.map((entry: { id: string }) => entry.id)).toEqual([
      'entry:billing:http:GET:/invoices/:param',
      'entry:billing:http:POST:/invoices',
    ]);
  });

  it('says how many it left out', async () => {
    const listed = await call('list_entries', { maxNodes: 2 });
    expect(listed.entries).toHaveLength(2);
    expect(listed.truncated).toBe(`${listed.total - 2} more; next page offset 2`);
    expect(listed.total).toBeGreaterThan(2);
  });

  it('finds a symbol from half a name', async () => {
    const found = await call('find_symbol', { query: 'fetchOne' });
    expect(found.matches[0].id).toContain('OrdersClient.fetchOne');
  });

  it('finds a symbol from its initials', async () => {
    const found = await call('find_symbol', { query: 'ocf' });
    expect(found.matches.map((match: { label: string }) => match.label)).toContain(
      'OrdersClient.fetchOne',
    );
  });

  it('refuses to guess from one letter', async () => {
    expect(await call('find_symbol', { query: 'a' })).toEqual({ matches: [], note: 'query too short' });
  });
});

describe('following an entry across services', () => {
  it('crosses from one repository into another and reaches the data', async () => {
    const flow = await call('get_flow', {
      entry: 'entry:gateway:http:GET:/orders/:param',
      depth: 8,
    });
    const ids = flatten(flow.root).map((item) => item.node.id);

    expect(ids).toContain('entry:orders:http:GET:/orders/:param');
    expect(ids).toContain('table:orders#orders');
    expect(flow.unresolvedOnPath).toBe(0);
  });

  it('marks the hop between services for what it is', async () => {
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param' });
    const hop = flatten(flow.root).find(
      (item) => item.node.id === 'entry:orders:http:GET:/orders/:param',
    );
    expect(hop?.edge).toMatchObject({ type: 'http_calls', confidence: 'static' });
  });

  it('gives every edge in the answer a confidence', async () => {
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param', detail: 2 });
    for (const item of flatten(flow.root).slice(1)) {
      expect(item.edge?.confidence).toBeTruthy();
    }
  });

  it('offers the choices when a route name means two services', async () => {
    const flow = await call('get_flow', { entry: 'GET /orders/1' });
    expect(flow.candidates.map((item: { service: string }) => item.service)).toEqual([
      'gateway',
      'orders',
    ]);
    expect(flow.root).toBeUndefined();
  });

  it('suggests something when nothing matches', async () => {
    const flow = await call('get_flow', { entry: 'GET /nowhere' });
    expect(flow.error).toBe('nothing matches "GET /nowhere"');
    // Nothing near: the routes searched by path, never an empty list of suggestions (P377).
    expect(flow.suggestions).toBeUndefined();
    expect(flow.next).toEqual(['search({query: "GET /nowhere", kinds: ["routes"]})']);
  });

  it('stays within the node budget and says what it cut', async () => {
    const flow = await call('get_flow', {
      entry: 'entry:gateway:http:GET:/orders/:param',
      maxNodes: 5,
    });
    expect(flatten(flow.root).length).toBeLessThanOrEqual(5);
    // The node cap stopped it, so raising depth would change nothing (P92).
    expect(flow.truncated).toMatch(/^\d+ more nodes past maxNodes 5; raise maxNodes or ask get_flow on a child id$/);
    expect(flow.stoppedBy).toEqual(['maxNodes']);
  });

  it('shows sixty rows unless told otherwise, and stops at about twelve thousand characters (P92)', async () => {
    const { tools } = await client.listTools();
    const schema = tools.find((tool) => tool.name === 'get_flow')?.inputSchema.properties as Record<string, { default?: unknown }>;
    expect(schema['maxNodes']?.default).toBe(60);
    expect(schema['maxChars']?.default).toBe(12000);
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param', maxChars: 1500 });
    expect(flow.stoppedBy).toEqual(['maxChars']);
    expect(flow.truncated).toContain('past about 1500 characters; raise maxChars');
  });

  it('points next at the contract of the first HTTP crossing it reached (P92)', async () => {
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param' });
    const request = requestIn('gateway#src/clients/orders.client.ts:OrdersClient.fetchOne');
    expect(flow.next).toContain(`check_contract({from: ${JSON.stringify(request)}, to: "entry:orders:http:GET:/orders/:param"})`);
    expect(flow.next.indexOf(flow.next.find((hint: string) => hint.startsWith('check_contract')))).toBeLessThan(
      flow.next.findIndex((hint: string) => hint.startsWith('impact')),
    );
  });

  it('names the crossing it did not follow, and offers to follow it (P92)', async () => {
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param', maxNodes: 4 });
    expect(flow.crossingsLeft.length).toBeGreaterThan(0);
    expect(flow.next).toContain(`get_flow({entry: ${JSON.stringify(flow.crossingsLeft[0].to)}})`);
  });

  it('answers a request for source at level two, and says why', async () => {
    const flow = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param', detail: 3 });
    expect(flow.note).toBe('detail clamped to 2; use get_source');
    for (const item of flatten(flow.root)) expect(item.node).not.toHaveProperty('code');
  });

  it('shows the outgoing call that reaches nothing, and counts it', async () => {
    const flow = await call('get_flow', {
      entry: 'entry:gateway:http:POST:/orders/:param/cancel',
      detail: 2,
    });
    const dead = flatten(flow.root).find((item) => item.node.type === 'http_out');
    expect(dead?.node.meta?.['targetService']).toBe('orders');
    expect(flow.unresolvedOnPath).toBeGreaterThan(0);
  });
});

describe('the shortest ways from one node to another (P229)', () => {
  it('keeps only the steps on a shortest path, across the services, from a way in to a table', async () => {
    const path = await call('get_flow', { entry: 'entry:gateway:http:GET:/orders/:param', to: 'table:orders#orders' });
    const ids = flatten(path.root).map((item) => item.node.id);
    expect(ids[0]).toBe('entry:gateway:http:GET:/orders/:param');
    expect(ids.at(-1)).toBe('table:orders#orders');
    expect(ids).toContain('entry:orders:http:GET:/orders/:param');
    expect(path).toMatchObject({ to: 'table:orders#orders', pathsFound: 1, unresolvedOnPath: 0 });
    expect(path.length).toBe(ids.length - 1);
    expect(path.none).toBeUndefined();
    expect(path.next[0]).toBe('describe_for_prompt({id: "table:orders#orders"})');
  });

  it('starts anywhere, not only at a way in', async () => {
    const path = await call('get_flow', { entry: 'OrdersService.findOne', to: 'table:orders#orders' });
    expect(flatten(path.root).map((item) => item.node.label)).toEqual(['OrdersService.findOne', 'read orders', 'orders']);
  });

  it('says how far it looked and that the other way round holds, when asked the wrong way', async () => {
    const path = await call('get_flow', { entry: 'table:orders#orders', to: 'entry:gateway:http:GET:/orders/:param' });
    expect(path.pathsFound).toBe(0);
    expect(path.length).toBeNull();
    expect(path.none).toMatch(/^no path within 24 steps; searched \d+ nodes$/);
    expect(path.reverse).toMatchObject({ paths: 1 });
    expect(path.next).toEqual(['get_flow({entry: "entry:gateway:http:GET:/orders/:param", to: "table:orders#orders"})']);
  });

  it('names the candidates of an end that means two nodes, as the call that takes each', async () => {
    const path = await call('get_flow', { entry: 'GET /orders/1', to: 'table:orders#orders' });
    expect(path.entry).toBe('GET /orders/1');
    expect(path.candidates.map((item: { service: string }) => item.service)).toEqual(['gateway', 'orders']);
    expect(path.next[0]).toBe('get_flow({to: "table:orders#orders", entry: "entry:gateway:http:GET:/orders/:param"})');
  });
});

describe('working backwards', () => {
  it('finds the caller in another repository', async () => {
    const answer = await call('who_calls', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
      depth: 6,
    });
    const seen = new Set<string>();
    const walk = (nodes: FlowNode[]): void => {
      for (const item of nodes) {
        seen.add(item.node.id);
        walk(item.children);
      }
    };
    walk(answer.callers);
    expect(seen).toContain('entry:orders:http:GET:/orders/:param');
    expect(seen).toContain(
      requestIn('gateway#src/clients/orders.client.ts:OrdersClient.fetchOne'),
    );
  });

  it('names every entry that can reach a symbol, and whose they are', async () => {
    const answer = await call('impact', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
    });
    // Billing reads the order it invoices (P209), so every way into billing that writes an invoice
    // reaches it, and the gateway's and orders' ways in that reach billing do too.
    const ways = answer.entries.filter((entry: { reach: string }) => entry.reach !== 'maybe');
    expect(ways.map((entry: { id: string }) => entry.id).sort()).toEqual([
      'entry:billing:event:invoice.requested',
      'entry:billing:event:order.created',
      'entry:billing:http:POST:/invoices',
      'entry:gateway:http:GET:/orders/:param',
      'entry:gateway:http:POST:/orders/:param/invoice',
      'entry:orders:http:GET:/orders/:param',
    ]);
    expect(answer.entriesByService).toEqual({ billing: 3, gateway: 2, orders: 1 });
    // `POST /orders` publishes `order.created`, which billing's consumer takes before it reads the order back: it
    // calls none of the code, so it is counted beyond the channel, one call listing it (P372).
    expect(answer.throughChannels).toEqual([
      { consumer: 'consumer:billing#src/invoices/invoices.consumer.ts:InvoicesConsumer.onOrderCreated', channels: ['order.created'], ways: 1, sample: [{ id: 'entry:orders:http:POST:/orders', by: 'orders#src/orders/orders.controller.ts:OrdersController.create' }] },
    ]);
    const across = await call('impact', { symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne', channel: 'order.created' });
    expect(across.entries.map((entry: { id: string; via?: string }) => [entry.id, entry.via])).toEqual([['entry:orders:http:POST:/orders', 'channel order.created']]);
    // The ways in on the calling side say the crossing they come through; the target's own route says none (P367).
    expect(ways.find((entry: { id: string }) => entry.id === 'entry:gateway:http:GET:/orders/:param').via).toBe('GET /orders/:param (orders)');
    expect(ways.find((entry: { id: string }) => entry.id === 'entry:orders:http:GET:/orders/:param').via).toBeUndefined();
    // The web's chains end at a component no route shows and client methods nothing calls, whose names the web
    // writes nowhere else, in files with no step the reading could not follow: unreached, counted apart (P370).
    const maybes = answer.entries.filter((entry: { reach: string }) => entry.reach === 'maybe');
    expect(maybes).toEqual([]);
    expect(answer.unreached).toBe(5);
    expect(answer.maybe).toBeUndefined();
    // Every service the chain runs into, whether or not a way in was found
    // above it, because a change is visible in all of them (R03).
    expect(Object.keys(answer.reachedByService).sort()).toEqual(['billing', 'gateway', 'orders', 'web']);
    expect(answer.servicesWithoutEntry).toEqual(['web']);
  });

  it('answers what would break if a table changed', () => {
    // A table, a channel and a setting were all dead ends to the reverse walk,
    // so this used to return nothing at all (R03).
    return call('impact', { symbol: 'table:orders#orders' }).then((answer) => {
      expect(answer.reached).toBeGreaterThan(0);
      expect(answer.entries.length).toBeGreaterThan(0);
    });
  });

  it('says how much reaches a symbol even when no entry does', async () => {
    const answer = await call('impact', {
      symbol: 'gateway#src/clients/orders.client.ts:OrdersClient.fetchOne',
    });
    expect(answer.reached).toBeGreaterThan(0);
  });

  it('offers candidates rather than picking one', async () => {
    const answer = await call('who_calls', { symbol: 'findOne' });
    expect(answer.candidates.length).toBeGreaterThan(1);
  });

  it('asks the same tool again once per candidate (P94)', async () => {
    const answer = await call('who_calls', { symbol: 'findOne' });
    expect(answer.next).toEqual(
      answer.candidates.slice(0, 4).map((candidate: { id: string }) => `who_calls({symbol: ${JSON.stringify(candidate.id)}})`),
    );
    const impact = await call('impact', { symbol: 'findOne' });
    expect(impact.next.every((hint: string) => hint.startsWith('impact('))).toBe(true);
  });

  it('draws the tree to its depth and lists the ways in past it, never a cut to ask on from (P94, P376, P379)', async () => {
    const answer = await call('who_calls', { symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne', depth: 2 });
    // The route's two callers past the tree, the gateway's call and billing's (P209), are reached by the walk.
    expect(answer.truncated).toBeUndefined();
    expect(answer.frontier).toBeUndefined();
    expect(answer.waysIn.map((row: { id: string }) => row.id)).toContain('entry:gateway:http:GET:/orders/:param');
    expect(answer.complete).toBe(true);
    expect(answer.next.some((hint: string) => hint.startsWith('who_calls('))).toBe(false);
  });

  it('says nothing was cut when the walk ran out of callers', async () => {
    const answer = await call('who_calls', { symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne', depth: 16 });
    expect(answer.truncated).toBeUndefined();
    expect(answer.stoppedBy).toBeUndefined();
  });

  it('takes a route said with a real value, and answers each of the two services that serve it (P94, P381)', async () => {
    const answer = await call('who_calls', { symbol: 'GET /orders/123' });
    expect(answer.ambiguous).toContain('names 2 symbols');
    expect(answer.answers.map((one: { asked: string }) => one.asked).sort()).toEqual([
      'entry:gateway:http:GET:/orders/:param',
      'entry:orders:http:GET:/orders/:param',
    ]);
    // The service picks one (P381).
    const picked = await call('who_calls', { symbol: 'GET /orders/123', service: 'orders' });
    expect(picked.target.id).toBe('entry:orders:http:GET:/orders/:param');
  });

  it('takes a literal route, and names the routes that answer it less specifically (P94)', async () => {
    const answer = await call('impact', { symbol: 'GET /orders/latest' });
    expect(answer.target.id).toBe('entry:orders:http:GET:/orders/latest');
    expect(answer.alsoAnswers).toEqual(['entry:gateway:http:GET:/orders/:param', 'entry:orders:http:GET:/orders/:param']);
  });
});

describe('channels', () => {
  it('takes a channel name with or without its prefix', async () => {
    const bare = await call('who_emits', { channel: 'order.created' });
    const prefixed = await call('who_emits', { channel: 'channel:order.created' });
    expect(bare).toEqual(prefixed);
    expect(bare.producers).toHaveLength(1);
  });

  it('finds the handler in another repository', async () => {
    const answer = await call('who_consumes', { channel: 'order.created' });
    expect(answer.consumers[0].service).toBe('billing');
  });

  it('answers with an empty list when nothing handles a channel', async () => {
    const answer = await call('who_consumes', { channel: 'order.archived' });
    expect(answer.consumers).toEqual([]);
    expect(answer.error).toBeUndefined();
  });

  it('says so when the channel does not exist', async () => {
    expect((await call('who_emits', { channel: 'nope' })).error).toContain('no channel named');
  });

  it('names the nearest channels when the one asked for does not exist (P94)', async () => {
    const answer = await call('who_consumes', { channel: 'order.creatd' });
    expect(answer.suggestions.map((node: { id: string }) => node.id)).toContain('channel:order.created');
    expect(answer.next[0]).toBe('who_consumes({channel: "channel:order.created"})');
  });
});

describe('types', () => {
  it('reads a type by its full id', async () => {
    const answer = await call('get_type', { type: 'type:@fx/contracts#OrderDto', detail: 2 });
    expect(answer.type.name).toBe('OrderDto');
    expect(answer.type.meta.sharedPackage).toBe('@fx/contracts');
  });

  it('reads a type by its bare name', async () => {
    const answer = await call('get_type', { type: 'CreateOrderDto' });
    expect(answer.type.id).toBe('type:@fx/contracts#CreateOrderDto');
  });

  it('offers the choices when a name means two types', async () => {
    const answer = await call('get_type', { type: 'InvoiceDto' });
    expect(answer.candidates).toEqual(['type:billing#InvoiceDto', 'type:gateway#InvoiceDto']);
  });

  it('expands what a type refers to', async () => {
    const answer = await call('get_type', { type: 'type:@fx/contracts#OrderDto', depth: 3 });
    expect(Object.keys(answer.nested)).toContain('type:@fx/contracts#Money');
  });
});

describe('whether two services still agree', () => {
  it('says a shared declaration cannot drift', async () => {
    const answer = await call('check_contract', {
      from: requestIn('gateway#src/clients/orders.client.ts:OrdersClient.fetchOne'),
      to: 'entry:orders:http:GET:/orders/:param',
    });
    expect(answer.response.status).toBe('shared');
    expect(answer.response.left).toBe('type:@fx/contracts#OrderDto');
  });

  it('says when each side declares its own shape and they differ', async () => {
    const answer = await call('check_contract', {
      edge: `${requestIn('gateway#src/clients/billing.client.ts:BillingClient.requestInvoice')} -http_calls-> entry:billing:http:POST:/invoices`,
    });
    expect(answer.response.status).toBe('hash_differs');
    expect(answer.response.left).toBe('type:gateway#InvoiceDto');
    expect(answer.response.right).toBe('type:billing#InvoiceDto');
    expect(answer.status).toBe('hash_differs');
  });

  it('says when a side named no type rather than pretending to check', async () => {
    const answer = await call('check_contract', {
      from: requestIn('gateway#src/clients/billing.client.ts:BillingClient.requestInvoice'),
      to: 'entry:billing:http:POST:/invoices',
    });
    expect(answer.request.status).toBe('unchecked');
    expect(answer.request.note).toContain('declares no named type');
  });

  it('says so when there is no such edge', async () => {
    const answer = await call('check_contract', { from: 'a', to: 'b' });
    expect(answer.error).toContain('no call');
  });

  it('lists every crossing between two services, each with the call that checks it (P94)', async () => {
    const answer = await call('check_contract', { from: 'gateway', to: 'billing' });
    expect(answer.crossings.map((crossing: { to: string }) => crossing.to)).toEqual(['entry:billing:http:POST:/invoices']);
    expect(answer.crossings[0]).toMatchObject({ type: 'http_calls', status: 'hash_differs' });
    expect(answer.next[0]).toBe(answer.crossings[0].check);
    const publishes = await call('check_contract', { from: 'orders', to: 'billing' });
    expect(publishes.crossings).toEqual([
      expect.objectContaining({ type: 'emits', via: 'channel:order.created', to: expect.stringContaining('InvoicesConsumer.onOrderCreated') }),
    ]);
  });

  it('says when nothing crosses between two services, and which way something does', async () => {
    const answer = await call('check_contract', { from: 'billing', to: 'gateway' });
    expect(answer.crossings).toEqual([]);
    expect(answer.note).toBe('nothing crosses from billing to gateway; 1 crossing(s) go the other way');
    expect(answer.next).toEqual(['check_contract({from: "gateway", to: "billing"})']);
  });
});

describe('reading the code itself', () => {
  it('returns the real source of a symbol', async () => {
    const answer = await call('get_source', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
    });
    expect(answer.file).toBe('src/orders/orders.service.ts');
    expect(answer.code).toContain('findOne');
    expect(answer.endLine).toBeGreaterThanOrEqual(answer.line);
  });

  it('widens the window when asked', async () => {
    const tight = await call('get_source', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
    });
    const wide = await call('get_source', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
      context: 3,
    });
    expect(wide.code.length).toBeGreaterThan(tight.code.length);
  });

  it('says so when the symbol is unknown, and names the nearest (P94)', async () => {
    const answer = await call('get_source', { symbol: 'OrdersServce.findOne' });
    expect(answer.error).toContain('no symbol matches');
    expect(answer.suggestions[0].id).toBe('orders#src/orders/orders.service.ts:OrdersService.findOne');
    expect(answer.next[0]).toBe('get_source({symbol: "orders#src/orders/orders.service.ts:OrdersService.findOne"})');
  });

  it('takes a name, not only an id (P94)', async () => {
    const answer = await call('get_source', { symbol: 'OrdersService.create' });
    expect(answer.id).toBe('orders#src/orders/orders.service.ts:OrdersService.create');
    expect(answer.code).toContain('create');
  });

  it('gives the candidates, each a get_source call, for a name that means more than one', async () => {
    const answer = await call('get_source', { symbol: 'findOne' });
    expect(answer.candidates.length).toBeGreaterThan(1);
    expect(answer.next.every((hint: string) => hint.startsWith('get_source('))).toBe(true);
  });
});

describe('an answer that could not be given (P94)', () => {
  it('is a failed call every time, never an empty result', async () => {
    const failing: Array<[string, Record<string, unknown>]> = [
      ['who_calls', { symbol: 'zzzz-nothing-zzzz' }],
      ['impact', { symbol: 'zzzz-nothing-zzzz' }],
      ['who_emits', { channel: 'nope' }],
      ['get_source', { symbol: 'zzzz-nothing-zzzz' }],
      ['get_flow', { entry: 'PUT /nowhere' }],
      ['check_contract', { from: 'a', to: 'b' }],
      ['cant_follow', { cause: 'no-such-cause' }],
      ['search', { query: 'zzzz-nothing-zzzz' }],
    ];
    for (const [name, args] of failing) {
      const reply = (await client.callTool({ name, arguments: { verbose: true, ...args } })) as { isError?: boolean; structuredContent?: unknown; content: Array<{ text: string }> };
      expect(reply.isError, name).toBe(true);
      expect(reply.structuredContent, name).toBeUndefined();
      expect(JSON.parse(reply.content[0]!.text).error, name).toEqual(expect.any(String));
    }
  });

  it('names the causes there are when the one asked for does not exist', async () => {
    const answer = await call('cant_follow', { cause: 'nope' });
    expect(answer.error).toBe('no cause named "nope"');
    expect(answer.known).toEqual(expect.arrayContaining(['module-not-installed', 'target-route-not-found']));
    const near = await call('cant_follow', { cause: 'api-path-dynamik' });
    expect(near.nearest).toEqual(['api-path-dynamic']);
  });

  it('says why a finding asked for as a cause has nothing to follow', async () => {
    const answer = await call('cant_follow', { cause: 'route-unguarded' });
    expect(answer.error).toBeUndefined();
    expect(answer.causes).toEqual([]);
    expect(answer.note).toBe('route-unguarded is a finding, not a step the reader missed: 4 rows');
    // Findings have a tool of their own (P95).
    expect(answer.next).toEqual(['findings({kind: "unguarded"})']);
  });

  it('says a known cause has no rows in the service asked about', async () => {
    const answer = await call('cant_follow', { cause: 'api-path-dynamic', service: 'gateway' });
    expect(answer.note).toBe('no api-path-dynamic rows in gateway');
    expect(answer.next).toEqual(['cant_follow({cause: "api-path-dynamic"})']);
  });
});

describe('answers that hand on the id the next question needs', () => {
  it('starts a session with counts, gaps and ids that get_flow takes as they are', async () => {
    const start = await call('start_here');
    expect(start.services.map((row: { service: string }) => row.service)).toEqual(['billing', 'gateway', 'orders', 'web']);
    expect(start.channels.noConsumers).toEqual(['channel:order.archived']);
    expect(start.channels.noProducers).toEqual(['channel:invoice.requested']);
    expect(start.topGaps.length).toBeGreaterThan(0);
    expect(start.topGaps.length).toBeLessThanOrEqual(5);
    for (const service of ['billing', 'gateway', 'orders']) {
      expect(start.startFrom.filter((row: { service: string }) => row.service === service).length).toBeLessThanOrEqual(3);
    }
    const flow = await call('get_flow', { entry: start.startFrom[0].id });
    expect(flow.root.node.id).toBe(start.startFrom[0].id);
    expect(start.next[0]).toBe(`get_flow({entry: ${JSON.stringify(start.startFrom[0].id)}})`);
  });

  it('narrows start_here to one service', async () => {
    const start = await call('start_here', { service: 'billing' });
    expect(start.services.map((row: { service: string }) => row.service)).toEqual(['billing']);
    expect(start.startFrom.every((row: { service: string }) => row.service === 'billing')).toBe(true);
    expect(start.channels.noConsumers).toEqual([]);
  });

  it('ends a list with the call that takes its first id', async () => {
    const listed = await call('list_entries', { service: 'billing' });
    expect(listed.next[0]).toBe(`get_flow({entry: ${JSON.stringify(listed.entries[0].id)}})`);
    const channel = await call('who_consumes', { channel: 'order.created' });
    expect(channel.next[0]).toBe('who_emits({channel: "channel:order.created"})');
    const handler = await call('who_calls', { symbol: channel.consumers[0].id });
    expect(handler.target.id).toBe(channel.consumers[0].id);
  });

  it('takes the same service filter on every list tool', async () => {
    const callers = await call('who_calls', {
      symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne',
      depth: 6,
      service: 'gateway',
    });
    const services = new Set<string>();
    // A row under a parent of its own service leaves `service` to the parent (P93).
    const walk = (nodes: FlowNode[], parent: string | undefined): void => {
      for (const item of nodes) {
        const own = item.node.service ?? parent;
        if (item.children.length === 0) services.add(String(own));
        walk(item.children, own);
      }
    };
    walk(callers.callers, callers.target.service);
    expect([...services]).toEqual(['gateway']);
    // `service` picks the symbol (P381): one in the service asked keeps every caller; `callersIn` cuts them.
    const impact = await call('impact', { symbol: 'orders#src/orders/orders.service.ts:OrdersService.findOne', callersIn: 'orders' });
    // `POST /orders` reaches it only through billing, which takes `order.created` and reads the order back (P209):
    // counted beyond the channel, in the service asked for (P372).
    expect(impact.entries.map((entry: { id: string }) => entry.id)).toEqual(['entry:orders:http:GET:/orders/:param']);
    expect(impact.complete).toBe(false);
    expect(impact.left[0]).toMatch(/^filter: \d+ ways in in other services left out \(callersIn: orders\)$/);
    expect(impact.throughChannels.map((row: { sample: Array<{ id: string }> }) => row.sample.map((way) => way.id))).toEqual([['entry:orders:http:POST:/orders']]);
    expect((await call('who_emits', { channel: 'order.created', service: 'billing' })).producers).toEqual([]);
  });

  it('describes an entry as bounded Markdown with places, shapes, gaps and ids', async () => {
    const answer = await call('describe_for_prompt', { id: 'entry:gateway:http:POST:/orders/:param/cancel' });
    expect(answer.id).toBe('entry:gateway:http:POST:/orders/:param/cancel');
    expect(answer.markdown).toMatch(/^# Way in: POST \/orders\/:param\/cancel/);
    expect(answer.markdown).toContain('## Steps');
    expect(answer.markdown).toMatch(/`src\/[^`]+:\d+`/);
    expect(answer.markdown).toContain('`target-route-not-found`');
    expect(answer.markdown).toContain('## Ask next');
    expect(answer.next[0]).toContain('get_flow');
  });

  it('describes a channel with what publishes onto it', async () => {
    const answer = await call('describe_for_prompt', { id: 'order.created' });
    expect(answer.id).toBe('channel:order.created');
    expect(answer.markdown).toContain('## Published by · 1');
    expect(answer.markdown).toContain('## Consumed by · 1');
  });

  it('describes a check by its gap id, every row of it at its line (P97)', async () => {
    const id = 'gap:web|src/app/orders-api.service.ts|api-path-dynamic';
    const answer = await call('describe_for_prompt', { id });
    expect(answer.id).toBe(id);
    expect(answer.markdown).toMatch(/^# Check: api-path-dynamic/);
    // Four rows since P279 says the address built in part that joins nothing; the
    // request it is on is something to ask about, so the next questions start there.
    expect(answer.markdown).toContain('## Where · 4');
    const site = 'ui_api_call:web#src/app/orders-api.service.ts:48:12';
    expect(answer.next).toEqual([
      `who_calls({symbol: "${site}"})`,
      `impact({symbol: "${site}"})`,
      `get_source({symbol: "${site}"})`,
      'search({query: "src/app/orders-api.service.ts", kinds: ["gaps"]})',
    ]);
    expect((await call('describe_for_prompt', { id: 'gap:web|src/nowhere.ts|api-path-dynamic' })).error).toMatch(/no rows answer to/);
  });

  it('says how to close a check, from the one table every surface reads (P122)', async () => {
    const id = 'gap:web|src/app/orders-api.service.ts|api-path-dynamic';
    const { markdown } = await call('describe_for_prompt', { id });
    expect(markdown).toContain('## How to close it');
    expect(markdown).toContain('@flowatlas-calls METHOD /path');
    expect(markdown).toContain("`flowatlas accept api-path-dynamic --service web --file src/app/orders-api.service.ts --note '<why this one is fine>'`");
    // A setting nobody claims is evidence of a repository that is not here, and the text names it.
    const unclaimed = await call('search', { query: 'PAYMENTS_URL', kinds: ['gaps'] });
    const gap = unclaimed.results.gaps[0].gapId as string;
    expect(unclaimed.next[0]).toBe(`describe_for_prompt({id: ${JSON.stringify(gap)}})`);
    expect((await call('describe_for_prompt', { id: gap })).markdown).toContain('one for "payments" looks missing here');
  });

  it('writes a check from a place, as cant_follow and search name one (P122)', async () => {
    const byPlace = await call('describe_for_prompt', { id: 'src/app/orders-api.service.ts:139' });
    expect(byPlace.id).toBe('gap:web|src/app/orders-api.service.ts|api-path-dynamic');
    const byService = await call('describe_for_prompt', { id: 'web#src/app/orders-api.service.ts:139' });
    expect(byService.markdown).toBe(byPlace.markdown);
  });

  it('names the repositories probably missing in start_here (P122)', async () => {
    expect((await call('start_here')).missingRepos).toEqual([{ token: 'payments' }]);
    expect((await call('start_here', { service: 'billing' })).missingRepos).toBeUndefined();
  });

  it('writes the text the shared prompt snapshots hold, which the page writes too (P97)', async () => {
    const dir = join(FIXTURE, 'expected.prompt');
    const asked = {
      'entry.md': 'entry:gateway:http:POST:/orders/:param/invoice',
      'channel.md': 'channel:order.created',
      'row.md': 'gap:web|src/app/orders-api.service.ts|api-path-dynamic',
    };
    for (const [file, id] of Object.entries(asked)) {
      expect((await call('describe_for_prompt', { id })).markdown).toBe(readFileSync(join(dir, file), 'utf8'));
    }
  });

  it('keeps the Markdown under the ceiling it was given', async () => {
    const answer = await call('describe_for_prompt', { id: 'entry:gateway:http:GET:/orders/:param', maxChars: 500 });
    expect(answer.markdown.length).toBeLessThanOrEqual(500);
    expect(answer.markdown).toContain('cut to stay under 500 characters');
  });
});

/** Is it dead, what to look at, who uses a type, and a whole class, file or service (P95). */
describe('dead, findings, type_usage and scoped prompts', () => {
  it('says a route nothing calls is dead, with nothing that could make it wrong', async () => {
    const answer = await call('dead', { id: 'entry:billing:http:GET:/invoices/:param' });
    expect(answer).toMatchObject({ verdict: 'dead', class: 'actionable', evidence: {} });
  });

  it('says likely-dead with the call that could hit it, and unknown with the call one segment off', async () => {
    const likely = await call('dead', { id: 'entry:orders:http:GET:/orders/latest' });
    // P396: said maybe, the word every row's reach says for it.
    expect(likely.verdict).toBe('maybe');
    expect(likely.evidence.couldHit[0].call).toBe(requestIn('gateway#src/clients/orders.client.ts:OrdersClient.variant'));
    const off = await call('dead', { id: 'entry:orders:http:POST:/orders/:param/archive' });
    expect(off.verdict).toBe('maybe');
    expect(off.evidence.oneOff[0]).toMatchObject({ asks: 'POST /orders/:param/cancel', differs: 'cancel for archive' });
    expect(off.next[0]).toBe(`get_source({symbol: ${JSON.stringify(off.evidence.oneOff[0].call)}})`);
  });

  it('says alive with one caller for a class something injects', async () => {
    const answer = await call('dead', { id: 'OrdersService' });
    expect(answer).toMatchObject({ verdict: 'alive', evidence: { callers: 1 } });
  });

  it("lists a service's rows verdict first, counted, and pages them", async () => {
    const answer = await call('dead', { service: 'orders' });
    const order = ['dead', 'likely-dead', 'unknown'];
    const verdicts = answer.rows.map((row: { verdict: string }) => order.indexOf(row.verdict));
    expect(verdicts).toEqual([...verdicts].sort((a: number, b: number) => a - b));
    expect(answer.counts).toEqual({ dead: 3, 'likely-dead': 1, unknown: 1 });
    expect(answer.rows.every((row: { service?: string }) => row.service === 'orders')).toBe(true);
    const page = await call('dead', { service: 'orders', maxNodes: 2 });
    expect(page).toMatchObject({ total: 5, nextOffset: 2 });
    expect(page.next[0]).toBe('dead({service: "orders", maxNodes: 2, offset: 2})');
  });

  it('counts every kind of finding with its top rows, each with the call that shows it', async () => {
    const answer = await call('findings');
    // What looks broken between the services comes first (P384): the two calls to routes that do not exist.
    // The web client asks for an invoice with `{}`, and the gateway reads `id` and `total` of that body (R243).
    expect(answer.counts).toEqual({ 'call-to-missing-route': 2, 'field-never-sent': 2, unguarded: 4, 'one-ended-channel': 2 });
    expect(answer.top['field-never-sent'].map((row: { message: string }) => row.message)).toEqual([
      "`id` of the body of POST /orders/:param/invoice is read by BillingClient.requestInvoice and not sent by web's request",
      "`total` of the body of POST /orders/:param/invoice is read by BillingClient.requestInvoice and not sent by web's request",
    ]);
    expect(Object.keys(answer.counts)[0]).toBe('call-to-missing-route');
    expect(answer.top['call-to-missing-route'][0]).toMatchObject({
      id: 'http_out:gateway#src/clients/orders.client.ts:44:12',
      precision: 'high',
      fix: 'the nearest route: POST /orders/:param/archive (one segment off: cancel for archive)',
    });
    expect(answer.heldBack).toEqual({
      'call-to-missing-route': { count: 1, why: 'the service it is sent to is not named' },
      // P388: the fixture has no deployment file, so a setting read with no default is not said to be set nowhere.
      'config-not-set': { count: 3, why: 'no deployment file of billing was read: its settings may be set where the reading does not look' },
    });
    const [first] = answer.top.unguarded;
    expect(first).toMatchObject({ id: 'entry:orders:http:POST:/orders', rank: 1, reach: { writes: 1 } });
    expect(first.next).toBe('get_flow({entry: "entry:orders:http:POST:/orders"})');
    expect(answer.top['one-ended-channel'].map((row: { next: string }) => row.next)).toEqual([
      'who_consumes({channel: "channel:invoice.requested"})',
      'who_emits({channel: "channel:order.archived"})',
    ]);
    const none = await call('findings', { kind: 'n-plus-one' });
    expect(none).toMatchObject({ rows: [], total: 0 });
    expect(none.note).toContain('the kinds found are call-to-missing-route, field-never-sent, one-ended-channel, unguarded');
  });

  it('lists the ways in and the crossing that carry a shared type, and the types that hold one', async () => {
    const answer = await call('type_usage', { type: 'type:@fx/contracts#OrderDto' });
    expect(answer.taking.map((use: { id: string }) => use.id)).toContain('entry:gateway:http:POST:/orders/:param/invoice');
    expect(answer.returning.map((use: { id: string }) => use.id)).toContain('entry:orders:http:GET:/orders/:param');
    expect(answer.crossings).toEqual([
      expect.objectContaining({ to: 'entry:orders:http:GET:/orders/:param', type: 'http_calls', carries: 'returns' }),
    ]);
    expect(answer.channels).toEqual([expect.objectContaining({ to: 'channel:order.created', type: 'emits', carries: 'params' })]);
    const named = await call('type_usage', { type: 'OrderDto' });
    expect(named.candidates).toEqual(['type:@fx/contracts#OrderDto', 'type:web#OrderDto']);
    const money = await call('type_usage', { type: 'Money' });
    expect(money.nested).toContain('type:@fx/contracts#OrderDto');
    expect(money.note).toContain('no edge names type:@fx/contracts#Money');
    // get_type points at it first.
    expect((await call('get_type', { type: 'type:@fx/contracts#OrderDto' })).next[0]).toBe('type_usage({type: "type:@fx/contracts#OrderDto"})');
  });

  it('writes a class with a chain per method, a file by class, and a service from its ways in to its findings', async () => {
    const holder = 'orders#src/orders/orders.service.ts:OrdersService';
    const klass = (await call('describe_for_prompt', { id: holder, scope: 'class' })).markdown;
    expect(klass).toMatch(/^# Class: OrdersService/);
    expect(klass).toContain('## Methods · 4');
    for (const method of ['archive', 'create', 'findOne', 'latest']) expect(klass).toContain(`- **OrdersService.${method}** \`${holder}.${method}\``);
    // A method asks for its class, as the class it belongs to.
    expect((await call('describe_for_prompt', { id: `${holder}.findOne`, scope: 'class' })).markdown).toBe(klass);
    const file = (await call('describe_for_prompt', { id: 'orders#src/orders/orders.service.ts', scope: 'file' })).markdown;
    expect(file).toMatch(/^# File: src\/orders\/orders.service.ts/);
    expect(file).toContain(`  - **OrdersService.findOne** \`${holder}.findOne\``);
    const service = (await call('describe_for_prompt', { id: 'orders', scope: 'service' })).markdown;
    expect(service).toMatch(/^# Service: orders/);
    expect(service).toContain('## Ways in · 5');
    expect(service).toContain('## Findings · 5');
    expect(service).toContain('- gateway · 1: ');
  });

  it('refuses a scope the node has not, naming the ones it has', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createFlowatlasServer({ configPath: CONFIG });
    await server.connect(serverSide);
    const own = new Client({ name: 'scope', version: '0' });
    await own.connect(clientSide);
    const response = (await own.callTool({ name: 'describe_for_prompt', arguments: { verbose: true, id: 'POST /orders', scope: 'class' } })) as {
      isError?: boolean;
      content: Array<{ text: string }>;
    };
    await own.close();
    expect(response.isError).toBe(true);
    expect(JSON.parse(response.content[0]!.text).scopes).toEqual(['node', 'file', 'service']);
  });

  it('answers who_calls and impact on a class for the union of its methods', async () => {
    const holder = 'orders#src/orders/orders.service.ts:OrdersService';
    const callers = await call('who_calls', { symbol: holder, depth: 1 });
    expect(callers.callers.length).toBeGreaterThan(0);
    // Each caller names the method it calls by its own name, as `reaches` on the ways in does (P376).
    expect(callers.callers.every((row: { calls?: string }) => typeof row.calls === 'string' && !row.calls.includes('.'))).toBe(true);
    const impact = await call('impact', { symbol: holder });
    expect(impact.forMethods).toBe(4);
    expect(impact.entries.map((entry: { id: string }) => entry.id)).toContain('entry:gateway:http:GET:/orders/:param');
  });
});
