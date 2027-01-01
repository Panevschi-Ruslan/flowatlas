/**
 * The types an exchange leads to as each of its ends has them, where one id
 * means two things (R256).
 *
 * A package may declare two types of one name in two files, and two
 * repositories may each have a package of one name. Services then have
 * different types under one id. Each end is given its own, under an id that is
 * told from the other's, so that what follows compares two types as it does
 * any two.
 */
import { formatTypeRef, INDEX_META, KNOWN_META, parseTypeRef, plainOf, PLAIN_META, READ_FROM_META, readingsOf, USES_META, type Known, type TypeEntry, type TypeRefAst, type Use } from '@flowatlas/core';
import type { GraphLookup } from './types.js';

export type TypeOf = (id: string) => TypeEntry | undefined;

/** A reference with every id in it changed, however deep; `change` is given one whose arguments are changed already, and as it was. */
export const mapIds = (ref: TypeRefAst, change: (id: IdRef, was: IdRef) => IdRef): TypeRefAst => {
  const each = (part: TypeRefAst): TypeRefAst => mapIds(part, change);
  switch (ref.kind) {
    case 'id':
      return change({ ...ref, ...(ref.args === undefined ? {} : { args: ref.args.map(each) }) }, ref);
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

type IdRef = Extract<TypeRefAst, { kind: 'id' }>;

/** A written reference, changed; one the grammar cannot read is left as it is. */
export const mapWritten = (ref: string, change: (ref: TypeRefAst) => TypeRefAst): string => {
  try {
    return formatTypeRef(change(parseTypeRef(ref)));
  } catch {
    return ref;
  }
};

/** An entry with every reference in it changed, those that are known beside its text among them (R259). */
export const mapEntry = (entry: TypeEntry, change: (ref: TypeRefAst) => TypeRefAst): TypeEntry => {
  const written = (ref: string): string => mapWritten(ref, change);
  const { extends: bases, [INDEX_META]: index, [KNOWN_META]: known, [USES_META]: uses } = entry.meta ?? {};
  const { fields, added, members, index: under } = (known ?? {}) as Known;
  const meta = {
    ...(Array.isArray(bases) ? { extends: (bases as string[]).map(written) } : {}),
    ...(typeof index === 'string' ? { [INDEX_META]: written(index) } : {}),
    ...(known === undefined
      ? {}
      : {
          [KNOWN_META]: {
            ...(fields === undefined ? {} : { fields: Object.fromEntries(Object.entries(fields).map(([name, ref]) => [name, written(ref)])) }),
            ...(added === undefined ? {} : { added: added.map((field) => ({ ...field, type: written(field.type) })) }),
            ...(members === undefined ? {} : { members: members.map(written) }),
            ...(under === undefined ? {} : { index: written(under) }),
          } satisfies Known,
        }),
    ...(Array.isArray(uses) ? { [USES_META]: (uses as Use[]).map((use) => (use.known === undefined ? use : { ...use, known: written(use.known) })) } : {}),
  };
  return {
    ...entry,
    ...(entry.fields === undefined ? {} : { fields: entry.fields.map((field) => ({ ...field, type: written(field.type) })) }),
    ...(entry.members === undefined || entry.kind === 'enum' ? {} : { members: entry.members.map(written) }),
    ...(Object.keys(meta).length === 0 ? {} : { meta: { ...entry.meta, ...meta } }),
  };
};

export interface Views {
  readonly typeOf: TypeOf;
  /** What a service wrote, in the ids that are its own. */
  readonly seenBy: (service: string, ref: TypeRefAst) => TypeRefAst;
}

/** `type:orders#Order` → `orders`. */
const scopeOf = (id: string): string => /^type:([^#]+)#/.exec(id)?.[1] ?? '';

export const viewsOf = (lookup: GraphLookup): Views => {
  /** What stands under an id made here, and whose ids it is written in. */
  const made = new Map<string, TypeEntry>();
  const known = new Map<string, TypeEntry | undefined>();

  const otherOf = (entry: TypeEntry | undefined, service: string): { entry: TypeEntry; of: string } | undefined => {
    const other = readingsOf(entry).find((each) => each.in.includes(service));
    return other === undefined ? undefined : { entry: other.type, of: other.in[0] as string };
  };

  const seenBy = (service: string, ref: TypeRefAst): TypeRefAst =>
    mapIds(ref, (id, was) => {
      const key = formatTypeRef(was);
      const [whole, template] = [lookup.type(key), id.args === undefined ? undefined : lookup.type(was.id)];
      const [other, otherTemplate] = [otherOf(whole, service), otherOf(template, service)];
      const of = other?.of ?? otherTemplate?.of;
      const own = of === undefined ? id : { ...id, id: `${id.id}@${of}` };
      const [entry, its] = [other?.entry ?? whole, otherTemplate?.entry ?? template];
      const name = formatTypeRef(own);
      if (name !== key && entry !== undefined) made.set(name, entry);
      if (own.id !== was.id && its !== undefined) made.set(own.id, its);
      return own;
    });

  const typeOf: TypeOf = (id) => {
    if (known.has(id)) return known.get(id);
    const entry = made.get(id) ?? lookup.type(id);
    const from = entry?.meta?.[READ_FROM_META];
    const seen = entry === undefined ? undefined : mapEntry(entry, (ref) => seenBy(typeof from === 'string' ? from : scopeOf(id), ref));
    const plain = plainOf(seen);
    const placed =
      seen === undefined || plain === undefined
        ? seen
        : { ...seen, meta: { ...seen.meta, [PLAIN_META]: { ...plain, fields: plain.fields.map((field) => ({ ...field, type: mapWritten(field.type, (ref) => seenBy(plain.in[0] as string, ref)) })) } } };
    known.set(id, placed);
    return placed;
  };

  return { typeOf, seenBy };
};

/** Whether any of these ids means something else to another service. */
export const areReadApart = (lookup: GraphLookup, ids: Iterable<string>): boolean => {
  for (const id of ids) if (readingsOf(lookup.type(id)).length > 0) return true;
  return false;
};
