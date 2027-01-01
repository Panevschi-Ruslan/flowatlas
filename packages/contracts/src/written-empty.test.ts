import { EMPTY_OBJECT_REF, parseTypeRef, type ProjectGraph, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { checkContracts } from './check.js';
import { diffRefs } from './compare.js';
import { edge, field, graphOf, node, object } from './test-graph.js';

const REGISTRY: TypeRegistry = {
  'type:desk#Needed': object('Needed', [field('name', 'string'), field('note', 'string', true)]),
  'type:desk#Optional': object('Optional', [field('note', 'string', true)]),
  'type:desk#Holder': object('Holder', [field('meta', 'type:desk#Needed')]),
  'type:desk#Far': { ...object('Far', []), kind: 'external' },
};

const said = (sent: string, wanted: string, isWire = false): [string[], string[]] => {
  const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => REGISTRY[id], isWire ? { isWire } : {});
  return [diffs.map(({ kind, path }) => `${kind} ${path}`), [...rulesApplied]];
};

describe('an object written with no fields, compared (R243)', () => {
  it.each([false, true])('leaves out what is required and nothing else, read as JSON: %s', (isWire) => {
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Needed', isWire)).toEqual([['missing_required name'], []]);
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Optional', isWire)).toEqual([[], []]);
    expect(said(EMPTY_OBJECT_REF, 'Record<string,number>', isWire)).toEqual([[], []]);
    expect(said(EMPTY_OBJECT_REF, '{name:string}', isWire)).toEqual([['missing_required name'], []]);
    expect(said(`{meta:${EMPTY_OBJECT_REF}}`, 'type:desk#Holder', isWire)).toEqual([['missing_required meta.name'], []]);
    expect(said(`${EMPTY_OBJECT_REF}[]`, 'type:desk#Needed[]', isWire)).toEqual([['missing_required [].name'], []]);
  });

  it('adds nothing to the fields it is sent with, and leaves them closed', () => {
    expect(said(`{note:string}&${EMPTY_OBJECT_REF}`, '{name:string;note:string}')).toEqual([['missing_required name'], []]);
  });

  it('is no text, no list and no value of a set', () => {
    for (const wanted of ['string', 'string[]', "'a'|'b'"]) expect(said(EMPTY_OBJECT_REF, wanted)[0]).toEqual(['type_mismatch ']);
  });

  it('is one of a choice where a member takes it', () => {
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Needed|type:desk#Optional')[0]).toEqual([]);
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Optional|string')[0]).toEqual([]);
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Needed|null')[0]).toEqual(['missing_required name']);
  });

  it('is not compared with what was not read', () => {
    expect(said(EMPTY_OBJECT_REF, 'type:desk#Far')).toEqual([[], ['unreadable-type:.']]);
    expect(said(EMPTY_OBJECT_REF, 'unknown')).toEqual([[], ['any-unknown-skip:.']]);
  });

  it.each(['object', '{}'])('is not what %s is, of which nothing is known', (sent) => {
    expect(said(sent, 'type:desk#Needed')).toEqual([[], ['any-unknown-skip:.']]);
  });
});

/** A client sending `{}` to a route whose handler has this on its edge. */
const sentTo = (handler: { params?: string[]; meta?: Record<string, unknown> }): ProjectGraph =>
  graphOf({
    nodes: [node('web:Client.save', 'method', 'web'), node('web:call', 'http_out', 'web'), node('desk:POST:/save', 'entry', 'desk'), node('desk:Desk.save', 'method', 'desk')],
    edges: [
      edge('web:Client.save', 'calls', 'web:call'),
      edge('web:call', 'http_calls', 'desk:POST:/save', { params: [EMPTY_OBJECT_REF] }),
      edge('desk:POST:/save', 'handles', 'desk:Desk.save', handler),
    ],
    types: REGISTRY,
  });
const requestOf = (graph: ProjectGraph) => checkContracts(graph).edges.find(({ direction }) => direction === 'request');
const uncheckedOf = (graph: ProjectGraph) => checkContracts(graph).unchecked.filter(({ direction }) => direction === 'request').map(({ reason }) => reason);

describe('a request sent with an empty object', () => {
  it('is an error where the body the handler takes requires a field', () => {
    const row = requestOf(sentTo({ params: ['type:desk#Needed'], meta: { body: 'type:desk#Needed' } }));
    expect(row?.findings.map(({ severity, kind, field: at }) => `${severity} ${kind} ${at}`)).toEqual(['error missing_required name']);
  });

  it('is clean where that requires none', () => {
    const row = requestOf(sentTo({ params: ['type:desk#Optional'], meta: { body: 'type:desk#Optional' } }));
    expect([row?.status, row?.findings]).toEqual(['hash_differs', []]);
  });

  it('is not held against a parameter nobody said is the body', () => {
    const graph = sentTo({ params: ['type:desk#Needed'] });
    expect([requestOf(graph), uncheckedOf(graph)]).toEqual([undefined, ['no-type-on-sender']]);
  });

  it('is not held against a handler that takes no body', () => {
    const graph = sentTo({ params: ['string'], meta: {} });
    expect([requestOf(graph), uncheckedOf(graph)]).toEqual([undefined, ['no-type-on-sender']]);
  });
});
