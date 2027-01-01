import type { TypeEntry, TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { typeToJsonSchema } from '../document/write-shapes.js';
import { compareSchemas, type SchemaSide, type UnreadShape } from './compare.js';

/**
 * Small types that lead to each other in every form a reference has, made at
 * random with fixed seeds, in the documents of two revisions (R259): nothing is
 * said where nothing changed, and never nothing where something did.
 */
const TYPES = 4;
const CHOICES = 2;

const randomOf = (seed: number) => {
  let last = seed;
  const below = (count: number): number => {
    last = (Math.imul(last, 1664525) + 1013904223) >>> 0;
    return Math.floor((last / 2 ** 32) * count);
  };
  return { below, oneOf: <T>(all: readonly T[]): T => all[below(all.length)] as T };
};

/** What is declared under each name: the fields of a shape, or the arms of a choice. */
interface Declared {
  readonly shapes: ReadonlyMap<string, Readonly<Record<string, string>>>;
  readonly choices: ReadonlyMap<string, readonly string[]>;
}

const idOf = (name: string): string => `type:shop#${name}`;

const declaredBy = (seed: number): Declared => {
  const { below, oneOf } = randomOf(seed);
  const value = (): string => oneOf(['string', 'number', "'a'"]);
  const shape = (): string => idOf(`T${below(TYPES)}`);
  const made = (depth: number): string => {
    const next = (): string => (depth === 0 ? shape() : made(depth - 1));
    return oneOf<() => string>([
      shape,
      shape,
      () => idOf(`Choice${below(CHOICES)}`),
      () => `(${next()})[]`,
      () => `[${value()},${next()}]`,
      () => `[${next()},...(${next()})[]]`,
      () => `${shape()}|${shape()}`,
      () => `${shape()}|${next()}|${value()}`,
      () => `(${next()})[]|Record<string,${next()}>`,
      () => `${shape()}&{also:${next()}}`,
      () => `(${shape()}|${shape()})&{also:${value()}}`,
      () => `{in:${next()}}`,
      () => `Record<string,${next()}>`,
      () => `Promise<${next()}>`,
      () => `${next()}|null`,
    ])();
  };
  return {
    shapes: new Map(Array.from({ length: TYPES }, (_, at) => [`T${at}`, { leaf: 'string', ...Object.fromEntries(Array.from({ length: below(3) }, (__, own) => [`to${own}${below(3) === 0 ? '?' : ''}`, made(2)])) }])),
    choices: new Map(
      Array.from({ length: CHOICES }, (_, at) => {
        const self = idOf(`Choice${at}`);
        return [`Choice${at}`, [shape(), ...oneOf([[shape()], [value(), `${self}[]`], [`Record<string,${self}>`], [`${self}[]`, `Record<string,${self}>`, value()]])]];
      }),
    ),
  };
};

const registryOf = ({ shapes, choices }: Declared, isTurned = false): TypeRegistry => {
  const inOrder = <T>(all: Iterable<T>): T[] => (isTurned ? [...all].reverse() : [...all]);
  const entry = (name: string, own: Pick<TypeEntry, 'kind'> & Partial<TypeEntry>): [string, TypeEntry] => [idOf(name), { name, declaredIn: 'shop#src/types.ts', structuralHash: name, ...own }];
  return Object.fromEntries(
    inOrder([
      ...[...shapes].map(([name, fields]) => entry(name, { kind: 'object', fields: inOrder(Object.entries(fields)).map(([field, type]) => ({ name: field.replace('?', ''), type, optional: field.endsWith('?') })) })),
      ...[...choices].map(([name, members]) => entry(name, { kind: 'union', members: inOrder(members) })),
    ]),
  );
};

/** All names that are led to from the first type. */
const reachedIn = ({ shapes, choices }: Declared): ReadonlySet<string> => {
  const found = new Set(['T0']);
  for (const name of found) {
    for (const text of [...Object.values(shapes.get(name) ?? {}), ...(choices.get(name) ?? [])]) for (const [, to] of text.matchAll(/#(\w+)/g)) found.add(to as string);
  }
  return found;
};

const sideOf = (types: TypeRegistry): SchemaSide => {
  const { schema, components } = typeToJsonSchema(idOf('T0'), { type: (id) => types[id] }, { comparedOf: 'shop' });
  return { document: { components: { schemas: components } }, schema };
};

const said = (before: TypeRegistry, now: TypeRegistry): string[] => {
  const unread: UnreadShape[] = [];
  const changes = compareSchemas(sideOf(before), sideOf(now), 'response', undefined, (at) => unread.push(at), true);
  return [...changes.map(({ change, field }) => `${change} ${field}`), ...unread.map(({ field, behind, side }) => `${behind ?? side} ${field}`)].sort();
};

const SEEDS = Array.from({ length: 400 }, (_, at) => at + 1);

describe('documents of types made at random (R259)', { timeout: 60_000 }, () => {
  it('have nothing said of them where nothing changed, in whatever order it is declared', () => {
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      expect(said(registryOf(declared), registryOf(declared)), `seed ${seed}`).toEqual([]);
      expect(said(registryOf(declared), registryOf(declared, true)), `seed ${seed}, turned`).toEqual([]);
    }
  });

  it('have something said of them where a type they lead to changed, and nothing where another did', () => {
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      const { below, oneOf } = randomOf(seed + 77);
      const name = `T${below(TYPES)}`;
      const how = oneOf<(fields: Readonly<Record<string, string>>) => Readonly<Record<string, string>>>([(fields) => ({ ...fields, leaf: 'number' }), (fields) => ({ ...fields, more: 'string' }), ({ leaf: _leaf, ...fields }) => fields]);
      const now = { ...declared, shapes: new Map([...declared.shapes].map(([own, fields]) => [own, own === name ? how(fields) : fields])) };
      const found = said(registryOf(declared), registryOf(now));
      expect(found.length > 0, `seed ${seed}: ${name}, ${found.join('; ')}`).toBe(reachedIn(declared).has(name));
      expect(said(registryOf(declared, true), registryOf(now, true)), `seed ${seed}, turned`).toEqual(found);
    }
  });
});
