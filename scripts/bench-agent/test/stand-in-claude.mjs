#!/usr/bin/env node
/**
 * A stand-in for `claude -p`, for the runner's test: no assistant, no account.
 *
 * It takes the arguments the adapter passes, starts the MCP server the
 * `--mcp-config` names exactly as Claude Code would - so a graph arm whose
 * server does not start is caught here - asks it `start_here`, and prints the
 * stream of events Claude Code prints, each call with its result, as the
 * runner's turn classes read them (P392). Granted `Bash(flowatlas:*)` - the
 * terminal arm - it runs `flowatlas findings --format json` from its PATH
 * instead, so an arm whose command does not run is caught too. Its answer
 * comes from
 * `STAND_IN_ANSWERS` (a JSON file of prompt -> answer); after
 * `STAND_IN_LIMIT_AFTER` sessions (counted in `STAND_IN_COUNT`) it answers
 * with a usage limit instead.
 *
 * `STAND_IN_FAULTS` (JSON, by the session's number in `STAND_IN_COUNT`) makes
 * a session go wrong in one way (P432): `says`, an error with that text;
 * `rejected`, a rate limit event with that `resetsAt` and then nothing;
 * `hang`, no end; `silent`, an end (`exit`) or none (`hang`) before the first
 * event; `server`, a graph server that did not start; and
 * `apiKeySource`, `version` or `model`, another one on the init line.
 * `STAND_IN_CALLS` names a file that gets each session's arguments and the
 * names in its environment.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const argv = process.argv.slice(2);
if (argv.includes('--version')) {
  process.stdout.write(`${process.env['STAND_IN_VERSION'] ?? '0.0.0'} (stand-in)\n`);
  process.exit(0);
}
const flag = (name) => argv[argv.indexOf(name) + 1];
const prompt = flag('-p');
const config = JSON.parse(readFileSync(flag('--mcp-config'), 'utf8'));
const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

/** One MCP server, started from its configuration, asked to initialise and then one tool, with its answer's text. */
const askServer = (server, tool) =>
  new Promise((done) => {
    const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buffer = '';
    let offers = false;
    const timer = setTimeout(() => {
      child.kill();
      done({ status: 'failed' });
    }, 60000);
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      for (;;) {
        const end = buffer.indexOf('\n');
        if (end === -1) break;
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (message.id === 1) {
          offers = message.result?.capabilities?.resources !== undefined;
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
          child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: {} } })}\n`);
        } else if (message.id === 2) {
          clearTimeout(timer);
          child.kill();
          done({ status: message.error === undefined ? 'connected' : 'failed', text: message.result?.content?.[0]?.text ?? '', resources: offers });
        }
      }
    });
    child.on('error', () => done({ status: 'failed' }));
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stand-in', version: '0' } } })}\n`);
  });

const count = process.env['STAND_IN_COUNT'];
let seen = 0;
if (count !== undefined) {
  seen = existsSync(count) ? Number(readFileSync(count, 'utf8')) : 0;
  writeFileSync(count, String(seen + 1));
}
const limitAfter = process.env['STAND_IN_LIMIT_AFTER'];
const fault = JSON.parse(process.env['STAND_IN_FAULTS'] ?? '{}')[seen] ?? {};
if (process.env['STAND_IN_CALLS'] !== undefined) appendFileSync(process.env['STAND_IN_CALLS'], `${JSON.stringify({ pid: process.pid, argv, env: Object.keys(process.env) })}\n`);
if (fault.silent === 'exit') process.exit(1);
if (fault.silent === 'hang') await new Promise((wake) => setTimeout(wake, 60000));

const servers = [];
/** The tools Claude Code adds once any server it starts declares resources (P430), named on its init line as it names them. */
const RESOURCE_TOOLS = ['ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool'];
let resources = false;
const tools = [{ type: 'tool_use', id: 'call-grep', name: 'Grep', input: { pattern: 'stand-in' } }];
const results = [{ type: 'tool_result', tool_use_id: 'call-grep', content: 'No matches found' }];
for (const [name, server] of Object.entries(config.mcpServers ?? {})) {
  const answer = fault.server === undefined ? await askServer(server, 'start_here') : { status: fault.server };
  servers.push({ name, status: answer.status });
  resources ||= answer.resources === true;
  tools.push({ type: 'tool_use', id: `call-${name}`, name: `mcp__${name}__start_here`, input: {} });
  results.push({ type: 'tool_result', tool_use_id: `call-${name}`, content: [{ type: 'text', text: answer.text ?? '' }] });
}
if (flag('--allowedTools').split(',').includes('Bash(flowatlas:*)')) {
  const command = 'flowatlas findings --format json';
  const ran = spawnSync('flowatlas', ['findings', '--format', 'json'], { encoding: 'utf8' });
  tools.push({ type: 'tool_use', id: 'call-terminal', name: 'Bash', input: { command } });
  results.push({ type: 'tool_result', tool_use_id: 'call-terminal', content: ran.status === 0 ? ran.stdout : `exit ${ran.status}: ${ran.stderr}`, is_error: ran.status !== 0 });
}
say({
  type: 'system',
  subtype: 'init',
  model: fault.model ?? 'stand-in-model',
  apiKeySource: fault.apiKeySource ?? 'none',
  claude_code_version: fault.version ?? process.env['STAND_IN_VERSION'] ?? '0.0.0',
  tools: ['Bash', 'Glob', 'Grep', 'Read', ...(resources ? RESOURCE_TOOLS : []), ...servers.map((server) => `mcp__${server.name}__start_here`)],
  mcp_servers: servers,
});
say({ type: 'assistant', message: { id: 'turn-1', content: tools, usage: { input_tokens: 10, output_tokens: 5 } } });
say({ type: 'user', message: { content: results } });
if (fault.rejected !== undefined) {
  say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: fault.rejected, rateLimitType: 'five_hour' } });
  process.exit(1);
}
if (fault.says !== undefined) {
  say({ type: 'result', subtype: 'success', is_error: true, result: fault.says, num_turns: 1, duration_ms: 5, usage: { input_tokens: 10, output_tokens: 0 } });
  process.exit(1);
}
if (fault.hang === true || fault.apiKeySource !== undefined) await new Promise((wake) => setTimeout(wake, 60000));
if (limitAfter !== undefined && seen >= Number(limitAfter)) {
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Claude usage limit reached. Your limit will reset at 5pm.', num_turns: 1, duration_ms: 5, usage: { input_tokens: 10, output_tokens: 0 } });
  process.exit(1);
}
const answers = JSON.parse(readFileSync(process.env['STAND_IN_ANSWERS'], 'utf8'));
say({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: answers[prompt] ?? 'I could not tell.',
  num_turns: 2,
  duration_ms: 40,
  total_cost_usd: 0.01,
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 },
});
