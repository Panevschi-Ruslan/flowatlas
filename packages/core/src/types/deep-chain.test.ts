import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { Unresolved } from '../model/graph.js';
import { TypeCollector } from './collector.js';
import type { FieldMetaReader } from './field-meta.js';

const collected = (source: string, readers: readonly FieldMetaReader[] = []) => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  const file = project.createSourceFile('api.ts', source);
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const rows: Unresolved[] = [];
  const collector = new TypeCollector({ builder, repo: 'orders', fieldMetaReaders: readers, report: (row) => rows.push(row) });
  const refs = file.getFunctions().map((fn) => collector.collectType(fn.getReturnType(), fn));
  collector.finalize();
  return { refs, rows, types: builder.build().types };
};

/** A stack that is nearly full when the reading begins, as it is in a reader called from deep inside another. */
const deepInside = <T>(frames: number, read: () => T): T => (frames === 0 ? read() : deepInside(frames - 1, read));

describe('a chain of types however long (R259)', { timeout: 60_000 }, () => {
  const COUNT = 6000;
  const chain = Array.from({ length: COUNT }, (_, at) => `export interface T${at} { id: string; next: T${(at + 1) % COUNT}; back: T${(at * 7) % COUNT} }`).join('\n');
  const source = `${chain}\nexport declare function start(): T0;`;

  it('is read to its end, with no row and nothing missing', () => {
    const { types, rows, refs } = collected(source);
    expect(refs).toEqual(['type:orders#T0']);
    expect(Object.keys(types)).toHaveLength(COUNT);
    expect(Object.values(types).filter((entry) => entry.fields?.length !== 3)).toEqual([]);
    expect(rows).toEqual([]);
  });

  it('is the same however much of the stack is taken', () => {
    expect(JSON.stringify(deepInside(2000, () => collected(source)).types)).toBe(JSON.stringify(collected(source).types));
  });

  it('keeps the ids of two types of one name in the order they are met in', () => {
    const links = Array.from({ length: 80 }, (_, at) => `interface L${at} { next: ${at === 79 ? 'string' : `L${at + 1}`}; own: O${at} } interface O${at} { at: ${at} }`).join('\n');
    const { types } = collected(`${links}\nexport declare function start(): L0;`);
    expect(Object.keys(types)).toHaveLength(160);
  });
});

describe('a type that could not be read (R259)', () => {
  const failing: FieldMetaReader = {
    name: 'failing',
    read: (property) => {
      if (property.getName() === 'broken') throw new RangeError('Maximum call stack size exceeded');
      return {};
    },
  };

  it('is in the graph as one nothing is known of, with a row, however often it is met', () => {
    const { refs, types, rows } = collected(
      'interface Order { id: string; line: Line; again: Line }\ninterface Line { broken: string }\nexport declare function one(): Order;\nexport declare function two(): Line;',
      [failing],
    );
    expect(refs).toEqual(['type:orders#Order', 'type:orders#Line']);
    expect(types['type:orders#Line']).toMatchObject({ kind: 'unknown', name: 'Line', meta: { unread: expect.any(String) } });
    expect(types['type:orders#Order']?.fields?.map(({ type }) => type)).toEqual(['string', 'type:orders#Line', 'type:orders#Line']);
    expect(rows).toEqual([expect.objectContaining({ reason: 'type-unread', symbol: 'Line', level: 'info' })]);
  });

  it('is named by a row where it has no name of its own', () => {
    const { types, rows } = collected('interface Order { id: string; line: { broken: string } }\nexport declare function one(): Order;', [failing]);
    expect(types['type:orders#Order']?.fields?.map(({ type }) => type)).toEqual(['string', 'unknown']);
    expect(rows).toEqual([expect.objectContaining({ reason: 'type-unread', symbol: '{ broken: string; }' })]);
  });

  it.each([
    ['itself', 'interface N<T> { value: T; next: N<N<T>> }'],
    ['lists', 'interface N<T> { value: T; next: N<T[]> }'],
    ['another', 'interface N<T> { value: T; next: M<N<T>> }\ninterface M<T> { value: T; next: N<M<T>> }'],
  ])('is said where a generic names itself with ever more %s', (_name, source) => {
    const { types, rows } = collected(`${source}\nexport declare function one(): N<string>;`);
    expect(Object.keys(types).length).toBeLessThan(100);
    expect(types['type:orders#N<string>']?.kind).toBe('object');
    expect(Object.values(types).filter(({ kind }) => kind === 'unknown').length).toBeGreaterThan(0);
    expect(rows.map(({ reason }) => reason)).toContain('type-depth-exceeded');
  });
});
