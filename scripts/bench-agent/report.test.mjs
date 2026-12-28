import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dearerThan, headline, README_GROUPS, readmeRefusals, renderReport, worseThan } from './report.mjs';
import { KINDS } from './run.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'bench-report-'));
after(() => rmSync(root, { recursive: true, force: true }));

const QUESTIONS = [
  { question: 'dead-nest', kind: 'dead' },
  { question: 'text-1', kind: 'code-text' },
];

/** A session as the runner writes it; what a test is about is in `more`. */
const session = (question, arm, rep, more = {}) => ({
  ...QUESTIONS.find((one) => one.question === question),
  arm,
  rep,
  outcome: 'answered',
  score: 1,
  correct: true,
  by: 'answer-line',
  toolCalls: 2,
  tokens: { total: 10000 },
  ms: 1000,
  ...more,
});
const WRONG = { score: 0, correct: false };

/** Every session of a full run, all right; `change` gives what one of them has otherwise. */
const everySession = (change = () => ({})) => QUESTIONS.flatMap(({ question }) => ['A', 'B', 'C', 'D'].flatMap((arm) => [1, 2, 3].map((rep) => session(question, arm, rep, change(question, arm, rep)))));

const FULL = {
  kind: 'full',
  started: '2026-12-26T10:00:00.000Z',
  flowatlas: { version: '1.0.0', commit: 'abc1234' },
  assistant: { name: 'claude-code', version: '0.0.0' },
  modelRequested: 'stand-in-model',
  model: 'stand-in-model',
  effort: 'medium',
  seed: 432,
  reps: 3,
  arms: ['A', 'B', 'C', 'D'],
  questions: QUESTIONS.map(({ question }) => question),
  done: true,
};
const render = (run, sessions, more = {}) => renderReport({ run, sessions, claims: [], notes: {}, dir: join(root, 'a-run'), ...more });

describe('the report (P432)', () => {
  it('lists a question one run in three got wrong, and C below B', () => {
    const report = render(FULL, everySession((question, arm, rep) => (question === 'dead-nest' && arm === 'D' && rep === 2 ? WRONG : {})), { notes: { 'dead-nest': 'it stopped early' } });
    assert.deepEqual(report.worse.map((row) => [row.question, row.arm, row.against]), [['dead-nest', 'D', 'A']]);
    assert.match(report.text, /\*\*dead-nest\*\*, arm D against A: 2 of 3 fully right, mean score 0\.67, against 3 of 3 fully right, 1\.00\. Why: it stopped early/);
    // A is wrong too, so only B shows what the graph lost.
    const below = worseThan(everySession((question, arm) => (question === 'text-1' && arm !== 'B' ? WRONG : {})));
    assert.deepEqual(below.map((row) => [row.question, row.arm, row.against]), [['text-1', 'C', 'B']]);
    // As many runs fully right, and a lower mean score.
    const partly = worseThan(everySession((question, arm) => (question === 'text-1' ? { correct: false, score: arm === 'D' ? 0.4 : 0.5 } : {})));
    assert.deepEqual(partly.map((row) => [row.question, row.arm]), [['text-1', 'D']]);
    // The same mean score, and fewer runs fully right.
    const fewer = worseThan(everySession((question, arm, rep) => (question !== 'text-1' ? {} : arm === 'D' ? { correct: false, score: 0.5 } : [{}, { correct: false, score: 0.5 }, WRONG][rep - 1])));
    assert.deepEqual(fewer.map((row) => [row.question, row.arm]), [['text-1', 'D']]);
    assert.deepEqual(worseThan(everySession()), []);
  });

  it('says so when no arm was there to compare with', () => {
    const report = render({ ...FULL, arms: ['C', 'D'] }, everySession().filter((one) => one.arm === 'C' || one.arm === 'D'));
    assert.match(report.text, /## Where the graph did worse\n\nNot measured/);
    assert.doesNotMatch(report.text, /## Where the graph cost more/);
  });

  it('lists a right answer that cost over 10% more', () => {
    const sessions = everySession((question, arm) => ({ tokens: { total: question === 'text-1' && arm === 'D' ? 11100 : arm === 'C' ? 10900 : 10000 } }));
    assert.deepEqual(dearerThan(sessions).map((row) => [row.question, row.arm, row.against]), [['text-1', 'D', 'A']]);
    assert.match(render(FULL, sessions).text, /## Where the graph cost more[\s\S]*\*\*text-1\*\*, arm D against A: 11k tokens against 10k; 3 of 3 fully right against 3 of 3 fully right/);
  });

  it('takes no session without a token figure as one of 0 tokens', () => {
    // QA's case: D dearer in the one run it finished, and cut off in the other two.
    const cut = (tokens) => ({ ...WRONG, by: 'unscored', outcome: 'timeout', tokens });
    const change = (tokens) => (question, arm, rep) => ({ tokens: { total: arm === 'D' ? 90000 : 30000 }, ...(question === 'text-1' && arm === 'D' && rep > 1 ? cut(tokens) : {}) });
    for (const tokens of [null, { total: 0 }]) {
      const sessions = everySession(change(tokens));
      const { text, dearer, judged } = render(FULL, sessions, { claims: [{ line: 'tokens code-text: D > A', measure: 'tokens', kind: 'code-text', left: 'D', op: '>', right: 'A' }] });
      assert.deepEqual(dearer.filter((row) => row.question === 'text-1').map((row) => [row.arm, row.mine.tokens, row.other.tokens]), [['D', 90000, 30000]]);
      assert.deepEqual([judged[0].held, judged[0].a], [true, 90000]);
      assert.match(text, /\| code-text \|.*1\/3 · 2 calls · 90k tok/);
      // 360k known tokens over 4 right answers, and two sessions more.
      assert.match(text, /\| D \| 90k \| ≥90k \|/);
      assert.match(text, /\| D \| 6 \| 4 \| 4 \| 0 \| 0 \| 2 \| 0 \| 0 \| 0 \| 0 \| 2 \|/);
      const readme = headline({ run: FULL, sessions, judged, worse: [] });
      assert.match(readme, /One repository's own code, with every repository open: 1 of 3 fully right at 90k tokens/);
      assert.match(readme, /left out of the medians: 2 of arm D\./);
    }
    // Counted from its messages it has a figure, and is marked.
    const { text } = render(FULL, everySession((question, arm, rep) => ({ ...change({ total: 80000 })(question, arm, rep), ...(question === 'text-1' && arm === 'D' && rep > 1 ? { usageFrom: 'transcript' } : {}) })));
    assert.match(text, /\| D \| 6 \| 4 \| 4 \| 0 \| 0 \| 2 \| 0 \| 0 \| 0 \| 2 \| 0 \|/);
    // No figure at all is not 0k.
    assert.match(render(FULL, everySession((question, arm) => (arm === 'D' ? { tokens: null } : {}))).text, /\| D \| — \| — \|/);
  });

  it('counts how sessions ended by arm, with the failures asked again', () => {
    const sessions = everySession((question, arm, rep) => {
      if (question !== 'text-1' || rep !== 1) return {};
      return { B: { ...WRONG, by: 'unscored', outcome: 'timeout' }, C: { ...WRONG, by: 'unscored', outcome: 'mcp-not-connected' }, D: { ...WRONG, by: 'unscored', outcome: 'error' } }[arm] ?? { by: 'patterns' };
    });
    const failures = [{ arm: 'C', attempt: 1 }, { arm: 'C', attempt: 2 }, { arm: 'A', attempt: 1 }];
    const { text } = render(FULL, sessions, { failures });
    assert.match(text, /\| A \| 6 \| 6 \| 5 \| 1 \| 0 \| 0 \| 0 \| 0 \| 1 \| 0 \| 0 \|/);
    assert.match(text, /\| B \| 6 \| 5 \| 5 \| 0 \| 0 \| 1 \| 0 \| 0 \| 0 \|/);
    assert.match(text, /\| C \| 6 \| 5 \| 5 \| 0 \| 0 \| 0 \| 0 \| 1 \| 1 \|/);
    assert.match(text, /\| D \| 6 \| 5 \| 5 \| 0 \| 0 \| 0 \| 1 \| 0 \| 0 \|/);
  });

  it('takes its counts from the run, names the effort, and says what was tuned', () => {
    const { text } = render(FULL, everySession());
    assert.match(text, /stand-in-model, medium effort, seed 432, 2 questions, each asked 3 times an arm, 2026-12-26\.\n/);
    assert.match(text, /In this run each question was asked 3 times an arm/);
    assert.match(text, /This run's seed, 432, was fixed before it was run/);
    assert.match(text, /planted defects are the same in every seed/);
    assert.match(text, /# 48 sessions; prints/);
    const pilot = render({ ...FULL, kind: 'pilot', reps: 1, seed: 1, effort: undefined }, everySession().filter((one) => one.rep === 1)).text;
    assert.match(pilot, /effort not recorded, seed 1, 2 questions, each asked once an arm, 2026-12-26\. \*\*A pilot\*\*/);
    assert.match(pilot, /This run used that seed/);
    assert.doesNotMatch(pilot, /three times|undefined/);
  });

  it('says in its first line that a run is unfinished or refused', () => {
    const first = (run) => render(run, everySession().slice(0, 5)).text.split('\n')[2];
    assert.equal(first({ ...FULL, done: undefined }), '**Unfinished, not a result**: of 24 planned sessions, 19 missing (dead-nest|D|1, dead-nest|C|1, text-1|B|1, ...).');
    assert.match(first({ ...FULL, done: undefined, refused: 'the model changed' }), /^\*\*Refused, not a result\*\*: the model changed\. 5 sessions/);
    assert.match(render(FULL, everySession()).text.split('\n')[2], /^Run `a-run`/);
    // Done by its own word, with one session gone and another there twice.
    const [gone, ...rest] = everySession();
    const wrong = render(FULL, [...rest, rest[0]]).text.split('\n')[2];
    assert.equal(wrong, `**Incomplete, not a result**, though it says it is done: of 24 planned sessions, 1 missing (${gone.question}|A|1); 1 recorded more than once (${gone.question}|A|2).`);
  });

  it('gives each reason not to quote a run in the README', () => {
    const worse = [{ question: 'dead-nest' }, { question: 'dead-nest' }];
    const refusals = (run, notes = { 'dead-nest': 'read' }) => readmeRefusals({ run: { ...FULL, ...run }, sessions: sessionsOf({ ...FULL, ...run }), worse, notes });
    const sessionsOf = (run) => everySession().filter((one) => run.arms.includes(one.arm) && one.rep <= run.reps);
    assert.deepEqual(refusals({}), []);
    for (const [run, reason] of [
      [{ kind: 'pilot' }, /a pilot/],
      [{ done: undefined }, /not finished/],
      [{ done: undefined, refused: 'the model changed' }, /refused: the model changed/],
      [{ arms: ['C', 'D'] }, /did not ask arm A, B/],
      [{ reps: 2 }, /asked each question 2 times an arm, and 3 is the least/],
      [{ kinds: ['dead'] }, /only the kinds dead/],
    ]) {
      const reasons = refusals(run);
      assert.equal(reasons.length, 1);
      assert.match(reasons[0], reason);
    }
    const [gone, ...rest] = everySession();
    const held = (sessions) => readmeRefusals({ run: FULL, sessions, worse: [], notes: {} });
    assert.deepEqual(held(everySession()), []);
    assert.deepEqual(held(rest), ['it does not hold every session once: of 24 planned sessions, 1 missing (dead-nest|A|1)']);
    assert.match(held([gone, gone, ...rest])[0], /1 recorded more than once \(dead-nest\|A\|1\)/);
    assert.match(held([gone, ...rest, { ...gone, rep: 4 }])[0], /1 recorded but not planned \(dead-nest\|A\|4\)/);
    for (const notes of [{}, { 'dead-nest': ' ' }]) assert.match(refusals({}, notes)[0], /no reason for what did worse: dead-nest$/);
  });

  it('refuses --readme before it writes anything', () => {
    const dir = join(root, 'unfinished');
    const out = join(root, 'report.md');
    mkdirSync(dir);
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ ...FULL, done: undefined }));
    writeFileSync(join(dir, 'sessions.jsonl'), everySession().map((one) => `${JSON.stringify(one)}\n`).join(''));
    const report = (...more) => spawnSync(process.execPath, [join(HERE, 'report.mjs'), dir, '--out', out, ...more], { encoding: 'utf8' });
    const refused = report('--readme');
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /nothing was written:\n {2}- it is not finished\n$/);
    assert.ok(!existsSync(out));
    // Without --readme it is reported, as unfinished.
    assert.equal(report().status, 0);
    assert.match(readFileSync(out, 'utf8'), /\*\*Unfinished, not a result\*\*/);
  });

  it('puts every kind in one README line, with both arms, the tokens and what did not hold', () => {
    assert.deepEqual(README_GROUPS.flatMap(({ kinds }) => kinds).sort(), [...KINDS].sort());
    const sessions = everySession((question, arm, rep) => ({ ...(question === 'dead-nest' && arm === 'C' && rep === 1 ? WRONG : {}), tokens: { total: arm === 'B' ? 40000 : 20000 } }));
    const judged = [{ held: true }, { held: false }, { held: null }];
    const text = headline({ run: { ...FULL, dir: join(root, 'a-run') }, sessions, judged, worse: worseThan(sessions) });
    assert.match(text, /^Measured on 2026-12-26 with claude-code 0\.0\.0 and stand-in-model at medium effort, .* flowatlas 1\.0\.0, each question asked 3 times \(run a-run\)/);
    assert.match(text, /- Questions across repositories, from one repository: 2 of 3 fully right at 20k tokens with flowatlas, 3 of 3 fully right at 40k tokens without\./);
    assert.match(text, /- One repository's own code, with every repository open: 3 of 3 fully right at 20k tokens with flowatlas, 3 of 3 fully right at 20k tokens without\./);
    assert.match(text, /1 of 2 held\. On 1 of 2 questions an arm with flowatlas did worse/);
  });
});
