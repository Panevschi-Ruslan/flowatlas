import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readClaims, renderReport } from './report.mjs';
import { applyMcpResources, KINDS, main, readFailures, readSessions } from './run.mjs';
import { fresh, standIn } from './test/harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

describe('the runner (P238), with a stand-in for the assistant', () => {
  const { root, work, common } = standIn();
  const said = [];
  // A checkout being worked on has changes, which a full run refuses.
  const io = { say: (text) => said.push(text), treeChanged: () => false };
  const quiet = (run) => run;

  let pilot;
  it('stops at a usage limit, keeps what finished, and resumes from there', quiet(async () => {
    process.env['STAND_IN_LIMIT_AFTER'] = '5';
    const stopped = await main(['--pilot', ...common], io);
    assert.equal(stopped.done, false);
    assert.match(said.join(''), /stopped by a usage limit after 5 of 48 sessions/);
    pilot = stopped.dir;
    assert.equal(readSessions(pilot).length, 5);
    delete process.env['STAND_IN_LIMIT_AFTER'];
    const resumed = await main(['--resume', pilot, '--work', work], io);
    assert.equal(resumed.done, true);
    const sessions = readSessions(pilot);
    assert.equal(sessions.length, 48);
    assert.equal(new Set(sessions.map((session) => `${session.question}|${session.arm}`)).size, 48);
    // Every kind is asked, so each is estimated from its own sessions (P432).
    assert.deepEqual(new Set(sessions.map((session) => session.kind)), new Set(KINDS));
  }));

  it('records each session: the score, the tools, the graph server reached, the measures', quiet(async () => {
    const sessions = readSessions(pilot);
    assert.ok(sessions.every((session) => session.outcome === 'answered' && session.correct && session.model === 'stand-in-model'));
    const graph = sessions.filter((session) => session.arm === 'C' || session.arm === 'D');
    // Both graph arms' servers started from the configuration each was handed, and answered.
    assert.ok(graph.every((session) => session.flowatlasCalls === 1 && session.flowatlasAnswerChars > 0));
    assert.ok(sessions.filter((session) => session.arm === 'A' || session.arm === 'B').every((session) => session.flowatlasCalls === 0));
    assert.deepEqual(sessions[0].tokens, { input: 1000, output: 100, cacheRead: 500, cacheWrite: 0, total: 1600 });
    const run = JSON.parse(readFileSync(join(pilot, 'run.json'), 'utf8'));
    assert.equal(run.done, true);
    assert.equal(run.model, 'stand-in-model');
    const estimate = JSON.parse(readFileSync(join(pilot, 'estimate.json'), 'utf8'));
    assert.equal(estimate.sessions, 42 * 3 * 4);
    assert.equal(estimate.tokens, 504 * 1600);
    // Where the turns went, from each transcript (P392): one turn of calls, the graph's call the question's own.
    assert.ok(sessions.every((session) => session.extraTurns === 0 && session.turnKinds !== undefined && session.failedCalls === 0));
    assert.ok(graph.every((session) => session.turnKinds['start-here'] === 1 && session.turnKinds.read === 1));
  }));

  it('refuses a full run without --yes, and starts one after the pilot with it', quiet(async () => {
    assert.equal(await main(['--full', ...common], io), undefined);
    const full = await main(['--full', '--yes', '--reps', '1', '--arms', 'C', ...common], io);
    assert.equal(full.done, true);
    assert.equal(readSessions(full.dir).length, 42);
    // The estimate is of this run, not of three repetitions of the pilot's four arms (P432).
    assert.match(said.join(''), /a full run: 42 sessions, about 67,200 tokens/);
    assert.equal(JSON.parse(readFileSync(join(full.dir, 'estimate.json'), 'utf8')).tokens, 42 * 1600);
    assert.ok(!readFileSync(join(full.dir, 'run.json'), 'utf8').includes(tmpdir()));
    assert.equal(JSON.parse(readFileSync(join(full.dir, 'run.json'), 'utf8')).pilot, pilot.split(/[\\/]/).pop());
  }));

  it('offers no resources with --mcp-resources off, says so, and keeps its runs apart (P430)', quiet(async () => {
    const off = ['--arms', 'C,D', '--kinds', 'code-text', '--mcp-resources', 'off', ...common];
    await assert.rejects(main(['--pilot', '--mcp-resources', 'maybe', ...common], io), /--mcp-resources takes on or off, not maybe/);
    // The pilots so far offered resources: none of them is this full run's.
    await assert.rejects(main(['--full', '--yes', '--reps', '1', ...off], io), /no finished pilot/);
    const run = await main(['--pilot', ...off], io);
    assert.equal(run.done, true);
    const sessions = readSessions(run.dir);
    assert.deepEqual([...new Set(sessions.map((session) => session.arm))].sort(), ['C', 'D']);
    // Both servers started and answered: D read the setting from its configuration, C was handed --no-resources.
    assert.ok(sessions.every((session) => session.outcome === 'answered' && session.correct && session.flowatlasCalls === 1));
    const config = () => JSON.parse(readFileSync(join(work, 'graph', 'flowatlas.config.json'), 'utf8'));
    assert.deepEqual(config().mcp, { resources: false });
    const initTools = (dir) => {
      const at = join(work, 'sessions', basename(dir));
      return readdirSync(at)
        .filter((name) => name.endsWith('.jsonl'))
        .map((name) => JSON.parse(readFileSync(join(at, name), 'utf8').split('\n').find((line) => line.includes('"subtype":"init"'))).tools);
    };
    const listed = initTools(run.dir);
    assert.equal(listed.length, 2);
    assert.ok(listed.every((tools) => tools.includes('mcp__flowatlas__start_here') && !tools.includes('ListMcpResourcesTool')));
    const recorded = JSON.parse(readFileSync(join(run.dir, 'run.json'), 'utf8'));
    assert.equal(recorded.mcpResources, false);
    assert.match(recorded.guide, /--no-prompt-cards\); the graph servers offer no resources \(mcp\.resources false\)$/);
    const report = renderReport({ run: recorded, sessions, claims: [], notes: {}, dir: run.dir }).text;
    assert.match(report, /The graph arms' guide: .*the graph servers offer no resources/);
    // A full run started the same way finds this pilot.
    const full = await main(['--full', '--yes', '--reps', '1', ...off.map((arg) => (arg === 'C,D' ? 'C' : arg))], io);
    assert.equal(JSON.parse(readFileSync(join(full.dir, 'run.json'), 'utf8')).pilot, basename(run.dir));
    // A run without the option takes the setting out again, and its servers offer resources.
    const back = await main(['--pilot', '--arms', 'D', '--kinds', 'code-text', ...common], io);
    assert.equal(config().mcp, undefined);
    assert.ok(initTools(back.dir).every((tools) => tools.includes('ListMcpResourcesTool')));
    assert.equal(JSON.parse(readFileSync(join(back.dir, 'run.json'), 'utf8')).mcpResources, true);
  }));

  it('writes mcp.resources into a configuration and takes it out, keeping the rest of its mcp block (P430)', () => {
    const path = join(fresh(), 'flowatlas.config.json');
    writeFileSync(path, `${JSON.stringify({ services: [], mcp: { upfront: ['impact'] } }, null, 2)}\n`);
    applyMcpResources(path, false);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).mcp, { upfront: ['impact'], resources: false });
    applyMcpResources(path, true);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).mcp, { upfront: ['impact'] });
    writeFileSync(path, JSON.stringify({ services: [] }));
    applyMcpResources(path, true);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).mcp, undefined);
  });

  it('asks again when the graph server did not connect (P432)', async () => {
    rmSync(join(root, 'count'), { force: true });
    // The first says its server is down; the second, its retry, ends before it says anything: that is an error.
    process.env['STAND_IN_FAULTS'] = JSON.stringify({ 0: { server: 'failed' }, 1: { silent: 'exit' } });
    const run = await main(['--pilot', '--arms', 'C', '--kinds', 'code-text', ...common], io);
    delete process.env['STAND_IN_FAULTS'];
    assert.equal(run.done, true);
    assert.deepEqual(readFailures(run.dir).map((failure) => failure.outcome), ['mcp-not-connected', 'error']);
    assert.deepEqual(readSessions(run.dir).map((session) => [session.outcome, session.tokens, session.costUsd]), [['error', null, null]]);
    // Its one session has no figure, so there is nothing to estimate from, and the pilot still ends.
    assert.match(said.at(-1), /pilot done, with no estimate: no session of arm C in the pilot has a token figure/);
    assert.ok(!existsSync(join(run.dir, 'estimate.json')));
  });

  it('refuses a full run with no pilot of the same seed', quiet(async () => {
    await assert.rejects(main(['--full', '--yes', ...common.map((arg) => (arg === '5' ? '6' : arg))], io), /no finished pilot/);
  }));

  it('reports every kind, every expectation, and where the graph did worse', () => {
    const sessions = readSessions(pilot).map((session) => (session.arm === 'D' && session.kind === 'settings' ? { ...session, score: 0, correct: false } : session));
    const run = JSON.parse(readFileSync(join(pilot, 'run.json'), 'utf8'));
    const claims = readClaims(readFileSync(join(HERE, 'expectations.md'), 'utf8'));
    assert.ok(claims.length >= 15);
    const report = renderReport({ run, sessions, claims, notes: { 'settings-object': 'it trusted the graph' }, dir: pilot });
    assert.match(report.text, /\| contract \|/);
    assert.match(report.text, /`settings: D <= A` held/);
    assert.match(report.text, /`dead: C > B` \*\*did not hold\*\*/);
    assert.deepEqual(report.worse.map((row) => [row.question, row.arm]), [['settings-object', 'D']]);
    assert.match(report.text, /settings-object\*\*, arm D against A: 0 of 1 fully right, mean score 0\.00, against 1 of 1 fully right, 1\.00\. Why: it trusted the graph/);
    assert.ok(!existsSync(join(pilot, 'transcripts')));
  });
});
