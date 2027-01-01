/**
 * All a crossing was compared by, as one text (R259): two of it that are alike
 * have the same said of them, what was not looked at included.
 *
 * It is for a crossing that was not compared to its end, of which nothing
 * found tells nothing: whether anything at either end is another than before
 * is known without comparing the two. So it takes in every entry either end
 * leads to by any text in it, whole, but for what no comparison reads: where a
 * type is declared or called, and the order of fields and of the members of a
 * choice. Whatever is not known to be such stays in.
 */
import { BEHIND_META, BUILD_AGAIN_META, DECLARED_META, formatTypeRef, INDEX_META, KNOWN_META, parseTypeRef, PLAIN_META, READINGS_META, shapeHashOf, UNSEEN_META, USES_META, type TypeEntry, type TypeRefAst, type Written } from '@flowatlas/core';

type TypeOf = (id: string) => TypeEntry | undefined;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The same value written the same, in whatever order its keys were put there. */
const written = (value: unknown): string =>
  JSON.stringify(value, (_key, each: unknown) => (isObject(each) ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => cmp(a, b))) : each));

/** The ids in a reference, `Box<Order>` as itself too, which may be an entry of its own. */
const idsIn = (ast: TypeRefAst): string[] => {
  switch (ast.kind) {
    case 'id':
      return [ast.id, formatTypeRef(ast), ...(ast.args ?? []).flatMap(idsIn)];
    case 'array':
      return idsIn(ast.element);
    case 'union':
    case 'intersection':
      return ast.members.flatMap(idsIn);
    case 'tuple':
      return ast.elements.flatMap(idsIn);
    case 'generic':
      return ast.args.flatMap(idsIn);
    case 'object':
      return ast.fields.flatMap(({ type }) => idsIn(type));
    default:
      return [];
  }
};

const parsed = (text: string): TypeRefAst | undefined => {
  try {
    return parseTypeRef(text);
  } catch {
    return undefined;
  }
};

const idsOfText = (text: string): string[] => {
  if (!text.includes('type:')) return [];
  const ast = parsed(text);
  return ast === undefined ? [text] : idsIn(ast);
};

/** Every text in a value, however far inside. */
const textsOf = (value: unknown): string[] => {
  if (typeof value === 'string') return [value];
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(textsOf) : [];
};

/**
 * The end of an id that says which file has the type, where two of one name are
 * declared, and what it is called there, `@src/order.dto.ts#Find.Body`. A
 * package may have a file's ending in its own name, which is before the name.
 */
export const FILE_IN_ID =/(?<=#[^@]*)@[^@#]*\.\w+(?:#.+)?$/;

/** An id with whose reading of it is meant, where services have something else under it (R256). */
const READ_BY = /^(.+)@([^@]+)$/;

/**
 * What stands for each id. The file in one goes, and a hash of the type comes in
 * its place, for the first of two of one name has no file in its id, and which
 * is the first changes with their files. Two that would then be one keep theirs.
 */
const namesOf = (typeOf: TypeOf, ids: Iterable<string>): ((id: string) => string) => {
  const names = new Map<string, string>();
  const taken = new Map<string, number>();
  const nameOf = (id: string): string => {
    if (id.includes('<')) return id;
    const entry = typeOf(id);
    if (entry !== undefined) return `${id.replace(FILE_IN_ID, '')}@${shapeHashOf(entry)}`;
    const [, base, service] = READ_BY.exec(id) ?? [];
    return base === undefined || typeOf(base) === undefined ? id : `${nameOf(base)}@${service}`;
  };
  for (const id of ids) {
    const name = nameOf(id);
    names.set(id, name);
    taken.set(name, (taken.get(name) ?? 0) + 1);
  }
  return (id) => {
    const name = names.get(id) ?? id;
    return taken.get(name) === 1 ? name : id;
  };
};

interface Writer {
  /** A reference with no order where none is meant. */
  ref: (text: string) => string;
  /** Any value, with each text in it that names a type written so. */
  any: (value: unknown) => unknown;
}

const writerFor = (nameOf: (id: string) => string): Writer => {
  const each = (ast: TypeRefAst): TypeRefAst => {
    switch (ast.kind) {
      case 'id':
        return { ...ast, id: nameOf(ast.id), ...(ast.args === undefined ? {} : { args: ast.args.map(each) }) };
      case 'array':
        return { ...ast, element: each(ast.element) };
      case 'union':
      case 'intersection':
        return { ...ast, members: ast.members.map(each).sort((a, b) => cmp(formatTypeRef(a), formatTypeRef(b))) };
      case 'tuple':
        return { ...ast, elements: ast.elements.map(each) };
      case 'generic':
        return { ...ast, args: ast.args.map(each) };
      case 'object':
        return { ...ast, fields: ast.fields.map((field) => ({ ...field, type: each(field.type) })).sort((a, b) => cmp(a.name, b.name)) };
      default:
        return ast;
    }
  };
  const ref = (text: string): string => {
    const ast = parsed(text);
    return ast === undefined ? text : formatTypeRef(each(ast));
  };
  const any = (value: unknown): unknown => {
    if (typeof value === 'string') return value.includes('type:') ? ref(value) : value;
    if (Array.isArray(value)) return value.map(any);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, inside]) => [key, any(inside)])) : value;
  };
  return { ref, any };
};

const inOrder = (values: readonly unknown[]): unknown[] => [...values].sort((a, b) => cmp(written(a), written(b)));

type Rule = (value: unknown, to: Writer) => unknown;

const isLeftOut: Rule = () => undefined;

const refRule: Rule = (value, { ref, any }) => (typeof value === 'string' ? ref(value) : any(value));

const refsRule: Rule = (value, to) => (Array.isArray(value) ? inOrder(value.map((each) => refRule(each, to))) : to.any(value));

const fieldsRule: Rule = (value, to) =>
  Array.isArray(value) ? inOrder(value.map((field: unknown) => (isObject(field) ? { ...(to.any(field) as object), type: refRule(field['type'], to) } : to.any(field)))) : to.any(value);

/** A value of an object by the rule of each key in it; one with no rule stays in as it is. */
const byKey = (rules: Readonly<Record<string, Rule>>): Rule => (value, to) =>
  isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, inside]) => [key, (Object.hasOwn(rules, key) ? (rules[key] as Rule) : (each: unknown) => to.any(each))(inside, to)])) : to.any(value);

const listOf = (rule: Rule): Rule => (value, to) => (Array.isArray(value) ? inOrder(value.map((each) => rule(each, to))) : to.any(value));

/** Names of services, in whatever order they were read. */
const servicesRule: Rule = listOf((value) => value);

/** What of an entry's `meta` is written another way than it is there, or not at all. */
export const META_RULES: Readonly<Record<string, Rule>> = {
  // Where it is written, and how: whether the two ends have one reading of it, in one state or in two, is said beside the entries.
  [DECLARED_META]: byKey({
    text: isLeftOut,
    file: isLeftOut,
    reading: isLeftOut,
    at: isLeftOut,
    package: isLeftOut,
    takenBy: servicesRule,
    behind: byKey({ of: isLeftOut, states: isLeftOut, in: servicesRule, plain: servicesRule }),
  }),
  [BUILD_AGAIN_META]: servicesRule,
  [UNSEEN_META]: servicesRule,
  [READINGS_META]: (value, to) => listOf(byKey({ in: servicesRule, type: entryRule }))(value, to),
  declKind: isLeftOut,
  exported: isLeftOut,
  [USES_META]: listOf(byKey({ at: isLeftOut, calls: isLeftOut, known: refRule })),
  // A service, or the file of a shared package, whose copy it is: that they differ is what counts.
  versions: listOf(byKey({ repo: isLeftOut })),
  [KNOWN_META]: byKey({ fields: (value, to) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, type]) => [name, refRule(type, to)])) : to.any(value)), added: fieldsRule, members: refsRule, index: refRule }),
  [INDEX_META]: refRule,
  [PLAIN_META]: byKey({ in: servicesRule, fields: fieldsRule }),
  unreadParts: refsRule,
};

const entryRule: Rule = byKey({ declaredIn: isLeftOut, fields: fieldsRule, members: refsRule, meta: byKey(META_RULES) });

/** What one end is, without a hash of what it may be where that itself is told. */
const writtenEnd = ({ ref, behind, may = {} }: Written, to: Writer): unknown => ({
  ref: to.ref(ref),
  [BEHIND_META]: Object.fromEntries(Object.entries(behind).filter(([path]) => !Object.hasOwn(may, path))),
  may: Object.fromEntries(Object.entries(may).map(([path, all]) => [path, listOf(byKey({ known: refRule }))(all, to)])),
});

/**
 * `refs` are where the two ends begin, `ends` is what is known of them there,
 * and `asked` all else that decides what is said of them. `readAs` is which ids
 * are read as which others, in lists with no order in them.
 */
export const comparedInput = (typeOf: TypeOf, refs: readonly string[], ends: readonly Written[], asked: unknown, readAs: ReadonlyArray<readonly unknown[]> = []): string => {
  const reached = new Set([...refs, ...textsOf(ends), ...textsOf(asked), ...textsOf(readAs)].flatMap(idsOfText));
  for (const id of reached) for (const text of textsOf(typeOf(id))) for (const next of idsOfText(text)) reached.add(next);
  const to = writerFor(namesOf(typeOf, reached));
  const entries = [...reached].map((id): [string, unknown] => [to.ref(id), entryRule(typeOf(id) ?? null, to)]);
  return written([refs.map(to.ref), ends.map((end) => writtenEnd(end, to)), to.any(asked), readAs.map((each) => inOrder(each.map(to.any))), entries.sort(([a], [b]) => cmp(a, b))]);
};
