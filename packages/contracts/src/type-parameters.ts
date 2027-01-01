/**
 * What a type parameter is in a comparison, and what stands in its place (R239).
 *
 * A name alone tells nothing: `T` and `Error` look the same. So nothing here
 * asks how a name is spelled. The graph says which names are parameters in one
 * of two ways: the entry of a generic lists them (`typeParams`), and a reference
 * to one that belongs to a function is written `unknown&T`. Any other name is a
 * type, and is compared as one.
 */
import { formatTypeRef, INDEX_META, isPrimitiveName, parseTypeRef, type TypeEntry, type TypeRefAst } from '@flowatlas/core';

type Resolve = (id: string) => TypeEntry | undefined;

const UNKNOWN: TypeRefAst = { kind: 'primitive', name: 'unknown' };

const isNamed = (ast: TypeRefAst, name: string): boolean => ast.kind === 'primitive' && ast.name === name;

/** A type parameter nothing was put in for, and of which nothing is known: `unknown&T`. */
export const isUnfilled = (ast: TypeRefAst): boolean =>
  ast.kind === 'intersection' &&
  ast.members.some((member) => isNamed(member, 'unknown')) &&
  ast.members.every((member) => member.kind === 'primitive' && (member.name === 'unknown' || member.name === 'object' || !isPrimitiveName(member.name)));

/** The kind of value a type parameter is bound to, `number` of `number&unknown`: a value of that kind, or one of some of them. */
export const boundOf = (ast: TypeRefAst): TypeRefAst | undefined => {
  if (ast.kind !== 'intersection' || ast.members.length !== 2 || !ast.members.some((member) => isNamed(member, 'unknown'))) return undefined;
  return ast.members.find((member) => ['string', 'number', 'boolean'].some((name) => isNamed(member, name)));
};

/** A reference with names in it replaced. */
const replaced = (ast: TypeRefAst, by: ReadonlyMap<string, TypeRefAst>): TypeRefAst => {
  const next = (each: TypeRefAst): TypeRefAst => replaced(each, by);
  switch (ast.kind) {
    case 'primitive':
      return by.get(ast.name) ?? ast;
    case 'array':
      return { kind: 'array', element: next(ast.element) };
    case 'tuple':
      return { ...ast, elements: ast.elements.map(next) };
    case 'union':
    case 'intersection':
      return { kind: ast.kind, members: ast.members.map(next) };
    case 'generic':
      return { kind: 'generic', name: ast.name, args: ast.args.map(next) };
    case 'id':
      return ast.args === undefined ? ast : { kind: 'id', id: ast.id, args: ast.args.map(next) };
    case 'object':
      return { kind: 'object', fields: ast.fields.map((field) => ({ ...field, type: next(field.type) })) };
    default:
      return ast;
  }
};

/** The entry of a generic with something in the place of each of its parameters: its argument, or that nothing is known. */
const filledWith = (entry: TypeEntry, args: readonly TypeRefAst[]): TypeEntry => {
  const names = entry.typeParams ?? [];
  if (names.length === 0) return entry;
  const by = new Map(names.map((name, index): [string, TypeRefAst] => [name, args[index] ?? { kind: 'intersection', members: [UNKNOWN, { kind: 'primitive', name }] }]));
  const inRef = (ref: string): string => {
    try {
      return formatTypeRef(replaced(parseTypeRef(ref), by));
    } catch {
      return ref;
    }
  };
  const index = entry.meta?.[INDEX_META];
  const meta = { ...entry.meta, ...(typeof index === 'string' ? { [INDEX_META]: inRef(index) } : {}) };
  return {
    ...entry,
    ...(entry.meta === undefined ? {} : { meta }),
    // The hash is of the template, and must not say that two of them with other arguments are one shape.
    ...(args.length === 0 ? {} : { structuralHash: `${entry.structuralHash}<${args.map(formatTypeRef).join(',')}>`, meta: { ...meta, typeArgs: args.map(formatTypeRef) } }),
    ...(entry.fields === undefined ? {} : { fields: entry.fields.map((field) => ({ ...field, type: inRef(field.type) })) }),
    ...(entry.members === undefined ? {} : { kind: 'union' as const, members: entry.members.map(inRef) }),
  };
};

/**
 * The entry a reference names, with its arguments in the place of its
 * parameters. An extractor writes `Box<number>` as an entry of its own, defaults
 * included; where there is none the arguments are put into the template.
 */
export const entryNamed = (resolve: Resolve, ast: TypeRefAst & { kind: 'id' }): TypeEntry | undefined => {
  const own = ast.args === undefined ? undefined : resolve(formatTypeRef(ast));
  // One of a package that was not read has no fields to compare, and is no more than its name.
  if (own !== undefined && own.kind !== 'external') return own;
  const template = resolve(ast.id);
  return template === undefined ? undefined : filledWith(template, ast.args ?? []);
};

/** Whether an entry is a template, or has something in it that nothing was put in for, so that its hash proves no difference. */
export const hasUnfilled = (entry: TypeEntry): boolean =>
  (entry.typeParams ?? []).length > 0 || [...(entry.fields ?? []).map(({ type }) => type), ...(entry.members ?? [])].some((ref) => ref.includes('unknown&'));
