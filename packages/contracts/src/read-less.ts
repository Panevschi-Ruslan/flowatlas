/**
 * Whether one graph has read less of what a finding is about than another
 * (R256): the type by its name alone, a text that says `object`, or another
 * type of the same name. What another version of flowatlas had read so, it
 * could not have compared, and a finding there is no news of the code.
 */
import { formatTypeRef, INDEX_META, parseTypeRef, readingFor, unreadPartsOf, wholeEntry, type TypeEntry, type TypeRefAst } from '@flowatlas/core';
import { writtenWhole, type Crossing } from './check.js';
import { FILE_IN_ID } from './compared-input.js';
import { ANY_KEY, segmentsOf } from './field-path.js';
import { recordValueOf } from './stated.js';
import type { GraphLookup } from './types.js';

/** A crossing as one graph has it. */
export interface CrossingIn {
  readonly lookup: Pick<GraphLookup, 'type'>;
  readonly crossing: Pick<Crossing, 'edge' | 'direction' | 'sender' | 'receiver'>;
}

type TypeOf = (id: string) => TypeEntry | undefined;

const parsed = (ref: string): TypeRefAst => {
  try {
    return parseTypeRef(ref);
  } catch {
    return { kind: 'primitive', name: 'unknown' };
  }
};

const SAYS_NOTHING: ReadonlySet<string> = new Set(['object', 'any', 'unknown']);

/** How many names for a choice may be inside one another. */
const CHOICES = 4;

/** What stands at one place of a type. */
interface Place {
  /** What says nothing of its fields, by its text. */
  readonly open: Set<string>;
  readonly ids: Set<string>;
  readonly fields: Array<{ readonly name: string; readonly type: TypeRefAst }>;
}

const placeOf = (refs: readonly TypeRefAst[], typeOf: TypeOf): Place => {
  const place: Place = { open: new Set(), ids: new Set(), fields: [] };
  const look = (ast: TypeRefAst, depth: number): void => {
    switch (ast.kind) {
      case 'primitive':
        if (SAYS_NOTHING.has(ast.name)) place.open.add(ast.name);
        return;
      case 'array':
        return look(ast.element, depth);
      case 'tuple':
        for (const element of ast.elements) look(element, depth);
        return;
      case 'object':
        place.fields.push(...ast.fields);
        return;
      case 'union':
      case 'intersection':
        if (depth > 0) for (const member of ast.members) look(member, depth - 1);
        return;
      case 'generic': {
        const value = recordValueOf(ast);
        if (value !== undefined) place.fields.push({ name: ANY_KEY, type: value });
        return;
      }
      case 'id': {
        const entry = typeOf(formatTypeRef(ast)) ?? typeOf(ast.id);
        place.ids.add(ast.id);
        if (entry === undefined || entry.kind === 'external' || entry.kind === 'unknown' || entry.meta?.['unread'] !== undefined || unreadPartsOf(entry).length > 0) place.open.add(ast.id);
        if (entry === undefined) return;
        const { kind, fields = [], members = [], meta } = wholeEntry(entry);
        place.fields.push(...fields.map(({ name, type }) => ({ name, type: parsed(type) })));
        const index = meta?.[INDEX_META];
        if (typeof index === 'string') place.fields.push({ name: ANY_KEY, type: parsed(index) });
        if (kind !== 'enum' && depth > 0) for (const member of members) look(parsed(member), depth - 1);
        return;
      }
      default:
    }
  };
  for (const ref of refs) look(ref, CHOICES);
  return place;
};

const under = ({ fields }: Place, key: string): TypeRefAst[] => {
  const named = fields.filter(({ name }) => name === key);
  return (named.length > 0 ? named : fields.filter(({ name }) => name === ANY_KEY)).map(({ type }) => type);
};

/** What a type is called there, `#Find.Body`, where its id says so. */
const calledIn = (id: string): string | undefined => /@[^@#]*(#.+)$/.exec(id)?.[1];

/** Whether an id has the name of one that is there, and only one of the two says which type of that name it is. */
const isNamedOtherwise = (id: string, others: ReadonlySet<string>): boolean => {
  const name = id.replace(FILE_IN_ID, '');
  return !others.has(id) && [...others].some((other) => other.replace(FILE_IN_ID, '') === name && (other === name || id === name || calledIn(other) !== calledIn(id)));
};

/** `field` is where the finding is; what is above it counts, since nothing below a place that was not read was compared. */
export const isReadLess = (was: CrossingIn, now: CrossingIn, field: string): boolean => {
  const path = segmentsOf(field);
  return (['sender', 'receiver'] as const).some((end) => {
    const [before, after] = [was, now].map(({ lookup, crossing }) => {
      const { service, typeId } = crossing[end];
      const typeOf: TypeOf = (id) => readingFor(lookup.type(id), service);
      return { typeOf, refs: typeId === null || typeId === undefined ? [] : [parsed(writtenWhole(lookup, crossing, end, typeId).ref)] };
    }) as [{ typeOf: TypeOf; refs: TypeRefAst[] }, { typeOf: TypeOf; refs: TypeRefAst[] }];
    if (after.refs.length === 0) return false;
    if (before.refs.length === 0) return true;
    let [then, since] = [placeOf(before.refs, before.typeOf), placeOf(after.refs, after.typeOf)];
    for (const key of [...path, undefined]) {
      if ([...then.open].some((text) => !since.open.has(text)) || [...since.ids].some((id) => isNamedOtherwise(id, then.ids))) return true;
      if (key === undefined) return false;
      const [old, next] = [under(then, key), under(since, key)];
      // Read in full and without that field, or the finding is that this end has none.
      if (old.length === 0 || next.length === 0) return false;
      [then, since] = [placeOf(old, before.typeOf), placeOf(next, after.typeOf)];
    }
    return false;
  });
};
