import { parseTypeRef, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { checkContracts } from './check.js';
import { diffRefs } from './compare.js';
import { edge, field, graphOf, node, object, values } from './test-graph.js';

/** The template of a generic, as an extractor leaves it. */
const template = (name: string, typeParams: string[], fields: ReturnType<typeof field>[]): TypeEntry => ({ ...object(name, fields), kind: 'generic', typeParams });

const PLAIN: TypeRegistry = {
  'type:web#Good': object('Good', [field('name', 'string'), field('count', 'number')]),
  'type:web#Bad': object('Bad', [field('name', 'number'), field('count', 'number')]),
  'type:desk#Wanted': object('Wanted', [field('name', 'string'), field('count', 'number')]),
  'type:web#Level': values('Level', 'enum', ['high', 'low']),
};

/** A generic with its arguments in it, as an extractor writes it beside the template. */
const filled = (name: string, args: string[], fields: ReturnType<typeof field>[], registry: TypeRegistry = PLAIN): TypeEntry => object(name, fields, registry, { typeArgs: args });

const TEMPLATES: TypeRegistry = {
  ...PLAIN,
  'type:web#Box': template('Box', ['T'], [field('name', 'T'), field('count', 'number')]),
  'type:web#Holder': template('Holder', ['T'], [field('item', 'T')]),
  'type:web#Page': template('Page', ['T'], [field('items', 'T[]')]),
  'type:web#Pair': template('Pair', ['A', 'B'], [field('name', 'A'), field('count', 'B')]),
  'type:web#Tree': template('Tree', ['T'], [field('value', 'T'), field('children', 'type:web#Tree[]')]),
  'type:web#Shadow': template('Shadow', ['Error'], [field('error', 'Error')]),
  'type:web#Maybe': { ...template('Maybe', ['T'], []), fields: undefined, members: ['T', 'null'] } as unknown as TypeEntry,
};

const FILLED: TypeRegistry = {
  ...TEMPLATES,
  'type:web#Box<number>': filled('Box', ['number'], [field('name', 'number'), field('count', 'number')]),
  'type:web#Box<string>': filled('Box', ['string'], [field('name', 'string'), field('count', 'number')]),
  'type:web#Holder<type:web#Bad>': filled('Holder', ['type:web#Bad'], [field('item', 'type:web#Bad')]),
  'type:web#Holder<type:web#Good>': filled('Holder', ['type:web#Good'], [field('item', 'type:web#Good')]),
  'type:web#Page<type:web#Bad>': filled('Page', ['type:web#Bad'], [field('items', 'type:web#Bad[]')]),
  'type:web#Page<type:web#Good>': filled('Page', ['type:web#Good'], [field('items', 'type:web#Good[]')]),
};

const said = (sent: string, wanted: string, registry: TypeRegistry): [string[], string[]] => {
  const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => registry[id], {});
  return [diffs.map(({ kind, path }) => `${kind} ${path}`), rulesApplied];
};

describe('a type of the platform, which stands by its name alone (R239)', () => {
  it.each(['Error', 'File', 'Headers', 'RegExp', 'Event', 'T'])('%s is no text', (name) => {
    expect(said(`{error:${name}}`, '{error:string}', {})[0]).toEqual(['type_mismatch error']);
    expect(said(`{error:${name}[]}`, '{error:string[]}', {})[0]).toEqual(['type_mismatch error[]']);
    expect(said('{error:string}', `{error:${name}}`, {})[0]).toEqual(['type_mismatch error']);
    expect(said(name, 'type:desk#Wanted', PLAIN)[0]).toEqual(['type_mismatch ']);
  });

  it('beside a shape says nothing of the fields it brings, so the whole is no shape', () => {
    expect(said('type:web#Good&Error', 'type:desk#Wanted', PLAIN)[0]).toEqual(['type_mismatch ']);
  });
});

describe('a generic whose argument is written', () => {
  const CASES: Array<[string, string, string[]]> = [
    ['type:web#Box<number>', 'type:desk#Wanted', ['type_mismatch name']],
    ['type:web#Box<string>', 'type:desk#Wanted', []],
    ['type:web#Holder<type:web#Bad>', '{item:type:desk#Wanted}', ['type_mismatch item.name']],
    ['type:web#Holder<type:web#Good>', '{item:type:desk#Wanted}', []],
    ['type:web#Page<type:web#Bad>', '{items:type:desk#Wanted[]}', ['type_mismatch items[].name']],
    ['type:web#Page<type:web#Good>', '{items:type:desk#Wanted[]}', []],
    ['{body:type:web#Box<number>}', '{body:type:desk#Wanted}', ['type_mismatch body.name']],
    ['type:web#Page<type:web#Bad>', 'type:web#Page<type:web#Good>', ['type_mismatch items[].name']],
    ['type:web#Page<type:web#Good>', 'type:web#Page<type:web#Good>', []],
  ];
  it.each(CASES)('%s, wanted as %s', (sent, wanted, found) => {
    expect(said(sent, wanted, FILLED)[0]).toEqual(found);
  });

  it.each(CASES)('%s, wanted as %s, where only the template is there', (sent, wanted, found) => {
    expect(said(sent, wanted, TEMPLATES)[0]).toEqual(found);
  });

  it('is read the other way round', () => {
    expect(said('type:desk#Wanted', 'type:web#Box<number>', FILLED)[0]).toEqual(['type_mismatch name']);
    expect(said('type:desk#Wanted', 'type:web#Box<string>', FILLED)[0]).toEqual([]);
  });

  it('is looked for inside itself with its other argument', () => {
    const registry = { ...FILLED, 'type:web#Holder<type:web#Holder<type:web#Bad>>': filled('Holder', ['type:web#Holder<type:web#Bad>'], [field('item', 'type:web#Holder<type:web#Bad>')], FILLED) };
    expect(said('type:web#Holder<type:web#Holder<type:web#Bad>>', '{item:{item:type:desk#Wanted}}', registry)[0]).toEqual(['type_mismatch item.item.name']);
    const both = { ...registry, 'type:web#Holder<type:web#Holder<type:web#Good>>': filled('Holder', ['type:web#Holder<type:web#Good>'], [field('item', 'type:web#Holder<type:web#Good>')], FILLED) };
    expect(said('type:web#Holder<type:web#Holder<type:web#Bad>>', 'type:web#Holder<type:web#Holder<type:web#Good>>', both)[0]).toEqual(['type_mismatch item.item.name']);
  });

  it('keeps the arguments a value has when it is written out as text', () => {
    const registry = { ...TEMPLATES, 'type:web#Box<Date>': filled('Box', ['Date'], [field('name', 'Date'), field('count', 'number')]) };
    expect(said('{body:type:web#Box<Date>}', '{body:type:desk#Wanted}', registry)[0]).toEqual([]);
  });

  it('has its own names replaced and no others', () => {
    expect(said('type:web#Shadow<string>', '{error:string}', TEMPLATES)[0]).toEqual([]);
    expect(said('type:web#Shadow<number>', '{error:string}', TEMPLATES)[0]).toEqual(['type_mismatch error']);
    expect(said('type:web#Shadow', '{error:string}', TEMPLATES)).toEqual([[], ['type-parameter-skip:error']]);
    expect(said('{error:Error}', '{error:string}', TEMPLATES)[0]).toEqual(['type_mismatch error']);
  });

  it('that holds itself ends', () => {
    expect(said('type:web#Tree<number>', 'type:web#Tree<string>', TEMPLATES)[0]).toEqual(['type_mismatch value']);
    const tree = (of: string): TypeEntry => filled('Tree', [of], [field('value', of), field('children', `type:web#Tree<${of}>[]`)]);
    const registry = { ...TEMPLATES, 'type:web#Tree<number>': tree('number'), 'type:web#Tree<string>': tree('string') };
    expect(said('type:web#Tree<number>', 'type:web#Tree<string>', registry)[0]).toEqual(['type_mismatch value']);
  });
});

describe('a type parameter nothing was put in for', () => {
  it.each<[string, string, string]>([
    ['unknown&T', 'type:desk#Wanted', '.'],
    ['(unknown&T)|undefined', 'type:desk#Wanted', '.'],
    ['(unknown&T)|null', 'type:desk#Wanted', '.'],
    ['(unknown&T)[]', 'type:desk#Wanted[]', '[]'],
    ['{item:unknown&T}', '{item:type:desk#Wanted}', 'item'],
    ['type:web#Box', 'type:desk#Wanted', 'name'],
    ['type:web#Pair<string,unknown&T>', 'type:desk#Wanted', 'count'],
    ['type:web#Maybe', 'type:desk#Wanted', '.'],
    ['{item:type:web#Maybe}', '{item:string}', 'item'],
  ])('%s claims nothing of %s, and says so at %s', (sent, wanted, path) => {
    expect(said(sent, wanted, TEMPLATES)).toEqual([[], [`type-parameter-skip:${path}`]]);
    expect(said(wanted, sent, TEMPLATES)).toEqual([[], [`type-parameter-skip:${path}`]]);
  });

  it('is not looked for in a type of a package that was not read', () => {
    const answer: TypeEntry = { name: 'Answer', kind: 'external', declaredIn: 'client', structuralHash: 'x' };
    expect(said('type:client#Answer<number>', 'type:desk#Wanted', { ...PLAIN, 'type:client#Answer<number>': answer })).toEqual([[], ['type-missing:.']]);
  });

  it('proves no difference in a choice', () => {
    expect(said("type:web#Box|'none'", "type:desk#Wanted|'none'", TEMPLATES)[0]).toEqual([]);
    expect(said("type:web#Bad|'none'", "type:desk#Wanted|'none'", TEMPLATES)[0]).toHaveLength(1);
  });

  it('that is some number is wanted in a choice by a number, and by no text', () => {
    expect(said("1|'none'", "number&unknown|'none'", PLAIN)[0]).toEqual([]);
    expect(said("number|'none'", "number&unknown|'none'", PLAIN)[0]).toEqual([]);
    expect(said("'a'|'none'", "number&unknown|'none'", PLAIN)[0]).toHaveLength(1);
  });

  it('is a name like any other where the entry does not list it', () => {
    const { typeParams: _names, ...older } = template('Box', ['T'], [field('name', 'T'), field('count', 'number')]);
    expect(said('type:web#Box', 'type:desk#Wanted', { ...PLAIN, 'type:web#Box': older })[0]).toEqual(['type_mismatch name']);
  });

  it('leaves what is written beside it', () => {
    expect(said('type:web#Pair<number,unknown&T>', 'type:desk#Wanted', TEMPLATES)[0]).toEqual(['type_mismatch name']);
    expect(said('(unknown&T)|{name:number;count:number}', 'type:desk#Wanted', TEMPLATES)[0]).toEqual(['type_mismatch name']);
  });

  it('proves no difference by the hash below the depth that is compared', () => {
    const deep = (ref: string) => `{a:type:web#One<${ref}>}`;
    const one = (of: string): TypeEntry => filled('One', [of], [field('two', of)]);
    const registry = { ...TEMPLATES, 'type:web#One<type:web#Box>': one('type:web#Box'), 'type:web#One<type:desk#Wanted>': one('type:desk#Wanted') };
    const { diffs, rulesApplied } = diffRefs(parseTypeRef(deep('type:web#Box')), parseTypeRef(deep('type:desk#Wanted')), (id) => (registry as TypeRegistry)[id], { depth: 1 });
    expect(diffs).toEqual([]);
    expect(rulesApplied).toContain('type-parameter-skip:a.two');
  });

  it.each<[string, string, string[], string[]]>([
    ['number&unknown', 'string', ['type_mismatch name'], []],
    ['number&unknown', 'number', [], []],
    ['number&unknown', '1|2', [], ['type-parameter-skip:name']],
    ['string&unknown', 'type:web#Level', [], ['type-parameter-skip:name']],
    ['number&unknown', 'type:web#Level', ['type_mismatch name'], []],
    ['(string&unknown)[]', "('a'|'b')[]", [], ['type-parameter-skip:name[]']],
    ['(number&unknown)|{a:string}', '1|{a:string}', [], []],
    ['string', 'number&unknown', ['type_mismatch name'], []],
    ['number', 'number&unknown', [], []],
  ])('%s, of a kind that is known, sent for %s', (sent, wanted, found, rules) => {
    expect(said(`{name:${sent}}`, `{name:${wanted}}`, PLAIN)).toEqual([found, rules]);
  });
});

describe('in a body, an answer and an event', () => {
  const report = (direction: 'request' | 'response' | 'payload', sent: string, wanted: string) => {
    const types = FILLED;
    const graph =
      direction === 'payload'
        ? graphOf({
            nodes: [
              node('producer:web#1', 'producer', 'web'),
              node('channel:things', 'channel', 'web'),
              node('consumer:desk#1', 'consumer', 'desk', { meta: { entryId: 'entry:desk:event:things' } }),
              node('desk#On.on', 'method', 'desk'),
              node('entry:desk:event:things', 'entry', 'desk', { kind: 'event' }),
            ],
            edges: [
              edge('producer:web#1', 'emits', 'channel:things', { params: [sent] }),
              edge('channel:things', 'consumes', 'consumer:desk#1'),
              edge('consumer:desk#1', 'handles', 'desk#On.on'),
              edge('entry:desk:event:things', 'handles', 'desk#On.on', { params: [wanted] }),
            ],
            types,
          })
        : graphOf({
            nodes: [node('http_out:web#a.ts:1:1', 'http_out', 'web', { meta: direction === 'request' ? { bodyType: sent } : {} }), node('web#a.ts:save', 'function', 'web'), node('entry:desk:http:POST:/things', 'entry', 'desk', { kind: 'http' }), node('desk#a.ts:Things.add', 'method', 'desk')],
            edges: [
              edge('web#a.ts:save', 'calls', 'http_out:web#a.ts:1:1'),
              edge('http_out:web#a.ts:1:1', 'hits', 'entry:desk:http:POST:/things', direction === 'request' ? { params: [sent] } : { returns: wanted }),
              edge('entry:desk:http:POST:/things', 'handles', 'desk#a.ts:Things.add', direction === 'request' ? { meta: { body: wanted } } : { returns: sent }),
            ],
            types,
          });
    const { findings, unchecked } = checkContracts(graph);
    return { found: findings.filter((each) => each.direction === direction).map(({ kind, field: at }) => `${kind} ${at}`), unchecked: unchecked.filter((each) => each.direction === direction).map(({ reason }) => reason) };
  };

  describe.each(['request', 'response', 'payload'] as const)('%s', (direction) => {
    it.each<[string, string, string[]]>([
      ['{error:Error;name:string}', '{error:string;name:string}', ['type_mismatch error']],
      ['{error:URL;name:string}', '{error:string;name:string}', []],
      ['Error', 'type:desk#Wanted', ['type_mismatch ']],
      ['type:web#Box<number>', 'type:desk#Wanted', ['type_mismatch name']],
      ['type:web#Box<string>', 'type:desk#Wanted', []],
      ['type:web#Page<type:web#Bad>', 'type:web#Page<type:web#Good>', ['type_mismatch items[].name']],
      ['type:web#Box', 'type:desk#Wanted', []],
    ])('%s for %s', (sent, wanted, found) => {
      expect(report(direction, sent, wanted)).toEqual({ found, unchecked: [] });
    });

    it('is unchecked where it is only a type parameter', () => {
      expect(report(direction, 'unknown&T', 'type:desk#Wanted')).toEqual({ found: [], unchecked: ['no-type-on-sender'] });
    });
  });
});
