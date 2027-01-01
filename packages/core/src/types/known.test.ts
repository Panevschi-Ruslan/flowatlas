import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import { BEHIND_META } from './behind.js';
import { TypeCollector } from './collector.js';
import { INDEX_META, KNOWN_HASH_META, KNOWN_META, shapeHashOf, wholeEntry, writtenAt } from './known.js';
import { formatTypeRef, parseTypeRef } from './type-ref.js';

const LEAF = 'interface Leaf { deep: string }\n';

const collected = (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  const file = project.createSourceFile('/shop/api.ts', source);
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const collector = new TypeCollector({ builder, repo: 'orders', repoDir: '/shop' });
  const refs = file.getFunctions().map((fn) => collector.collectType(fn.getReturnType(), fn));
  collector.finalize();
  const { types } = builder.build();
  const writtenOf = (at: number, name: string) => writtenAt((id) => types[id], 'orders', refs[at] as string, `method:orders#api.ts:${name}`, { isSent: true, isHandler: true });
  return { refs, types, writtenOf };
};

const topOf = (by: string) => collected(`${LEAF}interface Top { ${by} }\nexport declare function one(): Top;`).types['type:orders#Top']!;

describe('what is known of a type beside its text (R259)', () => {
  it.each([
    ['a record', 'by: Record<string, Leaf>', 'object', 'Record<string,type:orders#Leaf>'],
    ['any keys', 'by: { [key: string]: Leaf }', 'object', 'Record<string,type:orders#Leaf>'],
    ['a record in a record', 'by: Record<string, Record<string, Leaf>>', 'object', 'Record<string,Record<string,type:orders#Leaf>>'],
    ['listed keys', "by: Record<'x' | 'y', Leaf>", 'object', '{x:type:orders#Leaf;y:type:orders#Leaf}'],
    ['three dots', 'by: [string, ...Leaf[]]', '[string,type:orders#Leaf]', '[string,...type:orders#Leaf[]]'],
  ])('is beside it, and the text and its hash are what they were: %s', (_what, by, text, whole) => {
    const entry = topOf(by);
    expect(entry.fields).toEqual([expect.objectContaining({ name: 'by', type: text })]);
    expect(entry.meta?.[KNOWN_META]).toEqual({ fields: { by: whole } });
    expect(wholeEntry(entry).fields).toEqual([expect.objectContaining({ name: 'by', type: whole })]);
    expect(wholeEntry(entry).meta).not.toHaveProperty(KNOWN_META);
  });

  it('is the type of what any key of an object has', () => {
    const entry = topOf('[key: string]: Leaf');
    expect(wholeEntry(entry).meta?.[INDEX_META]).toBe('type:orders#Leaf');
  });

  it('is nothing where the text says it all', () => {
    const entry = topOf('by: Leaf; list: Leaf[]; pair: [string, Leaf]; any: Record<string, unknown>');
    expect([KNOWN_META, KNOWN_HASH_META].filter((key) => entry.meta?.[key] !== undefined)).toEqual([]);
    expect(wholeEntry(entry)).toBe(entry);
    expect(shapeHashOf(entry)).toBe(entry.structuralHash);
  });

  it('has a hash that changes with what the text does not say, where that of the text does not', () => {
    const hashes = (leaf: string) => {
      const { types } = collected(`interface Leaf { deep: ${leaf} }\ninterface Top { by: Record<string, Leaf> }\nexport declare function one(): Top;`);
      return types['type:orders#Top']!;
    };
    const [before, now] = [hashes('string'), hashes('number')];
    expect(now.structuralHash).toBe(before.structuralHash);
    expect(shapeHashOf(now)).not.toBe(shapeHashOf(before));
  });

  it('is read back from a text with three dots', () => {
    for (const ref of ['[string,...number[]]', '[...(string|null)[],number]', '[...{a:string}[]]']) expect(formatTypeRef(parseTypeRef(ref))).toBe(ref);
    expect(parseTypeRef('[string,...number[]]')).toMatchObject({ kind: 'tuple', rest: 1 });
  });
});

describe('two types written in place with one text (R259)', () => {
  const TWO = `${LEAF}interface Row { code: number }\nexport declare function one(): { by: Record<string, Leaf> };\nexport declare function two(): { by: Record<string, Row> };`;

  it('are told apart by the function they are written in', () => {
    const { refs, writtenOf } = collected(TWO);
    expect(refs).toEqual(['{by:object}', '{by:object}']);
    expect([writtenOf(0, 'one').ref, writtenOf(1, 'two').ref]).toEqual(['{by:Record<string,type:orders#Leaf>}', '{by:Record<string,type:orders#Row>}']);
  });

  it('have a hash of what is behind each, so a change in one is none in the other', () => {
    const source = (last: string) => `export declare function one(): { a: { b: { c: { d: { on: ${last} } } } } };\nexport declare function two(): { a: { b: { c: { d: { off: string } } } } };`;
    const [before, now] = [collected(source('string')), collected(source('number'))];
    expect(before.refs[0]).toBe(before.refs[1]);
    expect(Object.values(now.writtenOf(1, 'two').behind)).toEqual(Object.values(before.writtenOf(1, 'two').behind));
    expect(Object.values(now.writtenOf(0, 'one').behind)).not.toEqual(Object.values(before.writtenOf(0, 'one').behind));
    expect(Object.keys(before.writtenOf(0, 'one').behind)).not.toEqual([]);
  });

  it('are one thing where nothing says which is meant, and that changes with either', () => {
    const source = (last: string) => `export declare function one(): { a: { b: { c: { d: { on: ${last} } } } } };\nexport declare function two(): { a: { b: { c: { d: { off: string } } } } };`;
    const [before, now] = [collected(source('string')), collected(source('number'))];
    expect(before.writtenOf(0, 'three').behind).not.toEqual(now.writtenOf(0, 'three').behind);
  });

  const ends = { isSent: true, isHandler: false };
  /** The type of each argument of each `send(...)`, as a client's body is read, and what is written at that call. */
  const sentIn = (source: string) => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
    const file = project.createSourceFile('/shop/api.ts', `declare function send(...all: unknown[]): void;\n${LEAF}${source}`);
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders', repoDir: '/shop' });
    const calls = file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => call.getExpression().getText() === 'send');
    const refs = calls.map((call) => collector.collectType(call.getArguments()[0]!.getType(), call.getArguments()[0]!));
    collector.finalize();
    const { types } = builder.build();
    const at = (index: number, name: string, isPlaced = true) => {
      const { line, column } = file.getLineAndColumnAtPos(calls[index]!.getStart());
      return writtenAt((id) => types[id], 'orders', refs[index]!, `method:orders#api.ts:${name}`, { ...ends, ...(isPlaced ? { call: `http_out:orders#api.ts:${line}:${column}` } : {}) });
    };
    return { refs, types, at };
  };

  it('are never taken from another function: one that says no more is no claim', () => {
    const { refs, at } = sentIn(`export const mine = (body: Record<string, unknown>) => send(body);\nexport const other = (body: Record<string, Leaf>) => send(body);`);
    expect(refs).toEqual(['object', 'object']);
    expect(at(0, 'mine')).toEqual({ ref: 'object', behind: {} });
    expect(at(1, 'other').ref).toBe('Record<string,type:orders#Leaf>');
  });

  it.each([
    ['in a field', '{ extra: object; id: string }', '{ extra: Record<string, Leaf>; id: string }'],
    ['of a list', 'object[]', 'Record<string, Leaf>[]'],
    ['in a field, of another text than the other has', '{ extra: object; id: string }', 'Record<string, Leaf>'],
  ])('are no claim where the place says no more: %s', (_what, mine, other) => {
    const { refs, at } = sentIn(`export const mine = (body: ${mine}) => send(body);\nexport const other = (body: ${other}) => send(body);`);
    expect(at(0, 'mine')).toEqual({ ref: refs[0], behind: {} });
  });

  it('are not known at a function nothing was read of, and never what the others say', () => {
    const { at } = sentIn(`export const only = (body: Record<string, Leaf>) => send(body);`);
    expect(at(0, 'gone').ref).toBe('object');
    expect(Object.keys(at(0, 'gone').behind)).toEqual(['']);
    // A graph names a function of an object by the object too, `client.only`, and a method of the same name in another class is another function.
    expect(at(0, 'client.only').ref).toBe('Record<string,type:orders#Leaf>');
    const classes = sentIn(`export class One { load(body: Record<string, Leaf>) { send(body); } }`);
    expect(classes.at(0, 'Two.load').ref).toBe('object');
  });

  it('are told apart by the call where one function has both, and are not known without it', () => {
    const source = `export const both = (leaves: Record<string, Leaf>, body: Record<string, unknown>) => { send(leaves); send(body); };`;
    const { types, at } = sentIn(source);
    expect([at(0, 'both').ref, at(1, 'both').ref]).toEqual(['Record<string,type:orders#Leaf>', 'object']);
    expect(at(1, 'both').behind).toEqual({});
    expect(at(0, 'both', false).ref).toBe('object');
    expect(Object.keys(at(0, 'both', false).behind)).toEqual(['']);
    expect(JSON.stringify(types)).toContain('"calls"');
    // One kind of body in a function needs no line, which would change with every line above it.
    expect(JSON.stringify(sentIn(`export const one = (leaves: Record<string, Leaf>) => { send(leaves); send(leaves); };`).types)).not.toContain('"calls"');
  });

  it('are what a call sends and what it is read as, each for itself, where both are in one call', () => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
    const file = project.createSourceFile('/shop/api.ts', `declare function send<T>(body: unknown): T;\n${LEAF}interface Row { code: number }\nexport const both = (body: Record<string, Leaf>) => send<Record<string, Row>>(body);`);
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders', repoDir: '/shop' });
    const call = file.getDescendantsOfKind(SyntaxKind.CallExpression)[0]!;
    collector.collectType(call.getArguments()[0]!.getType(), call.getArguments()[0]!);
    collector.collectAnswer(call.getTypeArguments()[0]!.getType(), call);
    collector.finalize();
    const { types } = builder.build();
    const { line, column } = file.getLineAndColumnAtPos(call.getStart());
    const at = (isSent: boolean) => writtenAt((id) => types[id], 'orders', 'object', 'method:orders#api.ts:both', { isSent, isHandler: false, call: `http_out:orders#api.ts:${line}:${column}` });
    expect([at(true), at(false)]).toEqual([{ ref: 'Record<string,type:orders#Leaf>', behind: {} }, { ref: 'Record<string,type:orders#Row>', behind: {} }]);
  });

  it('are found in a function that a graph names by its line, which is in none or has the name of another', () => {
    const { at } = sentIn(`declare const each: (fn: () => void) => void;\neach(() => { const body = {} as Record<string, Leaf>; send(body); });`);
    expect(at(0, 'each@5').ref).toBe('Record<string,type:orders#Leaf>');
    // `run` above it is another function, whose type says nothing of this one, and nothing here says that it is not meant.
    const two = sentIn(`interface Row { code: number }\nexport const run = (body: Record<string, Row>) => send(body);\n[1].forEach(function run() { const body = {} as Record<string, Leaf>; send(body); });`);
    expect(two.at(0, 'run').ref).toBe('Record<string,type:orders#Row>');
    expect(two.at(1, 'run@5').ref).not.toBe('Record<string,type:orders#Row>');
  });

  it('have all they may be where it is not known which, by the path of the field', () => {
    const TWO_BODIES = `interface Row { code: number }\nexport const mine = (one: Record<string, Leaf>, two: Record<string, Row>) => { send(one); send(two); };`;
    const { at } = sentIn(TWO_BODIES);
    const all = [{ known: 'Record<string,type:orders#Leaf>' }, { known: 'Record<string,type:orders#Row>' }];
    expect(at(0, 'mine', false).may).toEqual({ '': all });
    expect(at(0, 'gone').may).toEqual({ '': all });
    expect(at(0, 'mine')).not.toHaveProperty('may');
    const inField = writtenAt((id) => sentIn(TWO_BODIES).types[id], 'orders', '{in:object}', 'method:orders#api.ts:gone', ends);
    expect(inField.may).toEqual({ in: all });
  });

  it('are of the kind that is asked for: what a function takes is nothing it sends', () => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
    const file = project.createSourceFile('/shop/api.ts', `${LEAF}export function one(): Record<string, Leaf> { return {}; }`);
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders', repoDir: '/shop' });
    collector.collectSignature(file.getFunctionOrThrow('one'));
    collector.finalize();
    const { types } = builder.build();
    const written = (isHandler: boolean) => writtenAt((id) => types[id], 'orders', 'object', 'method:orders#api.ts:one', { isSent: true, isHandler });
    expect(written(true).ref).toBe('Record<string,type:orders#Leaf>');
    expect([written(false).ref, Object.keys(written(false).behind)]).toEqual(['object', ['']]);
  });

  it('are written down where nothing more is said only beside one that says more', () => {
    expect(Object.keys(sentIn(`export const mine = (body: Record<string, unknown>) => send(body);`).types).filter((id) => id.includes('#in-place-'))).toEqual([]);
  });

  it('have an entry whose id is made of the text alone', () => {
    const { types } = collected(TWO);
    const entries = Object.entries(types).filter(([id]) => id.includes('#in-place-'));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.[1].meta).not.toHaveProperty(BEHIND_META);
  });
});
