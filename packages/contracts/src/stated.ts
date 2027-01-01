/**
 * What an end that checks its values says about itself, beside its shape (P438).
 *
 * A declared type is what a value is once it was taken. A server that checks
 * what it is handed often takes more than that: a text of digits for a number,
 * a field under either of two names. And a reader that could not read all of a
 * shape has to be able to say so, or what is missing from it reads as a claim.
 * A reader of any language writes these; nothing here knows which one did.
 *
 * On a field:
 * - `sourceName`: its name in the source, where that is not the one in the JSON.
 * - `acceptedNames`: other names a receiver takes it by.
 * - `converts`: for each kind of value, the other kinds a receiver makes it from.
 * - `presence: 'unread'`: whether it may be left out is not known.
 * - `unread`: why its type is not known.
 *
 * On an entry:
 * - `wireShape`: read as the JSON it is, by an end that checks each value.
 * - `open`: there may be fields that are not among these.
 * - `refusesUndeclared`: a request with a field that is not among these is refused.
 * - `unread`: why nothing of it is known.
 */
import { hasBrandName, type TypeEntry, type TypeRefAst } from '@flowatlas/core';

type Meta = Readonly<Record<string, unknown>> | undefined;

/** The names of the rules a finding or a comparison is labelled with. */
export const STATED_RULES = {
  /** A name the receiver takes beside the one it declares. */
  acceptedName: 'accepted-name',
  /** The receiver would make the value it wants from the one it is sent. */
  converted: 'converted',
  /** Fields nobody read may be there, so none is missing and none is too many. */
  openShape: 'open-shape',
  /** A type parameter nothing was put in for, so nothing is claimed of what it is (R239). */
  parameterSkip: 'type-parameter-skip',
  presenceUnread: 'presence-unread',
  refused: 'undeclared-refused',
  mayBeRefused: 'undeclared-may-be-refused',
  nameCase: 'names-differ-by-case',
  /** The same, where the receiver refuses the request for the names it does not declare. */
  nameCaseRefused: 'names-differ-by-case-refused',
} as const;

/** Whether a finding is the one of all names that differ by their case. */
export const isOfNameCase = (rule: string | null): boolean => rule === STATED_RULES.nameCase || rule === STATED_RULES.nameCaseRefused;

export const isOpen = (meta: Meta): boolean => meta?.['open'] === true;
export const isChecked = (meta: Meta): boolean => meta?.['wireShape'] === true;
export const refusesUndeclared = (meta: Meta): boolean => meta?.['refusesUndeclared'] === true;
export const isPresenceUnread = (meta: Meta): boolean => meta?.['presence'] === 'unread';

/** Whether the reader found a field to be a brand among data, which an object cast to the type does not have (R257). */
export const isMaybeBrand = ({ optional, meta }: { readonly optional: boolean; readonly meta: Meta }): boolean => optional && meta?.['optionalBy'] === 'brand';

/** The same of a type written in place, whose text has no room for what was found: it says the name, the one value and that the field may be left out, which is what a brand is found by. */
export const isBrandInPlace = ({ name, optional, type }: { readonly name: string; readonly optional: boolean; readonly type: TypeRefAst }): boolean =>
  optional && hasBrandName(name) && (type.kind === 'literal' || (type.kind === 'primitive' && type.name === 'symbol'));

const textsIn = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);

export const acceptedNamesOf = (meta: Meta): readonly string[] => textsIn(meta?.['acceptedNames']);

export const sourceNameOf = (meta: Meta): string | undefined => (typeof meta?.['sourceName'] === 'string' ? meta['sourceName'] : undefined);

/** Why nothing of a type is known, where the reader said. */
export const whyUnread = (entry: TypeEntry | undefined): string | undefined => (entry?.kind === 'unknown' && typeof entry.meta?.['unread'] === 'string' ? entry.meta['unread'] : undefined);

export type Converts = ReadonlyMap<string, readonly string[]>;

export const convertsOf = (value: unknown): Converts | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const converts = new Map(Object.entries(value).map(([to, from]) => [to, textsIn(from)]));
  return converts.size === 0 ? undefined : converts;
};

/**
 * A type with everything the receiver would make it from. A type with a name
 * is left as it is, since its own fields say what they are made from; `isNumbers`
 * tells a named set of values that are all numbers, which has none.
 */
export const widenedBy = (ast: TypeRefAst, converts: Converts, isNumbers: (ast: TypeRefAst) => boolean): TypeRefAst => {
  const next = (each: TypeRefAst): TypeRefAst => widenedBy(each, converts, isNumbers);
  const withMore = (kind: string): TypeRefAst => {
    const more = converts.get(kind) ?? [];
    return more.length === 0 ? ast : { kind: 'union', members: [ast, ...more.map((name): TypeRefAst => ({ kind: 'primitive', name }))] };
  };
  switch (ast.kind) {
    case 'primitive':
      return withMore(ast.name);
    case 'id':
      return isNumbers(ast) ? withMore('number') : ast;
    case 'array':
      return { kind: 'array', element: next(ast.element) };
    case 'union':
      return { kind: 'union', members: ast.members.map(next) };
    case 'generic':
      return { kind: 'generic', name: ast.name, args: ast.args.map(next) };
    case 'object':
      return { kind: 'object', fields: ast.fields.map((field) => ({ ...field, type: next(field.type) })) };
    default:
      return ast;
  }
};

/** What a record's values are; nothing where a type is no record keyed by text. */
export const recordValueOf = (ast: TypeRefAst): TypeRefAst | undefined => {
  if (ast.kind !== 'generic' || ast.name !== 'Record') return undefined;
  const [key, value] = ast.args;
  return key?.kind === 'primitive' && key.name === 'string' ? value : undefined;
};

/** `unit_price`, `unitPrice` and `UnitPrice` are one name written three ways. */
const inOneCase = (name: string): string => name.replace(/[_-]/g, '').toLowerCase();

/** The names on one side that are on the other in another case, each with the one there. */
export const sameButCase = (wanted: readonly string[], sent: readonly string[]): ReadonlyMap<string, string> => {
  const there = new Map(sent.map((name) => [inOneCase(name), name]));
  return new Map(
    wanted.flatMap((name) => {
      const found = there.get(inOneCase(name));
      return found === undefined || found === name ? [] : [[name, found] as const];
    }),
  );
};
