import { checkContracts, type ContractReport } from '@flowatlas/contracts';
import { BEHIND_META, GraphBuilder, KNOWN_HASH_META, KNOWN_META, parseConfig, TypeCollector, USES_META, type GraphEdge, type GraphNode, type LoadedConfig, type ProjectGraph, type TypeRegistry, type Use } from '@flowatlas/core';
import type { SpecUncompared } from '@flowatlas/linker';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { crossingKey } from './behind-ends.js';
import { classifyContracts } from './contract-delta.js';
import { notComparedOf } from './open-contracts.js';
import { specBetween } from './spec-delta.js';

/**
 * A change in a line of types that lead to each other, at each step, at each
 * end of a request (R259): what a comparison of two revisions says of it.
 */
const COUNT = 12;
const STEPS = Array.from({ length: COUNT }, (_, at) => at + 1);

type End = 'server' | 'client';
const PARTS = ['answer', 'body', 'event'] as const;
type Part = (typeof PARTS)[number];

/** What each end declares, by the text its types are written in. The type of the crossing is called `Top`. */
type Sources = Readonly<Record<End, string>>;

interface Collected {
  ref: string;
  types: TypeRegistry;
}

/** Each text is read once in each repository: an answer, a body and an event are of the same types. */
const read = new Map<string, Collected>();

const collected = (repo: string, source: string): Collected => {
  const key = `${repo}\n${source}`;
  const known = read.get(key) ?? collect(repo, source);
  read.set(key, known);
  return known;
};

const collect = (repo: string, source: string): Collected => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  const file = project.createSourceFile('api.ts', `${source}\nexport declare function one(): Top;`);
  const builder = new GraphBuilder({ repo, generatedAt: '2026-01-01T00:00:00.000Z' });
  const collector = new TypeCollector({ builder, repo });
  const fn = file.getFunctionOrThrow('one');
  const ref = collector.collectType(fn.getReturnType(), fn);
  collector.finalize();
  return { ref, types: builder.build().types };
};

const loaded = { config: parseConfig({ services: [{ name: 'orders', repo: './orders' }, { name: 'web', repo: './web' }] }) } as unknown as LoadedConfig;

const ENTRY = 'entry:orders:http:POST:/orders/:param';
const CALL = 'http_out:web#src/client.ts:12:5';
const nodeOf = (id: string, type: GraphNode['type'], repo: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, type, label: id, repo, file: 'src/api.ts', line: 3, ...extra });

/** The types as they are where a function of the crossing is what they were read in, and `as` what they are there. */
const typesIn = ({ types }: Collected, symbol: string, as?: Use['as']): TypeRegistry =>
  Object.fromEntries(
    Object.entries(types).map(([id, entry]) => {
      const uses = entry.meta?.[USES_META] as readonly Use[] | undefined;
      return [id, uses === undefined ? entry : { ...entry, meta: { ...entry.meta, [USES_META]: uses.map((use) => ({ ...use, at: symbol.slice(symbol.indexOf('#') + 1), ...(as === undefined ? {} : { as }) })) } }];
    }),
  );

/** The server publishes what the client is handed. */
const eventGraphOf = (sent: Collected, taken: Collected): ProjectGraph => {
  const [channel, producer, consumer] = ['channel:orders.placed', 'producer:orders#src/api.ts:3:5', 'consumer:web#src/client.ts:Client.onPlaced'];
  const [entry, handler, publisher] = ['entry:web:event:orders.placed', 'web#src/client.ts:Client.onPlaced', 'orders#src/api.ts:Orders.place'];
  return {
    schemaVersion: 3,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [],
    nodes: [
      nodeOf(channel, 'channel', 'orders', { label: 'orders.placed', meta: { channelKind: 'channel' } }),
      nodeOf(producer, 'producer', 'orders', { kind: 'event' }),
      nodeOf(publisher, 'method', 'orders'),
      nodeOf(consumer, 'consumer', 'web', { kind: 'event', meta: { entryId: entry } }),
      nodeOf(entry, 'entry', 'web', { kind: 'event' }),
      nodeOf(handler, 'method', 'web'),
    ],
    edges: [
      { from: publisher, to: producer, type: 'calls', confidence: 'static' },
      { from: producer, to: channel, type: 'emits', confidence: 'static', params: [sent.ref] },
      { from: channel, to: consumer, type: 'consumes', confidence: 'static' },
      { from: consumer, to: handler, type: 'handles', confidence: 'static', params: [taken.ref] },
      { from: entry, to: handler, type: 'handles', confidence: 'static', params: [taken.ref] },
    ],
    types: { ...typesIn(sent, publisher), ...typesIn(taken, handler) },
    unresolved: [],
  };
};

const graphOf = (part: Part, sources: Sources): ProjectGraph => {
  const [server, client] = [collected('orders', sources.server), collected('web', sources.client)];
  if (part === 'event') return eventGraphOf(server, client);
  const handler = 'orders#src/api.ts:Orders.place';
  const typed = (ref: string): Pick<GraphEdge, 'params' | 'returns'> => (part === 'answer' ? { returns: ref } : { params: [ref] });
  return {
    schemaVersion: 3,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [],
    nodes: [
      nodeOf(ENTRY, 'entry', 'orders', { kind: 'http', meta: { method: 'POST', path: '/orders/:param', rawPath: '/orders/:id' } }),
      nodeOf(handler, 'method', 'orders'),
      nodeOf(CALL, 'http_out', 'web'),
      nodeOf('web#src/client.ts:Client.place', 'method', 'web'),
    ],
    edges: [
      { from: ENTRY, to: handler, type: 'handles', confidence: 'static', ...typed(server.ref) },
      { from: 'web#src/client.ts:Client.place', to: CALL, type: 'calls', confidence: 'static' },
      { from: CALL, to: ENTRY, type: 'http_calls', confidence: 'static', ...typed(client.ref) },
    ],
    types: { ...typesIn(server, handler), ...typesIn(client, 'web#src/client.ts:Client.place', part === 'answer' ? 'answer' : undefined) },
    unresolved: [],
  };
};

interface Said {
  verdict: 'safe' | 'unsafe' | 'unknown';
  behind: SpecUncompared[];
}

const DIRECTION = { answer: 'response', body: 'request', event: 'payload' } as const;
/** How a row names the operation, and the part of it. */
const PLACE = { answer: ['POST /orders/{id}', /^response\./], body: ['POST /orders/{id}', /^body\./], event: [expect.stringContaining('orders.placed'), /^payload\./] } as const;

const compared = (part: Part, before: ProjectGraph, now: ProjectGraph): Said => {
  const report = (graph: ProjectGraph) => checkContracts(graph, { isWhole: true });
  const was = report(before);
  expect(was.edges.filter(({ status }) => status !== 'unchecked').map(({ direction }) => direction)).toEqual([DIRECTION[part]]);
  expect(was.findings.filter(({ severity }) => severity === 'error')).toEqual([]);
  const isBroken = classifyContracts(was, report(now)).new.some(({ severity }) => severity === 'error');
  const behind = (specBetween(loaded, before, now).uncompared ?? []).filter((each) => each.behind !== undefined);
  return { verdict: isBroken ? 'unsafe' : behind.length > 0 ? 'unknown' : 'safe', behind };
};

const CHANGES = {
  'another type': (field: string) => [`${field}: string;`, `${field}: number;`],
  'a new required field': (field: string) => [`${field}: string;`, `${field}: string; more: string;`],
  'a field removed': (field: string) => [`${field}: string;`, ''],
} as const;
type Change = keyof typeof CHANGES;

/** What breaks the other end: a field it needs and does not get, or one of another type. */
const BREAKS: Readonly<Record<Part, Readonly<Record<End, readonly Change[]>>>> = {
  answer: { server: ['another type', 'a field removed'], client: ['another type', 'a new required field'] },
  body: { server: ['another type', 'a new required field'], client: ['another type', 'a field removed'] },
  event: { server: ['another type', 'a field removed'], client: ['another type', 'a new required field'] },
};

const swapped = (text: string, from: string, to: string): string => {
  expect(text).toContain(from);
  return text.replace(from, to);
};

const lineOf = (step: (at: number) => string): string => `${STEPS.map(step).join('\n')}\n`;
const nextOf = (at: number, list = ''): string => (at === COUNT ? '' : ` next: Step${at + 1}${list};`);
const LINES = {
  interfaces: `${lineOf((at) => `interface Step${at} { id: string; at${at}: string;${nextOf(at)} }`)}type Top = Step1;`,
  'interfaces in lists of lists': `${lineOf((at) => `interface Step${at} { id: string; at${at}: string;${nextOf(at, '[][]')} }`)}type Top = Step1[];`,
  'objects under a `type`': `${lineOf((at) => `type Step${at} = { id: string; at${at}: string;${nextOf(at)} };`)}type Top = Step1;`,
} as const;

/** How far each is read: an object under a `type` is written in place, which ends after three. */
const READ_TO: Readonly<Record<keyof typeof LINES, number>> = { interfaces: COUNT, 'interfaces in lists of lists': COUNT, 'objects under a `type`': 3 };

const CASES = (Object.keys(LINES) as Array<keyof typeof LINES>).flatMap((line) =>
  PARTS.flatMap((part) => (['server', 'client'] as const).flatMap((end) => (Object.keys(CHANGES) as Change[]).map((change) => [line, part, end, change] as const))),
);

describe('a change at each of twelve steps of a line of types (R259)', { timeout: 120_000 }, () => {
  it.each(CASES)('%s, in the %s, at the %s: %s', (line, part, end, change) => {
    const source = LINES[line];
    const before = graphOf(part, { server: source, client: source });
    const said = STEPS.map((at) => {
      const edited = swapped(source, ...(CHANGES[change](`at${at}`) as [string, string]));
      return compared(part, before, graphOf(part, { server: source, client: source, [end]: edited })).verdict;
    });
    const readable = BREAKS[part][end].includes(change) ? 'unsafe' : 'safe';
    expect(said).toEqual(STEPS.map((at) => (at <= READ_TO[line] ? readable : 'unknown')));
  });
});

const TOP = 'type Top = Order;\n';
/** Two ways a reading ends: too deep in place, and a generic that leads to itself for ever. */
const CUTS = {
  'a shape written in place': `interface Order { id: string; a: { b: { c: { line: Line } } } }\ninterface Line { sku: string; state: State }\ntype State = "open" | "paid";\n${TOP}`,
  'a generic that leads to itself': `interface Order { id: string; tree: Tree<string> }\ninterface Tree<T> { value: T; next: Tree<T[]>; line: Line }\ninterface Line { sku: string; state: State }\ntype State = "open" | "paid";\n${TOP}`,
} as const;
const CUT_CASES = Object.entries(CUTS).flatMap(([cut, source]) => PARTS.flatMap((part) => (['server', 'client'] as const).map((end) => [cut, part, end, source] as const)));

describe('what lies behind the end of a reading', { timeout: 120_000 }, () => {
  // Only what is behind the end is touched: the generic's own fields are read twelve times before it.
  const further = (source: string): string => source.replace('c: { line: Line }', 'c: { line: Line; more: boolean }').replace('next: Tree<T[]>', 'next: Tree<[T]>');

  it.each(CUT_CASES)('is not said to be safe where it changed: %s, in the %s, at the %s', (_cut, part, end, source) => {
    const before = graphOf(part, { server: source, client: source });
    const { verdict, behind } = compared(part, before, graphOf(part, { server: source, client: source, [end]: further(source) }));
    expect(verdict).not.toBe('safe');
    if (verdict === 'unsafe') return;
    expect(new Set(behind.map(({ service }) => service))).toEqual(new Set([end === 'server' ? 'orders' : 'web']));
    expect(behind[0]).toMatchObject({ operation: PLACE[part][0], field: expect.stringMatching(PLACE[part][1]), type: expect.stringContaining('#'), behind: 'changed', users: [end === 'server' ? 'web' : 'orders'] });
  });

  it.each(CUT_CASES)('is what it was where nothing in it changed: %s, in the %s, at the %s', (_cut, part, end, source) => {
    const before = graphOf(part, { server: source, client: source });
    const same = {
      renamed: source.replaceAll('State', 'Condition').replaceAll('Line', 'Row'),
      reordered: source.replace('{ sku: string; state: State }', '{ state: State; sku: string }').replace('"open" | "paid"', '"paid" | "open"'),
      commented: source.replace('sku: string', '/** What is sold. */ sku: string'),
      'with something else beside it': source.replace('id: string;', 'id: string; note?: string;'),
    };
    for (const [how, edited] of Object.entries(same)) {
      expect(edited, how).not.toBe(source);
      expect(compared(part, before, graphOf(part, { server: source, client: source, [end]: edited })), how).toEqual({ verdict: 'safe', behind: [] });
    }
  });

  it('is what it was where both ends changed to the same', () => {
    for (const source of Object.values(CUTS)) {
      const now = further(source);
      expect(compared('answer', graphOf('answer', { server: source, client: source }), graphOf('answer', { server: now, client: now }))).toEqual({ verdict: 'safe', behind: [] });
    }
  });

  it('is said to be read no more where it was read before', () => {
    const DEEP = CUTS['a shape written in place'];
    const NAMED = `interface Order { id: string; a: { b: C } }\ninterface C { c: { line: Line } }\ninterface Line { sku: string; state: State }\ntype State = "open" | "paid";\n${TOP}`;
    const { behind } = compared('answer', graphOf('answer', { server: NAMED, client: NAMED }), graphOf('answer', { server: DEEP, client: NAMED }));
    expect(behind).toEqual([expect.objectContaining({ field: 'response.a.b.c', side: 'head', behind: 'new', type: 'type:orders#Order' })]);
  });

  it('is said not to be known where the base was read by a flowatlas that kept nothing of it', () => {
    const old = (graph: ProjectGraph): ProjectGraph => ({
      ...graph,
      types: Object.fromEntries(Object.entries(graph.types).filter(([id]) => !id.includes('#in-place-')).map(([id, { meta, ...entry }]) => [id, { ...entry, meta: Object.fromEntries(Object.entries(meta ?? {}).filter(([key]) => key !== BEHIND_META)) }])),
    });
    for (const source of Object.values(CUTS)) {
      const graph = graphOf('answer', { server: source, client: source.replace('interface Line {', 'interface Line { other?: string;') });
      const { behind } = compared('answer', old(graph), graph);
      expect(behind.length).toBeGreaterThan(0);
      expect(new Set(behind.map((each) => each.behind))).toEqual(new Set(['unknown']));
    }
    const read = graphOf('answer', { server: LINES.interfaces, client: LINES.interfaces });
    expect(compared('answer', old(read), read)).toEqual({ verdict: 'safe', behind: [] });
  });

  it('is said not to be known of the three dots of a tuple either, at the end that no document has', () => {
    const source = CUTS['a shape written in place'].replace('id: string;', 'id: string; by: [string, ...string[]];');
    const graph = graphOf('answer', { server: source.replace('...string[]', 'string'), client: source.replace('interface Line {', 'interface Line { other?: string;') });
    const old: ProjectGraph = {
      ...graph,
      types: Object.fromEntries(Object.entries(graph.types).map(([id, { meta, ...entry }]) => [id, { ...entry, meta: Object.fromEntries(Object.entries(meta ?? {}).filter(([key]) => ![KNOWN_META, KNOWN_HASH_META].includes(key))) }])),
    };
    const rows = (isEarlier: boolean) => (specBetween(loaded, old, graph, { isEarlier }).uncompared ?? []).filter(({ service, field }) => service === 'web' && field.startsWith('response.by'));
    expect(rows(true)).toEqual([expect.objectContaining({ behind: 'unknown', users: ['orders'] })]);
    expect(rows(false)).toEqual([]);
  });
});

/** Every form a type can be written in where another is behind it, `Leaf` being that. */
const FORMS = [
  'Leaf', 'Leaf[]', 'Leaf | null', 'Leaf & { also: string }', '{ in: Leaf }', '[string, Leaf]', '[string, Leaf][]', 'readonly [Leaf, Leaf]', '[Leaf, ...Leaf[]]', '[...string[], Leaf]', '[Leaf?]', '{ in: [Leaf] }',
  'Box<[Leaf, Leaf]>', 'Promise<Leaf>', 'Record<string, Leaf>', 'Record<string, Leaf[]>', 'Record<string, Record<string, Leaf>>', "Record<'x' | 'y', Leaf>", '{ [key: string]: Leaf }', 'Partial<Record<string, Leaf>>', 'Record<string, Leaf> | null', 'Open',
  'Record<`line_${string}`, Leaf>', 'Partial<Record<`line_${string}`, Leaf>>', '{ [key: `line_${string}`]: Leaf[] }', '{ [K in `line_${string}`]: Leaf }', 'Record<`line_${string}` | `row_${string}`, Leaf>',
];
const formOf = (form: string, more = ''): string => `interface Leaf { own: string; deep: string; }\ninterface Box<T> { held: T }\ninterface Open { [key: string]: Leaf }\ninterface Top { id: string; by: ${form};${more} }`;

describe('a type both ends declare alike, in each form it is written in (R259)', { timeout: 120_000 }, () => {
  it.each(FORMS)('is no break as it is, nor with a right field more, and is one where what is behind it changed at one end: %s', (form) => {
    const source = formOf(form);
    const more = formOf(form, ` more?: ${form};`);
    for (const part of PARTS) {
      const before = graphOf(part, { server: source, client: source });
      expect(compared(part, before, graphOf(part, { server: source, client: source }))).toEqual({ verdict: 'safe', behind: [] });
      expect(compared(part, before, graphOf(part, { server: more, client: more }))).toEqual({ verdict: 'safe', behind: [] });
      for (const end of ['server', 'client'] as const) {
        for (const change of BREAKS[part][end]) {
          const edited = swapped(source, ...(CHANGES[change]('deep') as [string, string]));
          expect(compared(part, before, graphOf(part, { server: source, client: source, [end]: edited })).verdict, `${part} ${end} ${change}`).toBe('unsafe');
        }
      }
    }
  });

  it.each(FORMS)('is so as well where it is all that is sent, with no object around it: %s', (form) => {
    const source = `${formOf(form).replace('interface Top', 'interface Around')}\ntype Top = ${form};`;
    for (const part of PARTS) {
      const before = graphOf(part, { server: source, client: source });
      expect(compared(part, before, graphOf(part, { server: source, client: source }))).toEqual({ verdict: 'safe', behind: [] });
      for (const end of ['server', 'client'] as const) {
        for (const change of BREAKS[part][end]) {
          const edited = swapped(source, ...(CHANGES[change]('deep') as [string, string]));
          expect(compared(part, before, graphOf(part, { server: source, client: source, [end]: edited })).verdict, `${part} ${end} ${change}`).toBe('unsafe');
        }
      }
    }
  });

  it.each([...FORMS, ...Object.keys(CUTS)])('has each place once where the base was read by a flowatlas that kept nothing of it: %s', (form) => {
    const source = CUTS[form as keyof typeof CUTS] ?? formOf(form);
    for (const part of PARTS) {
      const graph = graphOf(part, { server: source, client: source.replace(/interface (Line|Leaf) \{/, 'interface $1 { other?: string;') });
      const kept = Object.entries(graph.types).filter(([id]) => !id.includes('#in-place-'));
      const old: ProjectGraph = { ...graph, types: Object.fromEntries(kept.map(([id, { meta: _meta, ...entry }]) => [id, entry])) };
      const places = (specBetween(loaded, old, graph, { isEarlier: true }).uncompared ?? []).map(({ operation, field, behind }) => [operation, field, behind].join(' '));
      expect(places, part).toEqual([...new Set(places)]);
    }
  });

  it.each([
    ['the form of the keys', 'Record<`line_${string}`, Leaf>', 'line_', 'row_'],
    ['what is under one of two forms', '{ [key: `line_${string}`]: Leaf; [key: `row_${string}`]: Leaf[] }', 'deep: string', 'deep: number'],
    ['what is under one form beside every other key', '{ [key: string]: object; [key: `row_${string}`]: Leaf }', 'deep: string', 'deep: number'],
  ])('is not said to be safe where %s changed at one end, which no reference says', (_what, form, from, to) => {
    const source = formOf(form);
    for (const part of PARTS) {
      const before = graphOf(part, { server: source, client: source });
      expect(compared(part, before, graphOf(part, { server: source, client: source }))).toEqual({ verdict: 'safe', behind: [] });
      for (const end of ['server', 'client'] as const) expect(compared(part, before, graphOf(part, { server: source, client: source, [end]: swapped(source, from, to) })).verdict, `${part} ${end}`).toBe('unknown');
    }
  });

  it('says a new place of a mismatch that was there as a new one, and one said at a nearer place as the old one', () => {
    const [server, wrong] = [formOf('{ in: Leaf }'), formOf('{ in: Leaf }').replace('deep: string', 'deep: number')];
    const [nearer, spread] = [server, wrong].map((source) => source.replace('id: string;', 'id: string; a: Leaf;')) as [string, string];
    const report = (one: string, other: string) => checkContracts(graphOf('answer', { server: one, client: other }), { isWhole: true });
    const old = classifyContracts(report(server, wrong), report(server, wrong));
    expect([old.new.length, old.fixed.length, old.preexisting.map(({ field }) => field)]).toEqual([0, 0, ['by.in.deep']]);
    const more = classifyContracts(report(server, wrong), report(nearer, spread));
    expect([more.new.map(({ field, elsewhere }) => [field, elsewhere]), more.fixed.length, more.preexisting.length]).toEqual([[['a.deep', 1]], 0, 0]);
    const less = classifyContracts(report(nearer, spread), report(server, wrong));
    expect([less.new.length, less.fixed.length, less.preexisting.map(({ field }) => field)]).toEqual([0, 0, ['by.in.deep']]);
  });

  it('says no new place where a call moved to the line of one beside it, which has the mismatch in fewer places', () => {
    const server = formOf('{ in: Leaf }').replace('id: string;', 'id: string; a: Leaf;');
    const twice = server.replace('deep: string', 'deep: number');
    const once = twice.replace(/(interface Top \{)[^]*\}/, '$1 id: string; a: Leaf; }');
    const foundAt = (line: number, client: string) => {
      const graph = JSON.parse(JSON.stringify(graphOf('answer', { server, client })).replaceAll(CALL, `http_out:web#src/client.ts:${line}:5`)) as ProjectGraph;
      return checkContracts(graph, { isWhole: true }).findings.filter(({ field }) => field === 'a.deep');
    };
    const report = (first: number, second: number) => ({ findings: [...foundAt(first, twice), ...foundAt(second, once)], ignored: [] }) as unknown as ContractReport;
    const base = report(10, 14);
    expect(base.findings.map(({ field, elsewhere }) => [field, elsewhere])).toEqual([['a.deep', 1], ['a.deep', undefined]]);
    const down = classifyContracts(base, report(14, 18));
    expect([down.new.length, down.fixed.length, down.preexisting.length]).toEqual([0, 0, 2]);
  });
});

describe('the key of a crossing', () => {
  it('is the same where a route written in place, or a class handed to a call, moved', () => {
    const crossing = (line: number, name: string) => {
      const party = { service: 'orders', typeId: null, symbol: `orders#src/api.ts:${name}` };
      return crossingKey({ edge: { from: `http_out:web#src/client.ts:${line}:5`, to: ENTRY, type: 'http_calls' }, direction: 'request', sender: party, receiver: party });
    };
    expect(crossing(17, 'POST /orders@17')).toBe(crossing(14, 'POST /orders@14'));
    expect(crossing(17, 'register(arg 0)@17.take')).toBe(crossing(14, 'register(arg 0)@14.take'));
    expect(crossing(14, 'POST /orders@14')).not.toBe(crossing(14, 'GET /orders@14'));
  });
});

describe('a comparison to the end of every type', { timeout: 60_000 }, () => {
  /** Each step leads to the next in ten ways, so there are ten to the twelfth ways to the last. */
  const WAYS = Array.from({ length: 10 }, (_, at) => `way${at}`);
  const wide = `${lineOf((at) => `interface Step${at} { at${at}: string;${at === COUNT ? '' : WAYS.map((way) => ` ${way}: Step${at + 1};`).join('')} }`)}type Top = Step4;`;

  it('takes each pair of types once below its depth, however many ways lead to it', () => {
    const before = graphOf('answer', { server: wide, client: wide });
    const now = graphOf('answer', { server: swapped(wide, 'at12: string', 'at12: number'), client: wide });
    const { new: found } = classifyContracts(checkContracts(before, { isWhole: true }), checkContracts(now, { isWhole: true }));
    expect(found.map(({ severity, elsewhere }) => [severity, elsewhere])).toEqual([['error', 64]]);
    const { changes } = specBetween(loaded, before, now);
    expect(changes.map(({ kind, elsewhere }) => [kind, elsewhere])).toEqual([['response-property-type-changed', 64]]);
  });

  it('ends where there are too many, and says so of the crossing and of the document', () => {
    const REFERS = 210;
    const all = (last: string): string => `${Array.from({ length: REFERS }, (_, at) => `interface Step${at} { ${at === REFERS - 1 ? `last: ${last}; ` : ''}to: Step${(at + 1) % REFERS} }`).join('\n')}\ntype Top = Step0;`;
    const of = (server: string, client: string) => graphOf('answer', { server: all(server), client: all(client) });
    const cut = (graph: ProjectGraph) => checkContracts(graph, { isWhole: true, mostPairs: 100 });
    const graph = of('string', 'string');
    const checked = cut(graph);
    const none = { ...checked, edges: [] };
    const row = expect.objectContaining({ service: 'orders', operation: ENTRY, field: 'response', behind: 'large', type: 'type:orders#Step0', users: ['web'] }) as SpecUncompared;
    expect(checked.findings).toEqual([]);
    // A crossing that is new, and one with another type at either end, in the last of all it leads to.
    const said = (was: ContractReport, now: ProjectGraph) => notComparedOf(was, cut(now), now);
    expect(said(none, graph)).toEqual({ open: [row], asBefore: [] });
    for (const other of [of('number', 'string'), of('string', 'number')]) expect(said(checked, other)).toEqual({ open: [row], asBefore: [] });
    // One that is what it was, read again and written in another order, leaves nothing open.
    const again = of('string', 'string');
    expect(said(checked, { ...again, types: Object.fromEntries(Object.entries(again.types).reverse()) })).toEqual({ open: [], asBefore: [row] });
    expect(notComparedOf(none, checkContracts(graph, { isWhole: true }), graph)).toEqual({ open: [], asBefore: [] });
    // Nor does one that is called in a file of another name, but for one that is changed as well.
    const renamed = (from: ProjectGraph): ProjectGraph => JSON.parse(JSON.stringify(from).replaceAll('src/client.ts', 'src/calls.ts')) as ProjectGraph;
    expect(said(checked, renamed(again))).toEqual({ open: [], asBefore: [row] });
    expect(said(checked, renamed(of('string', 'number')))).toEqual({ open: [row], asBefore: [] });
    // One more of the same is new, whether the one that was there still is or has moved too.
    const beside = (from: ProjectGraph, file: string): ProjectGraph => {
      const more = JSON.parse(JSON.stringify(from).replaceAll('src/client.ts', file)) as ProjectGraph;
      return { ...from, nodes: [...from.nodes, ...more.nodes.slice(2)], edges: [...from.edges, ...more.edges.slice(1)] };
    };
    expect(said(checked, beside(again, 'src/more.ts'))).toEqual({ open: [row], asBefore: [row] });
    expect(said(checked, beside(renamed(again), 'src/more.ts'))).toEqual({ open: [row], asBefore: [row] });
    expect(said(cut(beside(again, 'src/more.ts')), renamed(beside(again, 'src/more.ts')))).toEqual({ open: [], asBefore: [row, row] });
    // One that changed where it was has not gone, so it excuses none beside it.
    const moved = beside(again, 'src/more.ts');
    const other = { ...moved, edges: moved.edges.map((edge) => (edge.from === CALL ? { ...edge, returns: `${edge.returns ?? ''}[]` } : edge)) };
    expect(said(checked, other).asBefore).toEqual([]);
  });

  describe('that was not compared is found again', () => {
    const REFERS = 210;
    const ring = Array.from({ length: REFERS }, (_, at) => `interface Step${at} { ${at === REFERS - 1 ? 'last: string; ' : ''}to: Step${(at + 1) % REFERS} }`).join('\n');
    const source = `${ring}\ntype Top = Step0;`;
    const rewritten = (graph: ProjectGraph, ...swaps: ReadonlyArray<readonly [string, string]>): ProjectGraph => JSON.parse(swaps.reduce((text, [from, to]) => text.replaceAll(from, to), JSON.stringify(graph))) as ProjectGraph;
    /** How many are open, and how many are what they were. */
    const said = (was: ProjectGraph, now: ProjectGraph): [number, number] => {
      const cut = (graph: ProjectGraph) => checkContracts(graph, { isWhole: true, mostPairs: 100 });
      const { open, asBefore } = notComparedOf(cut(was), cut(now), now);
      return [open.length, asBefore.length];
    };
    /** One call of the route for each name of a file, which reads the answer as the type of that step, by one client or by several. */
    const calls = (files: Readonly<Record<string, number>>, service = 'web'): ProjectGraph => {
      // Both clients have the types of one package, so that nothing but the service says whose call it is.
      const graph = rewritten(graphOf('answer', { server: source, client: source }), ['type:web#', 'type:@shop/types#'], ['web#', `${service}#`], ['"repo":"web"', `"repo":"${service}"`]);
      const each = Object.entries(files).map(([file, step]) => {
        const { nodes, edges } = rewritten(graph, ['src/client.ts', `src/${file}.ts`]);
        return { nodes: nodes.slice(2), edges: edges.slice(1).map((edge) => (edge.returns === undefined ? edge : { ...edge, returns: edge.returns.replace('Step0', `Step${step}`) })) };
      });
      return { ...graph, nodes: [...graph.nodes.slice(0, 2), ...each.flatMap(({ nodes }) => nodes)], edges: [...graph.edges.slice(0, 1), ...each.flatMap(({ edges }) => edges)] };
    };
    const both = (one: ProjectGraph, other: ProjectGraph): ProjectGraph => ({ ...one, nodes: [...one.nodes, ...other.nodes.slice(2)], edges: [...one.edges, ...other.edges.slice(1)] });

    it('but one that changed where it was is not taken for one of that type that went', () => {
      const was = calls({ a: 0, b: 0, c: 1 });
      expect(said(was, calls({ a: 0, b: 0, c: 1 }))).toEqual([0, 3]);
      expect(said(was, calls({ a: 1, b: 0 }))).toEqual([1, 1]);
      // It is where the call is what went there.
      expect(said(was, calls({ a: 0, b: 0, d: 1 }))).toEqual([0, 3]);
    });

    it('for each of two services that call one route, and never for the other one', () => {
      const [web, admin] = ['web', 'admin'].map((service) => (file: string) => calls({ [file]: 0 }, service)) as [(file: string) => ProjectGraph, (file: string) => ProjectGraph];
      expect(said(both(web('a'), admin('a')), both(web('b'), admin('b')))).toEqual([0, 2]);
      expect(said(web('a'), admin('b'))).toEqual([1, 0]);
      expect(said(both(web('a'), admin('a')), both(admin('a'), admin('b')))).toEqual([1, 1]);
    });

    it('by its channel, whichever end is in another file, and not by another channel', () => {
      const event = graphOf('event', { server: source, client: source });
      expect(said(event, event)).toEqual([0, 1]);
      expect(said(event, rewritten(event, ['src/client.ts', 'src/alerts.ts']))).toEqual([0, 1]);
      expect(said(event, rewritten(event, ['src/api.ts', 'src/orders.ts']))).toEqual([0, 1]);
      expect(said(event, rewritten(event, ['src/api.ts', 'src/orders.ts'], ['orders.placed', 'orders.paid']))).toEqual([1, 0]);
    });
  });

  it('is said of a place where it is not known which of two types is meant, once one of them is another', () => {
    const source = 'interface Leaf { own: string; deep: string }\ntype Top = Record<string, Leaf>;';
    const known = (graph: ProjectGraph) => Object.entries(graph.types).filter(([id]) => id.includes('#in-place-'));
    // The client's own function says nothing of the type, and two others say each another thing.
    const unplaced = (graph: ProjectGraph): ProjectGraph => ({
      ...graph,
      types: {
        ...graph.types,
        ...Object.fromEntries(known(graph).filter(([id]) => id.startsWith('type:web#')).map(([id, entry]) => [id, { ...entry, meta: { ...entry.meta, [USES_META]: [...((entry.meta?.[USES_META] ?? []) as Use[]).map((use) => ({ ...use, at: 'src/client.ts:Client.one' })), { at: 'src/client.ts:Client.two', as: 'answer', known: 'Record<string,number>' }] } }])),
      },
    });
    const of = (server: string, client: string) => unplaced(graphOf('answer', { server: source.replace('deep: string', `deep: ${server}`), client: source.replace('deep: string', `deep: ${client}`) }));
    const was = of('string', 'string');
    expect(known(was)).toHaveLength(2);
    const said = (now: ProjectGraph) => {
      const { open, asBefore } = notComparedOf(checkContracts(was, { isWhole: true }), checkContracts(now, { isWhole: true }), now);
      return [open, asBefore].map((rows) => rows.map(({ field, behind }) => `${field} ${behind ?? ''}`));
    };
    expect(said(of('string', 'string'))).toEqual([[], ['response several']]);
    expect(said(of('number', 'string'))).toEqual([['response several'], []]);
    expect(said(of('string', 'number'))).toEqual([['response several'], []]);
    // A base side that an earlier flowatlas read says so by a row of its own.
    expect(notComparedOf({ ...checkContracts(was), edges: [] }, checkContracts(was, { isWhole: true }), was, true).open).toEqual([]);
  });

  it('ends in a line of thousands of types', () => {
    const LONG = 3000;
    const long = (last: string): string => `${Array.from({ length: LONG }, (_, at) => `interface Step${at} { next: ${at === LONG - 1 ? last : `Step${at + 1}`} }`).join('\n')}\ntype Top = Step0;`;
    const before = graphOf('answer', { server: long('string'), client: long('string') });
    const { changes } = specBetween(loaded, before, graphOf('answer', { server: long('number'), client: long('string') }));
    expect(changes.map(({ kind }) => kind)).toEqual(['response-property-type-changed']);
  });
});
