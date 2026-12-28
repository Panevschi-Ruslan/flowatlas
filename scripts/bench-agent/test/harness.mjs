/**
 * What the runner's test files share: a stand-in for the assistant, a small
 * project's settings, and folders that go when the file ends.
 *
 * The files are apart so that `node --test` runs them side by side. Most of
 * their time is the command's own start - a graph session starts a server,
 * and a graph is built and guided - so each file keeps what Node compiled of
 * it in `NODE_COMPILE_CACHE`, which changes when the command is ready and
 * nothing it does.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { writeProject } from '../generate.mjs';
import { questionsFor } from '../questions.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SMALL = { seed: 5, resources: 3 };
const dirs = [];

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  for (const name of Object.keys(process.env)) if (name.startsWith('STAND_IN_') || name === 'FLOWATLAS_BENCH_CLAUDE' || name === 'NODE_COMPILE_CACHE') delete process.env[name];
});

export const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-run-'));
  dirs.push(dir);
  return dir;
};

/** A work and a results folder, the stand-in as the assistant with every answer right, and the arguments every run takes. */
export const standIn = () => {
  const root = fresh();
  const work = join(root, 'work');
  const results = join(root, 'results');
  // Every question right, so the scores show the marking reached the sessions.
  const { key } = writeProject(join(root, 'key-only'), SMALL);
  const answers = Object.fromEntries(questionsFor(key).map((question) => [question.prompt, `ANSWER: ${JSON.stringify(question.expected)}`]));
  writeFileSync(join(root, 'answers.json'), JSON.stringify(answers));
  process.env['FLOWATLAS_BENCH_CLAUDE'] = join(HERE, 'stand-in-claude.mjs');
  process.env['STAND_IN_ANSWERS'] = join(root, 'answers.json');
  process.env['STAND_IN_COUNT'] = join(root, 'count');
  process.env['NODE_COMPILE_CACHE'] = join(root, 'compiled');
  const common = ['--model', 'stand-in-model', '--seed', String(SMALL.seed), '--resources', String(SMALL.resources), '--pause', '0', '--work', work, '--results', results];
  return { root, work, results, common };
};
