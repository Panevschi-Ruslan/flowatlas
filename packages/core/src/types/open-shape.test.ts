import { Node, Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { GraphBuilder } from '../builder.js';
import { writtenKeysOf } from '../origin.js';
import { TypeCollector } from './collector.js';

const DECLARED = `
interface Known { name: string; count: number }
interface Extra { note?: string }
interface Bag { [key: string]: unknown }
interface Both { [key: string]: unknown; name: string }
interface Nothing {}
interface Held<T extends Known> { data: T }
class Box<T extends { length: number }> { held!: T }
interface Framed<T = string> { name: T; count: number }
class Crate<T> { name!: T }
interface Tree<T> { value: T; children: Tree<T>[] }
interface Deep<T> { value: T; next?: Deep<T[]> }
interface Shadow<Error> { error: Error }
type Maybe<T> = T | null;
declare const isOn: boolean;
`;

/** What `sent(...)` is handed, in a function that takes `parameters`. */
const read = (body: string, parameters = '', generics = '') => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true, target: 99 } });
  const source = `${DECLARED}\ndeclare function sent(value: unknown): void;\nexport function call${generics}(${parameters}) { ${body.includes('sent(') ? body : `sent(${body});`} }\n`;
  const file = project.createSourceFile('repo/src/send.ts', source);
  const builder = new GraphBuilder({ repo: 'web' });
  const collector = new TypeCollector({ builder, repo: 'web' });
  const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'sent');
  const value = call?.getArguments()[0];
  if (value === undefined || !Node.isExpression(value)) throw new Error('nothing is sent');
  const ref = collector.collectType(value.getType(), value);
  collector.finalize();
  return { ref, keys: writtenKeysOf([value]), types: builder.build().types };
};

describe('what is spread from a shape nobody knows', () => {
  it.each<[string, string, string, string?]>([
    ['object', '{ ...payload, name: "a" }', 'payload: object'],
    ['unknown, cast', '{ ...(payload as {}), name: "a" }', 'payload: unknown'],
    ['a record', '{ ...payload, name: "a" }', 'payload: Record<string, unknown>'],
    ['a record of text', '{ ...payload, name: "a" }', 'payload: Record<string, string>'],
    ['an index signature', '{ ...payload, name: "a" }', 'payload: Bag'],
    ['a union with one of these', '{ ...payload, name: "a" }', 'payload: { name: string } | object'],
    ['one that may not be there', '{ ...payload, name: "a" }', 'payload?: object'],
    ['a condition', '{ ...(isOn && payload), name: "a" }', 'payload: object'],
    ['a rest element of a parameter', '{ ...rest, name: "a" }', '{ id, ...rest }: { id: string; [key: string]: unknown }'],
    ['a rest element of a name', 'const { id, ...rest } = payload; sent({ ...rest, name: "a" })', 'payload: { id: string } & Record<string, unknown>'],
    ['an object made before', 'const part = { ...payload }; sent({ ...part, name: "a" })', 'payload: object'],
  ])('%s leaves the shape open', (_form, value, parameters) => {
    const { ref, keys } = read(value, parameters);
    expect(ref).toBe('{name:string}&object');
    expect(keys).toBeUndefined();
  });

  it.each<[string, string, string, string, string?]>([
    ['a type parameter', '{ ...payload, name: "a" }', 'payload: T', 'unknown&T&{name:string}&object', '<T extends object>'],
    ['Object.assign', 'Object.assign({}, payload, { name: "a" })', 'payload: object', 'object&{name:string}'],
    ['nothing beside it', '{ ...payload }', 'payload: object', 'object'],
    ['inside another object', '{ item: { ...payload, name: "a" } }', 'payload: object', '{item:{name:string}&object}'],
    ['in a list', '[{ ...payload, name: "a" }]', 'payload: object', '({name:string}&object)[]'],
  ])('%s is written as it is', (_form, value, parameters, ref, generics) => {
    expect(read(value, parameters, generics).ref).toBe(ref);
  });

  it('asks for a rest element what it is the rest of', () => {
    expect(read('const { id, ...rest } = payload; sent({ ...rest })', 'payload: { id: string; name: string } & object').ref).toBe('{name:string}&object');
  });

  it('does not know all keys that are written beside any', () => {
    expect(read('{ ...payload, name: "a" }', 'payload: any')).toMatchObject({ ref: 'any', keys: undefined });
  });

  it('says of a named type that it may have more', () => {
    const { ref, types } = read('payload', 'payload: Both');
    expect(ref).toBe('type:web#Both');
    expect(types['type:web#Both']?.meta).toMatchObject({ open: true });
  });

  it.each<[string, string, string]>([
    ['before it', '{ name: 1, ...payload }', '{name:unknown}&object'],
    ['after it', '{ ...payload, name: 1 }', '{name:number}&object'],
    ['before and after', '{ name: 1, ...payload, name: "a" }', '{name:string}&object'],
    ['in an object that is spread', '{ ...{ name: 1, ...payload }, count: 1 }', '{count:number;name:unknown}&object'],
  ])('knows what a field written %s holds only where nothing replaces it', (_form, value, ref) => {
    expect(read(value, 'payload: object').ref).toBe(ref);
  });
});

describe('Object.assign, which says the same as a spread', () => {
  const OPEN = 'payload: object';
  it.each<[string, string, string, string, string?]>([
    ['a field before what is not known', 'Object.assign({ name: 1 }, payload)', OPEN, '{name:unknown}&object'],
    ['a field after it', 'Object.assign({}, payload, { name: 1 })', OPEN, 'object&{name:number}'],
    ['a field before and after', 'Object.assign({ name: 1 }, payload, { name: "a" })', OPEN, '{name:string}&object'],
    ['a named type before it', 'Object.assign(known, payload)', `known: Extra, ${OPEN}`, '{note?:unknown}&object'],
    ['a name', 'const body = Object.assign({ name: 1 }, payload); sent(body)', OPEN, '{name:unknown}&object'],
    ['a function', 'const made = () => Object.assign({ name: 1 }, payload); sent(made())', OPEN, '{name:unknown}&object'],
    ['inside another object', '{ item: Object.assign({ name: 1 }, payload) }', OPEN, '{item:{name:unknown}&object}'],
    ['spread again', '{ ...Object.assign({ name: 1 }, payload), count: 1 }', OPEN, '{count:number;name:unknown}&object'],
    ['a known field replaced', 'Object.assign({ name: 1 }, payload)', 'payload: { name: string }', '{name:string}'],
    ['a known field perhaps replaced', 'Object.assign({ note: 1 }, payload)', 'payload: { note?: string }', '{note:number|string}'],
    ['a spread before a type parameter', '{ ...known, ...payload }', 'known: Extra, payload: T', '{note?:unknown}&object', '<T extends object>'],
    ['a field before a type parameter', '{ name: 1, ...payload }', 'payload: T', '{name:unknown}&object', '<T extends object>'],
  ])('%s', (_form, value, parameters, ref, generics) => {
    expect(read(value, parameters, generics).ref).toBe(ref);
  });

  it('leaves alone an intersection that was declared', () => {
    expect(read('payload', 'payload: { name: string } & object').ref).toBe('{name:string}&object');
  });
});

describe('a type parameter, of which nobody has said what it is', () => {
  it.each<[string, string, string, string, string]>([
    ['alone', '<T>', 'payload: T', 'payload', 'unknown&T'],
    ['with the name of a type of the platform', '<Error>', 'payload: Error', '{ item: payload }', '{item:unknown&Error}'],
    ['spread', '<T>', 'payload: T', '{ ...payload }', 'unknown&T'],
    ['that may not be there', '<T>', 'payload: T | null', 'payload', 'null|unknown&T'],
    ['in a list by itself', '<T>', 'payload: T[]', 'payload', '(unknown&T)[]'],
    ['in a set', '<T>', 'payload: Set<T>', 'payload', 'Set<unknown&T>'],
    ['with a constraint that names no field', '<T extends object>', 'payload: T', 'payload', 'unknown&T'],
    ['with a record for a constraint', '<T extends Record<string, unknown>>', 'payload: T', 'payload', 'unknown&T'],
    ['with a text for a constraint', '<T extends string>', 'payload: T', 'payload', 'string&unknown'],
    ['with a number for a constraint', '<T extends number>', 'payload: T', '{ name: payload }', '{name:number&unknown}'],
    ['with some texts for a constraint', "<T extends 'a' | 'b'>", 'payload: T', 'payload', 'string&unknown'],
    ['with texts and numbers for a constraint', '<T extends string | number>', 'payload: T', 'payload', 'unknown&T'],
    ['with a choice for a constraint', '<T extends Known | null>', 'payload: T', 'payload', 'unknown&T'],
    ['with a constraint that names fields', '<T extends Known>', 'payload: T', 'payload', 'type:web#Known&object'],
    ['with one of its own fields', '<T extends { name: string }>', 'payload: T', '{ ...payload }', '{name:string}&object'],
    ['with a constraint that names itself', '<T extends { next: T }>', 'payload: T', 'payload', '{next:unknown&T}&object'],
    ['of another', '<T extends Known, U extends T>', 'payload: U', 'payload', 'type:web#Known&object'],
    ['in a field', '<T extends Known>', 'payload: T', '{ data: payload }', '{data:type:web#Known&object}'],
    ['in a list', '<T extends Known>', 'payload: T[]', 'payload', '(type:web#Known&object)[]'],
    ['before a field', '<T extends { name: string }>', 'payload: T', '{ name: 1, ...payload }', '{name:string}&object'],
    ['with every field optional', '<T>', 'payload: Partial<T>', 'payload', 'object'],
    ['with the fields of its constraint optional', '<T extends { name: string }>', 'payload: Partial<T>', 'payload', '{name?:string}&object'],
    ['with fields picked by name', '<T extends { name: string }>', "payload: Pick<T, 'name'>", 'payload', '{name:string}'],
    ['by one of its fields', '<T extends { name: string }>', "payload: T['name']", 'payload', 'string'],
    ['by one of its fields that is an object', '<T extends { item: Known }>', "payload: T['item']", 'payload', 'type:web#Known&object'],
    ['by one of its fields that is a list of objects', '<T extends { items: Known[] }>', "payload: T['items']", 'payload', 'unknown'],
    ['with a named constraint that is empty', '<T extends Nothing>', 'payload: T', 'payload', 'unknown&T'],
    ['with a constraint that is empty', '<T extends {}>', 'payload: T', 'payload', 'unknown&T'],
    ['by a field nothing is known of', '<T, K extends keyof T>', 'payload: T[K]', 'payload', 'unknown'],
    ['by its keys', '<T>', 'payload: keyof T', 'payload', 'unknown'],
    ['in a condition', '<T>', 'payload: T extends string ? { a: string } : { b: string }', 'payload', 'unknown'],
    ['in a text', '<T extends string>', 'payload: `x-${T}`', 'payload', 'string'],
  ])('%s', (_form, generics, parameters, value, ref) => {
    expect(read(value, parameters, generics).ref).toBe(ref);
  });

  it('is its name in the template of a type, and in the brackets of one', () => {
    const { ref, types } = read('payload', 'payload: Held<T>', '<T extends Known>');
    expect(ref).toBe('type:web#Held');
    expect(types['type:web#Held']?.fields?.map(({ type }) => type)).toEqual(['T']);
  });

  it('is its name in the fields of a class', () => {
    const { ref, types } = read('payload', 'payload: Box<string>');
    expect(ref).toBe('type:web#Box<string>');
    expect(types['type:web#Box']?.fields?.find(({ name }) => name === 'held')?.type).toBe('T');
  });

  it('is what is known of it in what a class does, and by its name alone in what a signature says to a reader', () => {
    const file = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: true, target: 99 } }).createSourceFile(
      'repo/src/send.ts',
      'interface Pair<A, B> { a: A; b: B }\nexport class Sender<T, N extends { name: string }> { send(payload: T, named: N, pair: Pair<string, T>): T[] { return [payload]; } }',
    );
    const builder = new GraphBuilder({ repo: 'web' });
    const rows: string[] = [];
    const collector = new TypeCollector({ builder, repo: 'web', report: ({ reason }) => rows.push(reason) });
    const { params, returns, signature } = collector.collectSignature(file.getClassOrThrow('Sender').getMethodOrThrow('send'));
    collector.finalize();
    expect([...params, returns]).toEqual(['unknown&T', '{name:string}&object', 'type:web#Pair<string,T>', '(unknown&T)[]']);
    expect([...signature.params.map(({ type }) => type), signature.returns]).toEqual(['T', 'N', 'type:web#Pair<string,T>', 'T[]']);
    expect(builder.build().types['type:web#Pair<string,T>']?.fields?.map(({ type }) => type)).toEqual(['string', 'unknown&T']);
    // Three parameters, the answer, and what is in the entry of the pair: each said once, though the signature is read twice.
    expect(rows).toHaveLength(7);
  });
});

describe('a generic whose argument is written', () => {
  const fieldsIn = (parameters: string) => {
    const { ref, types } = read('payload', parameters);
    return [ref, ...(types[ref]?.fields ?? []).map(({ name, type }) => `${name}: ${type}`), ...(types[ref]?.members ?? [])];
  };

  it.each<[string, string, string[]]>([
    ['an interface', 'payload: Framed<number>', ['type:web#Framed<number>', 'name: number', 'count: number']],
    ['a default', 'payload: Framed', ['type:web#Framed<string>', 'name: string', 'count: number']],
    ['a class', 'payload: Crate<number>', ['type:web#Crate<number>', 'name: number']],
    ['one inside itself', 'payload: Framed<Framed<number>>', ['type:web#Framed<type:web#Framed<number>>', 'name: type:web#Framed<number>', 'count: number']],
    ['one that holds itself', 'payload: Tree<number>', ['type:web#Tree<number>', 'value: number', 'children: type:web#Tree<number>[]']],
    ['a parameter with the name of a type of the platform', 'payload: Shadow<number>', ['type:web#Shadow<number>', 'error: number']],
    ['a choice', 'payload: Maybe<Known>', ['type:web#Maybe<type:web#Known>', 'null', 'type:web#Known']],
  ])('is written with it: %s', (_form, parameters, fields) => {
    expect(fieldsIn(parameters)).toEqual(fields);
  });

  it('ends where each holds another of itself', () => {
    const { ref, types } = read('payload', 'payload: Deep<number>');
    expect(types[ref]?.fields?.map(({ type }) => type)).toEqual(['number', 'type:web#Deep<number[]>']);
  });
});

describe('what is spread from a shape that is known', () => {
  it.each<[string, string, string, string]>([
    ['every field', '{ ...payload }', 'payload: Known', '{name:string;count:number}'],
    ['a field that may be left out', '{ ...payload, name: "a" }', 'payload: Extra', '{name:string;note?:string}'],
    ['a condition', '{ name: "a", ...(isOn ? { note: "b" } : {}) }', '', '{note?:string;name:string}'],
    ['a condition by and', '{ name: "a", ...(isOn && { note: "b" }) }', '', '{note?:string;name:string}'],
    ['a rest element', '{ ...rest }', '{ count, ...rest }: Known', '{name:string}'],
    ['Object.assign', 'Object.assign({}, payload, { note: "a" })', 'payload: { name: string }', '{name:string}&{note:string}'],
    ['an object made before', 'const part = { name: "a" }; sent({ ...part })', '', '{name:string}'],
    ['a written field replaced', '{ name: 1, ...payload }', 'payload: Known', '{name:string;count:number}'],
  ])('%s leaves it closed', (_form, value, parameters, ref) => {
    expect(read(value, parameters).ref).toBe(ref);
  });

  it('says nothing of a type that names its fields', () => {
    expect(read('payload', 'payload: Known').types['type:web#Known']?.meta?.['open']).toBeUndefined();
  });
});
