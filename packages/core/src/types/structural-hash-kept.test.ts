import { describe, expect, it } from 'vitest';
import type { TypeEntry, TypeRegistry } from '../model/types.js';
import { normalizeStructure, structuresOf } from './structural-hash.js';

/** What a reference comes to is kept for the next that has it, and is what it would be if nothing were kept (R259). */
const DEPTH = 5;
const idOf = (at: number): string => `type:shop#T${at}`;
const typeOf = (at: number, leadsTo: readonly number[]): TypeEntry => ({
  name: `T${at}`,
  kind: 'object',
  declaredIn: 'shop#src/x.ts',
  structuralHash: '',
  fields: [{ name: `own${at % 3}`, type: 'string', optional: false }, ...leadsTo.map((to, index) => ({ name: `f${index}`, type: index % 2 === 0 ? idOf(to) : `${idOf(to)}[]`, optional: false }))],
});
const registryOf = (leads: readonly (readonly number[])[]): TypeRegistry => Object.fromEntries(leads.map((each, at) => [idOf(at), typeOf(at, each)]));

/** The same rules with nothing kept, for types as made above. */
const plainly = (leads: readonly (readonly number[])[], at: number, depth = 0, seen: readonly number[] = []): string => {
  const fields = leads[at]!.map((to, index) => {
    const text = seen.includes(to) ? '#cycle' : depth >= DEPTH || leads[to] === undefined ? '#ref' : plainly(leads, to, depth + 1, [...seen, to]);
    return `f${index}:${text}${index % 2 === 0 ? '' : '[]'}`;
  });
  return `object{${[...fields, `own${at % 3}:string`].join(';')}}`;
};

/** Numbers that look like chance and are the same each time. */
const chance = (seed: number): ((below: number) => number) => {
  let at = seed;
  return (below) => {
    at = (at * 1103515245 + 12345) % 2147483648;
    return Math.floor((at / 2147483648) * below);
  };
};

describe('the structure of many types of one registry', () => {
  it('is that of each alone, whatever leads to whatever', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = chance(seed);
      const count = 2 + next(7);
      // One above the last leads to a type that is not there.
      const leads = Array.from({ length: count }, () => Array.from({ length: next(4) }, () => next(count + 1)));
      const registry = registryOf(leads);
      const all = structuresOf(registry, { maxDepth: DEPTH });
      for (let at = 0; at < count; at += 1) {
        const expected = plainly(leads, at);
        expect(all(registry[idOf(at)]!)).toBe(expected);
        expect(normalizeStructure(registry[idOf(at)]!, registry, { maxDepth: DEPTH })).toBe(expected);
      }
    }
  });

  it('takes each type apart once for each depth, where many lead to the same', () => {
    const [layers, wide] = [8, 6];
    const leads = Array.from({ length: layers * wide }, (_, at) => (at >= (layers - 1) * wide ? [] : Array.from({ length: wide }, (_each, to) => (Math.floor(at / wide) + 1) * wide + to)));
    let taken = 0;
    const registry = Object.fromEntries(
      Object.entries(registryOf(leads)).map(([id, entry]) => [
        id,
        Object.defineProperty({ ...entry }, 'fields', { get: () => {
          taken += 1;
          return entry.fields;
        } }),
      ]),
    ) as TypeRegistry;
    const all = structuresOf(registry, { maxDepth: DEPTH });
    for (const entry of Object.values(registry)) all(entry);
    // Once as itself and once for each of the five depths; by every way there would be some hundred thousand.
    expect(taken).toBeLessThanOrEqual(layers * wide * (DEPTH + 1));
  });
});
