import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import { behindOf, declaredTypesIn, inPlaceName } from './behind.js';
import { TypeCollector } from './collector.js';

const collected = (source: string, others: Record<string, string> = {}) => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true } });
  for (const [path, text] of Object.entries(others)) project.createSourceFile(path, text);
  const file = project.createSourceFile('api.ts', source);
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const collector = new TypeCollector({ builder, repo: 'orders' });
  const refs = file.getFunctions().map((fn) => collector.collectType(fn.getReturnType(), fn));
  collector.finalize();
  return { refs, types: builder.build().types };
};

const TAIL = 'interface Line {\n  sku: string;\n  amount: number;\n  state: State;\n}\ntype State = "open" | "paid";\n';
/** A generic that leads to itself for ever, so that its reading ends at the thirteenth. */
const generic = (tail: string): string => `interface Node<T> { value: T; next: Node<T[]>; line: Line }\n${tail}export declare function one(): Node<Line>;`;
/** A shape written in place, deeper than is written out. */
const inPlace = (tail: string): string => `interface Order { a: { b: { c: { line: Line } } } }\n${tail}export declare function one(): Order;`;
const nameless = (tail: string): string => `${tail}export declare function one(): { a: { b: { c: { line: Line } } } };`;

const CUTS: Array<[string, (tail: string) => string]> = [
  ['a generic that leads to itself', generic],
  ['a shape written in place', inPlace],
  ['a shape with no name around it', nameless],
];

const hashesOf = (source: string, others: Record<string, string> = {}): string[] =>
  Object.values(collected(source, others).types)
    .flatMap((entry) => Object.values(behindOf(entry)))
    .sort();

const CHANGED: Array<[string, string]> = [
  ['a type', TAIL.replace('amount: number', 'amount: string')],
  ['one more field', TAIL.replace('sku: string;', 'sku: string;\n  code: string;')],
  ['one field less', TAIL.replace('  sku: string;\n', '')],
  ['a field that may be missing', TAIL.replace('sku:', 'sku?:')],
  ['the name of a field', TAIL.replace('sku:', 'code:')],
  ['a value of a type it names', TAIL.replace('"paid"', '"sent"')],
];

const SAME: Array<[string, string]> = [
  ['another name', TAIL.replaceAll('State', 'Condition')],
  ['another order', 'type State = "paid" | "open";\ninterface Line {\n  state: State;\n  amount: number;\n  sku: string;\n}\n'],
  ['comments', TAIL.replace('sku:', '/** What is sold. */\n  sku:').replace('amount: number;', 'amount: number; // how many')],
  ['readonly', TAIL.replace('sku:', 'readonly sku:')],
  ['a type nothing names', `${TAIL}interface Other { on: boolean }\n`],
];

describe('what lies behind the place where a type is not read any further (R259)', () => {
  describe.each(CUTS)('%s', (_cut, source) => {
    it('has a hash', () => {
      expect(hashesOf(source(TAIL))).not.toEqual([]);
    });

    it.each(CHANGED)('is another with %s', (_what, tail) => {
      expect(tail).not.toBe(TAIL);
      expect(hashesOf(source(tail))).not.toEqual(hashesOf(source(TAIL)));
    });

    it.each(SAME)('is the same with %s', (_what, tail) => {
      expect(tail).not.toBe(TAIL);
      expect(hashesOf(source(tail))).toEqual(hashesOf(source(TAIL)));
    });

    it('is the same where the type moved to another file', () => {
      const moved = source('').replace(/^/, 'import type { Line as Row } from "./lines.js";\n').replace(/\bLine\b(?! as)/g, 'Row');
      expect(hashesOf(moved, { 'lines.ts': TAIL.replace('interface Line', 'export interface Line') })).toEqual(hashesOf(source(TAIL)));
    });

    it('is another where what changed is ten names further', () => {
      const chain = (last: string): string =>
        `interface Line { next: L1 }\n${Array.from({ length: 10 }, (_, at) => `interface L${at + 1} { step${at}: string; next: ${at === 9 ? last : `L${at + 2}`} }\n`).join('')}`;
      expect(hashesOf(source(chain('string')))).not.toEqual(hashesOf(source(chain('number'))));
    });
  });

  it('ends after three steps of objects under a `type`, which are written in place, and has a hash of the rest', () => {
    const TYPES = 'type A = { b: B };\ntype B = { c: C };\ntype C = { d: D[] };\ntype D = { on: string };\nexport declare function one(): A;';
    const { refs, types } = collected(TYPES);
    expect(refs).toEqual(['{b:{c:{d:object[]}}}']);
    expect(Object.keys(behindOf(types[`type:orders#${inPlaceName(refs[0]!)}`]))).toEqual(['b.c.d']);
    expect(hashesOf(TYPES.replace('on: string', 'on: number'))).not.toEqual(hashesOf(TYPES));
  });

  it('is kept by the path of the field its reading ends at', () => {
    const { types } = collected(inPlace(TAIL));
    expect(Object.keys(behindOf(types['type:orders#Order']))).toEqual(['a.b.c']);
  });

  it('is of the keys of a record that are texts of one form, and of what is under them where one reference cannot say it', () => {
    const of = (form: string) => collected(`interface Line { sku: string }\ninterface Order { by: ${form} }\nexport declare function one(): Order;`).types['type:orders#Order'];
    const [one, other] = [of('Record<`line_${string}`, Line>'), of('Record<`row_${string}`, Line>')];
    expect(one?.meta?.['known']).toEqual({ fields: { by: 'Record<string,type:orders#Line>' } });
    expect(Object.keys(behindOf(one))).toEqual(['by.*']);
    expect(behindOf(other)).not.toEqual(behindOf(one));
    // The library declares it, so what is under the keys is in no declaration of the project's.
    const two = (under: string) => behindOf(of(`{ [key: \`line_\${string}\`]: ${under}; [key: \`row_\${string}\`]: Line }`));
    expect(Object.keys(two('string'))).toEqual(['by']);
    expect(two('string')).not.toEqual(two('number'));
    expect(behindOf(of('Record<string, Line>'))).toEqual({});
  });

  it('is nothing of the fields a function takes out of what nobody gave a type', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const file = project.createSourceFile('api.ts', 'export function one({ message }) { return message; }');
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders' });
    const [parameter] = file.getFunctionOrThrow('one').getParameters();
    expect(collector.collectType(parameter!.getType(), parameter!)).toBe('object');
    collector.finalize();
    expect(builder.build().types).toEqual({});
  });

  it('is counted among no types', () => {
    const { types } = collected(nameless(TAIL));
    expect(Object.keys(types).length).toBeGreaterThan(declaredTypesIn(types).length);
    expect(declaredTypesIn(types).some((id) => id.includes('#in-place-'))).toBe(false);
  });

  it('has an entry of its own where the shape has no name, called by its text', () => {
    const { refs, types } = collected(nameless(TAIL));
    const entry = types[`type:orders#${inPlaceName(refs[0]!)}`];
    expect(entry?.kind).toBe('unknown');
    expect(Object.keys(behindOf(entry))).toEqual(['a.b.c']);
  });

  it('is nowhere where everything is read', () => {
    const { types } = collected(`${TAIL}export declare function one(): { a: { b: Line } };`);
    expect(Object.values(types).every((entry) => Object.keys(behindOf(entry)).length === 0)).toBe(true);
    expect(Object.keys(types).sort()).toEqual(['type:orders#Line', 'type:orders#State']);
  });

  it.each([
    ['a value of an enum', 'enum State { Open = "open" }\n', 'enum State { Open = "opened" }\n', false],
    ['the name of a value of an enum', 'enum State { Open = "open" }\n', 'enum State { Begun = "open" }\n', true],
    ['a field of a class it extends', 'class Base { id = 1 }\nclass State extends Base { on = true }\n', 'class Base { id = "1" }\nclass State extends Base { on = true }\n', false],
    ['a method of a class', 'class State { on = true }\n', 'class State { on = true; flip(): void { this.on = !this.on; } }\n', true],
    ['the name of a type parameter', 'type State = Box<string>;\ninterface Box<T> { of: T }\n', 'type State = Box<string>;\ninterface Box<Value> { of: Value }\n', true],
    [
      'a decorator over several lines',
      'declare const Of: (at: { min: number; kind: string }) => PropertyDecorator;\nclass State { @Of({ min: 1, kind: "a" }) on = true }\n',
      "declare const Of: (at: { min: number; kind: string }) => PropertyDecorator;\nclass State {\n  @Of({\n    min: 1, // the least\n    kind: 'a',\n  })\n  on = true;\n}\n",
      true,
    ],
    [
      'what a decorator is given',
      'declare const Of: (at: { min: number }) => PropertyDecorator;\nclass State { @Of({ min: 1 }) on = true }\n',
      'declare const Of: (at: { min: number }) => PropertyDecorator;\nclass State { @Of({ min: 2 }) on = true }\n',
      false,
    ],
    ['a comma after the last place of a tuple', 'type State = { at: [string, 1] };\n', 'type State = { at: [\n  string,\n  1,\n] };\n', true],
    ['one more place of a tuple', 'type State = { at: [string, 1] };\n', 'type State = { at: [string, 1, 1] };\n', false],
    ['a list written as a generic', 'type State = { at: string[] };\n', 'type State = { at: Array<string> };\n', true],
    ['a list that is not written to', 'type State = { at: (1 | 2)[] };\n', 'type State = { at: ReadonlyArray<2 | 1>; };\n', true],
    ['a list with `readonly` before it', 'type State = { at: string[] };\n', 'type State = { at: readonly string[] };\n', true],
    ['what a list is of', 'type State = { at: string[] };\n', 'type State = { at: Array<number> };\n', false],
    ['what a type parameter is given', 'type State = Box<string>;\ninterface Box<T> { of: T }\n', 'type State = Box<number>;\ninterface Box<T> { of: T }\n', false],
    ['a branch of a condition', 'type State = Of<string>;\ntype Of<T> = T extends string ? 1 : 2;\n', 'type State = Of<string>;\ntype Of<T> = T extends string ? 3 : 2;\n', false],
    ['what a type is the type of', 'const made = { on: true };\ntype State = typeof made;\n', 'const made = { on: 1 };\ntype State = typeof made;\n', false],
    ['a type that names itself', 'interface State { on: boolean; next?: State }\n', 'interface State { on: number; next?: State }\n', false],
  ])('of %s', (_what, before, after, isSame) => {
    const source = (state: string): string => inPlace(`interface Line { state: State }\n${state}`);
    const [was, now] = [hashesOf(source(before)), hashesOf(source(after))];
    expect(was).not.toEqual([]);
    if (isSame) expect(now).toEqual(was);
    else expect(now).not.toEqual(was);
  });

  it('reads a named type the same whichever use of it is met first', () => {
    const TYPES = 'interface A { b: B }\ninterface B { c: C }\ninterface C { d: D }\ninterface D { at: { x: { y: string } } }\n';
    const far = collected(`${TYPES}export declare function one(): A;\nexport declare function two(): D;`);
    const near = collected(`${TYPES}export declare function two(): D;\nexport declare function one(): A;`);
    expect(far.types['type:orders#D']?.fields?.[0]?.type).toBe('{x:{y:string}}');
    expect(far.types['type:orders#D']).toEqual(near.types['type:orders#D']);
  });
});
