/**
 * What a type is as its declaration alone says it, beside what one reading
 * made of it (R235).
 *
 * A type of a shared package is read by every service that takes it, and they
 * do not all read the same out of it: one that validates a request reads its
 * annotations, a browser that writes it does not, and a declaration file has
 * lost them. Their shapes then differ with nothing different in the package.
 * So a reading writes down what it finds with no annotation asked, and between
 * two copies that is the only difference ever passed over. Two readings of one
 * file in one state are no copies, whatever each made of it.
 */
import { createHash } from 'node:crypto';
import { ts, type Node } from 'ts-morph';
import type { TypeEntry, TypeField, TypeRegistry } from '../model/types.js';
import { INDEX_META, shapeHashOf, wholeEntry } from './known.js';
import { foldReach } from './reach.js';
import { normalizeStructure } from './structural-hash.js';
import { formatTypeRef, idsOfTypeRef, parseTypeRef, type TypeRefAst } from './type-ref.js';

/** Where an entry keeps it. */
export const DECLARED_META = 'declared';

export interface Declared {
  /** The hash of the shape and of every shape it leads to, with no annotation taken into account. */
  readonly shape: string;
  /** Set where something it leads to could not be read: what is behind that may differ unseen. */
  readonly open?: true;
  /** The hash of the declaration as it is written, with those of the types it names. Absent for a declaration file, which shows less than was written. */
  readonly text?: string;
  /** Whether the reading took annotations into account: what it says of the fields is then the most that is known. */
  readonly annotated?: true;
  /** What it is called in its file in full, `Create.Body`, where that is more than its name (R262). */
  readonly called?: string;
  /** The file, from the top of the repository, where each service has the type under an id of its own. Once the graphs are joined, of a type out of a service's build, the file that service has it in, where both are of one shape (R262). */
  readonly at?: string;
  /** Once the graphs are joined, on a type out of what was built of a service: that service (R262). */
  readonly builtOf?: string;
  /** Once the graphs are joined, on a service's own type: the services that have this very one from its package and read no annotations (R262). */
  readonly takenBy?: readonly string[];
  /** The file it is written in, from the service's folder: in a service's own graph, beside the states of its files. */
  readonly file?: string;
  /** The folder of the repository's own package it is in, from the service's folder, where such packages are read without being listed (R256). */
  readonly package?: string;
  /** Set where such a package gave a class out of its build to a service that reads annotations: a build has none. */
  readonly unseen?: true;
  /** In place of `file` once the graphs are joined: the same for every service that read this file in one state. */
  readonly reading?: string;
  /** Once the graphs are joined, where services read this declaration in more than one state of its file. */
  readonly behind?: FileStates;
}

/** A declaration that services read in more than one state: before its file, or one it leads to, was written anew, and after (R262). */
export interface FileStates {
  /** The same on every reading of the declaration. */
  readonly of: string;
  /** The services to build again: those that read an earlier state, or, where nothing tells which one that is, all of them. */
  readonly in: readonly string[];
  /** The `reading` of each state, the one built last first. */
  readonly states: readonly string[];
  /** The services that read no annotations, whichever state they read. */
  readonly plain?: readonly string[];
}

/** What a declaration is called in its file: one name may stand there more than once. */
export const calledIn = (entry: TypeEntry): string => declaredOf(entry)?.called ?? entry.name;

/** Whether two readings are of one declaration of one file, in one state of it and of what it leads to. */
export const isOneFile = (a: TypeEntry, b: TypeEntry): boolean => {
  const one = declaredOf(a)?.reading;
  return one !== undefined && one === declaredOf(b)?.reading && calledIn(a) === calledIn(b);
};

export const declaredOf = (entry: TypeEntry | undefined): Declared | undefined => {
  const found = entry?.meta?.[DECLARED_META];
  return typeof found === 'object' && found !== null && typeof (found as Declared).shape === 'string' ? (found as Declared) : undefined;
};

/**
 * Whether two readings are of one declaration in one state: of one file, or of
 * two copies of one shape, read to its end by both, and of one text where
 * neither is of a declaration file.
 */
export const isSameDeclaration = (a: TypeEntry, b: TypeEntry): boolean => {
  if (isOneFile(a, b)) return true;
  const [one, other] = [declaredOf(a), declaredOf(b)];
  if (one === undefined || other === undefined || one.at !== other.at) return false;
  // Written alike they may still name two things: each namespace has its own under one name (R262).
  if (calledIn(a) !== calledIn(b)) return false;
  if (one.shape !== other.shape || one.open === true || other.open === true) return false;
  // Two that both read the annotations and still differ: a name written as a constant, say, that the text does not show.
  if (one.annotated === true && other.annotated === true && shapeHashOf(a) !== shapeHashOf(b)) return false;
  return one.text === undefined || other.text === undefined || one.text === other.text;
};

/** Where an entry of a listed package names the services to build again, where its versions are states of one file and nothing else (R262). */
export const BUILD_AGAIN_META = 'buildAgain';

/** Where an entry keeps what the services that read no annotations made of it. */
export const PLAIN_META = 'plain';

/** A shared type as the services that read no annotations have it, where those say something the plain shape does not. */
export interface PlainReading {
  readonly in: readonly string[];
  readonly fields: readonly TypeField[];
  readonly structuralHash: string;
}

export const plainOf = (entry: TypeEntry | undefined): PlainReading | undefined => {
  const found = entry?.meta?.[PLAIN_META];
  return typeof found === 'object' && found !== null && Array.isArray((found as PlainReading).in) ? (found as PlainReading) : undefined;
};

/** Where an entry keeps what other services have under its id that is something else. */
export const READINGS_META = 'readings';

/**
 * What some services have under an id of one of the repository's packages where
 * others have another type: of another file of the package, of another package
 * of that name, or of a graph that has the name alone (R256).
 */
export interface OtherReading {
  readonly in: readonly string[];
  readonly type: TypeEntry;
}

export const readingsOf = (entry: TypeEntry | undefined): readonly OtherReading[] => {
  const found = entry?.meta?.[READINGS_META];
  return Array.isArray(found) ? (found as OtherReading[]) : [];
};

/** What one service has under an id. */
export const readingFor = (entry: TypeEntry | undefined, service: string): TypeEntry | undefined => readingsOf(entry).find((other) => other.in.includes(service))?.type ?? entry;

/** What an id means to every service, for one who does not know which asks: nothing where they do not agree. */
export const soleReading = (entry: TypeEntry | undefined): TypeEntry | undefined => (readingsOf(entry).length === 0 ? entry : undefined);

/** Where an entry says which service's ids it is written in, once one of them means something else to another (R256). */
export const READ_FROM_META = 'readFrom';

/**
 * What a package's build does not show of a class (R256): on a field, that a
 * reader of annotations saw none for that; on the entry of a package, the
 * services that read it so.
 */
export const UNSEEN_META = 'annotationsUnseen';

/** An entry without it, for where nothing is left to compare it with. */
export const withoutDeclared = (entry: TypeEntry): TypeEntry => {
  if (entry.meta?.[DECLARED_META] === undefined) return entry;
  const { [DECLARED_META]: _declared, ...meta } = entry.meta;
  return { ...entry, meta };
};

const hashOf = (parts: readonly string[]): string => createHash('sha256').update([...parts].sort().join('\0\0')).digest('hex').slice(0, 16);

const idsIn = (ref: string): string[] => {
  try {
    return idsOfTypeRef(parseTypeRef(ref));
  } catch {
    return [];
  }
};

const namedIn = (entry: TypeEntry): string[] => {
  const { fields = [], members = [], kind, meta } = wholeEntry(entry);
  const index = meta?.[INDEX_META];
  return [...fields.map(({ type }) => type), ...(kind === 'enum' ? [] : members), ...(typeof index === 'string' ? [index] : [])];
};

const basesOf = (entry: TypeEntry): string[] => (Array.isArray(entry.meta?.['extends']) ? (entry.meta['extends'] as string[]) : []);

/** The ids in some references of each type, each type read once. */
const nextIn = (typeOf: (id: string) => TypeEntry | undefined, refsOf: (entry: TypeEntry) => string[]): ((id: string) => readonly string[]) => {
  const known = new Map<string, readonly string[]>();
  return (id) => {
    const found = known.get(id);
    if (found !== undefined) return found;
    const entry = typeOf(id);
    const next = entry === undefined ? [] : [...new Set(refsOf(entry).flatMap(idsIn))];
    known.set(id, next);
    return next;
  };
};

const namedAndExtended = (entry: TypeEntry): string[] => [...namedIn(entry), ...basesOf(entry)];

/** What these types refer to and extend, however far, themselves first. */
export const reachIn = (typeOf: (id: string) => TypeEntry | undefined): ((ids: Iterable<string>) => Set<string>) => {
  const nextOf = nextIn(typeOf, namedAndExtended);
  return (ids) => {
    const found = new Set(ids);
    for (const id of found) for (const next of nextOf(id)) found.add(next);
    return found;
  };
};

/** The types that lead, however far, to one that could not be read, with those themselves (R259). */
export const leadingToUnread = (registry: TypeRegistry): ReadonlySet<string> => {
  const found = new Set(Object.keys(registry).filter((id) => registry[id]?.meta?.['unread'] !== undefined));
  if (found.size === 0) return found;
  // `Page<Order>` is an entry of its own where it was read, and its template where it was not.
  const entriesIn = (part: unknown): string[] => {
    if (Array.isArray(part)) return part.flatMap(entriesIn);
    if (typeof part !== 'object' || part === null) return [];
    const inside = Object.values(part).flatMap(entriesIn);
    const ast = part as TypeRefAst;
    if (ast.kind !== 'id') return inside;
    const own = formatTypeRef(ast);
    return [registry[own] === undefined ? ast.id : own, ...inside];
  };
  const named = (ref: string): string[] => {
    try {
      return entriesIn(parseTypeRef(ref));
    } catch {
      return [];
    }
  };
  const namedBy = new Map<string, string[]>();
  for (const [id, entry] of Object.entries(registry)) {
    for (const next of new Set(namedAndExtended(entry).flatMap(named))) namedBy.set(next, [...(namedBy.get(next) ?? []), id]);
  }
  for (const id of found) for (const from of namedBy.get(id) ?? []) found.add(from);
  return found;
};

/**
 * A name without the service's own, which is all that tells two services'
 * readings of one file apart; and without that of a package that is a service,
 * whose types that service has as its own (R262).
 */
const withoutScopes = (scopes: readonly string[]): ((name: string) => string) => {
  const own = scopes.map((scope) => `type:${scope}#`);
  return (name) => own.reduce((text, each) => text.split(each).join('type:#'), name);
};

/**
 * The hash of each declaration's text and of the text of every type it leads to.
 */
export const textsOf = (scopes: readonly string[], registry: TypeRegistry, textOf: (id: string) => string | undefined): ((id: string) => string) => {
  const named = withoutScopes(scopes);
  return foldReach<string>(nextIn((id) => registry[id], namedAndExtended), (circle, ledTo) => hashOf([...circle.map((id) => `${named(id)}\0${textOf(id) ?? ''}`), ...ledTo]));
};

/**
 * The shapes of a registry, each with every shape it leads to, however far.
 *
 * What a type extends is among its fields already and is not followed. A type
 * of a package that is not listed is its package and its name, which is all any
 * comparison has of it. One the compiler could not resolve (`isCut`) leaves the
 * shape open.
 */
export const shapesOf = (scopes: readonly string[], registry: TypeRegistry, isCut: (id: string) => boolean): ((id: string) => Pick<Declared, 'shape' | 'open'>) => {
  const named = withoutScopes(scopes);
  const ownShape = (id: string): string => {
    const entry = registry[id];
    return entry === undefined ? named(id) : `${named(id)}\0${normalizeStructure(wholeEntry(entry), registry, { nameOf: named })}`;
  };
  const isOpen = (id: string): boolean => {
    const entry = registry[id];
    return entry === undefined || entry.kind === 'unknown' || isCut(id);
  };
  return foldReach<Pick<Declared, 'shape' | 'open'>>(nextIn((id) => registry[id], namedIn), (circle, ledTo) => ({
    shape: hashOf([...circle.map(ownShape), ...[...ledTo].map(({ shape }) => shape)]),
    ...(circle.some(isOpen) || [...ledTo].some(({ open }) => open === true) ? { open: true as const } : {}),
  }));
};

/** What a declaration says, without its comments and however it is laid out. */
export const wordsOf = (declaration: Node): string => {
  const file = declaration.getSourceFile().compilerNode;
  const words: string[] = [];
  const read = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const parts = node.getChildren(file);
    if (parts.length === 0) words.push(node.getText(file));
    else for (const part of parts) read(part);
  };
  read(declaration.compilerNode);
  return words.filter((word) => word !== '').join(' ');
};
