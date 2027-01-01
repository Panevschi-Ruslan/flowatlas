import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { Unresolved } from '../model/graph.js';
import { TypeCollector } from './collector.js';
import { MOST_MIXED, MOST_MIXED_EACH } from './growth.js';
import { formatTypeRef, parseTypeRef } from './type-ref.js';

const collected = (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  const file = project.createSourceFile('api.ts', source);
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const rows: Unresolved[] = [];
  const collector = new TypeCollector({ builder, repo: 'orders', report: (row) => rows.push(row) });
  const refs = file.getFunctions().map((fn) => collector.collectType(fn.getReturnType(), fn));
  collector.finalize();
  const { types } = builder.build();
  const unread = Object.entries(types).filter(([, { kind }]) => kind === 'unknown').map(([id]) => id);
  return { refs, types, unread, count: Object.keys(types).length, stopped: rows.filter(({ reason, hint }) => reason === 'type-depth-exceeded' && hint?.includes('leads to itself') === true), rows };
};

/** Every way a generic was seen to grow, by what one step is. Each had no end, whatever ran out first. */
const GROWING: Record<string, string> = {
  'a longer text': 'interface N<T extends string> { value: T; next: N<`${T}.child`> }\nexport declare function one(): N<"root">;',
  'one more in a tuple': 'interface N<T extends unknown[]> { value: T; next: N<[...T, 1]> }\nexport declare function one(): N<[]>;',
  'a list of it': 'interface N<T> { value: T; next: N<T[]> }\nexport declare function one(): N<string>;',
  itself: 'interface N<T> { value: T; next: N<N<T>> }\nexport declare function one(): N<string>;',
  'many of it at once': 'interface N<T> { value: T; next: N<[T, T, T, T, T, T]> }\nexport declare function one(): N<string>;',
  'the other of two': 'interface N<T, U> { value: T; next: N<U, T[]> }\nexport declare function one(): N<string, number>;',
  'another generic between': 'interface N<T> { value: T; next: M<T[]> }\ninterface M<T> { value: T; back: N<T> }\nexport declare function one(): N<string>;',
  'an alias of a choice between': 'interface N<T> { value: T; next: M<T[]> }\ntype M<T> = N<T> | null;\nexport declare function one(): N<string>;',
  'a field more': 'interface N<T> { value: T; next: N<T & { [K in keyof T as `x${K & string}`]: T[K] }> }\nexport declare function one(): N<{ a: 1 }>;',
  'what it extends': 'interface N<T> extends B<T> { own: T }\ninterface B<T> { next?: N<T[]> }\nexport declare function one(): N<string>;',
};

/** Four that each lead to all four, with one more around the argument each time. */
const FOUR = Array.from({ length: 4 }, (_, at) => `interface M${at}<T> { v: T; ${Array.from({ length: 4 }, (_each, to) => `f${to}: M${to}<[T, ${at}]>`).join('; ')} }`).join('\n');

describe('a generic that comes out of itself (R259)', () => {
  it.each(Object.entries(GROWING))('stops, and says so once for each declaration: %s', (_name, source) => {
    const { count, unread, stopped, types } = collected(source);
    expect(count).toBeGreaterThan(4);
    expect(count).toBeLessThan(40);
    expect(unread.length).toBeGreaterThan(0);
    expect(types[unread[0]!]?.meta).toMatchObject({ unread: expect.stringContaining('ever larger') });
    expect(stopped.length).toBeGreaterThan(0);
    expect(new Set(stopped.map(({ symbol }) => symbol)).size).toBe(stopped.length);
    expect(stopped[0]).toMatchObject({ level: 'info', file: expect.stringMatching(/api.ts$/), hint: expect.stringContaining('leads to itself with other type arguments each time') });
  });

  it.each([
    ['two', 'interface N<T> { value: T; a: N<T[]>; b: N<Set<T>> }\nexport declare function one(): N<string>;'],
    ['four', 'interface N<T> { value: T; a: N<T[]>; b: N<Set<T>>; c: N<Map<string, T>>; d: N<[T]> }\nexport declare function one(): N<string>;'],
    ['two, through another', 'interface N<T> { value: T; a: M<T[]>; b: M<Set<T>> }\ninterface M<T> { back: N<T>; other: N<[T, T]> }\nexport declare function one(): N<string>;'],
    ['four that lead to each other', `${FOUR}\nexport declare function one(): M0<string>;`],
    ['of the same size each time', `interface N<T extends unknown[]> { value: T[0]; a: T extends [unknown, ...infer R] ? N<[...R, 0]> : null; b: T extends [unknown, ...infer R] ? N<[...R, 1]> : null }\nexport declare function one(): N<[${Array.from({ length: 16 }, () => '2').join(', ')}]>;`],
  ])('is at most 500 types and those of the last one, where it grows in several ways at once: %s', (_name, source) => {
    const { types, stopped } = collected(source);
    // Those that come out of the one that is written, and not out of a template, whose parameter is called T.
    const derived = Object.keys(types).filter((id) => id.includes('<') && !/\bT\b/.test(id)).length - 1;
    expect(derived).toBeGreaterThan(500);
    expect(derived).toBeLessThanOrEqual(504);
    // The templates have a limit of their own: 100, for each.
    expect(Object.keys(types).length).toBeLessThanOrEqual(505 + 4 * 105);
    expect(new Set(stopped.map(({ symbol }) => symbol)).size).toBe(stopped.length);
    expect(stopped[0]?.hint).toContain('at most 12 times larger in one line, and at most 500 such types from one that is written');
  });

  it('has one row for the place where it nests ever deeper, whose text would be twice as long each time', () => {
    const { rows } = collected('interface N<T> { value: T; next: N<T | { a: T }> }\nexport declare function one(): N<string>;');
    const deep = rows.filter(({ reason, hint }) => reason === 'type-depth-exceeded' && hint?.startsWith('Nesting') === true);
    expect(deep.length).toBeGreaterThan(0);
    // One is of what is written, which is said as it always was.
    expect(deep.length).toBeLessThanOrEqual(2);
  });

  it('grows twelve times in one line, and no more', () => {
    const { types, unread } = collected('interface N<T> { value: T; next: N<T[]> }\nexport declare function one(): N<string>;');
    const lists = (count: number): string => `type:orders#N<string${'[]'.repeat(count)}>`;
    expect(Object.keys(types).filter((id) => id.startsWith('type:orders#N<string'))).toEqual(Array.from({ length: 14 }, (_, count) => lists(count)));
    expect(unread).toContain(lists(13));
    expect(unread).not.toContain(lists(12));
  });

  it('takes nothing from another that is written', () => {
    const grows = `${FOUR}\ninterface Line { of: Few<string> }\ninterface Few<T> { a: Pair<T, 1>; b: Pair<T, 2>; c: Pair<T, 3> }\ninterface Pair<T, U> { left: T; right: U }\n`;
    const { types } = collected(`${grows}export declare function one(): M0<string>;\nexport declare function two(): Line;`);
    expect([1, 2, 3].map((at) => types[`type:orders#Pair<string,${at}>`]?.kind)).toEqual(['object', 'object', 'object']);
  });

  it('is the same whichever is read first', () => {
    const shared = `${FOUR}\ninterface A<T> { a: M0<T[]>; b: M1<T[]> }\ninterface B<T> { b: M1<T[]>; c: M2<T[]> }\n`;
    const asks = ['export declare function one(): A<string>;', 'export declare function two(): B<string>;', 'export declare function three(): M1<string[]>;'];
    const [first, second] = [asks, asks.toReversed()].map((order) => collected(`${shared}${order.join('\n')}`).types);
    expect(first).toEqual(second);
  });

  it('marks what leads to where it stopped through a list of lists of a choice or of two parts', () => {
    const { types } = collected('interface Order { id: string }\ninterface N<T> { value: T; next: N<(T & { z: 1 })[]> }\ninterface M<T> { value: T; next: M<(T | null)[]> }\ninterface Far { n: N<Order>; m: M<Order> }\nexport declare function one(): Far;');
    for (const id of ['type:orders#Far', 'type:orders#N<type:orders#Order>', 'type:orders#M<type:orders#Order>']) expect(types[id]?.meta?.['leadsToUnread']).toBe(true);
    // Whoever has a reference finds its entry by it.
    for (const id of Object.keys(types).filter((each) => !each.includes('@'))) expect(formatTypeRef(parseTypeRef(id))).toBe(id);
  });

  it('marks each type that leads to where it stopped, and no other', () => {
    const { types, unread } = collected('interface Plain { id: string }\ninterface Holder { of: N<string>; plain: Plain }\ninterface N<T> { value: T; next: N<T[]> }\nexport declare function one(): Holder;');
    const marked = Object.keys(types).filter((id) => types[id]?.meta?.['leadsToUnread'] === true);
    expect(marked).toEqual(expect.arrayContaining(['type:orders#Holder', 'type:orders#N<string>']));
    expect(marked).not.toContain('type:orders#Plain');
    expect(marked.filter((id) => unread.includes(id))).toEqual([]);
  });

  it('is the same graph every time', () => {
    const source = 'interface N<T> { value: T; a: N<T[]>; b: N<Set<T>> }\nexport declare function one(): N<string>;';
    expect(JSON.stringify(collected(source).types)).toBe(JSON.stringify(collected(source).types));
  });
});

/** A generic with many parameters that leads to itself with what it was given, by which arguments go where. */
const mixed = (count: number, fields: (names: readonly string[]) => readonly (readonly string[])[], extra = ''): string => {
  const names = Array.from({ length: count }, (_, at) => `P${at}`);
  const written = names.map((_, at) => `interface A${at} { id${at}: string }`).join('\n');
  const list = fields(names).map((args, at) => `f${at}: N<${args.join(', ')}>`).join('; ');
  return `${written}\ninterface N<${names.join(', ')}> { v: P0; ${list}; ${extra} }\nexport declare function one(): N<${names.map((_, at) => `A${at}`).join(', ')}>;`;
};
const turned = (names: readonly string[]): string[] => [...names.slice(1), names[0]!];
const swapped = (names: readonly string[]): string[] => [names[1]!, names[0]!, ...names.slice(2)];
const eachReplaced = (names: readonly string[]): string[][] => names.flatMap((_, at) => ['A0', 'A1'].map((arg) => names.map((name, to) => (to === at ? arg : name))));

describe('a generic that leads to itself with other mixes of what is written (R259)', () => {
  const derivedOf = (types: Record<string, unknown>): string[] => Object.keys(types).filter((id) => id.startsWith('type:orders#N<') && !/\bP\d/.test(id));

  /**
   * Whether anything stops it, asked of one that ends by itself after 720. The
   * others have no end that a test could wait for, and nothing interrupts one
   * that runs: where this does not hold they are not begun.
   */
  let held: boolean | undefined;
  const isHeld = (): boolean => {
    if (MOST_MIXED !== 500 || MOST_MIXED_EACH !== 4) return false;
    held ??= derivedOf(collected(mixed(6, (names) => [turned(names), swapped(names)])).types).length <= 500 + 4 * 6 + 2 + 2 * 6;
    return held;
  };

  it('stops before it has every order of six', () => {
    expect([MOST_MIXED, MOST_MIXED_EACH]).toEqual([500, 4]);
    expect(isHeld()).toBe(true);
  });

  it('is read whole where there are few of them', () => {
    const { types, stopped, unread } = collected(mixed(5, (names) => [turned(names), swapped(names)]));
    // The template has a limit of its own, which 119 orders of five parameters pass.
    expect(derivedOf(types).length).toBe(120);
    expect(derivedOf(types).filter((id) => unread.includes(id))).toEqual([]);
    expect(stopped.length).toBeLessThanOrEqual(1);
    const turnedOnly = collected(mixed(20, (names) => [turned(names)]));
    expect([turnedOnly.stopped, turnedOnly.unread]).toEqual([[], []]);
    expect(derivedOf(turnedOnly.types).length).toBe(20);
  });

  it.each([
    ['every order of ten', 10, (names: readonly string[]) => [turned(names), swapped(names)]],
    ['every order of twenty', 20, (names: readonly string[]) => [turned(names), swapped(names)]],
    ['each replaced, of ten', 10, eachReplaced],
    ['each replaced, of twenty', 20, eachReplaced],
  ])('stops after 500 of them and four for each argument: %s', (_name, count, fields) => {
    expect(isHeld()).toBe(true);
    const { types, stopped, unread } = collected(mixed(count, fields));
    const derived = derivedOf(types);
    const most = 500 + 4 * count;
    expect(derived.length).toBeGreaterThan(most);
    // And what the last one read leads to.
    expect(derived.length).toBeLessThanOrEqual(most + 2 + 2 * count);
    const cut = derived.filter((id) => unread.includes(id));
    expect(cut.length).toBeGreaterThan(0);
    expect(types[cut[0]!]?.meta).toMatchObject({ unread: expect.stringContaining('too many mixes of the same') });
    expect(types[`type:orders#N<${Array.from({ length: count }, (_each, at) => `type:orders#A${at}`).join(',')}>`]?.meta?.['leadsToUnread']).toBe(true);
    expect(stopped).toHaveLength(1);
    expect(stopped[0]).toMatchObject({ symbol: 'N', level: 'info' });
  });

  it('has 500 that nobody wrote among all of its mixes, and not for each', () => {
    expect(isHeld()).toBe(true);
    const { types } = collected(mixed(10, (names) => [turned(names), swapped(names)], 'g: G<[P0, P1]>').replace('interface N<', 'interface G<T> { next: G<T[]>; or: G<Set<T>> }\ninterface N<'));
    const derived = Object.keys(types).filter((id) => id.startsWith('type:orders#G<') && /#A\d/.test(id));
    expect(derived.length).toBeLessThanOrEqual(505);
  });
});

describe('a generic that is only used a lot (R259)', { timeout: 60_000 }, () => {
  const COUNT = 3000;

  it('is read whole where it follows other types down, each in a few ways', () => {
    const items = Array.from({ length: COUNT }, (_, at) => `interface T${at} { id: ${at}; next: T${(at + 1) % COUNT} }`);
    const ways = ['view', 'edit', 'list'];
    const next = ways.map((way) => `${way}: T extends { next: infer N } ? Node<N, '${way}'> : null; own_${way}: Node<T, '${way}'>`).join('; ');
    const { types, unread } = collected(`interface Node<T, W> { value: T; way: W; ${next} }\n${items.join('\n')}\nexport declare function one(): Node<T0, 'view'>;`);
    const nodes = Object.keys(types).filter((id) => id.startsWith('type:orders#Node<type:'));
    expect(nodes.length).toBe(ways.length * COUNT);
    expect(nodes.filter((id) => unread.includes(id))).toEqual([]);
  });

  it('is read whole for each pair of two choices', () => {
    const fields = (of: string): string => Array.from({ length: 50 }, (_, at) => `${of}${at}: string`).join('; ');
    const { types, unread } = collected(`interface Cell<R, C> { row: R; column: C }\ninterface Rows { ${fields('r')} }\ninterface Columns { ${fields('c')} }\ntype Row<R, T> = { [C in keyof T]: Cell<R, C> };\ntype Table<K, T> = { [R in keyof K]: Row<R, T> };\ninterface Asked { all: Table<Rows, Columns> }\nexport declare function one(): Asked;`);
    expect(Object.keys(types).filter((id) => id.startsWith("type:orders#Cell<'")).length).toBe(2500);
    expect(unread).toEqual([]);
  });

  it('is read whole with thousands of arguments, however they lead to one another', () => {
    const items = Array.from({ length: COUNT }, (_, at) => `interface T${at} { id: ${at}; own: Page<T${(at + 1) % COUNT}>; list: Page<T${(at * 7) % COUNT}[]>; both: Result<Page<T${(at * 11) % COUNT}[]>, 'e${at}'> }`);
    const { stopped, unread, types } = collected(`interface Page<T> { items: T[]; next?: Page<T> }\ninterface Result<T, E> { value: T; error: E }\n${items.join('\n')}\nexport declare function one(): T0;`);
    expect([stopped, unread]).toEqual([[], []]);
    expect(Object.keys(types).filter((id) => id.startsWith('type:orders#Page<')).length).toBeGreaterThanOrEqual(2 * COUNT);
  });

  it('is read whole where it follows other types down', () => {
    const items = Array.from({ length: COUNT }, (_, at) => `interface T${at} { id: ${at}; next: T${(at + 1) % COUNT}; list: T${(at * 7) % COUNT}[] }`);
    const { stopped, unread, count } = collected(`interface Node<T> { value: T; next: T extends { next: infer N } ? Node<N> : null; list: T extends { list: infer L } ? Node<L> : null }\n${items.join('\n')}\nexport declare function one(): Node<T0>;`);
    expect([stopped, unread]).toEqual([[], []]);
    expect(count).toBeGreaterThan(3 * COUNT - 10);
  });

  it('is read whole where a field of what it follows is long', () => {
    const texts = Array.from({ length: 300 }, (_, at) => `'state-${at}'`).join(' | ');
    const { stopped, unread } = collected(`type Where<T> = { [K in keyof T]?: T[K] extends object ? Where<T[K]> : Is<T[K]> }\ninterface Is<T> { equals?: T; in?: T[] }\ninterface Order { id: string; state: ${texts}; maybe?: ${texts}; lines: Line[] }\ninterface Line { sku: string }\nexport declare function one(): Where<Order>;`);
    expect([stopped, unread]).toEqual([[], []]);
  });

  it.each([
    ['', (fields: string) => `interface Order { ${fields} }`],
    [' that has no name of its own', (fields: string) => `type Order = Kept['of'];\ninterface Kept { of: { ${fields} } }`],
  ])('is read whole where it has each field of a type by its name%s', (_name, orderOf) => {
    const fields = Array.from({ length: 700 }, (_each, at) => `f${at}: string`).join('; ');
    const { stopped, unread, count } = collected(`${orderOf(fields)}\ninterface Of<T, K> { of: T; by: K }\ntype Each<T> = { [K in keyof T]: Of<T, K> };\ninterface Asked { each: Each<Order> }\nexport declare function one(): Asked;`);
    expect([stopped, unread]).toEqual([[], []]);
    expect(count).toBeGreaterThan(700);
  });

  it('is read whole where it is written out in itself, with no row', () => {
    const deep = `${'Box<'.repeat(20)}string${'>'.repeat(20)}`;
    const { stopped, unread, count } = collected(`interface Box<T> { value: T }\nexport declare function one(): ${deep};`);
    expect([stopped, unread]).toEqual([[], []]);
    expect(count).toBe(21);
  });
});
