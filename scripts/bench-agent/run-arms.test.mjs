import assert from 'node:assert/strict';
import { cpSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readClaims, renderReport } from './report.mjs';
import { main, readSessions } from './run.mjs';
import { standIn } from './test/harness.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

describe('the runner, each arm on a graph of its own, with a stand-in for the assistant', () => {
  const { work, common } = standIn();
  const said = [];
  // A checkout being worked on has changes, which a full run refuses.
  const io = { say: (text) => said.push(text), treeChanged: () => false };
  const quiet = (run) => run;

  it('has the runner build one graph, and shares what it read with the other arms', async () => {
    // Reading the project is most of a build and the same for every arm. The runner builds G's, which
    // has a configuration of its own; the others start from that graph, and the runner guides each.
    const built = await main(['--pilot', '--arms', 'A,G', '--kinds', 'find-the-bug', ...common], io);
    assert.equal(built.done, true);
    for (const variant of ['graph', 'graph-terminal', 'graph-cards']) {
      cpSync(join(work, 'project'), join(work, variant), { recursive: true });
      cpSync(join(work, 'graph-upfront', '.flowatlas'), join(work, variant, '.flowatlas'), { recursive: true });
    }
    const base = await main(['--pilot', '--arms', 'D', '--kinds', 'find-the-bug', ...common], io);
    assert.equal(base.done, true);
    assert.ok(readSessions(base.dir).every((session) => session.outcome === 'answered' && session.flowatlasCalls === 1));
  });

  it('runs the terminal, prompt-card and four-upfront arms, each against a graph of its own (P392)', quiet(async () => {
    const run = await main(['--pilot', '--arms', 'E,F,G', '--kinds', 'find-the-bug', ...common], io);
    assert.equal(run.done, true);
    const sessions = readSessions(run.dir);
    // A pilot of a kind with no pilot question asks its first question.
    assert.deepEqual([...new Set(sessions.map((session) => session.question))], ['bug-renamed-route']);
    assert.deepEqual(sessions.map((session) => session.arm).sort(), ['E', 'F', 'G']);
    assert.ok(sessions.every((session) => session.outcome === 'answered' && session.correct && session.tp === 1 && session.fp === 0 && session.context === 'across'));
    // The terminal arm has no server and ran its command; the others asked theirs.
    const terminal = sessions.find((session) => session.arm === 'E');
    assert.equal(terminal.flowatlasCalls, 1);
    assert.equal(terminal.failedCalls, 0);
    assert.equal(terminal.tools.Bash, 1);
    assert.ok(sessions.filter((session) => session.arm !== 'E').every((session) => session.flowatlasCalls === 1));
    const guide = (variant, file) => readFileSync(join(work, variant, 'gateway', file), 'utf8');
    assert.match(guide('graph-terminal', 'AGENTS.md'), /flowatlas impact <symbol>/);
    assert.doesNotMatch(guide('graph-terminal', 'AGENTS.md'), /ToolSearch/);
    assert.match(guide('graph-terminal', '.claude/settings.local.json'), /--terminal/);
    assert.match(guide('graph-cards', '.claude/settings.local.json'), /prompt-hook/);
    // The base graph, which arm D's pilot prepared, keeps no prompt hook.
    assert.doesNotMatch(guide('graph', '.claude/settings.local.json'), /prompt-hook/);
    // P427: which core tools are upfront is the skill's to say; the block leaves loading the rest to the instructions.
    assert.match(guide('graph-upfront', '.claude/skills/flowatlas/SKILL.md'), /who_calls, impact, search and get_flow are loaded already/);
    assert.doesNotMatch(guide('graph-upfront', 'AGENTS.md'), /ToolSearch/);
    const recorded = JSON.parse(readFileSync(join(run.dir, 'run.json'), 'utf8'));
    assert.deepEqual(recorded.kinds, ['find-the-bug']);
    assert.equal(recorded.armSetups.E.graph, 'terminal');
    // The report's find-the-bug table, the cost of a right answer and where the turns went, per new arm.
    const report = renderReport({ run: recorded, sessions, claims: readClaims(readFileSync(join(HERE, 'expectations.md'), 'utf8')), notes: {}, dir: run.dir }).text;
    assert.match(report, /## Find the bug[\s\S]*\| E \| 1\.00 \| 1 \| 0 \| 0 \| — \| 1\.00 \|/);
    assert.match(report, /## What a right answer cost[\s\S]*\| F \| 2k \| 2k \| 0\.0 \| 0\.0% \|/);
    assert.match(report, /## Where the turns went[\s\S]*\| G \| find-the-bug \| 1 \| 0 \|/);
    assert.match(report, /`find-the-bug: C > B` not measured in this run/);
    // A full run of arms its pilot did not ask is refused.
    await assert.rejects(main(['--full', '--yes', '--arms', 'A,E', ...common], io), /no finished pilot/);
  }));
});
