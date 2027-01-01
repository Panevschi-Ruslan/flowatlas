import { createHash } from 'node:crypto';
import type { TypeEntry, TypeField, TypeRegistry } from '../model/types.js';
import { formatFieldKey, formatTypeRef, parseTypeRef, type TypeRefAst } from './type-ref.js';

/**
 * A hash of a type's shape, with its name thrown away.
 *
 * Two types that describe the same data have the same hash even under different
 * names, and renaming a type does not change it. That is the whole basis for
 * deciding later whether two services actually agree on what crosses between
 * them, so the pre-image is kept available for when a difference needs
 * explaining.
 *
 * What is deliberately not in it: field annotations. Whether a field is
 * validated or renamed on the wire is a separate question, applied on top by
 * whoever compares two hashes.
 */

export const DEFAULT_HASH_DEPTH = 3;

/** Where an entry names the parts it is made of whose fields were not read (R257): two of one shape with other such parts are not one. */
export const UNREAD_PARTS_META = 'unreadParts';

/** The references of those parts. */
export const unreadPartsOf = (entry: Pick<TypeEntry, 'meta'> | undefined): readonly string[] => {
  const found = entry?.meta?.[UNREAD_PARTS_META];
  return Array.isArray(found) ? found.filter((part): part is string => typeof part === 'string') : [];
};

/**
 * Where an entry says that it leads, however far, to a type that could not be
 * read (R259). A hash is taken to a depth, and two that are equal say nothing
 * of what is behind such a one.
 */
export const LEADS_TO_UNREAD_META = 'leadsToUnread';

export interface StructuralHashOptions {
  /** How far to expand referenced types before writing a placeholder. */
  maxDepth?: number;
  /** What to write for a reference in place of what it leads to: one entry's own part, for whoever goes on from there. */
  nameOf?: (ref: string) => string;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const literal = (value: string | number | boolean): string =>
  typeof value === 'string' ? `'${value}'` : String(value);

const fieldsOf = (fields: readonly TypeField[] | undefined): readonly TypeField[] =>
  [...(fields ?? [])].sort((a, b) => cmp(a.name, b.name));

/** One reference being taken apart: what is on the way to it, what was met below it, and whether it met the way there again. */
interface Frame {
  readonly before: ReadonlySet<string>;
  readonly met: Set<string>;
  isTied: boolean;
}

/**
 * The text a hash is taken of, for each entry of one registry.
 *
 * Many types may lead to one, each by several ways, so what a reference comes
 * to is kept for the next that has it at the same depth (R259). It is the same
 * there unless something on one of the ways is met again below it.
 */
export const structuresOf = (registry: TypeRegistry, options: StructuralHashOptions = {}): ((entry: TypeEntry) => string) => {
  const maxDepth = options.maxDepth ?? DEFAULT_HASH_DEPTH;
  const known = new Map<string, { text: string; met: ReadonlySet<string> }>();
  const frames: Frame[] = [];

  const met = (key: string, isAgain: boolean): void => {
    frames.at(-1)?.met.add(key);
    for (let at = frames.length - 1; isAgain && at >= 0 && frames[at]!.before.has(key); at -= 1) frames[at]!.isTied = true;
  };

  const expanded = (key: string, entry: TypeEntry, depth: number, seen: ReadonlySet<string>): string => {
    const at = `${depth}|${key}`;
    const kept = known.get(at);
    if (kept !== undefined && ![...seen].some((each) => kept.met.has(each))) {
      for (const each of kept.met) frames.at(-1)?.met.add(each);
      return kept.text;
    }
    const frame: Frame = { before: seen, met: new Set(), isTied: false };
    frames.push(frame);
    const text = shapeOfEntry(entry, depth, new Set([...seen, key]));
    frames.pop();
    for (const each of frame.met) frames.at(-1)?.met.add(each);
    if (!frame.isTied) known.set(at, { text, met: frame.met });
    return text;
  };

  const shapeOfRef = (ast: TypeRefAst, depth: number, seen: ReadonlySet<string>): string => {
    switch (ast.kind) {
      case 'primitive':
        return ast.name;
      case 'literal':
        return literal(ast.value);
      case 'array':
        return `${shapeOfRef(ast.element, depth, seen)}[]`;
      case 'union':
        return `(${ast.members.map((member) => shapeOfRef(member, depth, seen)).sort(cmp).join('|')})`;
      case 'intersection':
        return `(${ast.members.map((member) => shapeOfRef(member, depth, seen)).sort(cmp).join('&')})`;
      case 'tuple':
        return `[${ast.elements.map((element, at) => `${at === ast.rest ? '...' : ''}${shapeOfRef(element, depth, seen)}`).join(',')}]`;
      case 'generic':
        return `${ast.name}<${ast.args.map((argument) => shapeOfRef(argument, depth, seen)).join(',')}>`;
      case 'object':
        return `{${[...ast.fields]
          .sort((a, b) => cmp(a.name, b.name))
          .map(
            (field) =>
              `${formatFieldKey(field.name)}${field.optional ? '?' : ''}:${shapeOfRef(field.type, depth, seen)}`,
          )
          .join(';')}}`;
      case 'id': {
        const key = formatTypeRef(ast);
        if (options.nameOf !== undefined) return options.nameOf(key);
        met(key, seen.has(key));
        if (seen.has(key)) return '#cycle';
        if (depth >= maxDepth) return '#ref';
        const referenced = registry[key] ?? registry[ast.id];
        if (referenced === undefined) return '#ref';
        return expanded(key, referenced, depth + 1, seen);
      }
    }
  };

  const shapeOfEntry = (target: TypeEntry, depth: number, seen: ReadonlySet<string>): string => {
    switch (target.kind) {
      // Nothing was read from it, so the only honest identity is where it came from.
      case 'external':
        return `external:${target.declaredIn}#${target.name}`;
      case 'unknown':
        return 'unknown';
      case 'enum':
        return `enum[${[...(target.members ?? [])].sort(cmp).join(',')}]`;
      case 'union':
        return `union[${[...(target.members ?? [])]
          .map((member) => shapeOfRef(parseTypeRef(member), depth, seen))
          .sort(cmp)
          .join('|')}]`;
      case 'generic':
      case 'object': {
        const prefix =
          target.kind === 'generic' ? `generic<${(target.typeParams ?? []).join(',')}>` : 'object';
        const body = fieldsOf(target.fields)
          .map(
            (field) =>
              `${formatFieldKey(field.name)}${field.optional ? '?' : ''}:${shapeOfRef(parseTypeRef(field.type), depth, seen)}`,
          )
          .join(';');
        const unread = unreadPartsOf(target).map((part) => `&${shapeOfRef(parseTypeRef(part), depth, seen)}`);
        // Only a whole entry has one, whose hash is another than the structural one.
        const index = target.meta?.['index'];
        return `${prefix}{${body}}${typeof index === 'string' ? `[*]:${shapeOfRef(parseTypeRef(index), depth, seen)}` : ''}${unread.join('')}`;
      }
    }
  };

  return (entry) => shapeOfEntry(entry, 0, new Set());
};

/**
 * The text a hash is taken of.
 *
 * Exported because a difference between two hashes is otherwise impossible to
 * explain: comparing pre-images shows exactly which field diverged.
 */
export const normalizeStructure = (entry: TypeEntry, registry: TypeRegistry, options: StructuralHashOptions = {}): string => structuresOf(registry, options)(entry);

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** The hash of each entry of one registry. */
export const structuralHashesOf = (registry: TypeRegistry, options: StructuralHashOptions = {}): ((entry: TypeEntry) => string) => {
  const structureOf = structuresOf(registry, options);
  return (entry) => hashOf(structureOf(entry));
};

export const structuralHash = (
  entry: TypeEntry,
  registry: TypeRegistry,
  options: StructuralHashOptions = {},
): string => hashOf(normalizeStructure(entry, registry, options));
