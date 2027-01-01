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
  BUILD_AGAIN_META,
  calledIn,
  formatTypeRef,
  idsOfTypeRef,
  INDEX_META,
  isSameDeclaration,
  declaredOf,
  makeTypeId,
  parseTypeRef,
  plainOf,
  reachIn,
  UNSEEN_META,
  wholeEntry,
  type Declared,
  type FileStates,
  type TypeEntry,
  type TypeRefAst,
} from '@flowatlas/core';
import { diffRefs } from './compare.js';
import { ANY_KEY } from './field-path.js';
import { recordValueOf } from './stated.js';
import { areReadApart, mapEntry, mapIds, viewsOf, type TypeOf, type Views } from './other-readings.js';
import type { GraphLookup } from './types.js';

/** One end: the service, and what it says it sends or takes. */
export interface End {
  readonly service: string;
  readonly ref: TypeRefAst;
}

export interface Ends {
  readonly sent: TypeRefAst;
  readonly want: TypeRefAst;
  readonly typeOf: TypeOf;
  /** What `typeOf` makes of ids here that it does not make of them for every two ends; empty where there is nothing. */
  readonly readAs: string;
  /** Whether an annotation gives a field of any type here another name. */
  readonly isRenaming: () => boolean;
  readonly services: { readonly sender: string; readonly receiver: string };
  /** The types as they were read, and all those the sender's and the receiver's lead to. */
  readonly read: TypeOf;
  readonly reached: readonly [sent: ReadonlySet<string>, want: ReadonlySet<string>];
}

/** All the types behind a reference. Made once for a check, so that a type many routes lead to is read once. */
export type ReachOf = (ref: TypeRefAst) => ReadonlySet<string>;

export const reachOver = (lookup: GraphLookup): ReachOf => {
  const reachedFrom = reachIn((id) => lookup.type(id));
  return (ref) => reachedFrom(idsOfTypeRef(ref));
};

const renamedIds = (ref: TypeRefAst, ids: ReadonlyMap<string, string>): TypeRefAst => mapIds(ref, (id) => ({ ...id, id: ids.get(id.id) ?? id.id }));

const parsed = (ref: string): TypeRefAst => {
  try {
    return parseTypeRef(ref);
  } catch {
    return { kind: 'primitive', name: ref };
  }
};

/** What tells a declaration outside every service apart from the others, with no service named in it. */
const placeOf = (entry: TypeEntry | undefined): string | undefined => {
  const declared = declaredOf(entry);
  // One of a package has its file told where a service may have it under another id (R256).
  const at = declared?.at ?? declared?.reading;
  if (entry === undefined || at === undefined) return undefined;
  const own = `type:${entry.declaredIn.split('#')[0] as string}#`;
  return JSON.stringify([at, entry.name, entry.kind, entry.meta?.['typeArgs'] ?? []]).split(own).join('type:#');
};

/** The ids that are one declaration with another the other end has, and the one that is kept: that of the reading with the annotations. */
const sameIds = (sent: ReadonlySet<string>, want: ReadonlySet<string>, typeOf: TypeOf): Map<string, string> => {
  const ids = new Map<string, string>();
  // One end may have it under two: by the name of its package and by a path (R262).
  const places = new Map<string, string[]>();
  for (const id of sent) {
    const place = placeOf(typeOf(id));
    if (place !== undefined) places.set(place, [...(places.get(place) ?? []), id]);
  }
  for (const id of want) {
    const entry = typeOf(id);
    const place = placeOf(entry);
    for (const other of (place === undefined ? undefined : places.get(place)) ?? []) {
      if (other === id || ids.has(id) || !isSameDeclaration(entry as TypeEntry, typeOf(other) as TypeEntry)) continue;
      if (declaredOf(entry)?.annotated === true) ids.set(other, id);
      else ids.set(id, other);
    }
  }
  return ids;
};

/** The types of a project as each service has them, made once, and only where two services have two under one id. */
interface Apart {
  readonly views: Views;
  readonly reach: ReturnType<typeof reachIn>;
}
const APART = new WeakMap<GraphLookup, Apart>();

const apartIn = (lookup: GraphLookup): Apart => {
  const known = APART.get(lookup);
  if (known !== undefined) return known;
  const views = viewsOf(lookup);
  const made = { views, reach: reachIn(views.typeOf) };
  APART.set(lookup, made);
  return made;
};

export const endsOf = (lookup: GraphLookup, reachOf: ReachOf, sender: End, receiver: End): Ends => {
  const [sent, want] = [reachOf(sender.ref), reachOf(receiver.ref)];
  if (!areReadApart(lookup, sent) && !areReadApart(lookup, want)) return meetingOf((id) => lookup.type(id), { ...sender, reached: sent }, { ...receiver, reached: want });
  const { views, reach } = apartIn(lookup);
  const seen = ({ service, ref }: End): ReachingEnd => {
    const own = views.seenBy(service, ref);
    return { service, ref: own, reached: reach(idsOfTypeRef(own)) };
  };
  return meetingOf(views.typeOf, seen(sender), seen(receiver));
};

interface ReachingEnd extends End {
  readonly reached: ReadonlySet<string>;
}

const meetingOf = (read: TypeOf, sender: ReachingEnd, receiver: ReachingEnd): Ends => {
  const [sent, want] = [sender.reached, receiver.reached];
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
    if (entry === undefined) return undefined;
    const seen = wholeEntry(beside === undefined ? entry : { ...entry, fields: [...beside.fields], structuralHash: beside.structuralHash });
    return ids.size === 0 ? seen : mapEntry(seen, (ref) => renamedIds(ref, ids));
  };
  let renaming: boolean | undefined;
  const isRenaming = (): boolean => (renaming ??= [...sent, ...want].some((id) => typeOf(id)?.fields?.some(({ meta }) => typeof meta?.['exposeAs'] === 'string') === true));
  return {
    isRenaming,
    sent: renamedIds(sender.ref, ids),
    want: renamedIds(receiver.ref, ids),
    typeOf,
    readAs: ids.size === 0 && plain.size === 0 ? '' : JSON.stringify([[...ids].sort(), [...plain].sort()]),
    services: { sender: sender.service, receiver: receiver.service },
    read,
    reached: [sent, want],
  };
};

/** The same ends with one state of each declaration they read in two (R262). */
export interface OneState {
  readonly ends: Ends;
  /** The services to build again for the two to be read in one state. */
  readonly behind: readonly string[];
}

/**
 * What both ends come to once the services are built from one state of the
 * code: the one read last stands in for the others, at both ends and under
 * every id. Nothing where the ends read each declaration they share in one
 * state.
 */
export const inOneState = ({ sent, want, typeOf, readAs, isRenaming, services, read, reached }: Ends): OneState | undefined => {
  const readings = new Map<string, Array<{ id: string; declared: Declared; behind: FileStates; end: number }>>();
  for (const [end, ids] of reached.entries()) {
    for (const id of ids) {
      const declared = declaredOf(read(id));
      const behind = declared?.behind;
      if (declared !== undefined && behind !== undefined) readings.set(behind.of, [...(readings.get(behind.of) ?? []), { id, declared, behind, end }]);
    }
  }
  const ids = new Map<string, string>();
  const behind = new Set<string>();
  for (const all of readings.values()) {
    const places = new Set(all.map(({ behind: { states }, declared }) => states.indexOf(declared.reading as string)));
    if (places.size < 2 || new Set(all.map(({ end }) => end)).size < 2) continue;
    const last = Math.min(...places);
    const ofLast = all.filter(({ behind: { states }, declared }) => states[last] === declared.reading);
    const { id: kept, behind: said } = ofLast.find(({ declared }) => declared.annotated === true) ?? (ofLast[0] as (typeof ofLast)[number]);
    for (const { id } of all) if (id !== kept) ids.set(id, kept);
    for (const service of said.in) behind.add(service);
  }
  if (ids.size === 0) return undefined;
  const placed = (ref: TypeRefAst): TypeRefAst => renamedIds(ref, ids);
  return {
    ends: {
      sent: placed(sent),
      want: placed(want),
      typeOf: (id) => {
        const entry = typeOf(id);
        return entry === undefined ? undefined : mapEntry(entry, placed);
      },
      // An id in it means another type than it does in two states, so nothing found out there answers here.
      readAs: JSON.stringify([...(readAs === '' ? [[], []] : (JSON.parse(readAs) as unknown[])), [...ids].sort()]),
      isRenaming,
      services,
      read,
      reached,
    },
    behind: endsAmong(services, behind),
  };
};

/** Those of the two services of an exchange that are among some, each once. */
const endsAmong = ({ sender, receiver }: Ends['services'], some: ReadonlySet<string>): string[] => [...new Set([sender, receiver])].filter((service) => some.has(service));

/** The services to build again for a type of a listed package that both ends lead to under one id, which has the state read last (R262). */
export const listedBehind = ({ services, read, reached: [sent, want] }: Ends): readonly string[] =>
  endsAmong(services, new Set([...sent].filter((id) => want.has(id)).flatMap((id) => (read(id)?.meta?.[BUILD_AGAIN_META] as string[] | undefined) ?? [])));

/** Whether a service has this very declaration too, read with no annotation. */
const isHeldPlain = (lookup: GraphLookup, entry: TypeEntry, service: string): boolean => {
  const declared = declaredOf(entry);
  if ([plainOf(entry)?.in, declared?.takenBy, declared?.behind?.plain].some((by) => by?.includes(service) === true)) return true;
  const own = declaredOf(entry)?.at === undefined ? undefined : lookup.type(makeTypeId(service, entry.name));
  return own !== undefined && placeOf(own) === placeOf(entry) && isSameDeclaration(own, entry) && declaredOf(own)?.annotated !== true;
};

/** A field of a shape under the name it goes by there, and, where an annotation gave it that, the one it is declared under and the class. */
interface NamedField {
  readonly name: string;
  /** The services that saw no annotation on it for having its class out of a build, or `true` where the class is a service's own (R256). */
  readonly unseen?: readonly string[] | true;
  readonly type: TypeRefAst;
  readonly renamed?: { readonly from: string; readonly of: TypeEntry };
  /** The type it is a field of, where that has a name. */
  readonly in?: TypeEntry;
  /** The class, where it came out of what was built of another service (R262). */
  readonly built?: TypeEntry;
}

/** Whether a field stands in a build of the class another one is of: an earlier state of it, as far as is known. */
const isBuiltOf = ({ built }: NamedField, of: TypeEntry): boolean => built !== undefined && calledIn(built) === calledIn(of) && declaredOf(built)?.builtOf === of.declaredIn.split('#')[0];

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
    case 'generic': {
      const value = recordValueOf(ref);
      return value === undefined ? [] : [{ name: ANY_KEY, type: value }];
    }
    case 'id': {
      const entry = typeOf(formatTypeRef(ref)) ?? typeOf(ref.id);
      if (entry === undefined || entry.kind === 'enum') return [];
      const index = entry.meta?.[INDEX_META];
      const others: NamedField[] = typeof index === 'string' ? [{ name: ANY_KEY, type: parsed(index) }] : [];
      if (entry.fields === undefined) return [...each((entry.members ?? []).map(parsed)), ...others];
      const named = entry.fields.map((field): NamedField => {
        const to = field.meta?.['exposeAs'];
        const type = parsed(field.type);
        const said = {
          in: entry,
          ...(field.meta?.[UNSEEN_META] === true ? { unseen: (entry.meta?.[UNSEEN_META] as string[] | undefined) ?? (true as const) } : {}),
          ...(declaredOf(entry)?.builtOf === undefined ? {} : { built: entry }),
        };
        return typeof to === 'string' ? { name: to, type, renamed: { from: field.name, of: entry }, ...said } : { name: field.name, type, ...said };
      });
      return [...named, ...others];
    }
    default:
      return [];
  }
};

const fieldsUnder = (ref: TypeRefAst, path: readonly string[], typeOf: TypeOf): NamedField[] =>
  path.reduce<NamedField[]>((fields, segment) => {
    const named = fields.filter(({ name, renamed }) => name === segment || renamed?.from === segment);
    // Where one end names the key, a record at the other has it under any.
    const under = named.length > 0 ? named : fields.filter(({ name }) => name === ANY_KEY);
    return under.flatMap(({ type }) => fieldsIn(type, typeOf));
  }, fieldsIn(ref, typeOf));

/**
 * Whether the receiver wants a field of a class it has from a package's build
 * alone: an annotation may say that it can be left out, and a build shows none
 * (R256).
 */
export const isWantedUnseen = ({ want, typeOf, services }: Ends, path: readonly string[]): boolean =>
  fieldsUnder(want, path.slice(0, -1), typeOf).some(({ name, unseen }) => name === path.at(-1) && (unseen === true || unseen?.includes(services.receiver) === true));

/** A class one end has at a place that the other service read in another state, and has nothing of there under its name. */
export interface WrittenOut {
  readonly of: string;
  /** The service whose type there may be written out of the class. */
  readonly service: string;
  /** Which of the two read the earlier state is not known. */
  readonly isBoth: boolean;
}

/**
 * Whether what is wrong at a place may come of a class the other service read
 * in an earlier state (R262): `interface Mine extends Order` has the fields
 * `Order` had then, and is a type of its own that no comparison in one state
 * takes for the class.
 */
export const writtenOutOf = ({ sent, want, typeOf, services }: Ends, path: readonly string[]): WrittenOut | undefined => {
  const [sentFields, wantFields] = [sent, want].map((ref) => fieldsUnder(ref, path.slice(0, -1), typeOf)) as [NamedField[], NamedField[]];
  const stateOf = (field: NamedField): FileStates | undefined => declaredOf(field.in)?.behind;
  for (const [own, facing, mine, service] of [
    [wantFields, sentFields, services.receiver, services.sender],
    [sentFields, wantFields, services.sender, services.receiver],
  ] as const) {
    for (const field of own) {
      const behind = field.name === path.at(-1) ? stateOf(field) : undefined;
      if (behind?.in.includes(service) !== true || facing.some((other) => stateOf(other)?.of === behind.of)) continue;
      return { of: (field.in as TypeEntry).name, service, isBoth: behind.in.includes(mine) };
    }
  }
  return undefined;
};

/**
 * Whether a field one end lacks is there under its other name: an annotation
 * renames it in the class that stands at this very place, both ends have the
 * class, and what is written under the other name fits.
 *
 * `path` is where the field is, and `lacking` the end that does not have it.
 */
export const isUnderOtherName = (lookup: GraphLookup, { sent, want, typeOf, services, isRenaming }: Ends, path: readonly string[], lacking: 'sender' | 'receiver'): boolean => {
  const last = path.at(-1);
  if (last === undefined || !isRenaming()) return false;
  const [sentFields, wantFields] = [sent, want].map((ref) => fieldsUnder(ref, path.slice(0, -1), typeOf)) as [NamedField[], NamedField[]];
  const [without, having] = lacking === 'sender' ? [sentFields, wantFields] : [wantFields, sentFields];
  const isFitting = (one: NamedField | undefined, two: NamedField | undefined): boolean =>
    one !== undefined && two !== undefined && diffRefs(one.type, two.type, typeOf).diffs.every(({ kind }) => kind === 'extra_field');
  return ([[sentFields, services.receiver, wantFields], [wantFields, services.sender, sentFields]] as const).some(([own, other, facing]) =>
    // Another shape of the same choice may have a field that is really called so.
    own.every(({ name, renamed }) => name !== last || renamed !== undefined) &&
    own.some(({ name, renamed }) => {
      if (renamed === undefined || (name !== last && renamed.from !== last)) return false;
      if (!isHeldPlain(lookup, renamed.of, other) && !facing.some((field) => isBuiltOf(field, renamed.of))) return false;
      const otherName = name === last ? renamed.from : name;
      if (having.some((field) => field.name === otherName)) return false;
      const [here, there] = [having, without].map((fields, at) => fields.find((field) => field.name === (at === 0 ? last : otherName)));
      return lacking === 'sender' ? isFitting(there, here) : isFitting(here, there);
    }),
  );
};
