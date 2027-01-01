import { DIFF_FORMAT_VERSION, graphDiffSchema, type DiffReport, type DiffWarning, type LostJoin, type PerhapsJoin, type SettledJoin } from '@flowatlas/linker';
import type { GraphEdge, GraphNode, Unresolved } from '@flowatlas/core';
import { verdictOf } from '@flowatlas/mcp';
import { describe, expect, it } from 'vitest';
import { joinNotes } from '../sarif/index.js';
import type { Crossing } from './check-open.js';
import { checkReasonsOf } from './check-verdict.js';
import { commentFacts } from './diff-comment.js';
import { renderDiffMarkdown, summariseDiff } from './diff-markdown.js';

/** A guess about a channel that ended (R254), as `diff` and `check --env` say it: one line, and nothing that fails. */
const SHOP = 'producer:shop#src/orders.ts:5:3';
const SCREENS = 'consumer:screens#src/orders.ts:Orders.show';
const CHANNEL = 'channel:orders';
const settled = (kind: SettledJoin['kind']): SettledJoin => ({ kind, channel: CHANNEL, publishers: [SHOP], consumers: [SCREENS], ...(kind === 'gone' ? { gone: [SHOP] } : {}) });

const CALL = 'relay (src/push.ts:4): redis.publish';
const perhaps = (kind: PerhapsJoin['kind']): PerhapsJoin => ({ kind, channel: CHANNEL, publishers: [SHOP], consumers: [SCREENS], calls: [CALL] });

const noCounts ={ nodes: 0, edges: 0, types: 0, unresolved: { rows: 0, sites: 0 } };
const reportOf = (rows: SettledJoin[], unsure: PerhapsJoin[] = []): DiffReport => ({
  diffFormatVersion: DIFF_FORMAT_VERSION,
  schemaVersion: 1,
  generatedAt: '2026-01-01T00:00:00.000Z',
  base: { ref: 'main', services: {} },
  head: { ref: null, services: {} },
  nodes: { added: [], removed: [], changed: [], moved: [] },
  edges: { added: [], removed: [], changed: [] },
  types: { added: [], removed: [], changed: [] },
  counts: { base: noCounts, head: noCounts },
  unresolved: { added: [], removed: [] },
  joins: { lost: [], ...(rows.length === 0 ? {} : { settled: rows }), ...(unsure.length === 0 ? {} : { perhaps: unsure }) },
  impact: [],
  flows: [],
  contracts: { new: [], fixed: [], preexisting: [], ignored: [] },
  rules: { new: [], fixed: [], existing: [], excused: [] },
  spec: null,
  warnings: [],
  timing: { baseMs: 0, headMs: 0, diffMs: 0, totalMs: 0 },
});

const node = (id: string, type: GraphNode['type'], repo: string): GraphNode => ({ id, type, label: id, repo, file: 'src/orders.ts', line: 5 });
const nodes = [node(SHOP, 'producer', 'shop'), node(CHANNEL, 'channel', 'shop'), node(SCREENS, 'consumer', 'screens')];
const edges: GraphEdge[] = [
  { from: SHOP, to: CHANNEL, type: 'emits', confidence: 'static' },
  { from: CHANNEL, to: SCREENS, type: 'consumes', confidence: 'static' },
];
const crossing: Crossing = { exchange: { edge: { from: SHOP, to: SCREENS, type: 'emits' }, symbols: ['shop#src/orders.ts:Orders.place', SCREENS] }, isExcused: false };
/** New in what ships, in the file of the publish: where a crossing that is gone would be looked for. */
const gap: Unresolved = { service: 'shop', file: 'src/orders.ts', line: 9, reason: 'channel-dynamic', level: 'action', message: 'a name that is not read' };

const checked = (rows: SettledJoin[], unsure: PerhapsJoin[] = []) => {
  const report = reportOf(rows, unsure);
  return checkReasonsOf(
    report,
    { deployed: { nodes, edges, unresolved: [] }, candidate: { nodes, edges, unresolved: [gap] } },
    { open: verdictOf(report).open, crossings: { deployed: [crossing], candidate: [] } },
  );
};

describe('two ends that were joined as a guess and are apart now (R254)', () => {
  it.each([
    ['guess', 'A guess is settled: on `channel:orders`'],
    ['older', 'Not known to be broken by this change: on `channel:orders`'],
    ['gone', `\`${SHOP}\` is gone from \`channel:orders\``],
  ] as const)('are one line of a diff: %s', (kind, line) => {
    const text = renderDiffMarkdown(reportOf([settled(kind)]));
    expect(text.split('\n').filter((each) => each.startsWith(line))).toHaveLength(1);
    expect(text).not.toContain('Calls that stopped joining');
    expect(renderDiffMarkdown(reportOf([]))).not.toContain('Channel ends that are apart');
  });

  it('are no reason against a deploy, and no crossing that went or was not compared', () => {
    const { reasons, undecided, notes } = checked([settled('guess')]);
    expect([reasons, undecided]).toEqual([[], []]);
    expect(notes.filter((note) => note.startsWith('a guess is settled'))).toHaveLength(1);
    expect(notes.join('\n')).not.toContain('not in what ships');
    // The same crossing with nothing to say of it is one that is not compared.
    expect(checked([]).undecided).toHaveLength(1);
  });
});

describe('two ends one side joins by a guess (R254)', () => {
  it.each([
    ['broken', 'Perhaps broken: on `channel:orders`', 'is gone or changed. If it carried the messages, this breaks them.'],
    ['weaker', 'Perhaps broken: on `channel:orders`', 'If it does not carry the messages, this breaks them.'],
    ['guessed', 'On `channel:orders`', 'are joined by a guess now, because of'],
  ] as const)('are one line of a diff that names both and the call: %s', (kind, start, end) => {
    const text = renderDiffMarkdown(reportOf([], [perhaps(kind)]));
    const lines = text.split('\n').filter((each) => each.startsWith(start));
    expect(lines).toHaveLength(1);
    for (const each of [end, CALL, SHOP, SCREENS]) expect(lines[0]).toContain(each);
    expect(text).not.toMatch(/nothing broke/i);
    expect(text).not.toContain('Calls that stopped joining');
  });

  it('are counted beside the lost joins, and fail no gate', () => {
    expect(summariseDiff(reportOf([], [perhaps('broken')]))).toContain('lost joins 0, 1 perhaps');
    expect(summariseDiff(reportOf([], [perhaps('guessed')]))).toContain('lost joins 0 ·');
    expect(checked([], [perhaps('broken')]).reasons).toEqual([]);
  });

  it('leave a deploy undecided, said once, and a comment that is not safe', () => {
    const { undecided } = checked([], [perhaps('broken')]);
    expect(undecided).toHaveLength(1);
    expect(undecided[0]!.message).toMatch(/^perhaps broken: /);
    expect(commentFacts(reportOf([], [perhaps('broken')]), undefined).verdict).toBe('unknown');
    const guessed = checked([], [perhaps('guessed')]);
    expect(guessed.undecided).toEqual([]);
    expect(guessed.notes.filter((note) => note.includes('are joined by a guess now'))).toHaveLength(1);
  });

  it('are said beside the results of a SARIF log', () => {
    const notes = joinNotes(reportOf([settled('older')], [perhaps('broken'), perhaps('guessed')]).joins, 'prod: ');
    expect(notes.map(({ level }) => level)).toEqual(['warning', 'note', 'note']);
    expect(notes[0]!.text).toMatch(/^prod: perhaps broken: /);
  });

  it('stand beside every other reason not to know, and a call that lost its target is unsafe unless the configuration was another (R242, R261)', () => {
    const lost: LostJoin = { kind: 'target-gone', caller: SHOP, target: 'entry:screens:GET:/orders', edge: 'http_calls', service: 'shop', targetService: 'screens', now: 'no-match', targetRemoved: false };
    const warned = (reason: DiffWarning['reason']): DiffWarning => ({ reason, service: null, message: reason, hint: '' });
    const base = reportOf([], [perhaps('broken')]);
    const saidOf = (joined: LostJoin[], ...reasons: DiffWarning['reason'][]) => {
      const { verdict, because } = verdictOf({ ...base, joins: { ...base.joins, lost: joined }, warnings: reasons.map(warned) }, { notNow: ['the last build failed'] });
      return { verdict, because: because.map((line) => line.replace(/^(perhaps broken|1 call lost its target): .*$/, '$1')) };
    };
    expect(saidOf([], 'base-of-another-version')).toEqual({ verdict: 'unknown', because: ['perhaps broken', 'base-of-another-version', 'the last build failed'] });
    expect(saidOf([lost], 'base-of-another-version')).toEqual({ verdict: 'unsafe', because: ['1 call lost its target', 'perhaps broken', 'base-of-another-version', 'the last build failed'] });
    expect(saidOf([lost], 'base-of-another-version', 'base-of-another-configuration')).toEqual({
      verdict: 'unknown',
      because: ['base-of-another-configuration', '1 call lost its target', 'perhaps broken', 'base-of-another-version', 'the last build failed'],
    });
  });

  it('are what the schema of the document says', () => {
    expect(graphDiffSchema.parse(reportOf([settled('guess')], [perhaps('broken'), { ...perhaps('broken'), still: true }])).joins).toMatchObject({ perhaps: [{ calls: [CALL] }, { still: true }] });
  });
});
