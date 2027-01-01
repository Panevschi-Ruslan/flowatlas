import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AGENT_HABITS, AGENT_QUESTIONS, AGENT_RULES, AGENT_TERMINAL_HABITS, agentQuestionsLine, DEAD_IS_ONE_CALL, REQUESTS_ARE_ONE_CALL, REVIEW_LIMITS, REVIEW_STEPS, REVIEW_TOOLS, TEXT_IS_A_GREP, type GraphEdge, type GraphNode } from '@flowatlas/core';
import { INSTRUCTIONS } from '@flowatlas/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { createProgram } from '../index.js';
import { agentsStatus, installAgents, registeredServer, removeAgents, serverKeyIn, withSearchHook, withoutSearchHook } from '../commands/agents.js';
import { namesOf, NAMES_FORMAT_VERSION, type NamesIndex } from './names.js';
import { contextFor, hookOutput, longestLiteral, patternsOf, runSearchHook, shellWords } from './search-hook.js';
import {
  ALWAYS_LOAD_SINCE,
  CORE_TOOLS,
  GUIDE_MAX_LINES,
  guideBody,
  guideDescription,
  ownedFile,
  ownedState,
  REVIEW_MAX_LINES,
  reviewBody,
  SHARED_MAX_CHARS,
  sharedBlock,
  toolSearchQuery,
} from './template.js';
import { sharedState, withGuideBlock, withoutGuideBlock } from './shared-block.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-agents-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const GUIDE = {
  services: [
    { name: 'gateway', type: 'nestjs' },
    { name: 'orders', type: 'nestjs' },
    { name: 'web', type: 'angular' },
  ],
  here: ['web'],
};

describe('the guide every assistant is given (P227)', () => {
  it('fits the ceiling, names the other repositories and lists every question', () => {
    const body = guideBody(GUIDE);
    expect(body.split('\n').length).toBeLessThanOrEqual(GUIDE_MAX_LINES);
    expect(body).toContain('the graph also sees gateway, orders');
    for (const question of AGENT_QUESTIONS) expect(body).toContain(`| ${question.ask} | \`${question.tool}\` | \`${question.command}\` |`);
  });

  it('asks the same questions the graph server’s instructions ask', () => {
    expect(INSTRUCTIONS.split('\n')).toContain(agentQuestionsLine());
  });

  // P396: a plain-text question went to find_symbol first and to a grep anyway, one turn more than a grep alone.
  // P422: out of the block re-sent on every turn, where the server's instructions and the skill's description say it on every turn.
  // P427: out of the skill's description too, re-sent on every turn beside the instructions that say it.
  it('says text in code is a grep, in the guide, the terminal guide and the instructions, once on every turn', () => {
    expect(sharedBlock(GUIDE)).not.toContain(TEXT_IS_A_GREP);
    expect(sharedBlock({ ...GUIDE, via: 'terminal' })).not.toContain(TEXT_IS_A_GREP);
    expect(INSTRUCTIONS).toContain(TEXT_IS_A_GREP);
    expect(guideBody(GUIDE)).toContain(TEXT_IS_A_GREP);
    expect(guideBody({ ...GUIDE, via: 'terminal' })).toContain(TEXT_IS_A_GREP);
    expect(guideDescription(GUIDE)).not.toContain('grep');
  });

  it('writes a skill and a Cursor rule an assistant loads by description, with a mark that tells a hand edit apart', () => {
    const skill = ownedFile('claude-skill', GUIDE);
    expect(skill).toMatch(/^---\nname: flowatlas\ndescription: "Use for questions that cross this project's repositories/);
    expect(ownedFile('cursor-rule', GUIDE)).toMatch(/\nalwaysApply: false\n---\n/);
    expect(ownedState(skill, 'claude-skill')).toBe('ours');
    expect(ownedState(skill.replace('One call per question', 'Read'), 'claude-skill')).toBe('edited');
    expect(ownedState('# my own skill\n', 'claude-skill')).toBe('foreign');
  });

  /**
   * The block is re-sent on every turn beside the server's instructions, so
   * since P427 it says what they do not: the services and the questions in a
   * few words. How to spend few turns is the instructions' (every session
   * with the server is handed them) and the skill's, said once on a turn.
   */
  it('keeps the block a team’s file holds short, and leaves how to spend few turns to the instructions and the skill (P366, P427)', () => {
    const block = sharedBlock(GUIDE);
    expect(block.length).toBeLessThanOrEqual(SHARED_MAX_CHARS);
    for (const habit of AGENT_HABITS) expect(block).not.toContain(habit);
    expect(block).not.toContain('`complete: true`');
    expect(block).toContain('one of 3 that the flowatlas graph joins (gateway, orders, web). Ask it, not a search here: who calls this, what breaks if it changes,');
    // Each habit said on every turn by the instructions, as a habit or as the question's call.
    for (const said of ['Before changing a route, handler, body or payload: impact first.', '`settled` or `complete: true` is the whole answer: stop', 'keep maybe rows for what breaks', 'what is dead: dead({service, kind} or {id})', 'where a request lands: find_symbol({query})', 'Independent calls go in one turn; up to 20 names in one call'])
      expect(INSTRUCTIONS).toContain(said);
    // No line points at the full guide (P382): the skill loads itself, and a pointer invited a Read.
    expect(block).not.toContain('SKILL.md');
    // The table is the full guide's: loaded when used, not on every turn.
    expect(block).not.toContain('| Question |');
    const skill = ownedFile('claude-skill', GUIDE);
    for (const habit of AGENT_HABITS) expect(skill).toContain(`- ${habit}`);
    expect(skill).toContain('ToolSearch call');
  });

  /**
   * The server lists its core tools to load upfront (P380), so the block read
   * on every turn spends no turn and no characters on a ToolSearch call for
   * them; that any other loads in one call is the instructions' line (P427).
   * The skill, read when used, keeps the call for a Claude Code too old to
   * load them; where the server leaves them deferred, both say the call.
   */
  it('tells no ToolSearch call for the core tools where the server loads them upfront, and the one call where it does not (P380)', () => {
    const select = `\`${toolSearchQuery()}\``;
    expect(select).toBe(`\`select:${CORE_TOOLS.map((tool) => `mcp__flowatlas__${tool}`).join(',')}\``);
    expect(CORE_TOOLS).toContain('check_contract');
    expect(CORE_TOOLS).not.toContain('who_emits');
    const block = sharedBlock(GUIDE);
    expect(block).not.toContain('ToolSearch');
    expect(INSTRUCTIONS).toContain('In Claude Code a tool not loaded yet loads by ToolSearch: all you need in one call.');
    const skill = ownedFile('claude-skill', GUIDE);
    expect(skill).toContain(`loaded already; load any other in ONE ToolSearch call with every tool you need. Before Claude Code ${ALWAYS_LOAD_SINCE}: ${select}.`);

    const deferred = { ...GUIDE, alwaysLoad: false };
    expect(sharedBlock(deferred)).toContain(`- In Claude Code, load the tools in ONE ToolSearch call: ${select}.`);
    expect(sharedBlock(deferred).length).toBeLessThanOrEqual(SHARED_MAX_CHARS);
    expect(ownedFile('claude-skill', deferred)).toContain(`load the tools in ONE ToolSearch call: ${select}.\n`);
    expect(ownedFile('claude-skill', deferred)).not.toContain('loaded already');
  });

  /**
   * Claude Code reads `CLAUDE.md` beside the server's instructions where the
   * repository's `.mcp.json` registers the server (P382): those say the
   * questions, the call for each and the habits on every turn already, so
   * the block keeps the services (and since P427 not the habit for an edit,
   * the instructions' too). `AGENTS.md` and Copilot's file, read by
   * assistants that may never start the server, keep the questions.
   */
  it('shrinks the CLAUDE.md block where the server is registered, and keeps the whole block elsewhere (P382)', () => {
    const registered = { ...GUIDE, registered: true };
    const claude = sharedBlock(registered, 'claude-md');
    expect(claude.length).toBeLessThanOrEqual(300);
    expect(claude).toContain('one of 3 that the flowatlas graph joins (gateway, orders, web)');
    expect(claude).not.toContain(AGENT_HABITS[0]!);
    expect(INSTRUCTIONS).toContain('impact first');
    expect(claude).not.toContain('`complete: true`');
    expect(sharedBlock(registered, 'agents-md')).toBe(sharedBlock(GUIDE));
    expect(sharedBlock(registered, 'copilot')).toBe(sharedBlock(GUIDE));
    expect(sharedBlock(GUIDE, 'claude-md')).toBe(sharedBlock(GUIDE));
    expect(sharedBlock({ ...registered, alwaysLoad: false }, 'claude-md')).toContain(`ONE ToolSearch call: \`${toolSearchQuery()}\``);
  });

  /** A question is one call (P382): no rule teaches a lookup first, and the habits name each tool's own key for several. */
  it('teaches one call per question and names each tool\'s key for several at once (P382)', () => {
    const skill = ownedFile('claude-skill', GUIDE);
    expect(skill).not.toContain('Narrow, then read');
    expect(skill).not.toContain('Begin with');
    expect(skill).toContain('One call per question');
    // P420: the keys are the skill's (and the instructions'), the block says the plural key without naming them.
    expect(AGENT_RULES.join(' ')).toContain('who_calls and impact `symbols`, dead `ids`, find_symbol and search `queries`, get_type `types`');
    expect(skill).toContain('- Several names in one call: who_calls and impact `symbols`, dead `ids`, find_symbol and search `queries`, get_type `types`.');
    expect(INSTRUCTIONS).toContain('who_calls and impact `symbols`, dead `ids`, find_symbol and search `queries`, get_type `types`');
    expect([...AGENT_HABITS, ...AGENT_RULES].join(' ')).not.toContain('`ids: [...]`');
    expect(INSTRUCTIONS).toContain('Before changing a route, handler, body or payload: impact first.');
  });

  /**
   * Asked which routes of a service nothing calls, an agent listed the
   * service's ways in and asked `dead` a turn later, where `dead` with the
   * service and a kind answers the whole list alone (P420). Every place the
   * question is said names that one call: the block read on every turn, the
   * skill, the terminal guide, the server's instructions and the skill's
   * description; and the line that independent calls go in one turn stands
   * on its own in the block, not after the keys. Making room, the keys and
   * `verbose` went to the skill: every variant stays under the ceiling.
   */
  it('sends a question about unused code to dead alone, and says independent calls go in one turn (P420)', () => {
    const block = sharedBlock(GUIDE);
    // P427: the habits are the instructions' on every turn, the block's question in a few words.
    expect(block).not.toContain(DEAD_IS_ONE_CALL);
    expect(DEAD_IS_ONE_CALL).toBe('Unused, uncalled or dead code is one `dead` call with `service` and `kind`: no list call first.');
    expect(block).not.toContain('Independent calls');
    expect(INSTRUCTIONS).toContain('Independent calls go in one turn;');
    expect(block).toContain('what is dead');
    // Moved to the skill, read when used: the instructions say both on every turn.
    for (const moved of ['`verbose: true`', 'dead `ids`']) {
      expect(block).not.toContain(moved);
      expect(ownedFile('claude-skill', GUIDE)).toContain(moved);
    }
    const skill = ownedFile('claude-skill', GUIDE);
    expect(skill).toContain(`- ${DEAD_IS_ONE_CALL}`);
    expect(skill).toContain('| is this dead, or what in a service does nothing call | `dead({service, kind} or {id})` | `flowatlas dead --service <name>` |');
    expect(guideDescription(GUIDE)).toContain('what is dead or unused');
    expect(INSTRUCTIONS).toContain('what is dead: dead({service, kind} or {id})');
    expect(INSTRUCTIONS).toContain('Each question is one call:');

    const terminal = sharedBlock({ ...GUIDE, via: 'terminal' });
    expect(terminal).toContain('- what is dead: `flowatlas dead --service <name>`');
    expect(terminal).toContain('- Unused or dead code is one `flowatlas dead` (`--service`, `--kind`): no list command first.');
    expect(terminal).toContain('- Run independent commands in one turn.');
    expect(AGENT_TERMINAL_HABITS).toContain('Run independent commands in one turn.');
    expect(guideBody({ ...GUIDE, via: 'terminal' })).toContain('- Answers are compact: `--verbose` gives every field.');

    // Shorter than before, not only no longer than the ceiling: 1,015 and 1,195 deferred before P420, 1,013 before P427.
    expect(block.length).toBeLessThanOrEqual(500);
    for (const variant of [GUIDE, { ...GUIDE, alwaysLoad: false }, { ...GUIDE, via: 'terminal' as const }, { ...GUIDE, upfront: ['who_calls'] }])
      expect(sharedBlock(variant).length, JSON.stringify(variant)).toBeLessThanOrEqual(SHARED_MAX_CHARS);
  });

  /**
   * Asked which service answers a client's requests, an agent searched and
   * walked a flow after, where one `find_symbol` on the client answers each
   * of its methods with `requests`, the route and its handler (P422). P420
   * had moved the only line re-sent on every turn that named `find_symbol`
   * to the skill. Now a question says it everywhere the questions are said,
   * and a habit names the tool in the block; making room, the line that text
   * in code is a grep left the block for the skill, since the server's
   * instructions and the skill's description say it on every turn.
   *
   * Every core tool is named on every turn where the server runs: its
   * instructions name each one (a question's call, or the line of more
   * tools). The block names tools only where a habit needs one, so no test
   * holds it to all nine; it is held to `find_symbol`, the one a trim dropped.
   */
  it('asks where a request lands of find_symbol, and names find_symbol on every turn (P422)', () => {
    expect(AGENT_QUESTIONS).toContainEqual({
      ask: "which service answers this client's requests: where a class's or method's requests land",
      short: 'where a request lands',
      tool: 'find_symbol({query})',
      command: 'flowatlas explain <Class> --scope class',
    });
    expect(REQUESTS_ARE_ONE_CALL).toBe("Which service answers a client's requests is one `find_symbol` on the client.");
    for (const variant of [GUIDE, { ...GUIDE, alwaysLoad: false }, { ...GUIDE, upfront: ['who_calls'] }]) {
      const block = sharedBlock(variant);
      // P427: the habit is the instructions', which name find_symbol on every turn; the block keeps the question.
      expect(block, JSON.stringify(variant)).not.toContain(REQUESTS_ARE_ONE_CALL);
      expect(block, JSON.stringify(variant)).toContain(', how a request flows, where a request lands, who publishes');
      expect(block.length, JSON.stringify(variant)).toBeLessThanOrEqual(SHARED_MAX_CHARS);
    }
    // Beside the instructions, which say the question and its call: shorter than the 353 before, 283 since P427.
    const claude = sharedBlock({ ...GUIDE, registered: true }, 'claude-md');
    expect(claude.length).toBeLessThanOrEqual(300);
    expect(INSTRUCTIONS).toContain('; where a request lands: find_symbol({query});');
    expect(INSTRUCTIONS).not.toContain('find_symbol a symbol');
    for (const tool of CORE_TOOLS) expect(INSTRUCTIONS, tool).toMatch(new RegExp(`\\b${tool}\\b`));

    const skill = ownedFile('claude-skill', GUIDE);
    expect(skill).toContain("| which service answers this client's requests: where a class's or method's requests land | `find_symbol({query})` | `flowatlas explain <Class> --scope class` |");
    expect(skill).toContain(`- ${REQUESTS_ARE_ONE_CALL}`);
    expect(skill).toContain(`- ${TEXT_IS_A_GREP}`);
    expect(skill.split('\n').length).toBeLessThanOrEqual(GUIDE_MAX_LINES);

    const terminal = sharedBlock({ ...GUIDE, via: 'terminal' });
    expect(terminal).toContain('- where a request lands: `flowatlas explain <Class> --scope class`');
    expect(terminal).not.toContain('find_symbol');
    expect(terminal.length).toBeLessThanOrEqual(SHARED_MAX_CHARS);
    expect(guideBody({ ...GUIDE, via: 'terminal' })).toContain(`- ${TEXT_IS_A_GREP}`);
  });

  /**
   * What a session re-sends on every request says each fact once (P427): the
   * server's instructions the call for each question and the habits, the
   * block the services and the questions in a few words, the skill's
   * description when to load the skill. A bench session on a question the
   * graph does not help paid for the habits twice and the services twice.
   */
  it('says each fact once across what every request re-sends: the instructions, the block and the skill’s description (P427)', () => {
    const block = sharedBlock(GUIDE);
    const description = guideDescription(GUIDE);
    for (const service of GUIDE.services) {
      expect(block).toContain(service.name);
      expect(description).not.toContain(service.name);
    }
    for (const habit of AGENT_HABITS) expect(block).not.toContain(habit);
    expect(description).not.toContain(TEXT_IS_A_GREP);
    expect(INSTRUCTIONS).toContain(TEXT_IS_A_GREP);
    expect(description).toContain('who calls this, what breaks if it changes, who handles a message, how a request flows, what is dead or unused');
    // Where no core tool loads upfront the block keeps the one call the instructions do not spell.
    expect(INSTRUCTIONS).not.toContain('select:');
    expect(sharedBlock({ ...GUIDE, alwaysLoad: false })).toContain(`\`${toolSearchQuery()}\``);
    // Shorter: the block 1,013 and the description 301 before.
    expect(block.length).toBeLessThanOrEqual(500);
    expect(description.length).toBeLessThanOrEqual(220);
  });

  it('reads from .mcp.json whether the server leaves the core tools upfront (P380)', () => {
    const dir = join(scratch, 'upfront');
    mkdirSync(dir, { recursive: true });
    expect(registeredServer(dir)).toEqual({ key: 'flowatlas', alwaysLoad: true, registered: false });
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas', args: ['mcp'], alwaysLoad: false } } }));
    expect(registeredServer(dir)).toEqual({ key: 'flowatlas', alwaysLoad: false, registered: true });
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { graph: { command: 'npx', args: ['flowatlas', 'mcp', '--no-always-load'] } } }));
    expect(registeredServer(dir)).toEqual({ key: 'graph', alwaysLoad: false, registered: true });
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas', args: ['mcp'], alwaysLoad: true } } }));
    expect(registeredServer(dir)).toEqual({ key: 'flowatlas', alwaysLoad: true, registered: true });
  });

  it('names the core tools loaded upfront where fewer than all are, from mcp.upfront or the entry’s --upfront (P392)', () => {
    const four = { ...GUIDE, upfront: ['who_calls', 'impact', 'search', 'get_flow'] };
    // P427: in the skill, read when used; the block leaves loading any other tool to the instructions' line.
    expect(guideBody(four)).toContain('In Claude Code who_calls, impact, search and get_flow are loaded already; load any other graph tool in ONE ToolSearch call');
    expect(sharedBlock(four)).not.toContain('ToolSearch');
    expect(guideBody(four)).toContain(`Before Claude Code ${ALWAYS_LOAD_SINCE}: \`${toolSearchQuery()}\``);
    expect(guideBody({ ...GUIDE, upfront: [...CORE_TOOLS] })).toContain('the core graph tools are loaded already');
    expect(sharedBlock({ ...GUIDE, upfront: [] })).toContain(`load the tools in ONE ToolSearch call: \`${toolSearchQuery()}\``);
    const dir = join(scratch, 'upfront-entry');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas', args: ['mcp', '--upfront', 'impact,search'] } } }));
    expect(registeredServer(dir)).toEqual({ key: 'flowatlas', alwaysLoad: true, registered: true, upfront: ['impact', 'search'] });
  });

  it('spells the commands, and no tool, ToolSearch or server, for an assistant that asks in a terminal (P392)', () => {
    const terminal = { ...GUIDE, via: 'terminal' as const };
    const block = sharedBlock(terminal);
    expect(block.length).toBeLessThanOrEqual(SHARED_MAX_CHARS);
    for (const question of AGENT_QUESTIONS) expect(block).toContain(`- ${question.short}: \`${question.command}\``);
    expect(block).toContain('`--format json`');
    for (const tool of ['ToolSearch', 'who_calls', 'verbose: true', '.mcp.json']) expect(block).not.toContain(tool);
    // A CLAUDE.md beside a registered server still gets the commands: no server's instructions are read in a terminal.
    expect(sharedBlock({ ...terminal, registered: true }, 'claude-md')).toBe(sharedBlock(terminal, 'claude-md'));
    const body = guideBody(terminal);
    expect(body.split('\n').length).toBeLessThanOrEqual(GUIDE_MAX_LINES);
    expect(body).toContain('| Question | Terminal |');
    for (const tool of ['ToolSearch', 'Graph server (MCP)', 'who_calls(']) expect(body).not.toContain(tool);
  });

  it('writes the ToolSearch line with the name the server is registered under', () => {
    expect(toolSearchQuery('graph.map')).toMatch(new RegExp(`^select:mcp__graph_map__${CORE_TOOLS[0]},mcp__graph_map__${CORE_TOOLS[1]},`));
    const dir = join(scratch, 'registered');
    mkdirSync(dir, { recursive: true });
    expect(serverKeyIn(dir)).toBe('flowatlas');
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'x' }, graph: { command: 'npx', args: ['flowatlas', 'mcp', '--config', 'c.json'] } } }));
    expect(serverKeyIn(dir)).toBe('graph');
    writeFileSync(join(dir, '.mcp.json'), 'not json');
    expect(serverKeyIn(dir)).toBe('flowatlas');
  });

  it('puts a block in a team’s file and takes it out leaving the file as it was, byte for byte', () => {
    const theirs = '# Team notes\n\nUse pnpm.\n';
    const block = sharedBlock(GUIDE);
    const ours = withGuideBlock(theirs, block);
    expect(ours.startsWith(theirs)).toBe(true);
    expect(withGuideBlock(ours, block)).toBe(ours);
    expect(withoutGuideBlock(ours)).toBe(theirs);
    expect(withoutGuideBlock(withGuideBlock(undefined, block))).toBeUndefined();
  });
});

/** A project of `gateway` and `web`, each a directory, `web` with a CLAUDE.md of its own. */
const project = (name: string): { config: string; dir: (service: string) => string } => {
  const root = join(scratch, name);
  for (const service of ['gateway', 'web']) mkdirSync(join(root, service), { recursive: true });
  writeFileSync(join(root, 'web', 'CLAUDE.md'), '# Web\n\nRun the tests before a commit.\n');
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(config, JSON.stringify({ services: [{ name: 'gateway', repo: './gateway', type: 'nestjs' }, { name: 'web', repo: './web', type: 'angular' }] }));
  return { config, dir: (service) => join(root, service) };
};

describe('flowatlas agents install, status and remove', () => {
  it('writes the files flowatlas owns, and nothing of a team’s without --instructions', () => {
    const { config, dir } = project('plain');
    const run = installAgents({ config });
    expect(run.changes.map((change) => change.state)).toEqual(['installed', 'installed', 'installed', 'installed']);
    expect(existsSync(join(dir('web'), '.claude', 'skills', 'flowatlas', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir('gateway'), '.cursor', 'rules', 'flowatlas.mdc'))).toBe(true);
    expect(readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8')).toBe('# Web\n\nRun the tests before a commit.\n');
    expect(existsSync(join(dir('web'), 'AGENTS.md'))).toBe(false);
    expect(installAgents({ config }).changes.every((change) => change.state === 'unchanged')).toBe(true);
    expect(agentsStatus({ config }).changes.every((change) => change.state === 'installed')).toBe(true);
  });

  it('with --instructions adds the block to CLAUDE.md and AGENTS.md, and remove gives both back as they were', () => {
    const { config, dir } = project('instructions');
    installAgents({ config, instructions: true });
    const claude = readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8');
    expect(claude.startsWith('# Web\n\nRun the tests before a commit.\n\n<!-- flowatlas:agents -->\n')).toBe(true);
    expect(existsSync(join(dir('gateway'), 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(dir('gateway'), 'CLAUDE.md'))).toBe(false);
    removeAgents({ config });
    expect(readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8')).toBe('# Web\n\nRun the tests before a commit.\n');
    expect(existsSync(join(dir('gateway'), 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(dir('web'), '.claude', 'skills', 'flowatlas', 'SKILL.md'))).toBe(false);
  });

  it('writes the short block into a CLAUDE.md whose repository registers the server, and says it is installed (P382)', () => {
    const { config, dir } = project('beside-instructions');
    writeFileSync(join(dir('web'), '.mcp.json'), JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas', args: ['mcp'] } } }));
    installAgents({ config, instructions: true });
    const claude = readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8');
    expect(claude).toContain('its instructions name the one call for each question');
    expect(claude).not.toContain('`complete: true`');
    expect(agentsStatus({ config, repo: 'web' }).changes.find((change) => change.file.endsWith('CLAUDE.md'))?.state).toBe('installed');
    expect(installAgents({ config, instructions: true, repo: 'web' }).changes.find((change) => change.file.endsWith('CLAUDE.md'))?.state).toBe('unchanged');
  });

  it('writes the ToolSearch call into the block where the configuration or .mcp.json leaves the core tools deferred (P380)', () => {
    const { config, dir } = project('deferred');
    installAgents({ config, instructions: true });
    expect(readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8')).not.toContain('ToolSearch');
    writeFileSync(join(dir('gateway'), '.mcp.json'), JSON.stringify({ mcpServers: { flowatlas: { command: 'flowatlas', args: ['mcp'], alwaysLoad: false } } }));
    installAgents({ config, instructions: true });
    expect(readFileSync(join(dir('gateway'), 'AGENTS.md'), 'utf8')).toContain(`load the tools in ONE ToolSearch call: \`${toolSearchQuery()}\``);
    expect(readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8')).not.toContain('ToolSearch');
    const written = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>;
    writeFileSync(config, JSON.stringify({ ...written, mcp: { alwaysLoad: false } }));
    installAgents({ config, instructions: true });
    expect(readFileSync(join(dir('web'), 'CLAUDE.md'), 'utf8')).toContain(`load the tools in ONE ToolSearch call: \`${toolSearchQuery()}\``);
  });

  it('keeps a guide edited by hand, refuses a file of that name that is not flowatlas’s, and says which', () => {
    const { config, dir } = project('edited');
    installAgents({ config, repo: 'web' });
    const skill = join(dir('web'), '.claude', 'skills', 'flowatlas', 'SKILL.md');
    writeFileSync(skill, readFileSync(skill, 'utf8').replace('One call per question', 'Read'));
    const rule = join(dir('web'), '.cursor', 'rules', 'flowatlas.mdc');
    writeFileSync(rule, '# our own rule\n');
    expect(installAgents({ config, repo: 'web' }).changes.map((change) => change.state)).toEqual(['edited by hand', 'not flowatlas']);
    expect(agentsStatus({ config, repo: 'web' }).changes.map((change) => change.state)).toEqual(['edited by hand', 'not flowatlas']);
    expect(removeAgents({ config, repo: 'web' }).changes.map((change) => change.state)).toEqual(['kept']);
    expect(readFileSync(rule, 'utf8')).toBe('# our own rule\n');
  });

  it('with --hook merges the search and edit hooks beside a hook already there, and remove takes out only them', () => {
    const { config, dir } = project('hook');
    const settings = join(dir('web'), '.claude', 'settings.local.json');
    mkdirSync(join(dir('web'), '.claude'), { recursive: true });
    const theirs = { permissions: { allow: ['Bash(pnpm test)'] }, hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'prettier --write' }] }] } };
    writeFileSync(settings, `${JSON.stringify(theirs, null, 2)}\n`);
    installAgents({ config, repo: 'web', hook: true });
    const written = JSON.parse(readFileSync(settings, 'utf8'));
    expect(written.permissions).toEqual(theirs.permissions);
    expect(written.hooks.PostToolUse).toHaveLength(3);
    expect(written.hooks.PostToolUse[1]).toMatchObject({ matcher: 'Grep|Bash', hooks: [{ type: 'command', timeout: 5 }] });
    expect(written.hooks.PostToolUse[1].hooks[0].command).toMatch(/search-hook\.js" --names ".*names\.json"$/);
    // The edit hook (P387), after every edit and whole file written.
    expect(written.hooks.PostToolUse[2]).toMatchObject({ matcher: 'Edit|MultiEdit|Write', hooks: [{ type: 'command', timeout: 5 }] });
    expect(written.hooks.PostToolUse[2].hooks[0].command).toMatch(/edit-hook\.js" --edits ".*edits\.json"$/);
    installAgents({ config, repo: 'web', hook: true, shared: true });
    const shared = JSON.parse(readFileSync(join(dir('web'), '.claude', 'settings.json'), 'utf8')).hooks.PostToolUse;
    expect(shared[0].hooks[0].command).toMatch(/^flowatlas agents search-hook --names "\.\.\/\.flowatlas\/names\.json"$/);
    expect(shared[1].hooks[0].command).toMatch(/^flowatlas agents edit-hook --edits "\.\.\/\.flowatlas\/edits\.json"$/);
    removeAgents({ config, repo: 'web' });
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual(theirs);
    expect(existsSync(join(dir('web'), '.claude', 'settings.json'))).toBe(false);
  });

  it('with --terminal writes the commands’ guide and hooks that name commands, and status reads it as installed (P392)', () => {
    const { config, dir } = project('terminal');
    installAgents({ config, instructions: true, hook: true, terminal: true });
    expect(readFileSync(join(dir('gateway'), 'AGENTS.md'), 'utf8')).toContain('- who calls this: `flowatlas impact <symbol>`');
    expect(readFileSync(join(dir('gateway'), '.claude', 'skills', 'flowatlas', 'SKILL.md'), 'utf8')).toContain('| Question | Terminal |');
    const hooks = JSON.parse(readFileSync(join(dir('web'), '.claude', 'settings.local.json'), 'utf8')).hooks.PostToolUse;
    expect(hooks[0].hooks[0].command).toMatch(/search-hook\.js" --names ".*names\.json" --terminal$/);
    expect(hooks[1].hooks[0].command).toMatch(/edit-hook\.js" --edits ".*edits\.json" --terminal$/);
    expect(agentsStatus({ config, terminal: true }).changes.every((change) => change.state === 'installed')).toBe(true);
    expect(agentsStatus({ config }).changes.some((change) => change.state === 'out of date')).toBe(true);
  });

  it('refuses to write into a project found from a git repository that is none of its own, and writes from its root or a repository of it (P366)', () => {
    const { config, dir } = project('scope');
    const root = join(dir('web'), '..');
    mkdirSync(join(dir('gateway'), '.git'), { recursive: true });
    mkdirSync(join(dir('web'), 'src'), { recursive: true });
    writeFileSync(join(dir('web'), '.git'), 'gitdir: elsewhere\n');
    // A new repository made in a folder under the project's root: none of its repositories.
    const unrelated = join(root, 'tools', 'scratch-repo');
    mkdirSync(join(unrelated, '.git'), { recursive: true });
    mkdirSync(join(unrelated, 'src'), { recursive: true });
    // Since R182 the search for the configuration walks past the project's, which
    // lists no service in this checkout, and names it: nothing is found to write for.
    for (const cwd of [unrelated, join(unrelated, 'src')]) {
      expect(() => installAgents({ cwd, instructions: true, hook: true })).toThrow(/Not used, because none of its services is in the checkout at .*scratch-repo: .*flowatlas\.config\.json\./);
      expect(() => removeAgents({ cwd })).toThrow(expect.objectContaining({ hint: expect.stringMatching(/pass --config ".*flowatlas\.config\.json"/) }));
    }
    expect(existsSync(join(dir('gateway'), '.claude'))).toBe(false);
    expect(existsSync(join(dir('web'), 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(unrelated, '.claude'))).toBe(false);
    // Asked for by name, the project is written as before.
    expect(installAgents({ cwd: unrelated, config, repo: 'web' }).changes.map((change) => change.state)).toEqual(['installed', 'installed']);
    // From a repository of the project, and from its root, as before.
    expect(installAgents({ cwd: join(dir('web'), 'src') }).changes.map((change) => change.state)).toEqual(['installed', 'installed', 'unchanged', 'unchanged']);
    expect(agentsStatus({ cwd: dir('gateway') }).changes).toHaveLength(4);
    expect(removeAgents({ cwd: root }).changes.map((change) => change.state)).toEqual(['removed', 'removed', 'removed', 'removed']);
  });

  it('writes from a monorepo whose checkout holds the project’s root', () => {
    const { dir } = project('monorepo');
    const root = join(dir('web'), '..');
    mkdirSync(join(root, '.git'), { recursive: true });
    expect(installAgents({ cwd: dir('web') }).changes).toHaveLength(4);
  });

  it('merges and unmerges settings without losing a key', () => {
    const merged = withSearchHook({ model: 'x' }, 'node dist/search-hook.js --names x');
    expect(withoutSearchHook(merged)).toEqual({ model: 'x' });
  });
});

/** Every file under a directory with its text, by its path there. */
const filesIn = (root: string): Record<string, string> =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [relative(root, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')]),
  );

/** What Markdown writes as code, in a line. */
const codeIn = (text: string): string[] => [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] as string);

describe('the review skill, written when asked (P431)', () => {
  const FILE = '.claude/skills/flowatlas-review-change/SKILL.md';
  const TERMINAL = { ...GUIDE, via: 'terminal' as const };
  const statesOf = (run: { changes: Array<{ file: string; state: string }> }): string[] =>
    run.changes.filter((change) => change.file.replaceAll('\\', '/').endsWith(FILE)).map((change) => change.state);

  it('is a skill only a person starts, with its mark, every step and limit, inside its ceiling', () => {
    for (const guide of [GUIDE, TERMINAL]) {
      const skill = ownedFile('claude-review-skill', guide);
      expect(skill).toMatch(/^---\nname: flowatlas-review-change\ndescription: "[^\n]+"\ndisable-model-invocation: true\n---\n<!-- flowatlas:agents hash=[0-9a-f]{12} -->\n# /);
      expect(ownedState(skill, 'claude-review-skill')).toBe('ours');
      expect(ownedState(skill.replace('`cleared`', '`fine`'), 'claude-review-skill')).toBe('edited');
      expect(skill.trimEnd().split('\n').length).toBeLessThanOrEqual(REVIEW_MAX_LINES);
      const at = REVIEW_STEPS.map((step, index) => skill.indexOf(`\n## ${index + 1}. ${step.title}\n`));
      expect(at).not.toContain(-1);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      for (const limit of REVIEW_LIMITS) expect(skill).toContain(`- ${limit}\n`);
      for (const word of ['breaks', 'check', 'cleared', 'proved', 'read', 'false', 'unproven']) expect(skill).toContain(`- \`${word}\`: `);
      // What the trial sessions decided each in its own way.
      for (const rule of [
        'so are a removed route and the caller it loses',
        'or breaks an architecture rule set to `error`',
        'A contract error of the graph that has no effect today is one',
        'A gap you read may be `cleared` with the line that settles it, otherwise it is `check`; it is counted either way',
        'needs a package the repository does not have, say where that came from',
        '`proved`, `read`, `false` or `unproven` with what shows it',
      ]) {
        expect(skill).toContain(rule);
      }
      // What a person typed after the skill's name.
      expect(skill).toContain('$ARGUMENTS');
    }
    // The guide says nothing of it: a session that does not start it pays nothing.
    expect(guideBody(GUIDE)).not.toContain('review-change');
  });

  it('names only tools, inputs, commands and flags that exist, as the server and the command line list them', async () => {
    const root = resolve(import.meta.dirname, '../../../..');
    const client = new Client({ name: 'review-skill-test', version: '0' });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [join(root, 'packages', 'cli', 'bin', 'flowatlas.js'), 'mcp', '--all-tools', '--config', join(root, 'fixtures', 'multi-repo', 'flowatlas.config.json')],
      }),
    );
    const inputs = new Map<string, string[]>();
    try {
      for (const tool of (await client.listTools()).tools) inputs.set(tool.name, Object.keys(tool.inputSchema.properties ?? {}));
    } finally {
      await client.close();
    }
    const commands = new Map(createProgram().commands.map((command) => [command.name(), command.options.map((option) => option.long)]));

    const body = reviewBody(GUIDE);
    const called = new Set<string>();
    for (const code of codeIn(body)) {
      const call = /^(\w+)\((.*)\)$/.exec(code);
      if (call === null) continue;
      const tool = call[1] as string;
      called.add(tool);
      expect([...inputs.keys()], code).toContain(tool);
      for (const key of (call[2] as string).matchAll(/[{,]\s*(\w+)/g)) expect(inputs.get(tool), code).toContain(key[1]);
    }
    // The one ToolSearch call loads the tools the text calls, no more and no fewer.
    expect([...called].sort()).toEqual([...REVIEW_TOOLS].sort());
    expect(body).toContain(`\`${toolSearchQuery('flowatlas', REVIEW_TOOLS)}\``);
    expect(reviewBody({ ...GUIDE, server: 'graph' })).toContain('select:mcp__graph__check_change,');
    // Keys the text names outside a call.
    expect(inputs.get('impact')).toEqual(expect.arrayContaining(['symbols', 'offset']));

    for (const text of [body, reviewBody(TERMINAL)]) {
      const run = codeIn(text).filter((code) => code.startsWith('flowatlas '));
      expect(run.length).toBeGreaterThan(1);
      for (const code of run) {
        const [, name, ...rest] = code.split(' ');
        expect([...commands.keys()], code).toContain(name);
        for (const flag of rest.filter((word) => word.startsWith('--'))) expect(commands.get(name as string), code).toContain(flag);
      }
    }
    // Flags the terminal's text names apart from their command.
    expect(commands.get('impact')).toEqual(expect.arrayContaining(['--offset', '--format']));
    expect(commands.get('check-change')).toEqual(expect.arrayContaining(['--max-nodes', '--format']));

    // In a terminal: no tool, no ToolSearch.
    const terminal = reviewBody(TERMINAL);
    expect(terminal).not.toContain('ToolSearch');
    expect(terminal).not.toContain('mcp__');
    // `impact` is a command's name too, and `findings`, `dead` and `search` words: a tool is named by a call or by an underscore.
    for (const tool of inputs.keys()) expect(terminal, tool).not.toMatch(new RegExp(tool.includes('_') ? `\\b${tool}\\b` : `\\b${tool}\\(`));
    for (const command of ['check-change', 'diff <base>', 'impact <symbol>']) expect(terminal).toContain(`\`flowatlas ${command}\``);
  }, 60000);

  it('is written only with the flag, which changes no other file', () => {
    const everything = { instructions: true, hook: true, shared: true };
    const without = project('review-without');
    const run = installAgents({ config: without.config, ...everything });
    expect(statesOf(run)).toEqual([]);
    expect(statesOf(agentsStatus({ config: without.config }))).toEqual([]);
    const asked = project('review-with');
    expect(statesOf(installAgents({ config: asked.config, ...everything, reviewSkill: true }))).toEqual(['installed', 'installed']);
    for (const service of ['gateway', 'web']) {
      const before = filesIn(without.dir(service));
      const { [FILE]: skill, ...others } = filesIn(asked.dir(service));
      expect(Object.keys(before)).toContain('.claude/skills/flowatlas/SKILL.md');
      expect(before).not.toHaveProperty([FILE]);
      expect(skill).toContain('disable-model-invocation: true');
      expect(others).toEqual(before);
    }
  });

  it('is unchanged by a second install, and one of ours written before is brought up to date with the flag and without', () => {
    const { config, dir } = project('review-again');
    const path = join(dir('web'), FILE);
    const only = { config, repo: 'web' };
    installAgents({ ...only, reviewSkill: true });
    // `--repo` writes to that repository alone.
    expect(existsSync(join(dir('gateway'), FILE))).toBe(false);
    const written = readFileSync(path, 'utf8');
    expect(statesOf(installAgents({ ...only, reviewSkill: true }))).toEqual(['unchanged']);
    expect(statesOf(installAgents(only))).toEqual(['unchanged']);
    expect(statesOf(agentsStatus(only))).toEqual(['installed']);
    // An older text of ours: the terminal's stands in for one, whole and with its own hash.
    for (const reviewSkill of [true, false]) {
      writeFileSync(path, ownedFile('claude-review-skill', TERMINAL));
      expect(statesOf(agentsStatus(only))).toEqual(['out of date']);
      expect(statesOf(installAgents({ ...only, reviewSkill, dryRun: true }))).toEqual(['updated']);
      expect(readFileSync(path, 'utf8')).toBe(ownedFile('claude-review-skill', TERMINAL));
      expect(statesOf(installAgents({ ...only, reviewSkill }))).toEqual(['updated']);
      expect(readFileSync(path, 'utf8')).toBe(written);
    }
    installAgents({ ...only, terminal: true });
    expect(readFileSync(path, 'utf8')).toContain('`flowatlas check-change`');
    expect(statesOf(agentsStatus({ ...only, terminal: true }))).toEqual(['installed']);
  });

  it('is kept where edited by hand, and replaced with --force', () => {
    const { config, dir } = project('review-edited');
    const path = join(dir('web'), FILE);
    const only = { config, repo: 'web' };
    installAgents({ ...only, reviewSkill: true });
    const written = readFileSync(path, 'utf8');
    const edited = `${written}- Ours: say it in French.\n`;
    writeFileSync(path, edited);
    expect(statesOf(agentsStatus(only))).toEqual(['edited by hand']);
    expect(statesOf(installAgents(only))).toEqual(['edited by hand']);
    expect(statesOf(installAgents({ ...only, reviewSkill: true }))).toEqual(['edited by hand']);
    expect(statesOf(removeAgents(only))).toEqual(['kept']);
    expect(readFileSync(path, 'utf8')).toBe(edited);
    expect(statesOf(installAgents({ ...only, reviewSkill: true, force: true }))).toEqual(['updated']);
    expect(readFileSync(path, 'utf8')).toBe(written);
    writeFileSync(path, edited);
    expect(statesOf(removeAgents({ ...only, force: true }))).toEqual(['removed']);
    expect(existsSync(path)).toBe(false);
  });

  it('leaves a file of that name that is not ours alone, and --force replaces it only where the skill is asked for', () => {
    const { config, dir } = project('review-foreign');
    const path = join(dir('web'), FILE);
    const only = { config, repo: 'web' };
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '# our own review\n');
    expect(statesOf(agentsStatus(only))).toEqual(['not flowatlas']);
    expect(statesOf(installAgents({ ...only, reviewSkill: true }))).toEqual(['not flowatlas']);
    expect(statesOf(installAgents({ ...only, force: true }))).toEqual([]);
    expect(statesOf(removeAgents({ ...only, force: true }))).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe('# our own review\n');
    expect(statesOf(installAgents({ ...only, reviewSkill: true, force: true }))).toEqual(['updated']);
    expect(ownedState(readFileSync(path, 'utf8'), 'claude-review-skill')).toBe('ours');
  });

  it('is taken out by remove, which leaves a skill beside it, and --dry-run writes and removes nothing', () => {
    const { config, dir } = project('review-remove');
    const path = join(dir('web'), FILE);
    const only = { config, repo: 'web' };
    const beside = join(dir('web'), '.claude', 'skills', 'review', 'SKILL.md');
    mkdirSync(join(beside, '..'), { recursive: true });
    writeFileSync(beside, '# the team’s\n');
    const before = filesIn(dir('web'));
    expect(statesOf(installAgents({ ...only, reviewSkill: true, dryRun: true }))).toEqual(['installed']);
    expect(filesIn(dir('web'))).toEqual(before);
    installAgents({ ...only, reviewSkill: true });
    expect(statesOf(removeAgents({ ...only, dryRun: true }))).toEqual(['removed']);
    expect(existsSync(path)).toBe(true);
    expect(statesOf(removeAgents(only))).toEqual(['removed']);
    expect(filesIn(dir('web'))).toEqual(before);
  });
});

describe('a file flowatlas owns, edited anywhere in it', () => {
  type Owned = 'claude-skill' | 'cursor-rule' | 'claude-review-skill';
  const FILES: Record<Owned, string> = {
    'claude-skill': '.claude/skills/flowatlas/SKILL.md',
    'cursor-rule': '.cursor/rules/flowatlas.mdc',
    'claude-review-skill': '.claude/skills/flowatlas-review-change/SKILL.md',
  };
  const targets = Object.keys(FILES) as Owned[];

  /** What a run of each command says of `text` where the target's file is, and what `install` leaves there. */
  const saidOf = (name: string, target: Owned, text: string) => {
    const { config, dir } = project(name);
    const path = join(dir('web'), FILES[target]);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
    const only = { config, repo: 'web' };
    const stateIn = (run: { changes: Array<{ file: string; state: string }> }) => run.changes.find((change) => change.file === path)?.state;
    const status = stateIn(agentsStatus(only));
    const removed = stateIn(removeAgents({ ...only, dryRun: true }));
    // Plainly, as anyone runs it: no `--force`, and no flag for the review skill.
    const installed = stateIn(installAgents(only));
    const left = readFileSync(path, 'utf8');
    return { status, removed, installed, left, again: stateIn(installAgents(only)) };
  };
  const kept = (text: string) => ({ status: 'edited by hand', removed: 'kept', installed: 'edited by hand', left: text, again: 'edited by hand' });

  /** The frontmatter edits the mark did not see: its last line taken out (`disable-model-invocation: true`), one added, and the description said another way. */
  const frontEdits = (text: string): string[] => [
    text.replace(/\n[^\n]*\n---\n/, '\n---\n'),
    text.replace('\n---\n', '\nallowed-tools: Read\n---\n'),
    text.replace(/\ndescription: "/, '\ndescription: "Ours. '),
  ];

  it.each(targets)('%s: untouched is brought up to date; an edit to its body or to its frontmatter is kept', (target) => {
    const old = ownedFile(target, { ...GUIDE, via: 'terminal' });
    const said = saidOf(`new-${target}`, target, old);
    expect(said).toMatchObject({ status: 'out of date', removed: 'removed', installed: 'updated', again: 'unchanged' });
    expect(said.left).not.toBe(old);
    for (const [index, edited] of [`${old}- Ours.\n`, ...frontEdits(old), `# Ours\n${old}`].entries()) {
      expect(edited).not.toBe(old);
      expect(saidOf(`new-${target}-${index}`, target, edited)).toEqual(kept(edited));
    }
  });

  /** A file as a release up to 0.8.1 wrote it: its own description, and a mark that hashes the body alone. */
  const asWritten = (target: Owned, description: string, body = guideBody(GUIDE)): string => {
    const said = `description: ${JSON.stringify(description)}`;
    const mark = `<!-- flowatlas:agents hash=${createHash('sha256').update(body).digest('hex').slice(0, 12)} -->\n`;
    return target === 'cursor-rule' ? `---\n${said}\nalwaysApply: false\n---\n${mark}${body}` : `---\nname: flowatlas\n${said}\n---\n${mark}${body}`;
  };
  const RELEASED = {
    '0.7.0':
      "Use for questions that cross this project's repositories (gateway, orders, web): who calls this, what breaks if it changes, who handles a message, how a request flows, is it dead. A search of one checkout cannot see the others. A constant's value is a grep; who sends or handles it is not.",
    '0.8.1':
      "Use for questions that cross this project's repositories: who calls this, what breaks if it changes, who handles a message, how a request flows, what is dead or unused. A search of one checkout cannot see the others.",
  };

  it.each((['claude-skill', 'cursor-rule'] as const).flatMap((target) => (['0.7.0', '0.8.1'] as const).map((release) => [target, release] as const)))(
    '%s written by %s: untouched is brought up to date; an edit to its body or to its frontmatter is kept',
    (target, release) => {
      const name = `${release}-${target}`;
      const old = asWritten(target, RELEASED[release]);
      expect(saidOf(name, target, old)).toMatchObject({ status: 'out of date', removed: 'removed', installed: 'updated', again: 'unchanged' });
      for (const [index, edited] of [`${old}- Ours.\n`, ...frontEdits(old)].entries()) {
        expect(edited).not.toBe(old);
        expect(saidOf(`${name}-${index}`, target, edited)).toEqual(kept(edited));
      }
    },
  );

  it('takes no frontmatter for a release’s but the one it wrote with that body, into that file', () => {
    // 0.7.0 named the services its body names; other names are somebody's edit.
    expect(ownedState(asWritten('claude-skill', RELEASED['0.7.0'].replace('gateway, orders, web', 'gateway, orders')), 'claude-skill')).toBe('edited');
    expect(ownedState(asWritten('claude-skill', RELEASED['0.8.1']), 'cursor-rule')).toBe('edited');
    // No release wrote the review skill with a mark over its body alone, so one that has it was edited.
    const review = ownedFile('claude-review-skill', GUIDE);
    const body = reviewBody(GUIDE);
    const bodyHashed = review.replace(/hash=[0-9a-f]{12}/, `hash=${createHash('sha256').update(body).digest('hex').slice(0, 12)}`);
    expect(ownedState(bodyHashed, 'claude-review-skill')).toBe('edited');
  });
});

describe('the names a search hook can say something about', () => {
  const node = (id: string, over: Partial<GraphNode>): GraphNode => ({ id, type: 'method', label: id, ...over }) as GraphNode;
  const edge = (from: string, to: string, type: string): GraphEdge => ({ from, to, type, confidence: 'static' }) as GraphEdge;
  const nodes = [
    node('entry:orders:http:GET:/orders/:param', { type: 'entry', kind: 'http', label: 'GET /orders/:param', repo: 'orders', meta: { path: '/orders/:param' } }),
    node('orders#c.ts:OrdersController.findOne', { label: 'OrdersController.findOne', repo: 'orders' }),
    node('http_out:gateway#a.ts:1:1', { type: 'http_out', repo: 'gateway' }),
    node('entry:orders:http:GET:/health', { type: 'entry', kind: 'http', label: 'GET /health', repo: 'orders', meta: { path: '/health' } }),
    node('channel:order.created', { type: 'channel', label: 'order.created' }),
    node('producer:orders#s.ts:9:1', { type: 'producer', repo: 'orders' }),
    node('consumer:billing#c.ts:1', { type: 'consumer', repo: 'billing' }),
  ];
  const edges = [
    edge('http_out:gateway#a.ts:1:1', 'entry:orders:http:GET:/orders/:param', 'http_calls'),
    edge('entry:orders:http:GET:/orders/:param', 'orders#c.ts:OrdersController.findOne', 'handles'),
    edge('producer:orders#s.ts:9:1', 'channel:order.created', 'emits'),
    edge('channel:order.created', 'consumer:billing#c.ts:1', 'consumes'),
  ];
  const index = namesOf({ nodes, edges }, { gateway: '/p/gateway', orders: '/p/orders', billing: '/p/billing' });

  it('keeps a route another service calls, its handler and a channel two services share, and no route nothing outside calls', () => {
    expect(index.names.map((name) => `${name.kind} ${name.text}`)).toEqual(['route /orders/:param', 'handler OrdersController.findOne', 'channel order.created']);
    expect(index.names.find((name) => name.kind === 'route')?.across).toEqual({ gateway: 1 });
  });

  it('tells a search in the serving repository who calls it from elsewhere, and says nothing to the caller’s own', () => {
    const grep = (pattern: string, cwd: string) => contextFor({ tool_name: 'Grep', tool_input: { pattern }, cwd }, index);
    expect(grep('/orders/', '/p/orders/src')).toContain('`GET /orders/:param`, in orders: callers in gateway (1). who_calls({symbol: "entry:orders:http:GET:/orders/:param"}) lists them');
    expect(grep('OrdersController\\.findOne\\(', '/p/orders')).toContain('`OrdersController.findOne`, in orders');
    expect(grep('order.created', '/p/billing')).toContain('publishers and handlers in orders (1)');
    expect(grep('/orders/', '/p/gateway')).toBeUndefined();
    expect(grep('TODO', '/p/orders')).toBeUndefined();
    expect(grep('/orders/', '/elsewhere')).toBeUndefined();
    // In a terminal (P392), the command that prints the same answer.
    const terminal = contextFor({ tool_name: 'Grep', tool_input: { pattern: '/orders/' }, cwd: '/p/orders/src' }, index, 'linux', true);
    expect(terminal).toContain('`flowatlas impact "entry:orders:http:GET:/orders/:param" --format json` lists them');
    expect(terminal).not.toContain('who_calls');
    expect(contextFor({ tool_name: 'Grep', tool_input: { pattern: 'order.created' }, cwd: '/p/billing' }, index, 'linux', true)).toContain('`flowatlas channel "order.created" --format json` lists them');
  });

  it('finds the service on Windows terms: a drive, either slash, either case, the index as configured', () => {
    const grep = (cwd: string, services: Record<string, string>) =>
      contextFor({ tool_name: 'Grep', tool_input: { pattern: '/orders/' }, cwd }, { ...index, services }, 'win32');
    // The index's directories as written, the working directory as resolved: what failed on a Windows runner.
    expect(grep('/p/orders/src', index.services)).toContain('callers in gateway (1)');
    expect(grep('c:/p/Orders/src', { gateway: 'C:\\p\\gateway', orders: 'C:\\p\\orders' })).toContain('callers in gateway (1)');
    expect(grep('C:\\p\\orders-old', { gateway: 'C:\\p\\gateway', orders: 'C:\\p\\orders' })).toBeUndefined();
  });

  it('finds the service when the index and the shell name one directory two ways', async () => {
    // A link stands in for a second name of one directory: macOS's temporary directory, a Windows short name.
    const real = join(scratch, 'real');
    mkdirSync(join(real, 'orders'), { recursive: true });
    mkdirSync(join(real, 'gateway'), { recursive: true });
    const named = join(scratch, 'named');
    symlinkSync(real, named, 'junction');
    const path = join(scratch, 'names-linked.json');
    writeFileSync(path, JSON.stringify({ ...index, services: { gateway: join(named, 'gateway'), orders: join(named, 'orders') } }));
    const out: string[] = [];
    await runSearchHook(['--names', path], {
      stdin: async () => JSON.stringify({ tool_name: 'Grep', tool_input: { pattern: '/orders/' }, cwd: realpathSync.native(join(real, 'orders')) }),
      write: (text) => void out.push(text),
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('callers in gateway (1)');
  });

  it('writes what Claude Code reads after a tool call', () => {
    expect(JSON.parse(hookOutput('x'))).toEqual({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'x' } });
  });

  it('is silent, and exits normally, on anything it cannot read', async () => {
    const out: string[] = [];
    await runSearchHook(['--names', join(scratch, 'none.json')], { stdin: async () => '{"tool_name":"Grep"}', write: (text) => void out.push(text) });
    await runSearchHook([], { stdin: async () => 'not json', write: (text) => void out.push(text) });
    expect(out).toEqual([]);
    const path = join(scratch, 'names.json');
    writeFileSync(path, JSON.stringify(index satisfies NamesIndex));
    await runSearchHook(['--names', path], {
      stdin: async () => JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rg -n "/orders/" src | head' }, cwd: '/p/orders' }),
      write: (text) => void out.push(text),
    });
    expect(out).toHaveLength(1);
    expect(index.namesFormatVersion).toBe(NAMES_FORMAT_VERSION);
  });
});

describe('reading a search’s pattern', () => {
  it('takes Grep’s pattern, and the first argument of grep, rg, ag or git grep past their flags', () => {
    expect(patternsOf({ tool_name: 'Grep', tool_input: { pattern: 'a.b' } })).toEqual(['a.b']);
    expect(patternsOf({ tool_name: 'Bash', tool_input: { command: "rg -n --glob '*.ts' 'order\\.created' src" } })).toEqual(['order\\.created']);
    expect(patternsOf({ tool_name: 'Bash', tool_input: { command: 'git grep -e cancelOrder -- .' } })).toEqual(['cancelOrder']);
    expect(patternsOf({ tool_name: 'Bash', tool_input: { command: 'cat x | grep -i "POST /orders"' } })).toEqual(['POST /orders']);
    expect(patternsOf({ tool_name: 'Bash', tool_input: { command: 'ls -la' } })).toEqual([]);
    expect(patternsOf({ tool_name: 'Glob', tool_input: { pattern: '**/*.ts' } })).toEqual([]);
    expect(shellWords(`a 'b c' "d\\"e" f\\ g`)).toEqual(['a', 'b c', 'd"e', 'f g']);
  });

  it('reduces a regular expression to the longest run it matches literally', () => {
    expect(longestLiteral('OrdersService\\.create\\(')).toBe('OrdersService.create(');
    expect(longestLiteral('/orders/[0-9]+')).toBe('/orders/');
    expect(longestLiteral('(get|post)\\s+/invoices')).toBe('/invoices');
    // A dot in a name is searched for unescaped; `.*` is not a dot.
    expect(longestLiteral('order.created')).toBe('order.created');
    expect(longestLiteral('OrdersService.*cancel')).toBe('OrdersService');
  });
});
