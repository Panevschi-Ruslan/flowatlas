/**
 * Which type each end of an exchange means, where one declaration was read
 * more than once (R235).
 *
 * A class both ends take from one file is one type however each service read
 * it: a server's reader takes the annotations on it into account and a
 * browser's does not. Three things follow. Where each service has the class
 * under an id of its own, the two ids are one. Where only a client without the
 * annotations has it, it is compared as that client writes it. And a field an
 * annotation renames is written under whichever name the side runs a transform
 * for, which no declaration says.
 */
import {
  formatTypeRef,
  idsOfTypeRef,
  isSameDeclaration,
  declaredOf,
  makeTypeId,
  parseTypeRef,
  plainOf,
  reachIn,
  type TypeEntry,
  type TypeRefAst,
} from '@flowatlas/core';
import { diffRefs } from './compare.js';
import type { GraphLookup } from './types.js';

type TypeOf = (id: string) => TypeEntry | undefined;

/** One end: the service, and what it says it sends or takes. */
export interface End {
  readonly service: string;
  readonly ref: TypeRefAst;
}

export interface Ends {
  readonly sent: TypeRefAst;
  readonly want: TypeRefAst;
  readonly typeOf: TypeOf;
  readonly services: { readonly sender: string; readonly receiver: string };
}

/** All the types behind a reference. Made once for a check, so that a type many routes lead to is read once. */
export type ReachOf = (ref: TypeRefAst) => ReadonlySet<string>;

export const reachOver = (lookup: GraphLookup): ReachOf => {
  const reachedFrom = reachIn((id) => lookup.type(id));
  return (ref) => reachedFrom(idsOfTypeRef(ref));
};

const renamedIds = (ref: TypeRefAst, ids: ReadonlyMap<string, string>): TypeRefAst => {
  const each = (part: TypeRefAst): TypeRefAst => renamedIds(part, ids);
  switch (ref.kind) {
    case 'id':
      return { ...ref, id: ids.get(ref.id) ?? ref.id, ...(ref.args === undefined ? {} : { args: ref.args.map(each) }) };
    case 'array':
      return { ...ref, element: each(ref.element) };
    case 'union':
    case 'intersection':
      return { ...ref, members: ref.members.map(each) };
    case 'tuple':
      return { ...ref, elements: ref.elements.map(each) };
    case 'generic':
      return { ...ref, args: ref.args.map(each) };
    case 'object':
      return { ...ref, fields: ref.fields.map((field) => ({ ...field, type: each(field.type) })) };
    default:
      return ref;
  }
};

const written = (ref: string, ids: ReadonlyMap<string, string>): string => {
  try {
    return formatTypeRef(renamedIds(parseTypeRef(ref), ids));
  } catch {
    return ref;
  }
};

const parsed = (ref: string): TypeRefAst => {
  try {
    return parseTypeRef(ref);
  } catch {
    return { kind: 'primitive', name: ref };
  }
};

/** What tells a declaration outside every service apart from the others, with no service named in it. */
const placeOf = (entry: TypeEntry | undefined): string | undefined => {
  const at = declaredOf(entry)?.at;
  if (entry === undefined || at === undefined) return undefined;
  const own = `type:${entry.declaredIn.split('#')[0] as string}#`;
  return JSON.stringify([at, entry.name, entry.kind, entry.meta?.['typeArgs'] ?? []]).split(own).join('type:#');
};

/** The ids that are one declaration with another the other end has, and the one that is kept: that of the reading with the annotations. */
const sameIds = (sent: ReadonlySet<string>, want: ReadonlySet<string>, typeOf: TypeOf): Map<string, string> => {
  const ids = new Map<string, string>();
  const places = new Map<string, string>();
  for (const id of sent) {
    const place = placeOf(typeOf(id));
    if (place !== undefined) places.set(place, id);
  }
  for (const id of want) {
    const entry = typeOf(id);
    const place = placeOf(entry);
    const other = place === undefined ? undefined : places.get(place);
    if (other === undefined || other === id || !isSameDeclaration(entry as TypeEntry, typeOf(other) as TypeEntry)) continue;
    if (declaredOf(entry)?.annotated === true) ids.set(other, id);
    else ids.set(id, other);
  }
  return ids;
};

export const endsOf = (lookup: GraphLookup, reachOf: ReachOf, sender: End, receiver: End): Ends => {
  const read: TypeOf = (id) => lookup.type(id);
  const [sent, want] = [reachOf(sender.ref), reachOf(receiver.ref)];
  const plain = new Set<string>();
  for (const [end, own, other] of [
    [sender, sent, want],
    [receiver, want, sent],
  ] as const) {
    for (const id of own) if (!other.has(id) && plainOf(read(id))?.in.includes(end.service) === true) plain.add(id);
  }
  const ids = sameIds(sent, want, read);
  const typeOf: TypeOf = (id) => {
    const entry = read(id);
    const beside = plain.has(id) ? plainOf(entry) : undefined;
    const seen = entry === undefined || beside === undefined ? entry : { ...entry, fields: [...beside.fields], structuralHash: beside.structuralHash };
    if (seen === undefined || ids.size === 0) return seen;
    return {
      ...seen,
      ...(seen.fields === undefined ? {} : { fields: seen.fields.map((field) => ({ ...field, type: written(field.type, ids) })) }),
      ...(seen.members === undefined || seen.kind === 'enum' ? {} : { members: seen.members.map((member) => written(member, ids)) }),
    };
  };
  return { sent: renamedIds(sender.ref, ids), want: renamedIds(receiver.ref, ids), typeOf, services: { sender: sender.service, receiver: receiver.service } };
};

/** Whether a service has this very declaration too, read with no annotation. */
const isHeldPlain = (lookup: GraphLookup, entry: TypeEntry, service: string): boolean => {
  if (plainOf(entry)?.in.includes(service) === true) return true;
  const own = declaredOf(entry)?.at === undefined ? undefined : lookup.type(makeTypeId(service, entry.name));
  return own !== undefined && placeOf(own) === placeOf(entry) && isSameDeclaration(own, entry) && declaredOf(own)?.annotated !== true;
};

/** A field of a shape under the name it goes by there, and, where an annotation gave it that, the one it is declared under and the class. */
interface NamedField {
  readonly name: string;
  readonly type: TypeRefAst;
  readonly renamed?: { readonly from: string; readonly of: TypeEntry };
}

/** How many choices in a row are looked through; a type may name itself. */
const CHOICES = 4;

/** The fields of a shape, or of each shape of a choice; of an array, those of its element. */
const fieldsIn = (ref: TypeRefAst, typeOf: TypeOf, depth = CHOICES): NamedField[] => {
  const each = (parts: readonly TypeRefAst[]): NamedField[] => (depth === 0 ? [] : parts.flatMap((part) => fieldsIn(part, typeOf, depth - 1)));
  switch (ref.kind) {
    case 'array':
      return fieldsIn(ref.element, typeOf, depth);
    case 'union':
    case 'intersection':
      return each(ref.members);
    case 'object':
      return ref.fields.map(({ name, type }) => ({ name, type }));
    case 'id': {
      const entry = typeOf(formatTypeRef(ref)) ?? typeOf(ref.id);
      if (entry === undefined || entry.kind === 'enum') return [];
      if (entry.fields === undefined) return each((entry.members ?? []).map(parsed));
      return entry.fields.map((field) => {
        const to = field.meta?.['exposeAs'];
        const type = parsed(field.type);
        return typeof to === 'string' ? { name: to, type, renamed: { from: field.name, of: entry } } : { name: field.name, type };
      });
    }
    default:
      return [];
  }
};

const fieldsUnder = (ref: TypeRefAst, path: readonly string[], typeOf: TypeOf): NamedField[] =>
  path.reduce<NamedField[]>(
    (fields, segment) => fields.filter(({ name, renamed }) => name === segment || renamed?.from === segment).flatMap(({ type }) => fieldsIn(type, typeOf)),
    fieldsIn(ref, typeOf),
  );

/**
 * Whether a field one end lacks is there under its other name: an annotation
 * renames it in the class that stands at this very place, both ends have the
 * class, and what is written under the other name fits.
 *
 * `path` is where the field is, and `lacking` the end that does not have it.
 */
export const isUnderOtherName = (lookup: GraphLookup, { sent, want, typeOf, services }: Ends, path: readonly string[], lacking: 'sender' | 'receiver'): boolean => {
  const last = path.at(-1);
  if (last === undefined) return false;
  const [sentFields, wantFields] = [sent, want].map((ref) => fieldsUnder(ref, path.slice(0, -1), typeOf)) as [NamedField[], NamedField[]];
  const [without, having] = lacking === 'sender' ? [sentFields, wantFields] : [wantFields, sentFields];
  const isFitting = (one: NamedField | undefined, two: NamedField | undefined): boolean =>
    one !== undefined && two !== undefined && diffRefs(one.type, two.type, typeOf).diffs.every(({ kind }) => kind === 'extra_field');
  return ([[sentFields, services.receiver], [wantFields, services.sender]] as const).some(([own, other]) =>
    // Another shape of the same choice may have a field that is really called so.
    own.every(({ name, renamed }) => name !== last || renamed !== undefined) &&
    own.some(({ name, renamed }) => {
      if (renamed === undefined || (name !== last && renamed.from !== last) || !isHeldPlain(lookup, renamed.of, other)) return false;
      const otherName = name === last ? renamed.from : name;
      if (having.some((field) => field.name === otherName)) return false;
      const [here, there] = [having, without].map((fields, at) => fields.find((field) => field.name === (at === 0 ? last : otherName)));
      return lacking === 'sender' ? isFitting(there, here) : isFitting(here, there);
    }),
  );
};
