import { checkContracts, foundAtOf, type ContractFinding, type ContractReport } from '@flowatlas/contracts';
import type { GraphEdge, GraphNode, ProjectGraph, TypeEntry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffFindings } from '../sarif/diff.js';
import { contractError } from '../sarif/test-inputs.js';
import { classifyContracts, contractBreaks } from './contract-delta.js';

/** Which findings a revision brings, by where the call stands and in which function (R243). */
type Call = readonly [method: string, line: number, field?: string];

const FILE = 'src/cart.client.ts';
const ROUTE = 'entry:catalog:http:POST:/items';

const found = ([method, line, field = 'sku']: Call, file = FILE): ContractFinding => {
  const from = `http_out:shop#${file}:${line}:5`;
  return contractError({
    edge: { from, to: ROUTE, type: 'http_calls' },
    edgeKey: `${from}|http_calls|${ROUTE}`,
    field,
    sender: { service: 'shop', typeId: 'type:shop#AddItem', symbol: `shop#${file}:CartClient.${method}` },
  });
};
const report = (findings: readonly ContractFinding[], ignored: readonly ContractFinding[] = []): ContractReport => ({ findings, ignored }) as unknown as ContractReport;
const linesOf = (findings: readonly ContractFinding[]): number[] => findings.map(({ edge }) => Number(edge.from.split(':').at(-2))).sort((a, b) => a - b);

const typeOf = (name: string, fields: Readonly<Record<string, string>>): TypeEntry => ({
  name,
  kind: 'object',
  declaredIn: `catalog#src/${name}.ts`,
  structuralHash: JSON.stringify([name, fields]),
  fields: Object.entries(fields).map(([field, type]) => ({ name: field, type, optional: false })),
});
const LINE = 'type:catalog#Line';
/** What the route takes, by what each call sends of it. */
const ADD_ITEM = { 'type:catalog#AddItem': typeOf('AddItem', { sku: 'string', count: 'string' }) };
const PAIR = { 'type:catalog#AddItem': typeOf('AddItem', { first: LINE, second: LINE }), [LINE]: typeOf('Line', { sku: 'string' }), 'type:shop#Part': typeOf('Part', { sku: 'number' }) };
const SENT: Readonly<Record<string, string>> = {
  nothing: '{count:string;sku:string}',
  sku: '{count:string}',
  count: '{sku:string}',
  'sku, a number': '{count:string;sku:number}',
  'first.sku': '{first:type:shop#Part;second:{sku:string}}',
  'second.sku': '{first:{sku:string};second:type:shop#Part}',
  'both skus': '{first:type:shop#Part;second:type:shop#Part}',
};

/** What the comparison of a change makes of these calls, with the types compared to their end. Each is wrong in the field it names. */
const whole = (calls: readonly Call[], excused: readonly Call[] = [], types: Readonly<Record<string, TypeEntry>> = ADD_ITEM, served = 'ItemsController.add'): ContractReport => {
  const node = (id: string, type: GraphNode['type'], repo: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, type, label: id, repo, file: FILE, line: 1, ...extra });
  const handler = `catalog#src/items.controller.ts:${served}`;
  const all = [...calls, ...excused];
  const made = all.map(([method, line, field = 'sku']) => ({ line, from: `http_out:shop#${FILE}:${line}:5`, by: `shop#${FILE}:CartClient.${method}`, sent: SENT[field]! }));
  const graph: ProjectGraph = {
    schemaVersion: 3,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [],
    nodes: [
      node(ROUTE, 'entry', 'catalog', { kind: 'http', meta: { method: 'POST', path: '/items', rawPath: '/items' } }),
      node(handler, 'method', 'catalog'),
      ...[...new Set(made.map(({ by }) => by))].map((by) => node(by, 'method', 'shop')),
      ...made.map(({ from, line }) => node(from, 'http_out', 'shop', { line })),
    ],
    edges: [
      { from: ROUTE, to: handler, type: 'handles', confidence: 'static', params: ['type:catalog#AddItem'] },
      ...made.flatMap(({ from, by, sent }): GraphEdge[] => [
        { from: by, to: from, type: 'calls', confidence: 'static' },
        { from, to: ROUTE, type: 'http_calls', confidence: 'static', params: [sent] },
      ]),
    ],
    types,
    unresolved: [],
  };
  const checked = checkContracts(graph, { isWhole: true });
  const lines = new Set(excused.map(([, line]) => line));
  const [open, set] = [false, true].map((isExcused) => checked.findings.filter((finding) => lines.has(linesOf([finding])[0]!) === isExcused));
  expect(checked.findings.every((finding) => foundAtOf(finding) !== undefined)).toBe(true);
  return Object.assign(checked, { findings: open, ignored: set });
};
const saidOf = (before: ContractReport, now: ContractReport) => {
  const { new: added, fixed, preexisting } = classifyContracts(before, now);
  return { new: linesOf(added), fixed: linesOf(fixed), preexisting: linesOf(preexisting) };
};
const between = (before: readonly Call[], now: readonly Call[], excused: readonly Call[] = []) => saidOf(whole(before), whole(now, excused));

describe('the findings a revision brings', () => {
  it.each<[string, Call[], Call[], ReturnType<typeof between>]>([
    ['one that stands where it stood', [['add', 14]], [['add', 14]], { new: [], fixed: [], preexisting: [14] }],
    ['one whose call moved', [['add', 14]], [['add', 17]], { new: [], fixed: [], preexisting: [17] }],
    ['two in one function that moved', [['add', 14], ['add', 20]], [['add', 17], ['add', 23]], { new: [], fixed: [], preexisting: [17, 23] }],
    ['two that moved over a line whose number is longer', [['add', 98], ['add', 99]], [['add', 99], ['add', 100]], { new: [], fixed: [], preexisting: [99, 100] }],
    ['two in one function of which one is gone', [['add', 14], ['add', 20]], [['add', 17]], { new: [], fixed: [20], preexisting: [17] }],
    ['one more in the same function', [['add', 14]], [['add', 14], ['add', 20]], { new: [20], fixed: [], preexisting: [14] }],
    ['one more in the same function, which moved', [['add', 14]], [['add', 17], ['add', 23]], { new: [23], fixed: [], preexisting: [17] }],
    ['one of another function, which moved the first down', [['add', 14]], [['put', 14], ['add', 20]], { new: [14], fixed: [], preexisting: [20] }],
    ['one of another function in place of one that is gone', [['add', 14]], [['put', 20]], { new: [20], fixed: [14], preexisting: [] }],
    ['a function of another name where it stood', [['add', 14]], [['put', 14]], { new: [], fixed: [], preexisting: [14] }],
    ['one for another field', [['add', 14]], [['add', 17, 'count']], { new: [17], fixed: [14], preexisting: [] }],
    ['one in the function beside the one it was fixed in', [['add', 14], ['put', 20, 'nothing']], [['add', 14, 'nothing'], ['put', 20]], { new: [20], fixed: [14], preexisting: [] }],
    ['a field of another type there', [['add', 14, 'sku, a number'], ['put', 20, 'nothing']], [['add', 14, 'nothing'], ['put', 20, 'sku, a number']], { new: [20], fixed: [14], preexisting: [] }],
    ['one in a new function beside one that is gone', [['add', 14], ['put', 20, 'nothing']], [['put', 14, 'nothing'], ['set', 20]], { new: [20], fixed: [14], preexisting: [] }],
    ['two that changed places, with the break where it stood', [['add', 14], ['put', 20, 'nothing']], [['put', 14], ['add', 20, 'nothing']], { new: [14], fixed: [14], preexisting: [] }],
    ['one that was right before, where one that is gone stood', [['add', 14], ['put', 20, 'nothing']], [['put', 14]], { new: [14], fixed: [14], preexisting: [] }],
  ])('has %s', (_name, before, now, said) => {
    expect(between(before, now)).toEqual(said);
  });

  it('is of no function that got another name, where the one there now was there and sent nothing', () => {
    const graphOf = (...methods: string[]): ProjectGraph => ({ nodes: methods.map((method) => ({ id: `shop#${FILE}:CartClient.${method}` })) }) as unknown as ProjectGraph;
    const said = (base: ProjectGraph, head: ProjectGraph): number[] => linesOf(classifyContracts(whole([['add', 14]]), whole([['put', 14]]), false, { base, head }).new);
    expect(said(graphOf('add'), graphOf('put'))).toEqual([]);
    expect(said(graphOf('add', 'put'), graphOf('put'))).toEqual([14]);
    expect(said(graphOf('add'), graphOf('add', 'put'))).toEqual([14]);
  });

  it('is the same whatever the function that serves the route is called, and not whoever takes a message', () => {
    const add = 'ItemsController.add';
    const by = (served: string, line: number, method = 'add') => whole([[method, line]], [], ADD_ITEM, served);
    expect(saidOf(by(add, 14), by('ItemsController.create', 17))).toEqual({ new: [], fixed: [], preexisting: [17] });
    expect(saidOf(by(add, 14), by('ItemsController.create', 14, 'put'))).toEqual({ new: [], fixed: [], preexisting: [14] });
    // The caller's function is asked as before.
    expect(saidOf(by(add, 14), by('ItemsController.create', 17, 'put'))).toEqual({ new: [17], fixed: [14], preexisting: [] });
    // Of an answer it is the one that sends.
    const answered = (served: string, line: number): ContractFinding => {
      const at = found(['add', line]);
      return { ...at, direction: 'response', sender: { ...at.receiver, symbol: `catalog#src/items.controller.ts:${served}` }, receiver: at.sender };
    };
    expect(saidOf(report([answered(add, 14)]), report([answered('ItemsController.create', 17)]))).toEqual({ new: [], fixed: [], preexisting: [17] });
    // Two handlers of one channel in one service: the break is fixed in one and new in the other.
    const taken = (handler: string, line: number, by: Call = ['add', 14]): ContractFinding => {
      const [from, to] = [`producer:shop#${FILE}:${by[1]}:5`, `consumer:catalog#src/stock.ts:${line}:3`];
      const at = found(by);
      return { ...at, direction: 'payload', edge: { from, to, type: 'emits' }, edgeKey: `${from}|emits|${to}`, receiver: { ...at.receiver, symbol: `catalog#src/stock.ts:Stock.${handler}` } };
    };
    expect(saidOf(report([taken('count', 30)]), report([taken('count', 31)]))).toEqual({ new: [], fixed: [], preexisting: [14] });
    expect(saidOf(report([taken('count', 30)]), report([taken('list', 40)]))).toEqual({ new: [14], fixed: [14], preexisting: [] });
    // And so of two functions that publish.
    expect(saidOf(report([taken('count', 30)]), report([taken('count', 30, ['put', 20])]))).toEqual({ new: [20], fixed: [14], preexisting: [] });
  });

  it('is the same where the nearest way to it is another, and only in its function (R259)', () => {
    const [both, second] = [(method: string) => whole([[method, 14, 'both skus']], [], PAIR), (method: string, line = 14) => whole([[method, line, 'second.sku']], [], PAIR)];
    expect(both('add').findings.map(({ field }) => field)).toEqual(['first.sku']);
    expect(saidOf(both('add'), second('add'))).toEqual({ new: [], fixed: [], preexisting: [14] });
    expect(saidOf(both('add'), second('add', 17))).toEqual({ new: [], fixed: [], preexisting: [17] });
    expect(saidOf(both('add'), second('put', 17))).toEqual({ new: [17], fixed: [14], preexisting: [] });
    // It is where it was not.
    expect(saidOf(whole([['add', 14, 'first.sku']], [], PAIR), second('add'))).toEqual({ new: [14], fixed: [], preexisting: [] });
  });

  it('is not one that is fixed where it moved and is excused now', () => {
    expect(between([['add', 14]], [], [['add', 17]])).toEqual({ new: [], fixed: [], preexisting: [] });
    // The one beside it is as it was.
    expect(between([['add', 14], ['put', 20]], [['put', 23]], [['add', 17]])).toEqual({ new: [], fixed: [], preexisting: [23] });
  });

  it('is new in another file, and where it was excused before and is not now', () => {
    const { new: added, fixed } = classifyContracts(report([found(['add', 14])]), report([found(['add', 14], 'src/other.client.ts')]));
    expect([added.length, fixed.length]).toEqual([1, 1]);
    expect(linesOf(classifyContracts(report([], [found(['add', 14])]), report([found(['add', 14])])).new)).toEqual([14]);
  });

  it('knows a call that stands in no function by its file', () => {
    const outside = (line: number): ContractFinding => {
      const at = found(['add', line]);
      return { ...at, sender: { ...at.sender, symbol: at.edge.from } };
    };
    const { new: added, preexisting } = classifyContracts(report([outside(14)]), report([outside(17)]));
    expect([linesOf(added), linesOf(preexisting)]).toEqual([[], [17]]);
  });

  it.each<[string, (line: number) => string]>([
    ['a route written in place', (line) => `POST /checkout@${line}`],
    ['a class handed straight to a call', (line) => `register(arg 0)@${line}.start`],
  ])('is the same in %s that moved, whose name has the line', (_name, named) => {
    const within = (line: number, end: 'sender' | 'receiver'): ContractFinding => {
      const at = found(['add', line]);
      return { ...at, [end]: { ...at[end], symbol: `shop#src/app.ts:${named(line - 2)}` } };
    };
    for (const end of ['sender', 'receiver'] as const) {
      const { new: added, fixed, preexisting } = classifyContracts(report([within(14, end)]), report([within(17, end)]));
      expect([end, linesOf(added), linesOf(fixed), linesOf(preexisting)]).toEqual([end, [], [], [17]]);
    }
  });

  it('holds each further value of one publish apart', () => {
    const second = (line: number): ContractFinding => {
      const at = found(['add', line]);
      return { ...at, edgeKey: `${at.edgeKey}#2` };
    };
    const { new: added, fixed } = classifyContracts(report([found(['add', 14])]), report([second(17)]));
    expect([linesOf(added), linesOf(fixed)]).toEqual([[17], [14]]);
  });
});

describe('what a change did to a finding that is there on both sides (R262)', () => {
  type Severity = ContractFinding['severity'];
  const at = (severity: Severity, line = 14): ContractFinding => ({ ...found(['add', line]), severity });
  const said = (base: ContractReport, head: ContractReport) => {
    const { new: added, fixed, preexisting } = classifyContracts(base, head);
    return Object.fromEntries(Object.entries({ new: added, fixed, preexisting }).map(([word, all]) => [word, all.map(({ field, severity }) => `${severity} ${field}`)]));
  };

  it.each([14, 17])('is a break of this change where it was only a warning before, with the call at line %i', (line) => {
    const [base, head] = [report([at('warning')]), report([at('error', line)])];
    expect(said(base, head)).toEqual({ new: ['error sku'], fixed: [], preexisting: [] });
    const contracts = classifyContracts(base, head);
    expect(contractBreaks(contracts)).toHaveLength(1);
    expect(contracts.new.map(({ message }) => message.endsWith(' (a warning before)'))).toEqual([true]);
    const rows = diffFindings({ contracts, rules: { new: [], fixed: [], preexisting: [], unchecked: [] } as never });
    expect(rows.map(({ level, baselineState }) => [level, baselineState])).toEqual([['error', 'new']]);
  });

  it('is not fixed, and not new, where it is only a warning now', () => {
    expect(said(report([at('error')]), report([at('warning')]))).toEqual({ new: [], fixed: [], preexisting: ['warning sku'] });
  });

  it('was there already where it was an error in one place of two', () => {
    for (const line of [14, 17]) {
      const { new: added, preexisting } = said(report([at('warning'), at('error')]), report([at('error', line)]));
      expect([added, preexisting]).toEqual([[], ['error sku']]);
    }
  });

  it('is no break where a warning moved to the line an error beside it had', () => {
    const [base, head] = [report([at('warning', 10), at('error', 14)]), report([at('warning', 14), at('error', 18)])];
    expect(said(base, head)).toEqual({ new: [], fixed: [], preexisting: ['warning sku', 'error sku'] });
  });

  it('is new where it was excused before, and stays excused where it is now', () => {
    expect(said(report([], [at('error')]), report([at('error')])).new).toEqual(['error sku']);
    expect(said(report([at('warning')]), report([], [at('error')]))).toEqual({ new: [], fixed: [], preexisting: [] });
  });
});
