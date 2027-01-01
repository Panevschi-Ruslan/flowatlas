import { Project, type SourceFile } from 'ts-morph';
import { beforeEach, describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { Unresolved } from '../model/graph.js';
import { TypeCollector } from './collector.js';
import { parseTypeRef } from './type-ref.js';

const SOURCE = `
export class Observable<T> { private v!: T }

export interface Money { amount: number; currency: string }
export interface Line { sku: string; qty: number; price: Money }
export interface Cart { id: string; lines: Line[]; note?: string }
export interface Node2 { name: string; children: Node2[] }
export interface Left { right: Right }
export interface Right { left: Left }
export enum Status { New = 'NEW', Paid = 'PAID' }
export type Kind = 'retail' | 'wholesale';
export type Quote = "'" | '"' | "it's" | 'a\\\\b';
export interface Base { id: string }
export interface Derived extends Base { extra: boolean }

export class Api {
  plain(): Cart { return null as never }
  awaited(): Promise<Cart> { return null as never }
  streamed(): Observable<Cart> { return null as never }
  both(): Promise<Observable<Cart[]>> { return null as never }
  nothing(): Promise<void> { return null as never }
  literalReturn(): { a: string; b?: number } { return null as never }
  symbolKeyed(): { a: string; readonly [Symbol.toStringTag]: string } { return null as never }
  takes(a: string, b: Money, c?: number): void {}
  spread(first: string, ...rest: number[]): void {}
  destructured({ amount, currency }: Money): void {}
  unioned(): Cart | null { return null as never }
  enumed(): Status { return Status.New }
  quoted(): Quote { return "'" }
  kinded(): Kind { return 'retail' }
  derived(): Derived { return null as never }
  recursive(): Node2 { return null as never }
  mutual(): Left { return null as never }
  tuple(): [string, number] { return null as never }
  mapped(): Map<string, Money> { return null as never }
  partial(): Partial<Money> { return null as never }
}
`;

describe('TypeCollector', () => {
  let file: SourceFile;
  let builder: GraphBuilder;
  let collector: TypeCollector;
  let reported: Unresolved[];

  beforeEach(() => {
    const project = new Project({ useInMemoryFileSystem: true });
    file = project.createSourceFile('api.ts', SOURCE);
    builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    reported = [];
    collector = new TypeCollector({
      builder,
      repo: 'orders',
      report: (row) => reported.push(row),
    });
  });

  const method = (name: string) => {
    const found = file.getClassOrThrow('Api').getMethodOrThrow(name);
    return found;
  };

  const returnRef = (name: string): string =>
    collector.collectSignature(method(name)).returns;

  const registry = () => {
    collector.finalize();
    return builder.build().types;
  };

  it('names a declared type by reference rather than writing it out', () => {
    expect(returnRef('plain')).toBe('type:orders#Cart');
  });

  it('sees through a promise', () => {
    expect(returnRef('awaited')).toBe('type:orders#Cart');
  });

  it('sees through a stream', () => {
    expect(returnRef('streamed')).toBe('type:orders#Cart');
  });

  it('sees through a promise of a stream, and keeps the array', () => {
    expect(returnRef('both')).toBe('type:orders#Cart[]');
  });

  it('keeps void as void', () => {
    expect(returnRef('nothing')).toBe('void');
  });

  it('writes an anonymous shape out in place', () => {
    expect(returnRef('literalReturn')).toBe('{a:string;b?:number}');
  });

  it('leaves a symbol-keyed property out of a shape, so no compiler numbering is written', () => {
    expect(returnRef('symbolKeyed')).toBe('{a:string}');
  });

  it('collects the parameters of a signature in order', () => {
    expect(collector.collectSignature(method('takes')).params).toEqual([
      'string',
      'type:orders#Money',
      'number|undefined',
    ]);
  });

  it('names each parameter, and says which are optional or a rest', () => {
    expect(collector.collectSignature(method('takes')).signature).toEqual({
      params: [
        { name: 'a', type: 'string' },
        { name: 'b', type: 'type:orders#Money' },
        { name: 'c', type: 'number|undefined', optional: true },
      ],
      returns: 'void',
    });
    expect(collector.collectSignature(method('spread')).signature.params).toEqual([
      { name: 'first', type: 'string' },
      { name: 'rest', type: 'number[]', rest: true },
    ]);
  });

  it('calls a destructured parameter by its pattern', () => {
    expect(collector.collectSignature(method('destructured')).signature.params).toEqual([
      { name: '{ amount, currency }', type: 'type:orders#Money' },
    ]);
  });

  it('keeps a union a union', () => {
    expect(returnRef('unioned')).toBe('null|type:orders#Cart');
  });

  it('records an enum with its values', () => {
    expect(returnRef('enumed')).toBe('type:orders#Status');
    const entry = registry()['type:orders#Status'];
    expect(entry?.kind).toBe('enum');
    expect(entry?.members).toEqual(['NEW', 'PAID']);
  });

  it('records an alias of literals as a union', () => {
    expect(returnRef('kinded')).toBe('type:orders#Kind');
    const entry = registry()['type:orders#Kind'];
    expect(entry?.kind).toBe('union');
    expect(entry?.members?.sort()).toEqual(["'retail'", "'wholesale'"]);
  });

  it('writes a string that holds a quote so that it is read back as it is', () => {
    returnRef('quoted');
    const read = (registry()['type:orders#Quote']?.members ?? []).map((member) => parseTypeRef(member));
    expect(read.map((each) => (each.kind === 'literal' ? each.value : each.kind)).sort()).toEqual(['"', "'", 'a\\b', "it's"]);
  });

  it('flattens what a type inherits, and remembers where it came from', () => {
    returnRef('derived');
    const entry = registry()['type:orders#Derived'];
    expect(entry?.fields?.map((f) => f.name).sort()).toEqual(['extra', 'id']);
    expect(entry?.meta?.['extends']).toEqual(['type:orders#Base']);
  });

  it('registers a type that contains itself exactly once', () => {
    returnRef('recursive');
    const types = registry();
    expect(Object.keys(types).filter((id) => id.endsWith('Node2'))).toEqual(['type:orders#Node2']);
    expect(types['type:orders#Node2']?.fields?.find((f) => f.name === 'children')?.type).toBe(
      'type:orders#Node2[]',
    );
  });

  it('registers two types that contain each other, and terminates', () => {
    returnRef('mutual');
    const types = registry();
    expect(types['type:orders#Left']).toBeDefined();
    expect(types['type:orders#Right']).toBeDefined();
  });

  it('keeps a tuple a tuple', () => {
    expect(returnRef('tuple')).toBe('[string,number]');
  });

  it('writes a built-in container as a reference with its arguments', () => {
    expect(returnRef('mapped')).toBe('Map<string,type:orders#Money>');
  });

  it('writes a utility type out from the properties it ends up with', () => {
    expect(returnRef('partial')).toBe('{amount?:number;currency?:string}');
  });

  it('registers each declared type once, whatever reached it', () => {
    returnRef('plain');
    returnRef('awaited');
    const types = registry();
    expect(Object.keys(types).filter((id) => id.endsWith('#Cart'))).toHaveLength(1);
  });

  it('gives every entry a hash once everything is known', () => {
    returnRef('plain');
    for (const entry of Object.values(registry())) {
      expect(entry.structuralHash).toMatch(/^[0-9a-f]{16}$/);
    }
  });

  it('says when it stopped writing a shape out', () => {
    const shallow = new TypeCollector({
      builder: new GraphBuilder({ repo: 'orders' }),
      repo: 'orders',
      maxDepth: 0,
      report: (row) => reported.push(row),
    });
    shallow.collectType(method('literalReturn').getReturnType(), method('literalReturn'));
    expect(reported.map((row) => row.reason)).toContain('type-depth-exceeded');
    expect(reported.find((row) => row.reason === 'type-depth-exceeded')?.level).toBe('info');
  });

  /**
   * A reader that finds an annotation it cannot read has to be able to say so.
   *
   * `@Transform(fn)` rewrites a field with a function, and a reader could record
   * that it was there and nothing else: the row P02 promises for it had nowhere
   * to go, so the field was compared as its declared type in silence (R140).
   */
  it('writes the row a field reader hands back, at the annotation it names', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const file = project.createSourceFile(
      'dto.ts',
      'export class Dto {\n  coupon!: string;\n}\nexport class Api { take(): Dto { return null as never } }',
    );
    const rows: Unresolved[] = [];
    const reading = new TypeCollector({
      builder: new GraphBuilder({ repo: 'orders' }),
      repo: 'orders',
      repoDir: '/',
      fieldMetaReaders: [
        {
          name: 'test',
          read: (property) => ({
            unread: [{ at: property, reason: 'decorator-arg-dynamic', hint: 'unread', symbol: 'Dto.coupon' }],
          }),
        },
      ],
      report: (row) => rows.push(row),
    });
    const take = file.getClassOrThrow('Api').getMethodOrThrow('take');
    reading.collectType(take.getReturnType(), take);
    expect(rows).toEqual([
      { file: 'dto.ts', line: 2, reason: 'decorator-arg-dynamic', hint: 'unread', symbol: 'Dto.coupon' },
    ]);
  });
});

describe('two declarations of one name', () => {
  it('get separate ids, so neither is described as the other', () => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('a/order.ts', 'export interface Order { id: string }');
    project.createSourceFile('b/order.ts', 'export interface Order { total: number }');
    const file = project.createSourceFile(
      'api.ts',
      `import { Order as A } from './a/order.js';
       import { Order as B } from './b/order.js';
       export class Api { first(): A { return null as never } second(): B { return null as never } }`,
    );
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'orders' });
    const api = file.getClassOrThrow('Api');

    const first = collector.collectSignature(api.getMethodOrThrow('first')).returns;
    const second = collector.collectSignature(api.getMethodOrThrow('second')).returns;

    expect(first).not.toBe(second);
    collector.finalize();
    const types = builder.build().types;
    expect(types[first]?.fields?.map((field) => field.name)).toEqual(['id']);
    expect(types[second]?.fields?.map((field) => field.name)).toEqual(['total']);
    expect(second).toContain('@');
  });
});

describe('what a handler actually writes into its answer', () => {
  const collect = (source: string, strictNullChecks: boolean) => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strictNullChecks } });
    const file = project.createSourceFile('api.ts', source);
    const builder = new GraphBuilder({ repo: 'api', generatedAt: '2026-01-01T00:00:00.000Z' });
    const collector = new TypeCollector({ builder, repo: 'api', report: () => undefined });
    return (name: string): string =>
      collector.collectSignature(file.getClassOrThrow('Api').getMethodOrThrow(name)).returns;
  };

  const SOURCE = `
export interface Stats { earned: number; redeemed: number }
export interface Order { id: string; userId: string; note: string | null }
declare const stats: Stats;
export class Api {
  spread() { return { active: true as boolean, ...stats, rate: 0.5 }; }
  flag() { return { ok: true }; }
  maybe(on: boolean) { return { id: 'x', ...(on ? { extra: 1 } : {}) }; }
  partial(body: Partial<Order>): Partial<Order> { return body; }
  order(): Order { return null as never; }
  required(): Required<Cart> { return null as never; }
  written(): { [K in keyof Cart]-?: Cart[K] } { return null as never; }
  picked(): Pick<Cart, 'note' | 'id'> { return null as never; }
}
export class Cart { id!: string; note?: string; gift?: string | null }
`;

  it.each([true, false])('reads what a mapped type makes required as required, and keeps the rest (R256, strict %s)', (strict) => {
    const read = collect(SOURCE, strict);
    expect(read('required')).toMatch(/^\{id:string;note:string;gift:(?:null\|string|string\|null)\}$/);
    expect(read('written')).toBe(read('required'));
    expect(read('picked')).toBe('{id:string;note?:string}');
  });

  it('keeps the properties written beside a spread, not only what the spread brings', () => {
    const read = collect(SOURCE, true);
    expect(read('spread')).toBe('{rate:0.5;earned:number;redeemed:number;active:boolean}');
  });

  it('keeps the literal a returned object is written with', () => {
    expect(collect(SOURCE, true)('flag')).toBe('{ok:true}');
  });

  it('reads a property only one branch of a spread brings in as optional', () => {
    expect(collect(SOURCE, true)('maybe')).toBe("{extra?:number;id:'x'}");
  });

  it('reads a mapped optional as optional without strict null checks', () => {
    expect(collect(SOURCE, false)('partial')).toBe('{id?:string;userId?:string;note?:string|null}');
  });

  it('keeps a null the declaration writes when the checker folded it away', () => {
    // Without strict null checks the checker reads `string | null` as `string`.
    expect(collect(SOURCE, false)('partial')).toContain('note?:string|null');
    expect(collect(SOURCE, true)('partial')).toContain('note?:null|string');
  });
});

describe('a generic used with nothing but type parameters', () => {
  const SOURCE = `
export interface Paginated<T> { items: T[]; total: number }
export interface Pair<A, B> { left: A; right: B }
export interface Order { id: string }
export class Api {
  wrap<T>(items: T[]): Paginated<T> { return null as never }
  rename<U>(items: U[]): Paginated<U> { return null as never }
  half<T>(): Pair<string, T> { return null as never }
  known(): Paginated<Order> { return null as never }
}
`;
  const setup = () => {
    const project = new Project({ useInMemoryFileSystem: true });
    const file = project.createSourceFile('api.ts', SOURCE);
    const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
    const rows: Unresolved[] = [];
    const collector = new TypeCollector({ builder, repo: 'orders', report: (row) => rows.push(row) });
    const returns = (name: string): string =>
      collector.collectSignature(file.getClassOrThrow('Api').getMethodOrThrow(name)).returns;
    const registry = () => {
      collector.finalize();
      return builder.build().types;
    };
    return { returns, registry, rows };
  };

  // Nothing is substituted, so there is no instantiation to register: an entry
  // for `Paginated<T>` would be the template again under the name the site's
  // parameter happens to have, and `Paginated<U>` a third copy of it (R148).
  it('names the template, whatever the parameter is called at the site', () => {
    const { returns } = setup();
    expect(returns('wrap')).toBe('type:orders#Paginated');
    expect(returns('rename')).toBe('type:orders#Paginated');
  });

  it('registers the template once and no instantiation beside it', () => {
    const { returns, registry } = setup();
    returns('wrap');
    returns('rename');
    const ids = Object.keys(registry()).filter((id) => id.includes('#Paginated'));
    expect(ids).toEqual(['type:orders#Paginated']);
  });

  it('still says the argument was not known at the site', () => {
    const { returns, rows } = setup();
    returns('wrap');
    expect(rows.map((row) => row.reason)).toContain('type-generic-uninstantiated');
  });

  it('keeps an instantiation that substitutes anything at all', () => {
    const { returns, registry } = setup();
    expect(returns('half')).toBe('type:orders#Pair<string,T>');
    expect(returns('known')).toBe('type:orders#Paginated<type:orders#Order>');
    const types = registry();
    expect(types['type:orders#Pair<string,T>']?.kind).toBe('object');
    expect(types['type:orders#Paginated']?.kind).toBe('generic');
  });
});
