/*
 * The action's second step (P231): run flowatlas diff as a pull request's
 * comment, check the docs against the head graph it built when asked, keep
 * one comment up to date (or write the job summary when the run cannot
 * comment), hand on the outputs, and fail the check on the breaks it was told
 * to fail on.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { annotation, canComment, docsCheck, docsNote, exitOf, markerOf, namingBase, nothingChanged, oldNote, outputLines, readJsonOrStop, saysSomething, unseenNote, upsertComment } from './lib.mjs';

const input = (name) => process.env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`] ?? '';
const configPath = process.env.FLOWATLAS_CONFIG ?? resolve(input('config') || 'flowatlas.config.json');
const base = process.env.FLOWATLAS_BASE ?? input('base');
// The name prepare.mjs gave each repository's own base (R234); everything written for a person says `base` instead.
const baseRef = process.env.FLOWATLAS_BASE_REF || base;
const failOn = new Set(input('fail-on').split(',').map((item) => item.trim()).filter((item) => item !== ''));
const event = readJsonOrStop(process.env.GITHUB_EVENT_PATH ?? '', 'the event file', {});
const config = readJsonOrStop(configPath, 'the configuration');
const outputDir = resolve(dirname(configPath), config.output ?? '.flowatlas');
const commentFile = join(outputDir, 'pull-request-comment.md');
// The branch's graph as diff read it, kept for the docs check.
const headDb = join(outputDir, 'pull-request-graph.db');

const flowatlas = (args) => spawnSync('flowatlas', args, { stdio: ['ignore', 'inherit', 'inherit'] }).status ?? 2;

const diffArgs = [
  'diff',
  baseRef,
  '--config',
  configPath,
  '--format',
  'comment',
  '--output',
  commentFile,
  ...(input('docs-check') === 'true' ? ['--head-db', headDb] : []),
  ...(input('max-chars') === '' ? [] : ['--max-chars', input('max-chars')]),
  ...(failOn.has('contract-break') ? ['--fail-on-contract-break'] : []),
  ...(failOn.has('rule-break') ? ['--fail-on-rule-break'] : []),
  ...(failOn.has('broken-call') ? ['--fail-on-broken-call'] : []),
  ...(failOn.has('api-break') ? ['--fail-on-api-break'] : []),
  // The API documents compared, each change weighed by the consumers it meets (P390).
  ...(input('api') === 'false' ? [] : ['--spec']),
];
// Never one an earlier run left behind, on a runner that keeps its workspace.
rmSync(headDb, { force: true });
const diffExit = flowatlas(diffArgs);
if (diffExit === 2 || !existsSync(commentFile)) {
  console.log('::error::flowatlas diff could not run; the comment is left as it was');
  process.exit(2);
}

// SARIF for code scanning, when asked: the new and fixed findings, beside the comment.
if (input('sarif') === 'true') {
  flowatlas(['diff', baseRef, '--config', configPath, '--format', 'sarif', '--output', join(outputDir, 'flowatlas.sarif'), ...(input('api') === 'false' ? [] : ['--spec'])]);
}
/** Rewrites a file diff wrote so that it names the base as the workflow does. */
const nameBaseIn = (file, said) => {
  if (baseRef !== base && existsSync(file)) writeFileSync(file, namingBase(readFileSync(file, 'utf8'), baseRef, said));
};
nameBaseIn(commentFile, base);
for (const file of ['diff.json', 'flowatlas.sarif']) nameBaseIn(join(outputDir, file), JSON.stringify(base).slice(1, -1));

const docs = docsCheck({ wanted: input('docs-check') === 'true', configPath, headDb, run: flowatlas });
if (docs.skipped !== undefined) console.log(annotation('warning', `the docs check did not run: ${docs.skipped}`));

const facts = readJsonOrStop(join(outputDir, 'diff-comment.json'), 'the diff summary flowatlas wrote');
const written = readFileSync(commentFile, 'utf8');
const quiet = input('comment-when') !== 'always' && !saysSomething(facts);
const old = process.env.FLOWATLAS_OLD_CLONES ?? '';
const unseen = process.env.FLOWATLAS_UNSEEN ?? '';
const report = unseen === '' ? written : unseenNote(written, unseen);
const body = `${quiet ? nothingChanged(markerOf(written), base) : report}${old === '' ? '' : oldNote(old)}${docs.skipped === undefined ? '' : docsNote(docs.skipped)}`;

// The job summary, every time: the one place a fork's pull request can be told.
appendFileSync(process.env.GITHUB_STEP_SUMMARY ?? '/dev/null', `${body}\n`);

let url;
const mode = input('comment') || 'update';
if (mode !== 'off') {
  if (!canComment(event, process.env.GITHUB_REPOSITORY)) {
    console.log('::notice::a pull request from a fork has no token that can comment; the report is in the job summary');
  } else {
    try {
      const done = await upsertComment({ token: input('token'), repo: process.env.GITHUB_REPOSITORY, pr: event.pull_request.number, body, mode, quiet });
      url = done.url;
      console.log(`comment ${done.action}${url === undefined ? '' : `: ${url}`}`);
    } catch (error) {
      console.log(annotation('warning', `could not comment (${error.message}); give the job pull-requests: write. The report is in the job summary`));
    }
  }
}

appendFileSync(process.env.GITHUB_OUTPUT ?? '/dev/null', `${outputLines(facts, url)}\n`);
const exit = exitOf(diffExit, facts, failOn);
if (exit === 1 && diffExit === 0) console.log(`::error::this branch makes ${facts.staleDocs} doc block${facts.staleDocs === 1 ? '' : 's'} stale; flowatlas docs --write updates them`);
process.exit(exit);
