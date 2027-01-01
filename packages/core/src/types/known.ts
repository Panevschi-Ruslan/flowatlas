/**
 * What is known of a type beside its text (R259).
 *
 * The text of a `Record<string, Order>`, of an object with any keys and of one
 * whose keys are listed in a type, `Record<'x' | 'y', Order>`, is `object`, and
 * that of `[string, ...Order[]]` says nothing of the three dots. Ids and hashes
 * are made of these texts, so they stay as they are, and an entry has the rest
 * in its `meta`. Whoever compares two types asks for the whole entry.
 */
import { createHash } from 'node:crypto';
import { makeTypeId } from '../ids.js';
import type { TypeEntry, TypeField } from '../model/types.js';
import { inPlaceName } from './behind.js';
import { formatTypeRef, parseTypeRef, type TypeRef, type TypeRefAst } from './type-ref.js';

export const KNOWN_META = 'known';

/** Where an entry has the hash of all of it, where that is more than `structuralHash` is made of. */
export const KNOWN_HASH_META = 'knownHash';

/** Where a whole entry has the type of what is under any other key than those of its fields. */
export const INDEX_META = 'index';

/** Where the entry of a type written in place has who writes it: its text is all it has for a name, and many may write the same. */
export const USES_META = 'uses';

export interface Known {
  /** The references of some fields, whole. */
  readonly fields?: Readonly<Record<string, TypeRef>>;
  /** Fields that are declared nowhere but in the keys of a type. */
  readonly added?: readonly TypeField[];
  /** All members, where one of them is more than its text. */
  readonly members?: readonly TypeRef[];
  readonly index?: TypeRef;
}

/** One place a type is written at that is in no other type. */
export interface Use {
  /** `src/client.ts:Client.load`, the function it is in. */
  readonly at: string;
  /** What it is there: what the function gives back (`returns`), a parameter by its number, a `value` that is written, the `answer` a call is read as, or a `type`. */
  readonly as: string;
  /** The calls it is in, `12:5` each, where the function has another of its kind that is another type. */
  readonly calls?: readonly string[];
  /** Nothing where the source says no more than the text, which is written down where another place knows more of the same text. */
  readonly known?: TypeRef;
  /** What lies behind the ends of its reading, as {@link behindOf} has it. */
  readonly behind?: Readonly<Record<string, string>>;
}

const knownOf = (entry: TypeEntry): Known | undefined => {
  const found = entry.meta?.[KNOWN_META];
  return typeof found === 'object' && found !== null ? (found as Known) : undefined;
};

/** The hash of an entry's shape with all that is known of it: two that differ are of two shapes. */
export const shapeHashOf = ({ structuralHash, meta }: TypeEntry): string => (typeof meta?.[KNOWN_HASH_META] === 'string' ? `${structuralHash}+${meta[KNOWN_HASH_META]}` : structuralHash);

const whole = new WeakMap<TypeEntry, TypeEntry>();

/** An entry with all that is known of it in its fields and members. */
export const wholeEntry = (entry: TypeEntry): TypeEntry => {
  if (entry.meta?.[KNOWN_META] === undefined && entry.meta?.[KNOWN_HASH_META] === undefined) return entry;
  const kept = whole.get(entry);
  if (kept !== undefined) return kept;
  const { fields, added, members, index } = knownOf(entry) ?? {};
  const { [KNOWN_META]: _known, [KNOWN_HASH_META]: _hash, ...meta } = entry.meta;
  const found: TypeEntry = {
    ...entry,
    structuralHash: shapeHashOf(entry),
    ...(entry.fields === undefined
      ? {}
      : { fields: [...entry.fields.map((field) => (fields !== undefined && Object.hasOwn(fields, field.name) ? { ...field, type: fields[field.name] as TypeRef } : field)), ...(added ?? [])] }),
    ...(members === undefined ? {} : { members: [...members] }),
    meta: { ...meta, ...(index === undefined ? {} : { [INDEX_META]: index }) },
  };
  whole.set(entry, found);
  return found;
};

/** A type that is sent or taken somewhere, with all that is known of it there. */
export interface Written {
  readonly ref: TypeRef;
  readonly behind: Readonly<Record<string, string>>;
  /** All it may be where it is not known which, by the path of the field; `behind` has a hash of them there. */
  readonly may?: Readonly<Record<string, readonly Said[]>>;
}

/** What one use says of a text. */
export type Said = Pick<Use, 'known' | 'behind'>;

const NOTHING: Readonly<Record<string, string>> = {};

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** The end of a crossing a type is written at. */
export interface WrittenEnd {
  readonly isSent: boolean;
  readonly isHandler: boolean;
  /** The id of the call or the publish it is written at, whose place tells two of one function apart. */
  readonly call?: string;
}

const fileOf = (at: string): string => at.slice(0, at.lastIndexOf(':'));

const namesIn = (at: string): readonly string[] => at.slice(at.lastIndexOf(':') + 1).split('.').filter((name) => name !== '');

const isEndOf = (names: readonly string[], of: readonly string[]): boolean => names.length > 0 && names.length <= of.length && names.every((name, at) => name === of[of.length - names.length + at]);

/** `src/client.ts:Client.load` of the id of a function; of that of a call in none, `src/client.ts:` alone. */
const placeOf = (symbol: string): string => symbol.slice(symbol.indexOf('#') + 1).replace(/:\d+:\d+(?!\d)[^:]*$/, ':');

/** `12:5` of the id of a call. */
const callIn = (id: string | undefined): string | undefined => /:(\d+:\d+)(?!\d)[^:]*$/.exec(id ?? '')?.[1];

/** The kinds a type at an end may be written as, and those it is where there is none of the first. */
const kindsOf = ({ isSent, isHandler }: WrittenEnd): ReadonlyArray<(use: Use) => boolean> => {
  const is = (...kinds: readonly string[]) => (use: Use): boolean => kinds.includes(use.as);
  if (isHandler) return [isSent ? is('returns') : ({ as }) => /^\d+$/.test(as), is('value', 'type')];
  return isSent ? [is('value'), is('type')] : [is('answer', 'type')];
};

/**
 * Where a function is named for the call it is handed to, `forEach@5`, or for
 * its line, `send@5`, as another of its name is above it: whoever writes a use
 * down says neither, but the name it has, or that of what is around it.
 */
const NAMED_BY_LINE = /@\d+$/;

/**
 * The uses that are of the function a type is asked for at, and of no other
 * (R259): what another one sends says nothing of it. A reader may name a
 * function by its last names alone, and one inside another by that around it.
 */
const ownUses = (uses: readonly Use[], symbol: string, end: WrittenEnd): readonly Use[] => {
  const place = placeOf(symbol);
  const isByLine = NAMED_BY_LINE.test(place);
  const at = place.replace(NAMED_BY_LINE, '');
  const names = namesIn(at);
  const inFile = uses.filter((use) => fileOf(use.at) === fileOf(at));
  const isInside = (use: Use): boolean => names.length > 0 && namesIn(use.at).some((_, last, all) => isEndOf(names, all.slice(0, last + 1)));
  const isAt: ReadonlyArray<(use: Use) => boolean> = [(use) => use.at === at, (use) => isEndOf(names, namesIn(use.at)) || isEndOf(namesIn(use.at), names), isInside];
  const named = isAt.map((isThere) => inFile.filter(isThere)).find((found) => found.length > 0) ?? [];
  // One named by its line may be in no function, and it may have the name of one that it has nothing to do with.
  const own = isByLine ? [...named, ...inFile.filter((use) => use.at === `${fileOf(at)}:`)] : named;
  // What the function takes or gives back says nothing of what a call in it sends, and the other way round.
  const ofKind = kindsOf(end).map((isWanted) => own.filter(isWanted)).find((found) => found.length > 0) ?? (own.some(saysMore) ? [] : own);
  const call = callIn(end.call);
  const atCall = call === undefined ? [] : ofKind.filter(({ calls }) => calls?.includes(call));
  return atCall.length > 0 ? atCall : ofKind;
};

const usesOf = (entry: TypeEntry | undefined): readonly Use[] => {
  const found = entry?.meta?.[USES_META];
  return Array.isArray(found) ? (found as Use[]) : [];
};

/** What a use says beside its text. */
export const saidBy = ({ known, behind }: Use): string => JSON.stringify([known, behind]);

export const saysMore = ({ known, behind }: Use): boolean => known !== undefined || behind !== undefined;

/** A text nobody knows more of at this place, with a hash of all it may be, which changes with any. */
const notKnown = (ref: TypeRef, uses: readonly Use[]): Written => {
  const said = new Map(uses.map((use) => [saidBy(use), use]));
  return {
    ref,
    behind: { '': hashOf([...said.keys()].sort().join('\n')) },
    may: { '': [...said.values()].map(({ known, behind }) => ({ ...(known === undefined ? {} : { known }), ...(behind === undefined ? {} : { behind }) })) },
  };
};

/** What a text is at a place: what its own uses say where they agree, and not known where they do not or where it has none. */
const saidAt = (ref: TypeRef, uses: readonly Use[], symbol: string, end: WrittenEnd): Written => {
  const [first, ...others] = ownUses(uses, symbol, end);
  if (first === undefined) return uses.some(saysMore) ? notKnown(ref, uses.filter(saysMore)) : { ref, behind: NOTHING };
  if (others.some((use) => saidBy(use) !== saidBy(first))) return notKnown(ref, [first, ...others]);
  return { ref: first.known ?? ref, behind: first.behind ?? NOTHING };
};

/** The texts a type is made of, itself first: each may be asked for by itself. */
export const textsIn = (ref: TypeRef): readonly TypeRef[] => {
  const found = new Set<TypeRef>([ref]);
  const add = (ast: TypeRefAst): TypeRefAst => {
    found.add(formatTypeRef(ast));
    return partsIn(ast, add);
  };
  try {
    add(parseTypeRef(ref));
  } catch {
    return [ref];
  }
  return [...found];
};

const partsIn = (ast: TypeRefAst, each: (part: TypeRefAst) => TypeRefAst): TypeRefAst => {
  switch (ast.kind) {
    case 'array':
      return { ...ast, element: each(ast.element) };
    case 'union':
    case 'intersection':
      return { ...ast, members: ast.members.map(each) };
    case 'object':
      return { ...ast, fields: ast.fields.map((field) => ({ ...field, type: each(field.type) })) };
    default:
      return ast;
  }
};

/**
 * What a type is at the end of a crossing. A reader may have put what it found
 * into another shape, an answer into its envelope, so the parts are asked for too.
 * `symbol` is the id of the function there, and `end` which end it is.
 */
export const writtenAt = (typeOf: (id: string) => TypeEntry | undefined, repo: string, ref: TypeRef, symbol: string, end: WrittenEnd): Written => {
  const find = (text: TypeRef): Written | undefined => {
    const uses = usesOf(typeOf(makeTypeId(repo, inPlaceName(text))));
    return uses.length === 0 ? undefined : saidAt(text, uses, symbol, end);
  };
  const found = find(ref);
  if (found !== undefined) return found;
  if (!/\bobject\b|\{/.test(ref)) return { ref, behind: NOTHING };
  const behind: Record<string, string> = {};
  const may: Record<string, readonly Said[]> = {};
  const inside = (ast: TypeRefAst, path: string): TypeRefAst => {
    const own = path === '' ? undefined : find(formatTypeRef(ast));
    if (own !== undefined) {
      if (own.may !== undefined) may[path] = own.may[''] ?? [];
      for (const [below, hash] of Object.entries(own.behind)) behind[below === '' ? path : `${path}.${below}`] = hash;
      return parseTypeRef(own.ref);
    }
    if (ast.kind !== 'object') return partsIn(ast, (part) => inside(part, path));
    return { ...ast, fields: ast.fields.map((field) => ({ ...field, type: inside(field.type, path === '' ? field.name : `${path}.${field.name}`) })) };
  };
  try {
    const known = formatTypeRef(inside(parseTypeRef(ref), ''));
    return { ref: known, behind, ...(Object.keys(may).length === 0 ? {} : { may }) };
  } catch {
    return { ref, behind: NOTHING };
  }
};
