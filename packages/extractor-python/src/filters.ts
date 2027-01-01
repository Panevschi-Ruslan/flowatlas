/**
 * What a route leaves out of its answer by name (P438): `response_model_include`
 * and `response_model_exclude`.
 *
 * A set of names is of the value it is written for and not of what is in it.
 * FastAPI on version 1 of Pydantic hands it on to every item of a list all the
 * same; version 2 asks a list for the numbers of its items, so names there leave
 * nothing out. `__all__` is every item in version 2, and in version 1 only
 * inside a model.
 */
import { literalOf } from './annotations.js';
import type { Major } from './pydantic-version.js';
import type { Expression } from './syntax/index.js';

export type Filter = ReadonlyMap<string, Filter | 'whole'>;

export interface Filters {
  readonly include?: Filter | undefined;
  readonly exclude?: Filter | undefined;
}

/** Where a filter meets a value, and which version applies it. */
export interface Meeting {
  readonly major: Major;
  readonly isSure: boolean;
  /** Not inside a model: version 1 leaves what is there to FastAPI. */
  readonly isOutside: boolean;
}

/** What of a filter goes on to what is inside, or why that is not known. */
export type Onward = { readonly filters: Filters } | { readonly lost: string };

const EVERY = '__all__';
const NOTHING: Onward = { filters: {} };
const BY_VERSION: Onward = { lost: 'what the route leaves out of its answer depends on the version of Pydantic, which nothing says' };
const EMPTY: Onward = { lost: 'what the route leaves out of its answer is every item of a list or a dict in it' };
const UNEVEN: Onward = { lost: 'the route leaves something out of one item of its answer and not of the others' };
const UNORDERED: Onward = { lost: 'the route leaves names out of a set in its answer, which nothing promises to work' };
const REFUSED: Onward = { lost: 'the route leaves names out of a list in its answer, which version 1 of Pydantic refuses' };

/** A filter as written out: names, or names with a filter for what each holds. */
export const filterOf = (value: Expression, isTop = true): Filter | undefined => {
  const found = new Map<string, Filter | 'whole'>();
  if (value.kind === 'set' || (isTop && (value.kind === 'list' || value.kind === 'tuple'))) {
    for (const each of value.items) {
      const name = literalOf(each);
      if (typeof name !== 'string') return undefined;
      found.set(name, 'whole');
    }
    return found;
  }
  if (value.kind !== 'dict') return undefined;
  for (const { key, value: inner } of value.entries) {
    const name = key === undefined ? undefined : literalOf(key);
    const isWhole = inner.kind === 'constant' && (inner.text === 'True' || inner.text === '...');
    const read = isWhole ? 'whole' : filterOf(inner, false);
    if (typeof name !== 'string' || read === undefined) return undefined;
    found.set(name, read);
  }
  return found;
};

const each = ({ include, exclude }: Filters): readonly Filter[] => [include, exclude].filter((filter) => filter !== undefined);
const hasEvery = (filters: Filters): boolean => each(filters).some((filter) => filter.has(EVERY));
const isNested = (filters: Filters): boolean => each(filters).some((filter) => [...filter].some(([name, inner]) => name !== EVERY && inner !== 'whole'));

const nestedIn = (filter: Filter | undefined, name: string): Filter | undefined => {
  const inner = filter?.get(name);
  return inner === 'whole' ? undefined : inner;
};

/** What an item of a list is left without. */
export const ofItems = (filters: Filters, { major, isSure, isOutside }: Meeting, isSet: boolean): Onward => {
  const { include, exclude } = filters;
  if (include === undefined && exclude === undefined) return NOTHING;
  if (!isSure) return BY_VERSION;
  if (major === 1 && isOutside) return { filters };
  // Version 2 hands a filter for a set on to its items as it is, which is no promise of it.
  if (isSet) return UNORDERED;
  if (exclude?.get(EVERY) === 'whole' || (include !== undefined && !include.has(EVERY))) return EMPTY;
  if (exclude !== undefined && !exclude.has(EVERY) && major === 1) return REFUSED;
  return { filters: { include: nestedIn(include, EVERY), exclude: nestedIn(exclude, EVERY) } };
};

/** What a value of a dict is left without; which keys there are is claimed by nobody. */
export const ofValues = (filters: Filters, { major, isSure }: Meeting): Onward => {
  if (isNested(filters)) return UNEVEN;
  if (!hasEvery(filters)) return NOTHING;
  if (!isSure) return BY_VERSION;
  if (major === 1) return NOTHING;
  if (filters.exclude?.get(EVERY) === 'whole') return EMPTY;
  return { filters: { include: nestedIn(filters.include, EVERY), exclude: nestedIn(filters.exclude, EVERY) } };
};

/** Why a filter cannot be applied to the fields of a class, where it cannot; `isModel` where the class is one of Pydantic's own. */
export const whyNotOfFields = (filters: Filters, { major, isSure }: Meeting, isModel: boolean): string | undefined => {
  if (hasEvery(filters) && (major === 2 || !isSure)) return 'the route leaves something out of its answer by __all__, where there is no list';
  // Version 1 has made a dict of anything else by then, and takes a name with more in it for the name alone.
  return isNested(filters) && !isModel && (major === 1 || !isSure) ? 'the route leaves out something inside a field of what is no model' : undefined;
};

/** What a field is left without; nothing where the field itself is left out. */
export const ofField = ({ include, exclude }: Filters, name: string): Filters | undefined =>
  (include !== undefined && !include.has(name)) || exclude?.get(name) === 'whole' ? undefined : { include: nestedIn(include, name), exclude: nestedIn(exclude, name) };
