import { parseTypeRef, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs } from './compare.js';
import { field, object, values } from './test-graph.js';

const REGISTRY: TypeRegistry = {
  'type:desk#Wanted': object('Wanted', [field('name', 'string'), field('count', 'number')]),
  'type:web#Good': object('Good', [field('name', 'string'), field('count', 'number')]),
  'type:web#Part': object('Part', [field('name', 'string')]),
  'type:kit#Far': { ...object('Far', []), kind: 'external' },
  'type:web#Maybe': values('Maybe', 'union', ['type:kit#Far', 'null']),
  'type:web#Either': values('Either', 'union', ['type:kit#Far', 'string']),
  'type:web#Any': values('Any', 'union', ['type:web#Either', 'number']),
  'type:web#Long': object('Long', [field('next', 'type:web#Far1')], {}, { leadsToUnread: true }),
  'type:desk#Long': object('Long', [field('next', 'type:desk#Far1')], {}, { leadsToUnread: true }),
};
const ANSWER = 'type:kit#Answer<number>';

const said = (sent: string, wanted: string): [string[], string[]] => {
  const { diffs, rulesApplied } = diffRefs(parseTypeRef(sent), parseTypeRef(wanted), (id) => REGISTRY[id], {});
  return [diffs.map(({ kind, path }) => `${kind} ${path}`), [...rulesApplied]];
};

describe('a type of a package that was not read, in a choice (R244)', () => {
  it.each([
    ['sent beside nothing, which is taken', `${ANSWER}|null`, 'type:desk#Wanted|null', 'type-missing:.'],
    ['sent under another name', 'type:web#Maybe', 'type:desk#Wanted|null', 'unreadable-type:.'],
    ['sent in a list', `(${ANSWER})[]|null`, 'type:desk#Wanted[]|null', 'type-missing:[]'],
    ['sent in a field', `{item:${ANSWER}|null}`, '{item:type:desk#Wanted|null}', 'type-missing:item'],
    ['sent beside what is taken', `${ANSWER}|string`, 'string', 'type-missing:.'],
    ['sent beside what is taken, under another name', 'type:web#Either', 'string', 'unreadable-type:.'],
    ['sent inside another choice', 'type:web#Either|string', 'string', 'unreadable-type:.'],
    ['sent inside a choice of choices', 'type:web#Any|number', 'string|number', 'unreadable-type:.'],
    ['wanted inside another choice', 'type:web#Part', 'type:web#Either|number', 'unreadable-type:.'],
    ['sent beside a shape that is taken', `${ANSWER}|type:web#Good`, 'type:desk#Wanted', 'type-missing:.'],
    ['wanted beside nothing', 'type:web#Part', `${ANSWER}|null`, 'type-missing:.'],
    ['wanted beside a shape that does not take it', 'type:web#Part', `${ANSWER}|type:desk#Wanted`, 'type-missing:.'],
    ['wanted beside a text', 'type:web#Part', `${ANSWER}|string`, 'type-missing:.'],
  ])('is no mismatch, and is said not to be compared: %s', (_name, sent, wanted, rule) => {
    expect(said(sent, wanted)).toEqual([[], [rule]]);
  });

  it('says nothing where what stands beside it takes all that is sent', () => {
    expect(said('string', `${ANSWER}|string`)).toEqual([[], []]);
    expect(said('type:web#Good', `${ANSWER}|type:desk#Wanted`)).toEqual([[], []]);
  });

  it.each([
    ['', `${ANSWER}|null`, 'type:desk#Wanted', 'type:web#Good|null', 'type-missing:.'],
    [' beside a text', `${ANSWER}|string|null`, 'string', 'string|null', 'type-missing:.'],
    [' under another name', 'type:web#Maybe', 'type:desk#Wanted', 'type:web#Good|null', 'unreadable-type:.'],
    [' in a list', `(${ANSWER}|null)[]`, 'type:desk#Wanted[]', '(type:web#Good|null)[]', 'type-missing:[]'],
    [' in a field', `{item:${ANSWER}|null}`, '{item:type:desk#Wanted}', '{item:type:web#Good|null}', 'type-missing:item'],
    [' that is left out', 'type:kit#Far|undefined', 'type:desk#Wanted', 'type:web#Good|undefined', 'unreadable-type:.'],
  ])('is as wrong for the nothing sent beside it as beside a type that was read%s', (_name, sent, wanted, asRead, rule) => {
    const [diffs, rules] = said(sent, wanted);
    expect(diffs.length).toBe(1);
    expect(diffs).toEqual(said(asRead, wanted)[0]);
    expect(rules).toEqual([rule]);
  });

  it('is named in a list that is one of several things sent', () => {
    expect(said('type:web#Either[]|null', 'string[]')).toEqual([['type_mismatch '], ['unreadable-type:[]']]);
    expect(said('type:web#Either[]|null', 'number[]')).toEqual([['type_mismatch ', 'type_mismatch []'],['unreadable-type:[]']]);
    expect(said('type:web#Either[]|string', 'string[]')).toEqual([['type_mismatch '], ['unreadable-type:[]']]);
  });

  it('is no agreement where two types of one shape lead to one that was not read (R259)', () => {
    expect(REGISTRY['type:web#Long']?.structuralHash).toBe(REGISTRY['type:desk#Long']?.structuralHash);
    expect(said('type:web#Long', 'type:desk#Long')).toEqual([[], ['unreadable-type:.']]);
  });

  it('leaves what is sent beside it compared', () => {
    expect(said(`${ANSWER}|type:web#Part`, 'type:desk#Wanted')).toEqual([['missing_required count'], ['type-missing:.']]);
    expect(said(`${ANSWER}|number`, 'string')).toEqual([['type_mismatch '], ['type-missing:.']]);
    expect(said('type:web#Part|null', 'type:desk#Wanted')[0]).toEqual(['type_mismatch ']);
  });
});
