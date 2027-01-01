import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Project } from 'ts-morph';
import { afterEach, describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import type { Unresolved } from '../model/graph.js';
import { TypeCollector } from './collector.js';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PACKAGE = {
  'node_modules/@shop/shared/package.json': '{"name":"@shop/shared","version":"1.0.0","types":"index.d.ts"}',
  'node_modules/@shop/shared/index.d.ts': 'export interface Base { id: string; total: number }\nexport interface Paged<T> { items: T[] }',
};

const read = (source: string, { strict = true, sharedPackages = [] as string[] } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-intersection-'));
  made.push(dir);
  const files = { ...PACKAGE, 'package.json': '{"name":"orders"}', 'src/api.ts': source };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  const project = new Project({ compilerOptions: { strict, moduleResolution: 100, module: 99 } });
  const file = project.addSourceFileAtPath(join(dir, 'src/api.ts'));
  const builder = new GraphBuilder({ repo: 'orders', generatedAt: '2026-01-01T00:00:00.000Z' });
  const rows: Unresolved[] = [];
  const collector = new TypeCollector({ builder, repo: 'orders', repoDir: dir, sharedPackages, report: (row) => rows.push(row) });
  const refs = file.getFunctions().map((fn) => collector.collectType(fn.getReturnType(), fn));
  collector.finalize();
  const { types } = builder.build();
  const fields = (id: string) => Object.fromEntries((types[id]?.fields ?? []).map(({ name, type, optional }) => [`${name}${optional ? '?' : ''}`, type]));
  return { refs, rows, types, fields };
};

const ORDER = 'type:orders#Order';

describe('a type made of two parts (R257)', () => {
  it('has the fields of both, and says which types they come from', () => {
    const { fields, types, rows } = read('interface Base { id: string }\ntype Order = Base & { note: string; count?: number };\nexport declare function one(): Order;');
    expect(fields(ORDER)).toEqual({ id: 'string', note: 'string', 'count?': 'number' });
    expect(types[ORDER]).toMatchObject({ kind: 'object', meta: { declKind: 'alias', extends: ['type:orders#Base'] } });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
    expect(types[ORDER]?.members).toBeUndefined();
    expect(rows).toEqual([]);
  });

  it('is of the shape an interface with the same fields has', () => {
    const { types } = read('interface Base { id: string }\ntype Order = Base & { note: string };\ninterface Same { id: string; note: string }\nexport declare function one(): Order;\nexport declare function two(): Same;');
    expect(types[ORDER]?.structuralHash).toBe(types['type:orders#Same']?.structuralHash);
  });

  it('has the fields of a part from a shared package', () => {
    const { fields, types, rows } = read("import type { Base } from '@shop/shared';\ntype Order = Base & { note: string };\nexport declare function one(): Order;", { sharedPackages: ['@shop/shared'] });
    expect(fields(ORDER)).toEqual({ id: 'string', total: 'number', note: 'string' });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
    expect(rows).toEqual([]);
  });

  it('keeps its own fields beside a part of a package that is not listed, and names that', () => {
    const { fields, types, rows } = read("import type { Base } from '@shop/shared';\ntype Order = Base & { note: string };\nexport declare function one(): Order;");
    expect(fields(ORDER)).toEqual({ note: 'string' });
    expect(types[ORDER]?.meta).toMatchObject({ open: true, unreadParts: ['type:@shop/shared#Base'] });
    expect(rows).toEqual([expect.objectContaining({ reason: 'type-unread', symbol: 'Base', file: 'src/api.ts', line: 2, level: 'info' })]);
  });

  it('is another shape with another such part', () => {
    const hashOf = (part: string) => read(`import type { Base, Paged } from '@shop/shared';\ntype Order = ${part} & { note: string };\nexport declare function one(): Order;`).types[ORDER]?.structuralHash;
    expect(hashOf('Base')).toBe(hashOf('Base'));
    expect(hashOf('Base')).not.toBe(hashOf('Paged<string>'));
  });

  it('keeps what is known beside a type parameter, with it and with an argument', () => {
    const { fields, types, rows, refs } = read(
      'interface Base { id: string }\ntype With<T> = T & { note: string };\nexport declare function one<U>(): With<U>;\nexport declare function two(): With<Base>;',
    );
    expect(refs).toEqual(['type:orders#With', 'type:orders#With<type:orders#Base>']);
    expect(fields('type:orders#With')).toEqual({ note: 'string' });
    expect(types['type:orders#With']).toMatchObject({ kind: 'generic', typeParams: ['T'], meta: { open: true } });
    expect(rows).toContainEqual(expect.objectContaining({ reason: 'type-unread', symbol: 'T' }));
    expect(fields('type:orders#With<type:orders#Base>')).toEqual({ id: 'string', note: 'string' });
    expect(types['type:orders#With<type:orders#Base>']?.meta?.['open']).toBeUndefined();
  });

  it('is a choice of the wholes where a part is a choice', () => {
    const { types } = read('interface Paid { at: string }\ninterface Open { due: string }\ntype Order = (Paid | Open) & { note: string };\nexport declare function one(): Order;');
    expect(types[ORDER]).toMatchObject({ kind: 'union', members: ['type:orders#Paid&{note:string}', 'type:orders#Open&{note:string}'] });
  });

  it.each([true, false])('has a field both parts have as both allow it, strict or not (%s)', (strict) => {
    const { fields } = read(
      "type Order = { state: string; count?: number; both?: string; gone: string | null; kept: string | null } & { state: 'new'; count: number; both?: string; gone: string; kept: string | null };\nexport declare function one(): Order;",
      { strict },
    );
    expect(fields(ORDER)).toEqual({ state: "'new'", count: 'number', 'both?': 'string', gone: 'string', kept: strict ? 'null|string' : 'string|null' });
  });

  it('claims nothing of a field no value fits', () => {
    expect(read('type Order = { id: string } & { id: number };\nexport declare function one(): Order;').fields(ORDER)).toEqual({ id: 'never' });
  });

  it('is named in a list and in a field', () => {
    const { refs, fields } = read(
      'interface Base { id: string }\ntype Order = Base & { note: string };\ninterface Page { items: Order[] }\nexport declare function one(): Order[];\nexport declare function two(): Page;',
    );
    expect(refs[0]).toBe(`${ORDER}[]`);
    expect(fields('type:orders#Page')).toEqual({ items: `${ORDER}[]` });
    expect(fields(ORDER)).toEqual({ id: 'string', note: 'string' });
  });

  it('has the later type of a field it leaves out and writes again', () => {
    const { fields, rows } = read("interface Base { id: string; x: string }\ntype Order = Omit<Base, 'x'> & { x: number };\nexport declare function one(): Order;");
    expect(fields(ORDER)).toEqual({ id: 'string', x: 'number' });
    expect(rows).toEqual([]);
  });

  it('is what is sent of it where a part is no object', () => {
    const { types, fields } = read(
      "type Order = string & { readonly __brand: 'Order' };\ntype Lines = string[] & { extra: number };\ntype State = ('new' | 'paid') & { readonly __brand: 'State' };\ninterface All { id: Order; lines: Lines; state: State; plain: number & { readonly __brand: 'Count' } }\nexport declare function one(): All;",
    );
    expect(types[ORDER]).toMatchObject({ kind: 'union', members: ['string'] });
    expect(types['type:orders#Lines']).toMatchObject({ kind: 'union', members: ['string[]'] });
    expect(types['type:orders#State']).toMatchObject({ kind: 'union', members: ["'new'", "'paid'"] });
    expect(fields('type:orders#All')['plain']).toBe('number');
  });

  it.each([
    ['a field called so', "{ readonly __brand: 'Order' }"],
    ['one that is a symbol', '{ readonly __brand: unique symbol }'],
    ['one under a key that is a symbol', "{ readonly [KEY]: 'Order' }"],
    ['one put on by a generic', "Marked<'Order'>"],
    ['one by an interface', 'Named'],
  ])('leaves out a brand, which is not sent: %s', (_name, brand) => {
    const { fields, types, rows, refs } = read(
      `declare const KEY: unique symbol;\ntype Marked<B> = { readonly _nominal: B };\ninterface Named { readonly __opaque: true }\ntype Order = { id: string } & ${brand};\nexport declare function one(): Order;\nexport declare function two(): { id: string } & ${brand};`,
    );
    expect(fields(ORDER)).toEqual({ id: 'string' });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
    expect(refs[1]).toBe('{id:string}');
    expect(rows).toEqual([]);
  });

  it.each([
    ['not readonly', "{ __brand: 'Order' }"],
    ['of no fixed value', '{ readonly __brand: { Order: true } }'],
    ['called as a kind of data may be', "{ readonly _tag: 'Order' }"],
    ['called so with no underscore', "{ readonly brand: 'Order' }"],
  ])('claims nothing of what may be a brand and may be data: %s', (_name, brand) => {
    const { fields, types, rows, refs } = read(`type Order = { id: string } & ${brand};\nexport declare function one(): Order;\nexport declare function two(): { id: string } & ${brand};`);
    expect(fields(ORDER)).toEqual({ id: 'string' });
    expect(types[ORDER]?.meta).toMatchObject({ open: true, unreadParts: [expect.stringContaining(':')] });
    expect(refs[1]).toBe('{id:string}&object');
    expect(rows).toEqual([expect.objectContaining({ reason: 'type-unread', level: 'info', hint: expect.stringContaining('It may be a brand') })]);
  });

  it.each([
    ['an id', '{ _id: string }', { _id: 'string' }],
    ['a kind by a common name', "{ readonly kind: 'Order' }", { kind: "'Order'" }],
    ['the name a GraphQL server sends', "{ readonly __typename: 'Order' }", { __typename: "'Order'" }],
    ['text called brand', '{ brand: string }', { brand: 'string' }],
    ['a kind beside data', "{ readonly _tag: 'Order'; note: string }", { _tag: "'Order'", note: 'string' }],
    ['a name a brand has, of an object that is written with it', 'typeof WRITTEN', { __brand: 'string', note: 'string' }],
  ])('keeps what is data: %s', (_name, part, expected) => {
    const { fields, types } = read(`const WRITTEN = { __brand: 'Order', note: '' };\ntype Order = { id: string } & ${part};\nexport declare function one(): Order;`);
    expect(fields(ORDER)).toEqual({ id: 'string', ...expected });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
  });

  it.each([
    ['in a part', "type Order = { id: string } & { readonly __brand: 'Order'; note: string };"],
    ['in an interface', "interface Order { readonly __brand: 'Order'; id: string; note: string }"],
    ['in what an interface extends', "interface Marked { readonly __brand: 'Order' }\ninterface Order extends Marked { id: string; note: string }"],
    ['in a class that gives it no value', "class Order { declare readonly __brand: 'Order'; id!: string; note!: string }"],
    ['that is not readonly', "interface Order { __brand: 'Order'; id: string; note: string }"],
    ['that is optional already', "interface Order { readonly __brand?: 'Order'; id: string; note: string }"],
  ])('says of a brand beside data that it may not be sent: %s', (_name, source) => {
    const { fields, types, rows } = read(`${source}\nexport declare function one(): Order;`);
    expect(fields(ORDER)).toEqual({ '__brand?': "'Order'", id: 'string', note: 'string' });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
    expect(rows).toEqual([]);
  });

  it.each([
    ['of a symbol', 'interface Order { readonly __brand: unique symbol; id: string }', 'symbol'],
    ['that is optional already', "interface Order { readonly __brand?: 'Order'; id: string }", "'Order'"],
    ['of one value by what a generic was given', "interface Of<B> { readonly __brand: B; id: string }\ntype Order = Of<'Order'>;", "'Order'"],
    ['of `true`', 'interface Order { __opaque: true; id: string }', 'true'],
  ])('says so of one %s', (_name, source, type) => {
    const { types } = read(`${source}\nexport declare function one(): Order;`);
    const field = Object.values(types).flatMap(({ kind, fields = [] }) => (kind === 'object' ? fields : [])).find(({ name }) => name.startsWith('__'));
    expect(field).toMatchObject({ type, optional: true, meta: { optionalBy: 'brand' } });
  });

  it.each([
    ['an object', '{ _opaque: { salt: string }; id: string }', '_opaque', '{salt:string}'],
    ['a text', '{ _brand: string; id: string }', '_brand', 'string'],
    ['a number', '{ __phantom: number; id: string }', '__phantom', 'number'],
    ['a yes or a no', '{ _brand: boolean; id: string }', '_brand', 'boolean'],
    ['one of two values', "{ _brand: 'acme' | 'other'; id: string }", '_brand', "'acme'|'other'"],
    ['a value or nothing', "{ _brand: 'acme' | null; id: string }", '_brand', "'acme'|null"],
  ])('has %s that is called as a brand is as a field like any other', (_name, body, name, type) => {
    for (const source of [`interface Order ${body}`, `class Order ${body.replaceAll(': ', '!: ').replace('salt!:', 'salt:')}`]) {
      const { types } = read(`${source}\nexport declare function one(): Order;`);
      const field = types[ORDER]?.fields?.find((each) => each.name === name);
      expect(field).toMatchObject({ optional: false });
      expect(field?.type.split('|').sort()).toEqual(type.split('|').sort());
    }
    expect(read(`export declare function one(): ${body};`).refs[0]).not.toContain(`${name}?`);
  });

  it('has a text a generic was given as a field like any other', () => {
    const { types } = read('interface Of<B> { _brand: B; id: string }\nexport declare function one(): Of<string>;');
    expect(types['type:orders#Of<string>']?.fields?.find(({ name }) => name === '_brand')).toMatchObject({ type: 'string', optional: false });
  });

  it('has a text that may be left out as one, and no brand', () => {
    const { types } = read('interface Order { _brand?: string; id: string }\nexport declare function one(): Order;');
    expect(types[ORDER]?.fields?.find(({ name }) => name === '_brand')?.meta).toEqual({ optionalBy: 'question' });
  });

  it('says so of one written in place too, and not where a class gives it a value', () => {
    const { refs, fields } = read(
      "class Line { readonly __brand = 'Line'; sku!: string }\nexport declare function one(): { id: string } & { readonly __brand: 'Order'; note: string };\nexport declare function two(): Line;",
    );
    expect(refs[0]).toBe("{id:string}&{__brand?:'Order';note:string}");
    expect(read('export declare function one(): { readonly __brand: unique symbol; id: string };').refs[0]).toBe('{__brand?:symbol;id:string}');
    expect(fields('type:orders#Line')).toEqual({ __brand: "'Line'", sku: 'string' });
  });

  it.each([
    ['under a name', 'type Order = { a: string; name: string } & (() => void);'],
    ['under a name, with one that is made', 'type Order = { a: string; name: string } & (new () => Date);'],
    ['in an interface that can be called', 'interface Order { (): void; a: string; name: string }'],
  ])('has nothing of what every function has: %s', (_name, source) => {
    const { fields, types } = read(`${source}\nexport declare function one(): Order;`);
    expect(fields(ORDER)).toEqual({ a: 'string', name: 'string' });
    expect(types[ORDER]?.meta?.['open']).toBeUndefined();
  });

  it.each([
    ['beside an object', '{ a: string } & (() => void)', '{a:string}'],
    ['with fields of its own', '{ (): void; a: string }', '{a:string}'],
    ['alone', '() => void', 'Function'],
    ['that makes something', 'new (id: string) => Date', 'Function'],
    ['two of them', '(() => void) & ((id: string) => string)', 'Function'],
    ['in a field', '{ id: string; run: () => void; done?: (() => void) | null }', '{id:string;run:Function;done?:Function|null}'],
    ['in a list', '(() => void)[]', 'Function[]'],
  ])('is a function and no list of its fields where it is written in place: %s', (_name, written, expected) => {
    expect(read(`export declare function one(): ${written};`).refs).toEqual([expected]);
  });

  it('is a function in a field of a named type, under a name or not', () => {
    const { fields } = read('type Handler = (id: string) => void;\ninterface Order { id: string; run: Handler; stop: () => void; any: Function }\nexport declare function one(): Order;');
    expect(fields(ORDER)).toEqual({ id: 'string', run: 'Function', stop: 'Function', any: 'Function' });
  });

  it('may hold itself', () => {
    const { fields } = read('interface Base { id: string }\ntype Order = Base & { parts: Order[] };\nexport declare function one(): Order;');
    expect(fields(ORDER)).toEqual({ id: 'string', parts: `${ORDER}[]` });
  });
});
