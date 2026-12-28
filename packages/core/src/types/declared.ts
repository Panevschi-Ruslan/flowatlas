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
import { foldReach } from './reach.js';
import { normalizeStructure } from './structural-hash.js';
import { idsOfTypeRef, parseTypeRef } from './type-ref.js';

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
  /** The file, from the top of the repository, where each service has the type under an id of its own. */
  readonly at?: string;
  /** The file it is written in, from the service's folder: in a service's own graph, beside the states of its files. */
  readonly file?: string;
  /** In place of `file` once the graphs are joined: the same for every service that read this file in one state. */
  readonly reading?: string;
}

/** Whether two readings are of one file, in one state of it and of what it leads to. */
export const isOneFile = (a: TypeEntry, b: TypeEntry): boolean => {
  const one = declaredOf(a)?.reading;
  return one !== undefined && one === declaredOf(b)?.reading;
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
  if (one.shape !== other.shape || one.open === true || other.open === true) return false;
  // Two that both read the annotations and still differ: a name written as a constant, say, that the text does not show.
  if (one.annotated === true && other.annotated === true && a.structuralHash !== b.structuralHash) return false;
  return one.text === undefined || other.text === undefined || one.text === other.text;
};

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

const namedIn = (entry: TypeEntry): string[] => [...(entry.fields ?? []).map(({ type }) => type), ...(entry.kind === 'enum' ? [] : (entry.members ?? []))];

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

/** A name without the service's own, which is all that tells two services' readings of one file apart. */
const withoutRepo = (repo: string): ((name: string) => string) => {
  const own = `type:${repo}#`;
  return (name) => name.split(own).join('type:#');
};

/**
 * The hash of each declaration's text and of the text of every type it leads to.
 */
export const textsOf = (repo: string, registry: TypeRegistry, textOf: (id: string) => string | undefined): ((id: string) => string) => {
  const named = withoutRepo(repo);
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
export const shapesOf = (repo: string, registry: TypeRegistry, isCut: (id: string) => boolean): ((id: string) => Pick<Declared, 'shape' | 'open'>) => {
  const named = withoutRepo(repo);
  const ownShape = (id: string): string => {
    const entry = registry[id];
    return entry === undefined ? named(id) : `${named(id)}\0${normalizeStructure(entry, registry, { nameOf: named })}`;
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
