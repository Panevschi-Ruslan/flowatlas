/**
 * Claude Code in print mode, as the benchmark's assistant (P238).
 *
 * One session is one `claude -p` in a workspace of its own, with the stream of
 * events read as it comes: the model the session ran on, every tool it called,
 * the tokens and the time, and the final answer. What is turned off is turned
 * off the same way for every arm:
 *
 * - `--setting-sources project,local`: the person's own settings, hooks and
 *   plugins stay out; the workspace's own (the search hook, in the graph arms)
 *   stay in.
 * - `--strict-mcp-config`: the person's MCP servers stay out; the graph arms
 *   are handed the one server they are measuring.
 * - `--permission-mode dontAsk` with reading tools granted for the workspace
 *   only: an arm can read and search where it starts, and nothing can read
 *   outside it, write, fetch or run anything else.
 * - `--no-session-persistence`: nothing is kept to resume from.
 *
 * It runs on the subscription the person is signed in with. In print mode a
 * key in the environment is always used when there is one, so the variables
 * that name a key, another endpoint, model or effort are not passed on
 * (P432), and a session that says it runs on a key is stopped at its first
 * event.
 */
import { spawn } from 'node:child_process';
import { delimiter } from 'node:path';

export const name = 'claude-code';

/**
 * The command to run: `claude`, or what `FLOWATLAS_BENCH_CLAUDE` names - a
 * stand-in script for the runner's own test, which runs no assistant.
 */
const command = () => {
  const named = process.env['FLOWATLAS_BENCH_CLAUDE'];
  if (named === undefined || named === '') return { file: 'claude', prefix: [] };
  return named.endsWith('.mjs') ? { file: process.execPath, prefix: [named] } : { file: named, prefix: [] };
};

/**
 * The tools every arm may use: reading and searching, inside the workspace only.
 *
 * Each grant is scoped to the folder the session starts in. A bare `Read` or
 * `Grep`, or `Bash(grep:*)`, grants every path on the machine, and an arm
 * given one repository then searched the others by absolute path or `..`;
 * scoped, a read outside the workspace is refused, as `dontAsk` refuses
 * whatever no rule allows. A read-only shell command inside the workspace
 * (`grep -rn`, `ls`) needs no grant, and one reaching outside is refused.
 */
export const READING_TOOLS = ['Read(./**)', 'Grep(./**)', 'Glob(./**)', 'LS(./**)'];

/**
 * A usage limit says so in the result; the run stops there and resumes later.
 * A busy server says `(not your usage limit)` or `try again in a moment`:
 * that is an error, asked again in the same run (P432).
 */
const LIMIT = /usage limit|limit reached|rate limit|spend limit|hit your .*(?:limit|budget)|out of (?:usage|credits)|credits ran out|try again (?:at\b|in \d)/i;
const NOT_A_LIMIT = /not your usage limit/i;
export const saysLimit = (text) => LIMIT.test(text) && !NOT_A_LIMIT.test(text);

/** What a session says of its key when it runs on the subscription. */
const SUBSCRIPTION = 'none';

/** The effort levels `claude --effort` takes. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What would bill another account, or change the model or effort the run says it measured (P432). */
const DROPPED = /^(?:ANTHROPIC_(?:API_KEY|AUTH_TOKEN|BASE_URL|MODEL|DEFAULT_.*_MODEL)|CLAUDE_CODE_USE_.*|CLAUDE_CODE_EFFORT_LEVEL|CLAUDE_CODE_SUBAGENT_MODEL|MAX_THINKING_TOKENS)$/;

/** The environment a session gets: the person's, without what is dropped, and with no update in the middle of a run. */
export const childEnv = (env = process.env) => ({
  ...Object.fromEntries(Object.entries(env).filter(([name]) => !DROPPED.test(name))),
  DISABLE_AUTOUPDATER: '1',
});

export const argsFor = ({ prompt, model, effort, mcpConfig, graph, terminalBin }) => [
  '-p',
  prompt,
  '--output-format',
  'stream-json',
  '--verbose',
  '--model',
  model,
  ...(effort === undefined ? [] : ['--effort', effort]),
  '--setting-sources',
  'project,local',
  '--strict-mcp-config',
  '--mcp-config',
  mcpConfig,
  '--permission-mode',
  'dontAsk',
  '--allowedTools',
  // The terminal arm (P392) may run `flowatlas` and nothing else beyond reading.
  [...READING_TOOLS, ...(graph ? ['mcp__flowatlas'] : []), ...(terminalBin === undefined ? [] : ['Bash(flowatlas:*)'])].join(','),
  '--no-session-persistence',
];

const USAGE = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'];
const spent = (usage) => USAGE.reduce((sum, name) => sum + (usage?.[name] ?? 0), 0);

/**
 * What a session's messages say it used (P432), for one that ended with no
 * total of its own. A message comes in several events, one for each part of
 * it, every one with the same usage, so each message counts once. Its input
 * and cache reads are whole; its output is what was written when the message
 * began, so the sum is a little low: by 1% in the middle one of the 84
 * recorded sessions that have both, and by 4% at most.
 */
const usageOf = (messages) => Object.fromEntries(USAGE.map((name) => [name, [...messages.values()].reduce((sum, usage) => sum + (usage[name] ?? 0), 0)]));

/** The events of one session, read into what the benchmark records. */
export const readEvents = (lines) => {
  const messages = new Map();
  const out = { started: false, model: undefined, version: undefined, apiKeySource: undefined, resetsAt: undefined, mcp: [], tools: {}, turns: 0, answer: '', isError: false, usage: undefined, costUsd: undefined, durationMs: undefined, limit: false };
  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'system' && event.subtype === 'init') {
      out.started = true;
      out.model = event.model;
      out.version = event.claude_code_version;
      out.apiKeySource = event.apiKeySource;
      out.mcp = (event.mcp_servers ?? []).map((server) => ({ name: server.name, status: server.status }));
    } else if (event.type === 'rate_limit_event') {
      if (event.rate_limit_info?.status !== 'rejected') continue;
      out.limit = true;
      out.resetsAt = event.rate_limit_info.resetsAt;
    } else if (event.type === 'assistant') {
      if (event.message?.id !== undefined && event.message.usage !== undefined) messages.set(event.message.id, event.message.usage);
      for (const part of event.message?.content ?? []) {
        if (part.type === 'tool_use') out.tools[part.name] = (out.tools[part.name] ?? 0) + 1;
      }
    } else if (event.type === 'result') {
      out.answer = typeof event.result === 'string' ? event.result : '';
      out.isError = event.is_error === true;
      out.turns = event.num_turns ?? 0;
      out.costUsd = event.total_cost_usd;
      out.durationMs = event.duration_ms;
      out.usage = event.usage;
      out.limit ||= out.isError && saysLimit(out.answer);
    }
  }
  // An error that cost nothing says 0, and so does one that says nothing: neither is a figure.
  if (spent(out.usage) === 0) {
    const counted = usageOf(messages);
    out.usage = spent(counted) === 0 ? undefined : counted;
    if (out.usage !== undefined) out.usageFrom = 'transcript';
  }
  return out;
};

/** Whether a session that started runs on anything but the subscription. */
const onKey = (read) => read.started && read.apiKeySource !== SUBSCRIPTION;

/** The command's own version, for the report. */
export const version = () =>
  new Promise((done) => {
    const { file, prefix } = command();
    const child = spawn(file, [...prefix, '--version'], { stdio: ['ignore', 'pipe', 'ignore'], env: childEnv() });
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.on('error', () => done(undefined));
    child.on('close', () => done(text.trim() || undefined));
  });

let running;
/** Ends the session that is running, when the runner itself is ended. */
export const stopSession = () => running?.kill('SIGTERM');

/**
 * One session, to the end or to the timeout. The raw stream is handed to
 * `keep` as it comes, so the transcript is on disk even when the session is
 * killed. A session on a key is killed as soon as it says so (P432).
 */
export const runSession = ({ cwd, prompt, model, effort, mcpConfig, graph, terminalBin, timeoutMs, keep }) =>
  new Promise((done) => {
    const started = Date.now();
    const { file, prefix } = command();
    // The terminal arm's `flowatlas` first on the PATH, run against its graph (P392).
    const path = terminalBin === undefined ? process.env['PATH'] : `${terminalBin}${delimiter}${process.env['PATH'] ?? ''}`;
    const child = spawn(file, [...prefix, ...argsFor({ prompt, model, effort, mcpConfig, graph, terminalBin })], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...childEnv(), FLOWATLAS_LOG_QUESTIONS: '1', ...(path === undefined ? {} : { PATH: path }) },
    });
    running = child;
    const lines = [];
    let pending = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const parts = pending.split('\n');
      pending = parts.pop();
      for (const part of parts) {
        lines.push(part);
        keep?.(`${part}\n`);
        if (part.includes('"init"') && onKey(readEvents([part]))) child.kill('SIGTERM');
      }
    });
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      done({ outcome: 'error', error: error.message, ms: Date.now() - started, ...readEvents([]) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (pending !== '') lines.push(pending);
      const read = readEvents(lines);
      const failed = code !== 0 || read.isError;
      // A limit met before any result is said on stderr alone.
      const limited = read.limit || (failed && read.answer === '' && saysLimit(stderr));
      const outcome = onKey(read) ? 'api-key' : limited ? 'limit' : timedOut ? 'timeout' : failed ? 'error' : 'answered';
      done({ outcome, ms: Date.now() - started, exitCode: code, ...(outcome === 'error' ? { error: (stderr || read.answer).slice(0, 500) } : outcome === 'limit' ? { error: (read.answer || stderr).trim().slice(0, 500) } : {}), ...read });
    });
  });
