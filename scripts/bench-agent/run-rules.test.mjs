import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { childEnv, readEvents, saysLimit } from './adapters/claude-code.mjs';
import { readTemplates } from './questions.mjs';
import { armOrders, estimateFrom, KINDS, main, median, pilotQuestions, planOf, readFailures, readSessions } from './run.mjs';
import { standIn } from './test/harness.mjs';

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('what a run is held to (P432), with a stand-in for the assistant', () => {
  const { root, work, results, common } = standIn();
  let said = '';
  const io = { say: (text) => (said += text), treeChanged: () => false };
  // Arms A and B ask no graph, so nothing is built; one question of one kind is one session an arm.
  const small = ['--arms', 'A,B', ...common];
  const calls = join(root, 'calls');

  /** One run of the stand-in whose sessions go wrong as `faults` says, counted from 0. */
  const run = async (argv, faults = {}) => {
    said = '';
    rmSync(calls, { force: true });
    rmSync(join(root, 'count'), { force: true });
    process.env['STAND_IN_CALLS'] = calls;
    process.env['STAND_IN_FAULTS'] = JSON.stringify(faults);
    return main(argv, io);
  };
  const started = () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
  const resume = (dir, faults) => run(['--resume', dir, '--work', work], faults);
  const names = (sessions) => sessions.map((session) => `${session.question}|${session.arm}`);
  const lastRun = () => join(results, readdirSync(results).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop());

  it('knows a usage limit from a busy server', () => {
    for (const limit of [
      "You've hit your session limit · resets 3:45pm",
      "You've hit your weekly limit · resets Mon 12:00am",
      "You've hit your Opus limit · resets 3:45pm",
      "You've hit your Sonnet limit · resets 3:45pm",
      "You've hit your org's monthly spend limit",
      "You've hit your team's shared budget",
      'Claude usage limit reached. Your limit will reset at 5pm.',
    ]) assert.ok(saysLimit(limit), limit);
    for (const busy of [
      'API Error: Server is temporarily limiting requests (not your usage limit)',
      'API Error: Repeated 529 Overloaded errors. The API is at capacity — this is usually temporary. Try again in a moment.',
      'API Error: 500 Internal server error. This is a server-side issue, usually temporary — try again in a moment.',
    ]) assert.ok(!saysLimit(busy), busy);
    const event = (status) => JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status, resetsAt: 1796517600 } });
    assert.deepEqual([readEvents([event('rejected')]).limit, readEvents([event('rejected')]).resetsAt], [true, 1796517600]);
    assert.equal(readEvents([event('allowed_warning')]).limit, false);
  });

  it('stops at each limit, records nothing of that session, and asks it on resume', async () => {
    const faults = [
      { says: "You've hit your session limit · resets 3:45pm" },
      { says: "You've hit your weekly limit · resets Mon 12:00am" },
      { says: "You've hit your Opus limit · resets 3:45pm" },
      { says: "You've hit your Sonnet limit · resets 3:45pm" },
      { rejected: 1796517600 },
    ];
    for (const fault of faults) {
      const stopped = await run(['--pilot', '--kinds', 'code-text', ...small], { 1: fault });
      assert.equal(stopped.done, false);
      assert.match(said, /stopped by a usage limit after 1 of 2 sessions/);
      assert.ok(fault.says === undefined ? /It resets at \w+ \w+ \d+ 20\d\d/.test(said) : said.includes(fault.says), said);
      assert.equal(readSessions(stopped.dir).length, 1);
      assert.equal(readFailures(stopped.dir).length, 0);
      assert.equal((await resume(stopped.dir)).done, true);
      assert.equal(new Set(names(readSessions(stopped.dir))).size, 2);
    }
  });

  it('asks a failed session again at the end, and records it when it fails twice', async () => {
    const kinds = ['--kinds', 'code-text,explain'];
    const once = await run(['--pilot', ...kinds, ...small], { 0: { says: 'API Error: Repeated 529 Overloaded errors. Try again in a moment.' } });
    assert.equal(once.done, true);
    const sessions = readSessions(once.dir);
    assert.equal(sessions.length, 4);
    assert.ok(sessions.every((session) => session.outcome === 'answered'));
    const failures = readFailures(once.dir);
    assert.deepEqual(failures.map((failure) => [failure.attempt, failure.outcome]), [[1, 'error']]);
    // The one that failed was asked last.
    assert.equal(names(sessions).pop(), names(failures)[0]);

    const twice = await run(['--pilot', ...kinds, ...small], { 0: { says: 'API Error: 500' }, 4: { says: 'API Error: 500' } });
    assert.equal(twice.done, true);
    assert.deepEqual(readSessions(twice.dir).map((session) => session.outcome), ['answered', 'answered', 'answered', 'error']);
    assert.equal(readSessions(twice.dir).pop().score, 0);
    assert.deepEqual(readFailures(twice.dir).map((failure) => failure.attempt), [1, 2]);
  });

  it('stops after three failures in a row, and a resume asks those last', async () => {
    const down = { says: 'API Error: 500' };
    const stopped = await run(['--pilot', '--kinds', 'code-text,explain', ...small], { 0: down, 1: down, 2: down });
    assert.equal(stopped.done, false);
    assert.match(said, /stopped: 3 sessions in a row failed, the last with error \(API Error: 500\)[\s\S]*--resume /);
    assert.equal(started().length, 3);
    assert.equal(readSessions(stopped.dir).length, 0);
    assert.equal((await resume(stopped.dir)).done, true);
    const sessions = readSessions(stopped.dir);
    assert.equal(sessions.length, 4);
    assert.deepEqual(names(sessions).slice(1), names(readFailures(stopped.dir)));
  });

  it('counts a timeout as a wrong answer, once', async () => {
    const timed = await run(['--pilot', '--kinds', 'code-text', '--timeout', '1', ...small.map((arg) => (arg === 'A,B' ? 'A' : arg))], { 0: { hang: true } });
    assert.equal(timed.done, true);
    assert.deepEqual(readSessions(timed.dir).map((session) => [session.outcome, session.score]), [['timeout', 0]]);
    assert.equal(readFailures(timed.dir).length, 0);
    assert.equal(started().length, 1);
    // It has no total, and its one message says 10 in and 5 out; it has no price.
    const [cut] = readSessions(timed.dir);
    assert.deepEqual([cut.tokens.total, cut.usageFrom, cut.costUsd], [15, 'transcript', null]);
  });

  it('counts each message of a session with no total once, and knows no tokens where none are said', () => {
    const message = (id, input, output) => JSON.stringify({ type: 'assistant', message: { id, content: [], usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 100 } } });
    const cut = readEvents([message('m1', 10, 1), message('m1', 10, 1), message('m2', 20, 2)]);
    assert.deepEqual(cut.usage, { input_tokens: 30, output_tokens: 3, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 });
    assert.equal(cut.usageFrom, 'transcript');
    const result = (usage) => JSON.stringify({ type: 'result', is_error: false, result: '', usage });
    const whole = readEvents([message('m1', 10, 1), result({ input_tokens: 10, output_tokens: 700 })]);
    assert.deepEqual([whole.usage.output_tokens, whole.usageFrom], [700, undefined]);
    assert.equal(readEvents([result({ input_tokens: 0, output_tokens: 0 })]).usage, undefined);
    assert.equal(readEvents([]).usage, undefined);
  });

  it('leaves a session with no figure out of the estimate, and says so', () => {
    const session = (kind, tokens, more = {}) => ({ arm: 'A', kind, tokens: tokens === null ? null : { total: tokens }, ms: 60000, costUsd: tokens === null ? null : tokens / 1000, ...more });
    const questions = [{ kind: 'dead' }, { kind: 'explain' }];
    const how = { questions, arms: ['A'], reps: 1, pauseSeconds: 0 };
    // Unknown, 0 as it was written before, and counted from messages, which has tokens and no price.
    const some = estimateFrom([session('dead', 100), session('dead', null), session('dead', 0, { costUsd: 0 }), session('dead', 300, { usageFrom: 'transcript', costUsd: null }), session('explain', 1000)], how).byArm.A;
    assert.deepEqual(some, { sessions: 2, tokens: 1200, minutes: 2, costUsd: 1.1, leftOut: 2, unpriced: 3 });
    const none = estimateFrom([session('dead', null), session('explain', 1000)], how).byArm.A;
    assert.deepEqual([none.tokens, none.atArmMean], [2000, ['dead']]);
    assert.throws(() => estimateFrom([session('dead', null), session('explain', null)], how), /no session of arm A in the pilot has a token figure/);
  });

  it('lets one runner at a run at a time, and takes over a lock whose process is gone', async () => {
    const stopped = await run(['--pilot', '--kinds', 'code-text', ...small], { 0: { rejected: 1796517600 } });
    const lock = join(stopped.dir, 'run.lock');
    assert.ok(!existsSync(lock));
    rmSync(join(root, 'count'));
    process.env['STAND_IN_FAULTS'] = '{}';
    const both = await Promise.allSettled([1, 2].map(() => main(['--resume', stopped.dir, '--work', work], io)));
    assert.deepEqual(both.map((one) => one.status).sort(), ['fulfilled', 'rejected']);
    assert.match(both.find((one) => one.status === 'rejected').reason.message, new RegExp(`being run already, by process ${process.pid} since `));
    assert.deepEqual(names(readSessions(stopped.dir)).sort(), ['text-1|A', 'text-1|B']);
    assert.ok(!existsSync(lock));
    // No process has this number: it is over the most a system gives.
    writeFileSync(lock, JSON.stringify({ pid: 2 ** 30, started: '2026-01-01T00:00:00.000Z' }));
    assert.equal((await resume(stopped.dir)).done, true);
    assert.match(said, /took over the lock of process 1073741824, begun 2026-01-01/);
    // A run that ends in an error lets go of it too.
    await assert.rejects(run(['--pilot', '--kinds', 'code-text', ...small], { 0: { apiKeySource: 'ANTHROPIC_API_KEY' } }), /its key comes from/);
    assert.deepEqual(readdirSync(lastRun()).filter((name) => name.includes('lock')), []);
  });

  it('lets go of the lock, and ends its session, when it is told to stop', async () => {
    for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130]]) {
      const stopped = await run(['--pilot', '--kinds', 'code-text', ...small], { 0: { rejected: 1796517600 } });
      rmSync(join(root, 'count'));
      rmSync(calls);
      process.env['STAND_IN_FAULTS'] = JSON.stringify({ 0: { hang: true } });
      // As its own process, on the commit the run says: the checkout's own changes are not what is tested.
      const script = `import { main } from ${JSON.stringify(new URL('run.mjs', import.meta.url).href)}; await main(${JSON.stringify(['--resume', stopped.dir, '--work', work])}, { treeChanged: () => false });`;
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore' });
      const ended = new Promise((done) => child.on('close', done));
      while (started().length === 0 && child.exitCode === null) await sleep(20);
      assert.ok(existsSync(join(stopped.dir, 'run.lock')));
      const { pid } = started()[0];
      child.kill(signal);
      assert.equal(await ended, code);
      assert.ok(!existsSync(join(stopped.dir, 'run.lock')));
      for (let tries = 0; tries < 250 && alive(pid); tries += 1) await sleep(20);
      assert.ok(!alive(pid));
    }
  });

  it('puts a last line cut short aside, and asks that session again', async () => {
    const stopped = await run(['--pilot', '--kinds', 'code-text,explain', ...small], { 2: { rejected: 1796517600 } });
    const path = join(stopped.dir, 'sessions.jsonl');
    const [first, second] = readFileSync(path, 'utf8').split('\n');
    // Cut inside a character, as a write can be.
    const torn = Buffer.concat([Buffer.from(second.slice(0, 40)), Buffer.from([0xe2, 0x80])]);
    writeFileSync(path, Buffer.concat([Buffer.from(`${first}\n`), torn]));
    assert.throws(() => readSessions(stopped.dir), /sessions\.jsonl, line 2: not a session/);
    assert.equal((await resume(stopped.dir)).done, true);
    assert.match(said, /the last line of sessions\.jsonl was cut short: it is kept in sessions\.jsonl\.torn/);
    assert.deepEqual(readFileSync(`${path}.torn`), Buffer.concat([torn, Buffer.from('\n')]));
    assert.equal(new Set(names(readSessions(stopped.dir))).size, 4);
    assert.equal(readSessions(stopped.dir).length, 4);

    // Whole, and without its newline: the next one is not written onto it.
    const other = await run(['--pilot', '--kinds', 'code-text', ...small], { 1: { rejected: 1796517600 } });
    const lines = join(other.dir, 'sessions.jsonl');
    writeFileSync(lines, readFileSync(lines, 'utf8').trimEnd());
    writeFileSync(join(other.dir, 'failures.jsonl'), '{"question":"te');
    assert.equal((await resume(other.dir)).done, true);
    assert.equal(readSessions(other.dir).length, 2);
    assert.ok(existsSync(join(other.dir, 'failures.jsonl.torn')));

    // Anywhere else it was not left by a stop.
    writeFileSync(lines, `{"question":\n${readFileSync(lines, 'utf8')}`);
    await assert.rejects(resume(other.dir), /sessions\.jsonl, line 1: not a session/);
  });

  it('refuses a number that is none, and an arm or a kind named twice', async () => {
    for (const [flag, wrong] of [
      ['--reps', ['0', '-1', '1.5', 'three', '', '1e2', '101']],
      ['--seed', ['-1', 'x', '4294967296']],
      ['--resources', ['0', '1', 'NaN']],
      ['--pause', ['-5', '0.5', '86401']],
      ['--timeout', ['0', 'Infinity']],
    ]) for (const value of wrong) await assert.rejects(run(['--pilot', ...small, flag, value]), new RegExp(`${flag} takes a whole number from`), `${flag} ${value}`);
    await assert.rejects(run(['--pilot', ...small, '--arms', 'A,B,A']), /--arms names A twice/);
    await assert.rejects(run(['--pilot', ...small, '--kinds', 'dead,dead']), /--kinds names dead twice/);
  });

  it('passes the effort and no key, and stops a session that runs on one', async () => {
    const env = childEnv({
      PATH: 'kept', ANTHROPIC_API_KEY: 'x', ANTHROPIC_AUTH_TOKEN: 'x', ANTHROPIC_BASE_URL: 'x', ANTHROPIC_MODEL: 'x', ANTHROPIC_DEFAULT_OPUS_MODEL: 'x',
      CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_EFFORT_LEVEL: 'high', CLAUDE_CODE_SUBAGENT_MODEL: 'x', MAX_THINKING_TOKENS: '1',
    });
    assert.deepEqual(env, { PATH: 'kept', DISABLE_AUTOUPDATER: '1' });
    const had = process.env['ANTHROPIC_API_KEY'];
    process.env['ANTHROPIC_API_KEY'] = 'not-a-key';
    try {
      const done = await run(['--pilot', '--kinds', 'code-text', '--effort', 'high', ...small]);
      assert.equal(JSON.parse(readFileSync(join(done.dir, 'run.json'), 'utf8')).effort, 'high');
      for (const call of started()) {
        assert.ok(!call.env.includes('ANTHROPIC_API_KEY') && call.env.includes('DISABLE_AUTOUPDATER'));
        assert.equal(call.argv[call.argv.indexOf('--effort') + 1], 'high');
      }
    } finally {
      if (had === undefined) delete process.env['ANTHROPIC_API_KEY'];
      else process.env['ANTHROPIC_API_KEY'] = had;
    }
    await assert.rejects(run(['--pilot', '--effort', 'huge', ...small]), /--effort takes low, medium/);
    // The stand-in would hang for a minute after saying it: it is killed at its first event.
    await assert.rejects(run(['--pilot', '--kinds', 'code-text', ...small], { 0: { apiKeySource: 'ANTHROPIC_API_KEY' } }), /its key comes from ANTHROPIC_API_KEY/);
    assert.equal(started().length, 1);
    assert.equal(readSessions(lastRun()).length, 0);
  });

  it('refuses a Claude Code that changed, in a run and before a resume', async () => {
    await assert.rejects(run(['--pilot', '--kinds', 'code-text', ...small], { 1: { version: '0.0.1' } }), /Claude Code changed mid-run, from 0\.0\.0 to 0\.0\.1/);
    assert.equal(readSessions(lastRun()).length, 1);
    await assert.rejects(resume(lastRun()), /this run was refused: Claude Code changed/);
    const stopped = await run(['--pilot', '--kinds', 'code-text', ...small], { 1: { rejected: 1796517600 } });
    process.env['STAND_IN_VERSION'] = '0.0.1';
    try {
      await assert.rejects(resume(stopped.dir), /this run began on Claude Code 0\.0\.0 \(stand-in\) and `claude` is now 0\.0\.1/);
      assert.equal(started().length, 0);
    } finally {
      delete process.env['STAND_IN_VERSION'];
    }
    // The version put back, it goes on.
    assert.equal((await resume(stopped.dir)).done, true);
  });

  it('refuses a full run by alias, on a changed tree, or unlike its pilot', async () => {
    const asked = ['--kinds', 'code-text', ...small];
    assert.equal((await run(['--pilot', ...asked])).done, true);
    const full = ['--full', '--reps', '2', ...asked];
    for (const alias of ['sonnet', 'opus', 'haiku', 'fable', 'best', 'default', 'Sonnet[1m]']) {
      await assert.rejects(run(full.map((arg) => (arg === 'stand-in-model' ? alias : arg))), /needs the model's full name/);
    }
    await assert.rejects(main(full, { ...io, treeChanged: () => true }), /has uncommitted changes/);
    await assert.rejects(run([...full, '--effort', 'low']), /no finished pilot/);
    await assert.rejects(run([...full, '--resources', '4']), /no finished pilot/);
    await assert.rejects(run([...full, '--kinds', 'code-text,explain,dead']), /no finished pilot/);
    process.env['STAND_IN_VERSION'] = '0.0.1';
    try {
      await assert.rejects(run(full), /no finished pilot/);
    } finally {
      delete process.env['STAND_IN_VERSION'];
    }
    // Like its pilot, it shows its own estimate - 3 questions, 2 runs, 2 arms - and starts nothing without --yes.
    assert.equal(await run(full), undefined);
    assert.match(said, /a full run: 12 sessions, about 19,200 tokens/);
    assert.equal(await run([...full, '--arms', 'B']), undefined);
    assert.match(said, /a full run: 6 sessions, about 9,600 tokens/);
    assert.equal(started().length, 0);
  });

  it('pilots every kind, and estimates each from its own sessions', () => {
    const templates = readTemplates();
    const asked = pilotQuestions(templates);
    assert.equal(asked.length, 12);
    assert.deepEqual(new Set(asked.map((question) => question.kind)), new Set(KINDS));
    assert.ok(templates.filter((question) => question.pilot).every((question) => asked.includes(question)));
    // Two kinds: one cheap and asked three times as often, one dear.
    const session = (arm, kind, total, ms) => ({ arm, kind, tokens: { total }, ms, costUsd: total / 1000 });
    const sessions = [session('A', 'dead', 100, 60000), session('A', 'dead', 300, 60000), session('A', 'explain', 1000, 120000), session('C', 'dead', 10, 60000), session('C', 'explain', 20, 60000)];
    const questions = ['dead', 'dead', 'dead', 'explain'].map((kind) => ({ kind }));
    const estimate = estimateFrom(sessions, { questions, arms: ['A', 'C'], reps: 3, pauseSeconds: 300 });
    assert.deepEqual(estimate.byArm.A, { sessions: 12, tokens: (3 * 200 + 1000) * 3, minutes: 15, costUsd: 4.8 });
    assert.deepEqual(estimate.byArm.C, { sessions: 12, tokens: (3 * 10 + 20) * 3, minutes: 12, costUsd: 0.15 });
    assert.deepEqual([estimate.sessions, estimate.tokens, estimate.hours, estimate.costUsd], [24, 4950, 2.5, 4.95]);
    const less = estimateFrom(sessions, { questions, arms: ['C'], reps: 1, pauseSeconds: 0 });
    assert.deepEqual([less.sessions, less.tokens], [4, 50]);
    assert.throws(() => estimateFrom(sessions, { questions, arms: ['B'], reps: 1, pauseSeconds: 0 }), /no session of arm B on dead/);
  });

  it('lets each arm go first equally often, and asks every session once', () => {
    const questions = readTemplates();
    for (const [asked, reps] of [[questions, 3], [questions, 1], [pilotQuestions(questions), 1]]) {
      const plan = planOf(asked, ['A', 'B', 'C', 'D'], reps);
      assert.equal(new Set(plan.map((step) => step.key)).size, asked.length * 4 * reps);
      const first = { A: 0, B: 0, C: 0, D: 0 };
      for (let index = 0; index < plan.length; index += 4) first[plan[index].arm] += 1;
      assert.ok(Math.max(...Object.values(first)) - Math.min(...Object.values(first)) <= 1, JSON.stringify(first));
    }
  });

  it('asks the arms in orders where each is first, and after each other, equally often', () => {
    assert.deepEqual(armOrders(['A', 'B', 'C', 'D']).map((order) => order.join('')), ['ABDC', 'BCAD', 'CDBA', 'DACB']);
    for (const arms of [['A'], ['A', 'B'], ['E', 'F', 'G'], ['A', 'B', 'C', 'D'], ['A', 'D', 'E', 'F', 'G'], ['A', 'B', 'C', 'D', 'E', 'F'], ['A', 'B', 'C', 'D', 'E', 'F', 'G']]) {
      const cycle = armOrders(arms).length;
      const plan = planOf(Array.from({ length: cycle }, (_, index) => ({ id: `q${index}` })), arms, 1);
      const first = Object.fromEntries(arms.map((arm) => [arm, 0]));
      const after = Object.fromEntries(arms.flatMap((before) => arms.filter((arm) => arm !== before).map((arm) => [`${before}${arm}`, 0])));
      for (const [index, step] of plan.entries()) {
        if (index % arms.length === 0) first[step.arm] += 1;
        else after[`${plan[index - 1].arm}${step.arm}`] += 1;
      }
      const times = cycle / arms.length;
      assert.deepEqual(new Set(Object.values(first)), new Set([times]), arms.join());
      assert.ok(Object.values(after).every((count) => count === times), JSON.stringify(after));
    }
  });

  it('takes the middle of an even number of values', () => {
    assert.deepEqual([median([4, 1, 3, 2]), median([1, 2]), median([3, 1, 2]), median([])], [2.5, 1.5, 2, 0]);
  });
});
