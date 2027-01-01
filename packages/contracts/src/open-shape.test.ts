import { parseTypeRef, shapeOf, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { namesAShape } from './boundary.js';
import { diffRefs } from './compare.js';
import { readThrough } from './envelope.js';
import { lookupOf } from './lookup.js';
import { edge, field, graphOf, node, object } from './test-graph.js';
import { compareTraffic } from './traffic.js';

const REGISTRY: TypeRegistry = {
  'type:web#Bag': object('Bag', [], {}, { open: true }),
  'type:web#Both': object('Both', [field('name', 'string')], {}, { open: true }),
  'type:web#Kept': object('Kept', [field('name', 'string')]),
  'type:web#Far': { ...object('Far', []), kind: 'external' },
  'type:desk#Wanted': object('Wanted', [field('name', 'string'), field('count', 'number')]),
};

/** What is said of a value sent as one reference and wanted as another, with what was applied. */
const said = (sent: string, wanted = 'type:desk#Wanted'): [string[], string[]] => {
  const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => REGISTRY[id], {});
  return [diffs.map(({ kind, path }) => `${kind} ${path}`), [...rulesApplied]];
};

describe('a shape that may have more fields than it names (R239)', () => {
  it.each([
    '{name:string}&object',
    'object&{name:string}',
    'unknown&T&{name:string}',
    'unknown&T&{name:string}&object',
    'Record<string,unknown>&{name:string}',
    'type:web#Bag&{name:string}',
    'type:web#Both',
    'type:web#Far&{name:string}',
    'type:web#Unread&{name:string}',
  ])('%s is not said to leave out a field, and says why', (sent) => {
    expect(said(sent)).toEqual([[], ['open-shape:.']]);
  });

  it.each([
    '{name:number}&object',
    'object&{name:number}',
    'unknown&T&{name:number}',
    'type:web#Bag&{name:number}',
  ])('%s is still said to write a field with another type', (sent) => {
    expect(said(sent)[0]).toEqual(['type_mismatch name']);
  });

  it.each(['object|undefined', 'null|unknown'])('nothing is claimed of %s, sent or wanted', (ref) => {
    expect(said(ref, 'type:desk#Wanted')).toEqual([[], ['any-unknown-skip:.']]);
    expect(said('type:desk#Wanted', ref)).toEqual([[], ['any-unknown-skip:.']]);
  });

  it('that may not be there at all is compared where nothing is accepted, and may be missing where it is not', () => {
    expect(said('(type:web#Kept&object)|undefined', 'type:desk#Wanted|null')).toEqual(said('type:web#Kept&object', 'type:desk#Wanted'));
    expect(said('(type:web#Kept&object)|undefined')).toEqual(said('type:web#Kept|undefined'));
  });

  it.each(['unknown&T', 'unknown&TPayload'])('%s alone is no shape to compare', (ref) => {
    expect(namesAShape(ref)).toBe(false);
  });

  it.each(['string', 'Date', 'Request', 'Error', 'T', 'FormData', 'type:web#Kept', '(unknown&T)[]', '{item:unknown&T}', 'type:web#Kept&object', 'number&unknown'])('%s is one', (ref) => {
    expect(namesAShape(ref)).toBe(true);
  });

  it('is not said to write what a spread may have replaced', () => {
    expect(said('{name:unknown}&object')).toEqual([[], ['any-unknown-skip:name', 'open-shape:.']]);
  });

  it('is asked at every depth', () => {
    expect(said('{item:{name:string}&object}', '{item:type:desk#Wanted}')).toEqual([[], ['open-shape:item']]);
    expect(said('({name:string}&object)[]', 'type:desk#Wanted[]')[0]).toEqual([]);
    expect(said('({name:number}&object)[]', 'type:desk#Wanted[]')[0]).toHaveLength(1);
  });

  it.each([
    '{name:string}',
    'type:web#Kept',
    '{name:string}&{note:string}',
    'type:web#Kept&{note:string}',
  ])('%s is closed: what it leaves out is missing', (sent) => {
    expect(said(sent)[0]).toContain('missing_required count');
  });

  it.each(['string&{name:string}', '{name:string}[]&{name:string}'])('%s is no shape', (sent) => {
    expect(said(sent)[0]).toEqual(['type_mismatch ']);
  });

  it('is said where a type is made of parts and one was not read, on either end or both (R257)', () => {
    const made = (parts: string[], fields = [field('name', 'string')]) => object('Made', fields, REGISTRY, { open: true, unreadParts: parts });
    const registry: TypeRegistry = {
      ...REGISTRY,
      'type:web#Made': made(['type:web#Far']),
      'type:desk#Made': made(['type:web#Far']),
      'type:desk#Other': made(['unknown']),
      'type:desk#Number': made(['type:web#Far'], [field('name', 'number')]),
    };
    const saidOf = (sent: string, wanted: string): [string[], string[]] => {
      const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => registry[id], {});
      return [diffs.map(({ kind, path }) => `${kind} ${path}`), [...rulesApplied]];
    };
    expect(saidOf('type:web#Made', 'type:desk#Wanted')).toEqual([[], ['open-shape:.']]);
    expect(saidOf('type:desk#Wanted', 'type:web#Made')).toEqual([[], ['open-shape:.']]);
    // Sent all that it names, it may want more (R256), also where it is written in place.
    expect(saidOf('{name:string}', 'type:web#Made')).toEqual([[], ['open-shape:.']]);
    expect(saidOf('{name:string}', '{name:string}&type:web#Gone')).toEqual([[], ['open-shape:.']]);
    expect(saidOf('{note:string}', '{name:string}&type:web#Gone')).toEqual([['missing_required name'], ['open-shape:.']]);
    expect(saidOf('type:web#Made', 'type:desk#Made')).toEqual([[], ['open-shape:.']]);
    expect(saidOf('type:web#Made[]', 'type:desk#Wanted[]')).toEqual([[], ['open-shape:[]']]);
    expect(saidOf('type:web#Made', 'type:desk#Number')[0]).toEqual(['type_mismatch name']);
    expect(registry['type:web#Made']?.structuralHash).not.toBe(registry['type:desk#Other']?.structuralHash);
  });

  it('is asked of each of several', () => {
    expect(said('{name:string}&object|{name:string;note:string}&object')[0]).not.toContain('missing_required count');
    expect(said('{name:string}|{name:string;note:string}')[0].length).toBeGreaterThan(0);
  });

  it('is read through the wrapping a message is delivered in', () => {
    const typeId = readThrough(
      lookupOf(graphOf({ nodes: [], edges: [], types: {} })),
      node('entry:mail:invoke:on', 'entry', 'mail', { meta: { reads: { '': '{detail:{name:string}}&object' } } }),
      { at: ['detail'], text: false },
    ).typeId;
    expect(typeId).toBe('{name:string}');
  });

  it('is compared with traffic: what is always there, and nothing of what is sent beside it', () => {
    const lookup = lookupOf(
      graphOf({
        nodes: [node('entry:desk:http:POST:/things', 'entry', 'desk', { kind: 'http' }), node('desk#Things.add', 'method', 'desk')],
        edges: [edge('entry:desk:http:POST:/things', 'handles', 'desk#Things.add', { params: ['{name:string;note?:string}&object'] })],
        types: {},
      }),
    );
    const request = (body: unknown, minSamples = 50) => compareTraffic('entry:desk:http:POST:/things', { request: shapeOf(body), samples: 1, lastSeen: null }, lookup, { minSamples }).request?.diffs.map(({ kind, path }) => `${kind} ${path}`);
    expect(request({ name: 'a', more: 1 })).toEqual([]);
    expect(request({ name: 1 })).toEqual(['type_mismatch name']);
    expect(request({ name: 'a' }, 1)).toEqual(['declared_never_sent note']);
  });

  it('takes what it does not name', () => {
    expect(said('{name:string;note:string}', '{name:string}&object')[0]).toEqual([]);
    expect(said('{name:string;note:string}', '{name:string}')[0]).toEqual(['extra_field note']);
  });
});
