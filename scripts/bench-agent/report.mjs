#!/usr/bin/env node
/**
 * The benchmark's report (P238): `docs/benchmark.md` from a run's results.
 *
 *   node scripts/bench-agent/report.mjs <results dir> [--out docs/benchmark.md] [--readme]
 *   node scripts/bench-agent/report.mjs --method-only
 *
 * Every figure comes from `sessions.jsonl`; every version from `run.json`. It
 * refuses without `expectations.md`, and it compares the results with every
 * claim there, held or not. The questions where an arm with the graph did
 * worse than the same workspace without it, or than search with every
 * repository open, are listed one by one, with the reason a person read from
 * the transcript (`notes.json` in the results directory,
 * `{ "<question>": "why" }`); one not yet read says so. The ones where the
 * graph cost more are listed after them.
 *
 * `--readme` also writes the headline into README.md, between its benchmark
 * markers, quoted from this report only. It takes a finished full run of arms
 * A to D over every kind, three times or more, with a reason written for every
 * question listed as worse, and otherwise writes nothing (P432).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTemplates } from './questions.mjs';
import { ARMS, DEFAULT_ARMS, EXPECTATIONS, KINDS, coverageOf, median, pilotQuestions, readFailures, readSessions, tokensUsed } from './run.mjs';
import { renderTurns, turnTable } from './turns.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const DOC = join(ROOT, 'docs', 'benchmark.md');
const README = join(ROOT, 'README.md');
const START = '<!-- benchmark:start -->';
const END = '<!-- benchmark:end -->';

/** The README's lines: every kind is in exactly one group, so none is left out of them (P432). */
export const README_GROUPS = [
  { says: 'Questions across repositories', kinds: ['cross-repo-callers', 'blast-radius', 'event-handlers', 'dead', 'contract', 'settings'] },
  { says: 'Planted bugs, and the files a change touches', kinds: ['find-the-bug', 'change-files'] },
  { says: 'Where something is, asked in words', kinds: ['navigation'] },
  { says: "One repository's own code", kinds: ['single-repo', 'code-text', 'explain'] },
];
/** Each arm with the graph beside the one that differs from it by the graph alone. */
const PAIRS = [
  { graph: 'C', without: 'B', says: 'from one repository' },
  { graph: 'D', without: 'A', says: 'with every repository open' },
];
/** What the arms with the graph are held to: search with everything open, and C to its own workspace too. */
const HELD_TO = { C: ['A', 'B'], D: ['A'], E: ['A'], F: ['A'], G: ['A'] };
/** How much more a question must take to be listed as dearer. */
const DEARER = 1.1;
const README_REPS = 3;
/** The seed the tool was developed against, so what it shows is not news. */
const TUNED_SEED = 1;

const times = (count) => (count === 1 ? 'once' : `${count} times`);
const effortOf = (run) => (run.effort === undefined ? 'effort not recorded' : `${run.effort} effort`);
const modelOf = (run) => run.model ?? run.modelRequested;
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const thousands = (tokens) => (tokens === undefined ? '—' : `${Math.round(tokens / 1000)}k`);

/** The median tokens of the sessions that have a figure (P432); undefined with none. */
const medianTokens = (sessions) => {
  const known = sessions.map(tokensUsed).filter((tokens) => tokens !== undefined);
  return known.length === 0 ? undefined : median(known);
};
const withoutTokens = (sessions) => sessions.filter((session) => tokensUsed(session) === undefined).length;

const MEASURES = { score: (session) => session.score, calls: (session) => session.toolCalls, tokens: tokensUsed, time: (session) => session.ms };

/** The claims of `expectations.md`'s block, one per line: `[measure] kind: X op Y`. */
export const readClaims = (text) => {
  const block = /```expectations\n([\s\S]*?)```/.exec(text);
  if (block === null) return [];
  return block[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => {
      const match = /^(?:(calls|tokens|time)\s+)?([\w-]+):\s*([A-G])\s*(>=|<=|>|<|=)\s*([A-G])$/.exec(line);
      if (match === null) throw new Error(`expectations.md: cannot read ${JSON.stringify(line)}`);
      return { line, measure: match[1] ?? 'score', kind: match[2], left: match[3], op: match[4], right: match[5] };
    });
};

/** Whether a claim held: a score by 0.1, a measure by 10% of the larger. */
export const judge = (claim, sessions) => {
  const of = (arm) => sessions.filter((session) => session.kind === claim.kind && session.arm === arm).map(MEASURES[claim.measure]).filter((value) => value !== undefined);
  const left = of(claim.left);
  const right = of(claim.right);
  if (left.length === 0 || right.length === 0) return { ...claim, held: null, why: 'no sessions' };
  const a = median(left);
  const b = median(right);
  const margin = claim.measure === 'score' ? 0.1 : 0.1 * Math.max(Math.abs(a), Math.abs(b));
  const held = { '>': a > b + margin, '<': a < b - margin, '=': Math.abs(a - b) <= margin, '>=': a >= b - margin, '<=': a <= b + margin }[claim.op];
  return { ...claim, held, a, b };
};

const shown = (measure, value) => (measure === 'score' ? value.toFixed(2) : measure === 'time' ? `${Math.round(value / 1000)}s` : measure === 'calls' && !Number.isInteger(value) ? value.toFixed(1) : String(Math.round(value)));

/** The row of one kind and arm: score median and range, share fully right, and the costs. */
const cell = (sessions) => {
  if (sessions.length === 0) return '—';
  const scores = sessions.map((session) => session.score);
  const right = sessions.filter((session) => session.correct).length;
  return `${median(scores).toFixed(2)} (${Math.min(...scores).toFixed(2)}–${Math.max(...scores).toFixed(2)}) · ${right}/${sessions.length} · ${median(sessions.map((session) => session.toolCalls))} calls · ${thousands(medianTokens(sessions))} tok · ${Math.round(median(sessions.map((session) => session.ms)) / 1000)}s`;
};

/** What was tuned on what, which the figures alone do not say (P432). */
const tunedOn = (run) => {
  const seed =
    run === undefined
      ? "A full run's seed is another one, fixed before it is run."
      : run.seed === TUNED_SEED
        ? 'This run used that seed, so it asks what the tool was improved on.'
        : `This run's seed, ${run.seed}, was fixed before it was run.`;
  return `The questions and the generator are written by flowatlas's own author. Seed ${TUNED_SEED}
was used while the tool was developed, and answers were improved from what
runs on it showed. ${seed}
A seed changes names and which routes are asked about, not everything: most
planted defects are the same in every seed.`;
};

const method = (run) => {
  const templates = readTemplates();
  const asked = pilotQuestions(templates).length;
  const repeated = run === undefined ? `In a full run each question is asked ${times(README_REPS)} an arm` : `In this run each question was asked ${times(run.reps)} an arm`;
  // A run from before P432 recorded no effort, kept one order of arms and asked nothing again.
  const before = run !== undefined && run.effort === undefined;
  const turnsTaken = before
    ? 'The arms were asked in the order listed, so a later one could\nread from the prompt cache what the one before it left there, and be priced lower.'
    : 'The order of the arms\nchanges from question to question, so that each goes first, and right after\neach other arm, about equally often: one asked right after another can be\npriced lower for what that one left in the prompt cache.';
  const failed = before
    ? 'A session that ended in an error, or whose graph server did not connect, was\nrecorded as a wrong answer, as a timeout was. *Every session* counts them.'
    : 'A session that ends in an error, or whose graph server did not connect, is\nasked once more at the end of the run; failing again, it counts as a wrong\nanswer. A timeout is a wrong answer at once. *Every session* counts them all.';
  return `## How it is measured

A generated project of eight TypeScript repositories - a NestJS gateway, three
NestJS services, an Express service, Lambda functions declared in Terraform, a
React storefront and an Angular back office, and a package of shared types -
is asked ${templates.length} fixed questions (\`scripts/bench-agent/questions.yaml\`). The
answers are marked against a key the generator writes from its own model of
what it generated, never from flowatlas's reading of it. The project has
traps: routes nothing calls, an event nobody handles, a call made through a
helper, an address read from a settings object, a field renamed across a
boundary.

Beside the questions that name what to look at, three kinds ask what a
change needs or where something is: *find the bug*, six planted defects (a
route renamed on the server with its old caller left, a body field renamed
on one side, an event renamed on one side, a literal route declared after a
\`:id\` route that answers first, a setting renamed in the deployment only, a
write route left without the guard its siblings carry), each beside a twin
that looks like it and is right, marked as true positives minus false
positives over the defects planted, so naming every odd thing costs as much
as missing one; *change files*, every file in every repository a rename of a
route or an event touches; and *navigation*, a question in words ("where are
coupons exported?") with no name from the code.

| Arm | Workspace | flowatlas |
|---|---|---|
| A | every repository side by side | none |
| B | the repository the question is asked from | none |
| C | that repository | the graph of all of them over MCP, and the guide |
| D | every repository | the graph over MCP, and the guide |
| E | every repository | the graph through the terminal only: no server, the guide spells the commands |
| F | every repository | D, and prompt cards: the graph's answer for what a prompt names, before the first turn |
| G | every repository | D, with four core tools upfront instead of nine |

A is search's best case and B its usual one; C is what one person in one
repository gets; D isolates what the graph adds when search sees everything
too. E, F and G each change one thing of D, and run when asked
(\`--arms\`): what a server's listing costs against the commands, what an
answer handed over before the first turn saves, and what four upfront
schemas save on every turn against the ToolSearch a fifth tool needs.
Every arm has the same model, the same prompt and the same tools for
reading and searching, in a fresh copy of its workspace; the person's own
settings, hooks and MCP servers are left out. ${turnsTaken}
${repeated},
and the tables give the median and the range. Tokens are all of a session's,
the ones read from the prompt cache included. The kinds where the graph
should not help - one repository's own code, a constant, what a method does -
are asked and reported like the rest. What was expected was
written down before the first run (\`scripts/bench-agent/expectations.md\`) and
is compared below.

${tunedOn(run)}

${failed}

The guide the graph arms read is what \`flowatlas agents install
--instructions --hook\` writes in each repository: the skill, the marked block
in \`AGENTS.md\` (and \`CLAUDE.md\` where there is one), and the search and
edit hooks, with
\`--no-prompt-cards\` unless the run is started with \`--prompt-cards\` (F always
has the prompt hook; E adds \`--terminal\`). A project of your own is set up
the way arm D is measured with \`flowatlas build\`, \`flowatlas mcp --install\`
and \`flowatlas agents install --instructions --hook --no-prompt-cards\`, or
without \`--no-prompt-cards\` for F's.

## Run it yourself

\`\`\`sh
pnpm install && pnpm -r build
node scripts/bench-agent/run.mjs --pilot --model <full name>        # ${asked * DEFAULT_ARMS.length} sessions; prints what a full run would take
node scripts/bench-agent/run.mjs --full --model <full name> --yes   # after the pilot
node scripts/bench-agent/report.mjs scripts/bench-agent/results/<the run>
node scripts/bench-agent/run.mjs --pilot --arms A,D,E,F,G   # the terminal, prompt-card and four-upfront arms beside A and D
node scripts/bench-agent/run.mjs --pilot --kinds find-the-bug,change-files,navigation
node scripts/bench-agent/turns.mjs scripts/bench-agent/results/<the run>   # where every turn went
\`\`\`

It drives Claude Code in print mode on the account you are signed in with,
so it spends that account's usage; an API key in the environment is not passed
on. The pilot asks ${asked} questions, at least one of each kind. A full run names
its model in full, not by an alias, and its pilot has to be of the same
commit, model, effort (\`--effort\`, medium unless said) and Claude Code version.
A run stopped by a usage limit goes on with \`--resume <the run>\`. \`node scripts/bench-agent/run.mjs --dry\` checks the
generator, the key and the scorers with no assistant at all, and is part of
\`pnpm check\`. The graph arms run without prompt cards unless the run is started
with \`--prompt-cards\` (P386), which installs the prompt hook too and says so in
\`run.json\`; a full run then needs a pilot started the same way. With
\`--mcp-resources off\` (P430) no graph server offers resources
(\`mcp.resources: false\`), so Claude Code adds none of its tools to list or
read them; \`run.json\` says so, and a full run needs a pilot started the same
way too.

Each session's transcript stays in the work directory; what its turns went
on - a ToolSearch, a skill read, \`start_here\`, a lookup before the question's
own call, a failed call, a second graph call, a read after a complete answer -
is classified from it (\`turns.mjs\`) and kept with the session's measures.
`;
};

/** What the sessions of a run lack or have twice, in words; undefined when every planned one is there once (P432). */
const gaps = (run, sessions) => {
  if (run.questions === undefined) return 'run.json does not say which questions it planned';
  const { planned, missing, doubled, unplanned } = coverageOf(run, sessions);
  const said = [
    [missing, 'missing'],
    [doubled, 'recorded more than once'],
    [unplanned, 'recorded but not planned'],
  ].flatMap(([keys, what]) => (keys.length === 0 ? [] : [`${keys.length} ${what} (${keys.slice(0, 3).join(', ')}${keys.length > 3 ? ', ...' : ''})`]));
  return said.length === 0 ? undefined : `of ${planned} planned sessions, ${said.join('; ')}`;
};

/** How much of a run is there, said before anything else when it is not all of it (P432). */
const unfinished = (run, sessions) => {
  if (run.refused !== undefined) return [`**Refused, not a result**: ${run.refused}. ${sessions.length} sessions were recorded before that.`, ''];
  const lacks = gaps(run, sessions);
  if (run.done === true) return lacks === undefined ? [] : [`**Incomplete, not a result**, though it says it is done: ${lacks}.`, ''];
  return [`**Unfinished, not a result**${lacks === undefined ? '' : `: ${lacks}`}.`, ''];
};

/** One question's sessions of one arm: how many were fully right, the mean score, the median tokens. */
const ofQuestion = (sessions, question, arm) => {
  const mine = sessions.filter((session) => session.question === question && session.arm === arm);
  if (mine.length === 0) return undefined;
  const right = mine.filter((session) => session.correct).length;
  return { right, of: mine.length, score: mean(mine.map((session) => session.score)), tokens: medianTokens(mine) };
};

/** Enough to tell a lower mean from the same scores added in another order. */
const ROUNDING = 1e-9;

/**
 * The questions where an arm with the graph did worse than one without
 * (P432): fewer of its runs fully right, or a lower mean score. A median of
 * three hides one wrong answer.
 */
export const worseThan = (sessions) => {
  const rows = [];
  for (const question of new Set(sessions.map((session) => session.question))) {
    for (const [arm, others] of Object.entries(HELD_TO)) {
      const mine = ofQuestion(sessions, question, arm);
      if (mine === undefined) continue;
      for (const against of others) {
        const other = ofQuestion(sessions, question, against);
        if (other === undefined) continue;
        if (mine.right / mine.of < other.right / other.of || mine.score < other.score - ROUNDING) rows.push({ question, arm, against, mine, other });
      }
    }
  }
  return rows;
};

/** The questions where the graph took over 10% more tokens than the same workspace without it, right or not (P432). */
export const dearerThan = (sessions) => {
  const rows = [];
  for (const question of new Set(sessions.map((session) => session.question))) {
    for (const { graph: arm, without: against } of PAIRS) {
      const mine = ofQuestion(sessions, question, arm);
      const other = ofQuestion(sessions, question, against);
      if (mine !== undefined && other !== undefined && mine.tokens > other.tokens * DEARER) rows.push({ question, arm, against, mine, other });
    }
  }
  return rows;
};

const rightOf = (figures) => `${figures.right} of ${figures.of} fully right`;

const worseSection = (sessions, worse, notes) => {
  const lines = ['', '## Where the graph did worse', ''];
  const compared = Object.entries(HELD_TO).some(([arm, others]) => sessions.some((session) => session.arm === arm) && sessions.some((session) => others.includes(session.arm)));
  if (!compared) return [...lines, 'Not measured: this run has no arm with the graph beside one without it.'];
  lines.push('A question is listed when an arm with the graph had fewer runs fully right, or a lower mean score, than A; C is held to B too.', '');
  if (worse.length === 0) lines.push('None.');
  for (const { question, arm, against, mine, other } of worse) {
    lines.push(`- **${question}**, arm ${arm} against ${against}: ${rightOf(mine)}, mean score ${mine.score.toFixed(2)}, against ${rightOf(other)}, ${other.score.toFixed(2)}. Why: ${notes[question] ?? 'not yet read from the transcript.'}`);
  }
  return lines;
};

const dearerSection = (sessions, dearer) => {
  if (!PAIRS.some(({ graph, without }) => [graph, without].every((arm) => sessions.some((session) => session.arm === arm)))) return [];
  const lines = ['', '## Where the graph cost more', '', 'Questions where D took over 10% more tokens than A, or C than B, by the median of their runs, right or not.', ''];
  if (dearer.length === 0) lines.push('None.');
  for (const { question, arm, against, mine, other } of dearer) lines.push(`- **${question}**, arm ${arm} against ${against}: ${thousands(mine.tokens)} tokens against ${thousands(other.tokens)}; ${rightOf(mine)} against ${rightOf(other)}.`);
  return lines;
};

/** How every session ended, per arm (P432): an arm whose server fails is not hidden among the others. */
const everySession = (run, sessions, failures) => {
  const lines = [
    '',
    '## Every session',
    '',
    'An answer is read from its `ANSWER:` line, or by its patterns where it has none. *Asked again* counts the failures a second session took the place of. A session cut off has no total: its tokens are counted *from its messages*, a little low, since those do not hold all of their output; one cut off before its first message has *no tokens* known, and is left out of every token figure.',
    '',
    '| Arm | Sessions | Answered | Read from its line | By patterns | Nothing to read | Timeouts | Errors | Server not connected | Asked again | Tokens from messages | No tokens known |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const arm of run.arms) {
    const mine = sessions.filter((session) => session.arm === arm);
    const ended = (outcome) => mine.filter((session) => session.outcome === outcome);
    const answered = ended('answered');
    const by = (how) => answered.filter((session) => session.by === how).length;
    const again = failures.filter((failure) => failure.arm === arm && failure.attempt === 1).length;
    lines.push(`| ${[arm, mine.length, answered.length, by('answer-line'), by('patterns'), by('unscored'), ended('timeout').length, ended('error').length, ended('mcp-not-connected').length, again, mine.filter((session) => session.usageFrom === 'transcript').length, withoutTokens(mine)].join(' | ')} |`);
  }
  return [...lines, ''];
};

export const renderReport = ({ run, sessions, failures = [], claims, notes, dir }) => {
  const lines = ['# Does flowatlas help an assistant? Measured', '', ...unfinished(run, sessions)];
  const questions = new Set(run.questions ?? sessions.map((session) => session.question)).size;
  lines.push(
    `Run \`${basename(dir)}\`: flowatlas ${run.flowatlas.version} (${run.flowatlas.commit}), ${run.assistant.name} ${run.assistant.version ?? ''}, model ${modelOf(run)}, ${effortOf(run)}, seed ${run.seed}, ${questions} questions, each asked ${times(run.reps)} an arm, ${run.started.slice(0, 10)}.${run.kind === 'pilot' ? ' **A pilot**, for the estimate; not a result to quote.' : ''}`,
    '',
    // The guide line (P430): what the graph arms were given beyond the method's default.
    `The graph arms' guide: ${run.guide ?? 'skill + instructions + search hook'}.`,
    '',
  );
  lines.push(method(run), '## Results by kind', '', 'Each cell: median score (range) · fully right · median tool calls · tokens · time.', '');
  lines.push(`| Kind | ${run.arms.join(' | ')} |`, `|---|${run.arms.map(() => '---').join('|')}|`);
  for (const kind of KINDS) {
    const mine = sessions.filter((session) => session.kind === kind);
    if (mine.length === 0) continue;
    lines.push(`| ${kind} | ${run.arms.map((arm) => cell(mine.filter((session) => session.arm === arm))).join(' | ')} |`);
  }
  lines.push(...findTheBug(run, sessions), ...costs(run, sessions), ...turnsSection(sessions));
  lines.push('', '## What was expected', '');
  const judged = claims.map((claim) => judge(claim, sessions));
  for (const claim of judged) {
    const said = claim.held === null ? 'not measured in this run' : `${claim.held ? 'held' : '**did not hold**'}: ${shown(claim.measure, claim.a)} against ${shown(claim.measure, claim.b)}`;
    lines.push(`- \`${claim.line}\` ${said}`);
  }
  const worse = worseThan(sessions);
  const dearer = dearerThan(sessions);
  lines.push(...worseSection(sessions, worse, notes), ...dearerSection(sessions, dearer), ...everySession(run, sessions, failures));
  return { text: `${lines.join('\n')}\n`, judged, worse, dearer };
};

/**
 * Find the bug (P392): per arm, the defects named and the false positives,
 * the twins among them, and recall by what an answer needs to see.
 */
const findTheBug = (run, sessions) => {
  const mine = sessions.filter((session) => session.kind === 'find-the-bug' && session.tp !== undefined);
  if (mine.length === 0) return [];
  const lines = ['', '## Find the bug', '', 'True positives minus false positives over the defects planted, from -1 to 1; recall by what an answer needs to see.', ''];
  lines.push('| Arm | Score (median) | True positives | False positives | Twins named | Recall, one repository | Recall, across repositories |', '|---|---|---|---|---|---|---|');
  for (const arm of run.arms) {
    const of = mine.filter((session) => session.arm === arm);
    if (of.length === 0) continue;
    const sum = (pick) => of.reduce((total, session) => total + pick(session), 0);
    const recall = (context) => {
      const at = of.filter((session) => session.context === context);
      return at.length === 0 ? '—' : (at.reduce((total, session) => total + (session.recall ?? 0), 0) / at.length).toFixed(2);
    };
    lines.push(`| ${arm} | ${median(of.map((session) => session.score)).toFixed(2)} | ${sum((session) => session.tp)} | ${sum((session) => session.fp)} | ${sum((session) => session.decoyHits ?? 0)} | ${recall('repository')} | ${recall('across')} |`);
  }
  return lines;
};

/** All of a set of sessions' tokens over the ones fully right, rounded to thousands; `—` with none right, and `≥` where some have no figure. */
const perRight = (sessions) => {
  const right = sessions.filter((session) => session.correct).length;
  if (right === 0 || medianTokens(sessions) === undefined) return '—';
  return `${withoutTokens(sessions) > 0 ? '≥' : ''}${thousands(sessions.reduce((sum, session) => sum + (tokensUsed(session) ?? 0), 0) / right)}`;
};

/**
 * What a right answer cost (P392): tokens per fully right answer beside per
 * question, the tool error rate, wasted calls, and pass^k - every one of a
 * question's k runs right - where a question ran more than once.
 */
const costs = (run, sessions) => {
  if (sessions.length === 0) return [];
  const lines = ['', '## What a right answer cost', ''];
  lines.push(
    'Tokens per fully right answer are every token of an arm over its answers fully right. A wasted call is one whose answer holds none of what the final answer names (judged only where it names items). pass^k: the share of questions all k runs got fully right.',
    '',
    '| Arm | Tokens a question | Tokens per right answer | Extra turns | Tool errors | Wasted calls | pass^k |',
    '|---|---|---|---|---|---|---|',
  );
  for (const arm of run.arms) {
    const of = sessions.filter((session) => session.arm === arm);
    if (of.length === 0) continue;
    const classified = of.filter((session) => session.turnKinds !== undefined);
    const calls = classified.reduce((sum, session) => sum + (session.calls ?? 0), 0);
    const failed = classified.reduce((sum, session) => sum + (session.failedCalls ?? 0), 0);
    const judged = classified.filter((session) => typeof session.wastedCalls === 'number');
    const byQuestion = new Map();
    for (const session of of) byQuestion.set(session.question, [...(byQuestion.get(session.question) ?? []), session]);
    const repeated = [...byQuestion.values()].filter((runs) => runs.length > 1);
    const k = repeated.length === 0 ? 0 : Math.min(...repeated.map((runs) => runs.length));
    const passK = repeated.length === 0 ? '—' : `${repeated.filter((runs) => runs.every((session) => session.correct)).length}/${repeated.length} (k=${k})`;
    lines.push(
      `| ${arm} | ${thousands(medianTokens(of))} | ${perRight(of)} | ${classified.length === 0 ? '—' : (classified.reduce((sum, session) => sum + (session.extraTurns ?? 0), 0) / classified.length).toFixed(1)} | ${classified.length === 0 ? '—' : `${((calls === 0 ? 0 : failed / calls) * 100).toFixed(1)}%`} | ${judged.length === 0 ? '—' : (judged.reduce((sum, session) => sum + session.wastedCalls, 0) / judged.length).toFixed(1)} | ${passK} |`,
    );
  }
  return lines;
};

/** Where the turns went (P392): every class of call, a session's mean, per arm and kind. */
const turnsSection = (sessions) => {
  const rows = turnTable(sessions);
  if (rows.length === 0) return [];
  return ['', '## Where the turns went', '', 'Calls of each class, a session\'s mean; extra turns are the turns beyond the one that calls and the one that answers (`scripts/bench-agent/turns.mjs`).', '', renderTurns(rows).trimEnd()];
};

const heldOf = (judged) => {
  const measured = judged.filter((claim) => claim.held !== null);
  return { held: measured.filter((claim) => claim.held).length, of: measured.length };
};
const questionsIn = (rows) => new Set(rows.map((row) => row.question)).size;

/**
 * Why a run may not be quoted in the README (P432), every reason of it: a
 * pilot, a run that stopped, one that leaves out an arm or a kind or does not
 * hold every planned session once, whatever it says of itself, or one whose
 * worse answers nobody has read.
 */
export const readmeRefusals = ({ run, sessions, worse, notes }) => {
  const reasons = [];
  if (run.kind !== 'full') reasons.push('it is a pilot, and the README quotes a full run only');
  if (run.refused !== undefined) reasons.push(`it was refused: ${run.refused}`);
  else if (run.done !== true) reasons.push('it is not finished');
  const lacks = gaps(run, sessions);
  if (lacks !== undefined) reasons.push(`${run.questions === undefined ? '' : 'it does not hold every session once: '}${lacks}`);
  const missing = DEFAULT_ARMS.filter((arm) => !run.arms.includes(arm));
  if (missing.length > 0) reasons.push(`it did not ask arm ${missing.join(', ')}`);
  if (run.reps < README_REPS) reasons.push(`it asked each question ${times(run.reps)} an arm, and ${README_REPS} is the least`);
  if (run.kinds !== undefined) reasons.push(`it asked only the kinds ${run.kinds.join(', ')}`);
  const unread = [...new Set(worse.map((row) => row.question))].filter((question) => typeof notes[question] !== 'string' || notes[question].trim() === '');
  if (unread.length > 0) reasons.push(`notes.json gives no reason for what did worse: ${unread.join(', ')}`);
  return reasons;
};

/** The README's lines, quoted from the report: every kind in one group, both pairs of arms, right answers beside tokens. */
export const headline = ({ run, sessions, judged, worse }) => {
  const say = (kinds, arm) => {
    const mine = sessions.filter((session) => kinds.includes(session.kind) && session.arm === arm);
    if (mine.length === 0) return 'not run';
    return `${mine.filter((session) => session.correct).length} of ${mine.length} fully right at ${thousands(medianTokens(mine))} tokens`;
  };
  const expected = heldOf(judged);
  const worseCount = questionsIn(worse);
  const leftOut = run.arms.flatMap((arm) => {
    const count = withoutTokens(sessions.filter((session) => session.arm === arm));
    return count === 0 ? [] : [`${count} of arm ${arm}`];
  });
  return [
    `Measured on ${run.started.slice(0, 10)} with ${run.assistant.name} ${run.assistant.version ?? ''} and ${modelOf(run)} at ${effortOf(run)}, on a generated eight-repository project: flowatlas ${run.flowatlas.version}, each question asked ${times(run.reps)} (run ${basename(run.dir ?? '')}). Tokens are a session's median, cache reads included.`,
    '',
    ...README_GROUPS.flatMap(({ says, kinds }) => PAIRS.map((pair) => `- ${says}, ${pair.says}: ${say(kinds, pair.graph)} with flowatlas, ${say(kinds, pair.without)} without.`)),
    '',
    `Of what was expected before the run, ${expected.held} of ${expected.of} held. On ${worseCount} of ${new Set(sessions.map((session) => session.question)).size} questions an arm with flowatlas did worse than one without.${leftOut.length === 0 ? '' : ` Sessions that ended with no token figure are left out of the medians: ${leftOut.join(', ')}.`}`,
    '',
    'The method, every kind of question, and where it did worse or cost more: [docs/benchmark.md](docs/benchmark.md).',
  ].join('\n');
};

const methodOnly = () =>
  `# Does flowatlas help an assistant? Measured\n\nNo run has been recorded yet. The benchmark is built and checked (\`run.mjs --dry\` is in \`pnpm check\`); the figures appear here after the first full run, with the expectations they are compared against already committed.\n\n${method()}`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const outAt = argv.indexOf('--out');
  const out = outAt === -1 ? DOC : resolve(argv[outAt + 1]);
  if (!existsSync(EXPECTATIONS)) {
    process.stderr.write('scripts/bench-agent/expectations.md is missing: no report without the expectations written before the run\n');
    process.exit(2);
  }
  if (argv.includes('--method-only')) {
    writeFileSync(out, methodOnly());
    process.stdout.write(`wrote ${out}\n`);
  } else {
    const dir = resolve(argv.find((arg, index) => !arg.startsWith('--') && argv[index - 1] !== '--out') ?? '');
    if (!existsSync(join(dir, 'run.json'))) {
      process.stderr.write('usage: report.mjs <results dir> [--out <file>] [--readme], or --method-only\n');
      process.exit(2);
    }
    const run = { ...JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')), dir };
    const sessions = readSessions(dir);
    const notes = existsSync(join(dir, 'notes.json')) ? JSON.parse(readFileSync(join(dir, 'notes.json'), 'utf8')) : {};
    const report = renderReport({ run, sessions, failures: readFailures(dir), claims: readClaims(readFileSync(EXPECTATIONS, 'utf8')), notes, dir });
    // Before anything is written: a refused run leaves the report of the last one where it is.
    const refusals = argv.includes('--readme') ? readmeRefusals({ run, sessions, worse: report.worse, notes }) : [];
    if (refusals.length > 0) {
      process.stderr.write(`the README does not quote this run, and nothing was written:\n${refusals.map((reason) => `  - ${reason}\n`).join('')}`);
      process.exit(2);
    }
    writeFileSync(out, report.text);
    const expected = heldOf(report.judged);
    process.stdout.write(`wrote ${out}: ${sessions.length} sessions, ${expected.held} of ${expected.of} expectations measured held, ${questionsIn(report.worse)} questions worse with the graph, ${questionsIn(report.dearer)} dearer\n`);
    if (argv.includes('--readme')) {
      const readme = readFileSync(README, 'utf8');
      const at = readme.indexOf(START);
      const end = readme.indexOf(END);
      if (at === -1 || end === -1) {
        process.stderr.write(`README.md has no ${START} ... ${END} markers\n`);
        process.exit(2);
      }
      writeFileSync(README, `${readme.slice(0, at + START.length)}\n${headline({ run, sessions, judged: report.judged, worse: report.worse })}\n${readme.slice(end)}`);
      process.stdout.write('wrote the headline into README.md\n');
    }
  }
}

export { ARMS, KINDS };
