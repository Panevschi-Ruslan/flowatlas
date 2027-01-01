import { describe, expect, it } from 'vitest';
import { parseTypeRef, structuralHash, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { checkContracts } from './check.js';
import { compareTypes, diffRefs, type CompareOptions } from './compare.js';
import { severityOf } from './severity.js';
import { edge, field, graphOf, node, object, registryOf, values } from './test-graph.js';

const WIRE = { wireShape: true };
const NUMBER = { converts: { number: ['boolean', 'string'] } };

const said = (sender: TypeEntry, receiver: TypeEntry, registry: TypeRegistry = {}): string[] =>
  compareTypes(sender, receiver, registry).map(({ kind, path, rule, optionalOn }) => `${severityOf(kind, rule ?? null, undefined, optionalOn)} ${kind} ${path}${rule === null ? '' : ` by ${rule}`}`);

const refs = (sent: string, wanted: string, registry: TypeRegistry = {}, options: CompareOptions = {}): string[] =>
  diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => registry[id], options).diffs.map(({ kind, path, rule }) => `${kind} ${path}${rule === null ? '' : ` by ${rule}`}`);

describe('a field the receiver takes by another name', () => {
  const wanted = object('Item', [field('unitPrice', 'number', false, { acceptedNames: ['unit_price', 'price'], sourceName: 'unit_price' })], {}, WIRE);

  it.each(['unitPrice', 'unit_price', 'price'])('%s is enough', (name) => {
    expect(said(object('Sent', [field(name, 'number')]), wanted)).toEqual([]);
  });

  it('says which rule took it', () => {
    const { rulesApplied } = diffRefs(parseTypeRef('{price:number}'), parseTypeRef('type:a#Item'), () => wanted);
    expect(rulesApplied).toContain('accepted-name:unitPrice');
  });

  it('is still compared by its type, and named as the source has it', () => {
    const [found] = compareTypes(object('Sent', [field('price', '{a:string}')]), wanted, {});
    expect(found?.message).toContain('it is `unit_price` in the source of the receiver');
  });

  it('is missing where none of them is sent', () => {
    expect(said(object('Sent', [field('cost', 'number')]), wanted)).toEqual(['info extra_field cost', 'error missing_required unitPrice']);
  });

  it('is not taken by a name nobody said', () => {
    const plain = object('Item', [field('unitPrice', 'number', false, { sourceName: 'unit_price' })], {}, WIRE);
    expect(said(object('Sent', [field('unit_price', 'number')]), plain)).toEqual(['error missing_required unitPrice', 'info extra_field unit_price']);
  });
});

describe('a value the receiver would make into its own', () => {
  const want = (type: string, meta?: Record<string, unknown>): TypeEntry => object('Item', [field('qty', type, false, meta)], {}, WIRE);

  it('is a warning', () => {
    expect(said(object('Sent', [field('qty', 'string')]), want('number', NUMBER))).toEqual(['warning type_mismatch qty by converted']);
    expect(compareTypes(object('Sent', [field('qty', 'string')]), want('number', NUMBER), {})[0]?.message).toContain('the receiver converts what it is sent where it can');
  });

  it('is an error where the receiver does not say so', () => {
    expect(said(object('Sent', [field('qty', 'string')]), want('number'))).toEqual(['error type_mismatch qty']);
  });

  it.each<[string, string]>([
    ['an object', '{a:string}'],
    ['a list', 'string[]'],
    ['a null beside it', 'string|null'],
  ])('is an error for %s', (_form, type) => {
    expect(said(object('Sent', [field('qty', type)]), want('number', NUMBER))).toEqual([expect.stringContaining('error type_mismatch qty')]);
  });

  it('is a warning inside a list and a record', () => {
    expect(said(object('Sent', [field('qty', 'string[]')]), want('number[]', NUMBER))).toEqual(['warning type_mismatch qty[] by converted']);
    expect(said(object('Sent', [field('qty', 'Record<string,string>')]), want('Record<string,number>', NUMBER))).toEqual(['warning type_mismatch qty.* by converted']);
  });

  it('is an error for a field of a named type inside, which says for itself', () => {
    const registry = registryOf({ 'type:a#Line': object('Line', [field('n', 'number')], {}, WIRE) });
    expect(said(object('Sent', [field('qty', '{n:string}|number')], registry), want('type:a#Line|number', NUMBER), registry)).toHaveLength(1);
    expect(refs('{line:{n:string}}', '{line:type:a#Line}', registry, { isWire: true, converts: new Map([['number', ['string']]]) })).toEqual(['type_mismatch line.n']);
  });

  it('is a warning for a named set of numbers', () => {
    const registry = registryOf({ 'type:a#Size': values('Size', 'enum', ['1', '2']) });
    expect(said(object('Sent', [field('qty', 'string')]), want('type:a#Size', NUMBER), registry)).toEqual(['warning type_mismatch qty by converted']);
  });
});

describe('what was not read', () => {
  it('leaves nothing missing from an open sender', () => {
    const open = object('Sent', [field('a', 'string')], {}, { ...WIRE, open: true });
    expect(said(open, object('Item', [field('a', 'string'), field('b', 'string')]))).toEqual([]);
  });

  it('leaves nothing too many for an open receiver, and what it needs is needed', () => {
    const open = object('Item', [field('a', 'string')], {}, { ...WIRE, open: true });
    expect(said(object('Sent', [field('a', 'string'), field('b', 'string')]), open)).toEqual([]);
    expect(said(object('Sent', [field('b', 'string')]), open)).toEqual(['error missing_required a']);
  });

  it('leaves a field that may or may not be needed without a finding', () => {
    const wanted = object('Item', [field('a', 'string|null', true, { presence: 'unread' })], {}, WIRE);
    expect(said(object('Sent', []), wanted)).toEqual([]);
    expect(said(object('Sent', [field('a', 'string')]), wanted)).toEqual([]);
    expect(said(object('Sent', [field('a', 'number')]), wanted)).toEqual(['error type_mismatch a']);
    expect(said(object('Sent', [field('a', 'string', true, { presence: 'unread' })], {}, WIRE), object('Item', [field('a', 'string')]))).toEqual([]);
  });
});

describe('a receiver that refuses what it does not declare', () => {
  const wanted = object('Item', [field('a', 'string')], {}, { ...WIRE, refusesUndeclared: true });

  it('is an error for one that is sent, and a warning for one that may be', () => {
    expect(said(object('Sent', [field('a', 'string'), field('b', 'string')]), wanted)).toEqual(['error extra_field b by undeclared-refused']);
    expect(said(object('Sent', [field('a', 'string'), field('b', 'string', true)]), wanted)).toEqual(['warning extra_field b by undeclared-may-be-refused']);
  });
});

describe('names that differ by their case alone', () => {
  const wanted = object('Item', [field('unit_price', 'number'), field('line_total', 'number'), field('sku', 'string')], {}, WIRE);
  const sent = object('Sent', [field('unitPrice', 'number'), field('lineTotal', 'number'), field('sku', 'string')]);

  it('are one finding that names them', () => {
    const [found, ...more] = compareTypes(sent, wanted, {});
    expect(more).toEqual([]);
    expect(found).toMatchObject({ kind: 'missing_required', path: '', rule: 'names-differ-by-case' });
    expect(found?.message).toBe('the sender writes 2 names of the whole shape in another case than the receiver takes them: `unitPrice` for `unit_price`, `lineTotal` for `line_total`');
  });

  it('are one finding for shapes inside each other', () => {
    expect(refs('{firstOne:string;secondOne:string;lines:{unitPrice:number;lineTotal:number}[]}', '{first_one:string;second_one:string;lines:{unit_price:number;line_total:number}[]}', {}, { isWire: true })).toEqual(['missing_required  by names-differ-by-case']);
  });

  const STRICT = { ...WIRE, refusesUndeclared: true };
  const wantedAs = (optional: boolean, meta: Record<string, unknown>): TypeEntry => object('Item', [field('unit_price', 'number', optional), field('line_total', 'number', optional)], {}, meta);
  const sentAs = (optional: boolean): TypeEntry => object('Sent', [field('unitPrice', 'number', optional), field('lineTotal', 'number', optional)]);
  it.each<[string, boolean, Record<string, unknown>, boolean, string]>([
    ['none is needed and they are ignored', true, WIRE, false, 'warning extra_field  by names-differ-by-case'],
    ['one is needed', false, WIRE, false, 'error missing_required  by names-differ-by-case'],
    ['none is needed and they are refused', true, STRICT, false, 'error extra_field  by names-differ-by-case-refused'],
    ['one is needed and they are refused', false, STRICT, false, 'error missing_required  by names-differ-by-case-refused'],
    ['they would be refused and may be left out', true, STRICT, true, 'warning extra_field  by names-differ-by-case'],
    ['they may be among fields that were not read', true, { ...STRICT, open: true }, false, 'warning extra_field  by names-differ-by-case'],
  ])('where %s', (_form, isWantedOptional, meta, isSentOptional, finding) => {
    expect(said(sentAs(isSentOptional), wantedAs(isWantedOptional, meta))).toEqual([finding]);
  });

  it('are an error for all shapes where one of them refuses', () => {
    const registry = registryOf({ 'type:a#Line': object('Line', [field('unit_price', 'number', true), field('line_total', 'number', true)], {}, STRICT) });
    const [found, ...more] = compareTypes(object('Sent', [field('firstOne', 'string'), field('secondOne', 'string'), field('line', '{unitPrice:number;lineTotal:number}')]), object('Item', [field('first_one', 'string', true), field('second_one', 'string', true), field('line', 'type:a#Line')], {}, WIRE), registry);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ kind: 'extra_field', rule: 'names-differ-by-case-refused' });
    expect(found?.message).toContain('writes 4 names');
    expect(found?.message).toContain('the receiver refuses a request with a field it does not declare');
  });

  it('are found one by one between two ends whose types are of a compiler', () => {
    const plain = object('Item', wanted.fields ?? []);
    expect(said(sent, plain)).toHaveLength(4);
  });
});

describe('a record', () => {
  const WITH = { isWire: true };
  it.each<[string, string, string[]]>([
    ['Record<string,number>', 'Record<string,number>', []],
    ['Record<string,string>', 'Record<string,number>', ['type_mismatch *']],
    ['{a:number;b:number}', 'Record<string,number>', []],
    ['{a:number;b:string}', 'Record<string,number>', ['type_mismatch b']],
    ['Record<string,number>', '{a:number}', []],
    ['string', 'Record<string,number>', ['type_mismatch ']],
  ])('%s for %s', (sent, wanted, found) => {
    expect(refs(sent, wanted, {}, WITH)).toEqual(found);
  });

  it('is compared by what it holds between two ends whose types are of a compiler too', () => {
    expect(refs('{a:number}', 'Record<string,number>')).toEqual([]);
    expect(refs('{a:string}', 'Record<string,number>')).toEqual(['type_mismatch a']);
  });

  it('that is taken for a shape is said not to be compared', () => {
    const { rulesApplied } = diffRefs(parseTypeRef('Record<string,number>'), parseTypeRef('{a:number}'), () => undefined, WITH);
    expect(rulesApplied).toContain('open-shape:.');
  });
});

it('finds the entry of a shape with its arguments before the one without', () => {
  const page = object('Page', [field('items', 'type:a#Item[]')], {}, WIRE);
  const registry = registryOf({ 'type:a#Item': object('Item', [field('a', 'string')], {}, WIRE), 'type:a#Page<type:a#Item>': page });
  expect(refs('type:a#Page<type:a#Item>', '{items:{a:number}[]}', registry)).toEqual(['type_mismatch items[].a']);
});

describe('a route whose types were not read', () => {
  const checked = (handles: Record<string, unknown>, more: { returns?: string } = {}, types: TypeRegistry = {}): string[] => {
    const graph = graphOf({
      nodes: [
        node('http_out:web#a.ts:1:1', 'http_out', 'web'),
        node('web#a.ts:save', 'function', 'web'),
        node('entry:api:http:POST:/x', 'entry', 'api', { kind: 'http' }),
        node('api#a:x', 'function', 'api'),
      ],
      edges: [
        edge('web#a.ts:save', 'calls', 'http_out:web#a.ts:1:1'),
        edge('http_out:web#a.ts:1:1', 'http_calls', 'entry:api:http:POST:/x', { params: ['{a:string}'], returns: '{b:string}' }),
        edge('entry:api:http:POST:/x', 'handles', 'api#a:x', { ...more, meta: handles }),
      ],
      types: { ...types },
    });
    const { edges, unchecked } = checkContracts(graph);
    return [
      ...edges.flatMap(({ direction, findings }) => findings.map(({ kind, field: at, severity }) => `${direction} ${severity} ${kind} ${at}`)),
      ...unchecked.map(({ direction, reason, message }) => `${direction} ${reason}: ${message}`),
    ];
  };
  const unread = (name: string): TypeEntry => {
    const entry: TypeEntry = { name, kind: 'unknown', declaredIn: 'api#a', structuralHash: '', meta: { unread: 'its base is of another package' } };
    return { ...entry, structuralHash: structuralHash(entry, {}) };
  };

  it('says why, on each side', () => {
    expect(checked({ bodyUnread: 'it takes a form', returnsUnread: 'it answers with a page' })).toEqual([
      'request type-unread: what api#a:x takes was not read: it takes a form',
      'response type-unread: what api#a:x answers was not read: it answers with a page',
    ]);
  });

  it('says why the whole of a named type was not read, in a list too', () => {
    expect(checked({ body: 'type:api#Item' }, { returns: 'type:api#Item[]' }, { 'type:api#Item': unread('Item') })).toEqual([
      'request type-unread: what api#a:x takes was not read: its base is of another package',
      'response type-unread: what api#a:x answers was not read: its base is of another package',
    ]);
  });

  it('is compared where they were', () => {
    expect(checked({ body: '{a:number}', wireShape: true, bodyConverts: { number: ['string'] } }, { returns: '{c:string}' })).toEqual([
      'request warning type_mismatch a',
      'response error missing_required b',
      'response info extra_field c',
    ]);
  });
});
