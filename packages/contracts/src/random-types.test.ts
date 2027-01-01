import { parseTypeRef, type TypeEntry, type TypeRegistry } from '@flowatlas/core';
import { describe, expect, it } from 'vitest';
import { diffRefs, TOO_MANY_TYPES, type CompareResult, type SharedReadings } from './compare.js';
import { DEFAULT_DEPTH } from './types.js';

/**
 * Small types that lead to each other in every form a reference has, made at
 * random with fixed seeds (R259), against an answer worked out here in the
 * plainest way there is: it knows nothing of how the comparison goes about it.
 */
type Expr =
  | { readonly is: 'value'; readonly name: string }
  | { readonly is: 'type' | 'choice'; readonly at: number }
  | { readonly is: 'places'; readonly before: readonly Expr[]; readonly rest?: Expr }
  | { readonly is: 'either'; readonly arms: readonly Expr[] }
  | { readonly is: 'both'; readonly parts: readonly Expr[] }
  | { readonly is: 'object'; readonly fields: Fields }
  | { readonly is: 'record' | 'promise'; readonly of: Expr };

interface Field {
  readonly type: Expr;
  readonly isOptional?: boolean;
}
type Fields = Readonly<Record<string, Field>>;

/** What one repository declares: its shapes, and the choices it gives a name. */
interface Declared {
  readonly types: readonly Fields[];
  readonly choices: ReadonlyArray<readonly Expr[]>;
}

const NOTHING: Expr = { is: 'value', name: 'undefined' };
const isNothing = (type: Expr): boolean => type.is === 'value' && type.name === 'undefined';

const randomOf = (seed: number) => {
  let last = seed;
  const below = (count: number): number => {
    last = (Math.imul(last, 1664525) + 1013904223) >>> 0;
    return Math.floor((last / 2 ** 32) * count);
  };
  return { below, oneOf: <T>(all: readonly T[]): T => all[below(all.length)] as T };
};

const TYPES = 4;
const CHOICES = 2;

const declaredBy = (seed: number): Declared => {
  const { below, oneOf } = randomOf(seed);
  const value = (): Expr => ({ is: 'value', name: oneOf(['string', 'number', "'a'", "'b'"]) });
  const type = (): Expr => ({ is: 'type', at: below(TYPES) });
  const made = (depth: number): Expr => {
    const next = (): Expr => (depth === 0 ? type() : made(depth - 1));
    return oneOf<() => Expr>([
      type,
      type,
      () => ({ is: 'choice', at: below(CHOICES) }),
      () => ({ is: 'places', before: [], rest: next() }),
      () => ({ is: 'places', before: [value(), next()] }),
      () => ({ is: 'places', before: [value(), { is: 'either', arms: [next(), NOTHING] }] }),
      () => ({ is: 'places', before: [next()], rest: next() }),
      () => ({ is: 'either', arms: [type(), type()] }),
      () => ({ is: 'either', arms: [type(), next(), value()] }),
      () => ({ is: 'both', parts: [type(), { is: 'object', fields: { also: { type: next() } } }] }),
      () => ({ is: 'both', parts: [{ is: 'either', arms: [type(), type()] }, { is: 'object', fields: { also: { type: value() } } }] }),
      () => ({ is: 'object', fields: { in: { type: next() } } }),
      () => ({ is: 'record', of: next() }),
      () => ({ is: 'promise', of: next() }),
    ])();
  };
  return {
    types: Array.from({ length: TYPES }, (_, at): Fields => ({
      ...(below(2) === 0 ? {} : { kind: { type: { is: 'value', name: `'${at}'` } } }),
      leaf: { type: { is: 'value', name: 'string' } },
      ...Object.fromEntries(Array.from({ length: below(3) }, (__, own) => [`to${own}`, { type: made(2), isOptional: below(3) === 0 }])),
    })),
    choices: Array.from({ length: CHOICES }, (_, at): Expr[] => {
      const self: Expr = { is: 'choice', at };
      return [type(), ...oneOf<Expr[]>([[type()], [value(), { is: 'places', before: [], rest: self }], [{ is: 'record', of: self }], [{ is: 'places', before: [], rest: self }, { is: 'record', of: self }, value()]])];
    }),
  };
};

const fieldsHeld = (declared: Declared, type: Expr): { fields: Fields; index?: Expr } | undefined => {
  if (type.is === 'type') return { fields: declared.types[type.at] as Fields };
  if (type.is === 'object') return { fields: type.fields };
  if (type.is === 'record') return { fields: {}, index: type.of };
  if (type.is !== 'both') return undefined;
  const parts = type.parts.map((part) => fieldsHeld(declared, part));
  return parts.includes(undefined) ? undefined : { fields: Object.assign({}, ...parts.map((part) => part?.fields)) as Fields };
};

/** The shapes a type may be, with a choice in an intersection brought to the outside. */
const armsOf = (declared: Declared, type: Expr): readonly Expr[] | undefined => {
  if (type.is === 'either') return type.arms;
  if (type.is === 'choice') return declared.choices[type.at];
  if (type.is !== 'both') return undefined;
  const [first, ...others] = type.parts as [Expr, ...Expr[]];
  return armsOf(declared, first)?.map((arm): Expr => ({ is: 'both', parts: [arm, ...others] }));
};

/** Every two types there are to ask of, each taken to fit until one step says it does not, again and again until none does. */
const doFit = (sent: Declared, wanted: Declared, first: Expr): boolean => {
  const all = new Map<string, readonly [Expr, Expr]>();
  const wrong = new Set<string>();
  const fits = (own: Expr, other: Expr): boolean => {
    const key = JSON.stringify([own, other]);
    all.set(key, all.get(key) ?? [own, other]);
    return !wrong.has(key);
  };
  const present = (type: Expr): Expr => (type.is === 'either' && type.arms.some(isNothing) ? { is: 'either', arms: type.arms.filter((arm) => !isNothing(arm)) } : type);
  const isOptional = (type: Expr): boolean => type.is === 'either' && type.arms.some(isNothing);
  const step = (own: Expr, other: Expr): boolean => {
    const [arms, others] = [armsOf(sent, own), armsOf(wanted, other)];
    if (arms !== undefined) return arms.every((arm) => fits(arm, other));
    if (others !== undefined) return others.some((arm) => fits(own, arm));
    if (own.is === 'value' || other.is === 'value') return own.is === 'value' && other.is === 'value' && (own.name === other.name || (own.name.startsWith("'") && other.name === 'string'));
    if (own.is === 'promise' || other.is === 'promise') return own.is === 'promise' && other.is === 'promise' && fits(own.of, other.of);
    if (own.is === 'places' || other.is === 'places') {
      if (own.is !== 'places' || other.is !== 'places') return false;
      const count = Math.max(own.before.length, other.before.length);
      const before = Array.from({ length: count }, (_, at) => at).every((at) => {
        const [have, want] = [own.before[at] ?? own.rest, other.before[at] ?? other.rest];
        if (want === undefined) return true;
        return have === undefined ? isOptional(want) : fits(present(have), present(want));
      });
      return before && (own.rest === undefined || other.rest === undefined || fits(own.rest, other.rest));
    }
    const [have, want] = [fieldsHeld(sent, own), fieldsHeld(wanted, other)];
    if (have === undefined || want === undefined) return false;
    const names = Object.entries(want.fields).every(([name, field]) => {
      const there = have.fields[name];
      return there === undefined ? field.isOptional === true || have.index !== undefined : fits(there.type, field.type);
    });
    const { index } = want;
    if (index === undefined) return names;
    return names && Object.values(have.fields).every(({ type }) => fits(type, index)) && (have.index === undefined || fits(have.index, index));
  };
  fits(first, first);
  for (let before = -1; before !== wrong.size + all.size; ) {
    before = wrong.size + all.size;
    for (const [key, [own, other]] of all) if (!wrong.has(key) && !step(own, other)) wrong.add(key);
  }
  return fits(first, first);
};

/** `turned` writes the same with fields, arms and declarations the other way round. */
const written = (repo: string, declared: Declared, turned = false): TypeRegistry => {
  const inOrder = <T>(all: readonly T[]): readonly T[] => (turned ? [...all].reverse() : all);
  const text = (type: Expr): string => {
    switch (type.is) {
      case 'value':
        return type.name;
      case 'type':
        return `type:${repo}#T${type.at}`;
      case 'choice':
        return `type:${repo}#Choice${type.at}`;
      case 'places': {
        const rest = type.rest === undefined ? undefined : `(${text(type.rest)})[]`;
        return type.before.length === 0 && rest !== undefined ? rest : `[${[...type.before.map(text), ...(rest === undefined ? [] : [`...${rest}`])].join(',')}]`;
      }
      case 'either':
        return inOrder(type.arms).map(text).join('|');
      case 'both':
        return type.parts.map((part) => `(${text(part)})`).join('&');
      case 'object':
        return `{${inOrder(Object.entries(type.fields)).map(([name, field]) => `${name}:${text(field.type)}`).join(',')}}`;
      case 'record':
        return `Record<string,${text(type.of)}>`;
      case 'promise':
        return `Promise<${text(type.of)}>`;
    }
  };
  const entry = (name: string, own: Pick<TypeEntry, 'kind'> & Partial<TypeEntry>): [string, TypeEntry] => [`type:${repo}#${name}`, { name, declaredIn: `${repo}#src/types.ts`, structuralHash: `${repo}${name}`, ...own }];
  return Object.fromEntries(
    inOrder([
      ...declared.types.map((fields, at) => entry(`T${at}`, { kind: 'object', fields: inOrder(Object.entries(fields)).map(([name, field]) => ({ name, type: text(field.type), optional: field.isOptional === true })) })),
      ...declared.choices.map((arms, at) => entry(`Choice${at}`, { kind: 'union', members: inOrder(arms).map(text) })),
    ]),
  );
};

/** One thing at one end that is another there. */
const changed = (declared: Declared, seed: number): Declared => {
  const { below, oneOf } = randomOf(seed + 77);
  const at = below(TYPES);
  const how = oneOf<(fields: Fields) => Fields>([
    (fields) => ({ ...fields, leaf: { type: { is: 'value', name: 'number' } } }),
    (fields) => ({ ...fields, more: { type: { is: 'value', name: 'string' } } }),
    ({ leaf: _leaf, ...fields }) => fields,
  ]);
  return { ...declared, types: declared.types.map((fields, own) => (own === at ? how(fields) : fields)) };
};

const FIRST: Expr = { is: 'type', at: 0 };
const compared = (sent: Declared, wanted: Declared, isWhole: boolean, turned = false, mostPairs?: number): CompareResult => {
  const types = { ...written('web', sent, turned), ...written('desk', wanted, turned) };
  return diffRefs(parseTypeRef('type:web#T0'), parseTypeRef('type:desk#T0'), (id) => types[id], isWhole ? { isWhole, ...(mostPairs === undefined ? {} : { mostPairs }) } : { depth: DEFAULT_DEPTH });
};
const isBreak = ({ kind }: { kind: string }): boolean => kind === 'missing_required' || kind === 'type_mismatch';
/** A type is quoted the way it was written, so only which words are in it is compared. */
const wordsOf = (type: string | null | undefined): string => (type ?? '').replace(/\b(also|in):/g, '$1 ').split(/[^\w:#']+/).sort().join(' ');
const said = ({ diffs }: CompareResult): string[] => diffs.map(({ kind, path, expected, actual, elsewhere }) => JSON.stringify([kind, path, wordsOf(expected), wordsOf(actual), elsewhere])).sort();

/** In the last one two arms of a choice with a name are as far from what is sent, and the first of them was meant. */
const SEEDS = [...Array.from({ length: 400 }, (_, at) => at + 2501), 905841];

describe('types made at random, which lead to each other in every form (R259)', { timeout: 60_000 }, () => {
  it('have nothing said of them where both ends declare them alike, to their end and as deep as asked', () => {
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      for (const isWhole of [true, false]) expect(said(compared(declared, declared, isWhole)), `seed ${seed}, whole ${isWhole}`).toEqual([]);
    }
  });

  it('break where one thing is another at one end and what is sent does not fit, and nowhere else', () => {
    let count = 0;
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      const other = changed(declared, seed);
      for (const [sent, wanted] of [[declared, other], [other, declared]] as const) {
        const isRight = doFit(sent, wanted, FIRST);
        count += Number(!isRight);
        expect(compared(sent, wanted, true).diffs.some(isBreak), `seed ${seed}`).toBe(!isRight);
        // As deep as asked is not always deep enough to find it, which is no reason to find what is not there.
        if (isRight) expect(compared(sent, wanted, false).diffs.filter(isBreak), `seed ${seed}, as deep as asked`).toEqual([]);
      }
    }
    // Some of either, or this tells nothing.
    expect(count).toBeGreaterThan(SEEDS.length / 4);
    expect(count).toBeLessThan(SEEDS.length * 1.75);
  });

  it('have the same said of them whatever was compared before, with room for all of it and without', () => {
    let cut = 0;
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      const types = { ...written('web', declared), ...written('desk', changed(declared, seed)) };
      const readings: SharedReadings = new Map();
      for (const mostPairs of [undefined, 3, 12]) {
        for (let at = 0; at < TYPES; at += 1) {
          const options = { isWhole: true, ...(mostPairs === undefined ? {} : { mostPairs }) };
          const [alone, beside] = [{}, { shared: { readings, of: '' } }].map((more) => diffRefs(parseTypeRef(`type:web#T${at}`), parseTypeRef(`type:desk#T${at}`), (id) => types[id], { ...options, ...more }));
          expect(beside, `seed ${seed}, T${at}, most ${mostPairs}`).toEqual(alone);
          cut += Number(alone?.rulesApplied.some((rule) => rule.startsWith(TOO_MANY_TYPES)));
        }
      }
    }
    expect(cut).toBeGreaterThan(SEEDS.length);
  });

  it('break nowhere they would not, and say that they were not looked at, where there are more than are asked', () => {
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      const other = changed(declared, seed);
      for (const [sent, wanted] of [[declared, declared], [declared, other], [other, declared]] as const) {
        const isRight = doFit(sent, wanted, FIRST);
        for (const mostPairs of [2, 5, 9]) {
          const { diffs, rulesApplied } = compared(sent, wanted, true, false, mostPairs);
          if (isRight) expect(diffs.filter(isBreak), `seed ${seed}, most ${mostPairs}`).toEqual([]);
          else expect(diffs.some(isBreak) || rulesApplied.some((rule) => rule.startsWith(TOO_MANY_TYPES)), `seed ${seed}, most ${mostPairs}`).toBe(true);
        }
      }
    }
  });

  it('have the same said of them in whatever order they are declared, with their fields and arms in any order', () => {
    for (const seed of SEEDS) {
      const declared = declaredBy(seed);
      const other = changed(declared, seed);
      expect(said(compared(declared, other, true, true)), `seed ${seed}`).toEqual(said(compared(declared, other, true)));
    }
  });
});
