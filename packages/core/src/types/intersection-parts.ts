/**
 * What the parts of `A & B` are to whoever is sent one (R257).
 */
import { Node, ts, type Symbol as TsSymbol, type Type } from 'ts-morph';

const VALUES = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Null | ts.TypeFlags.Undefined;

/** Objects that are sent as something other than their fields. */
const SENT_OTHERWISE = new Set(['Date', 'Buffer', 'Map', 'Set', 'ReadonlyMap', 'ReadonlySet']);

/** A type parameter, or something made of one: `T`, `T["name"]`, a condition on `T`. */
export const isUnreadPart = (part: Type): boolean => (part.getFlags() & ts.TypeFlags.Instantiable) !== 0;

/** A part that is no object with fields: a text, a number, a list. What is beside it, a brand for the most part, is not sent. */
export const isValuePart = (part: Type): boolean =>
  !isUnreadPart(part) && ((part.getFlags() & VALUES) !== 0 || part.isArray() || part.isTuple() || part.isReadonlyArray() || SENT_OTHERWISE.has(part.getSymbol()?.getName() ?? ''));

/** `__brand`, `_nominal`: what such a field is called where it is there for the checker alone. */
const BRAND_NAME = /^_+(?:brand|nominal|opaque|flavou?r|phantom)$/i;

/** The same without the underscore, and any other name with one: a brand, or a field that says of which kind the data is. */
const MAYBE_BRAND_NAME = /^(?:_.*|brand|nominal|opaque|flavou?r|phantom)$/i;

/** Sent by a GraphQL server where it is asked for, whatever it is called. */
const SENT_NAMES = new Set(['__typename']);

/** How the compiler names a field whose key is a symbol, which no JSON has. */
const SYMBOL_KEYED = '__@';

const FIXED = ts.TypeFlags.Literal | ts.TypeFlags.ESSymbolLike | ts.TypeFlags.Never | ts.TypeFlags.Void | ts.TypeFlags.Undefined;

const isReadonly = (field: TsSymbol): boolean =>
  field.getDeclarations().some((each) => (Node.isPropertySignature(each) || Node.isPropertyDeclaration(each)) && each.isReadonly());

/**
 * Whether a part of an intersection is a brand, which only the checker sees:
 * `{ id: string } & { readonly __brand: 'Item' }` is sent as `{ id }`.
 *
 * Sure where all three signs are there: it has that field alone, called as
 * brands are, and the field is `readonly` and of one fixed value; or its key is a
 * symbol. `maybe` where one of the signs is missing, as in `{ _tag: 'Paid' }`,
 * which is data as often as not: then nothing is claimed of it. `{ _id: string }`
 * has neither the name of a brand nor a fixed value, and is data.
 */
export const brandOf = (part: Type): 'sure' | 'maybe' | undefined => {
  if (!part.isObject() || part.isArray() || part.isTuple() || part.getCallSignatures().length > 0) return undefined;
  const [field, ...others] = part.getProperties();
  if (field === undefined || others.length > 0) return undefined;
  const name = field.getName();
  if (name.startsWith(SYMBOL_KEYED)) return 'sure';
  if (SENT_NAMES.has(name) || !MAYBE_BRAND_NAME.test(name)) return undefined;
  const at = field.getDeclarations()[0];
  const isFixed = at !== undefined && (field.getTypeAtLocation(at).getFlags() & FIXED) !== 0;
  if (isFixed && BRAND_NAME.test(name) && isReadonly(field)) return 'sure';
  return isFixed || BRAND_NAME.test(name) ? 'maybe' : undefined;
};

/** Whether a field is called as a brand is, which says nothing yet of whether it is one. */
export const hasBrandName = (name: string): boolean => BRAND_NAME.test(name);

/** Whether a type is one value, `'Order'` or a symbol of its own, but for being left out. */
const isOneValue = (type: Type): boolean => {
  const [only, ...others] = type.isUnion() && !type.isBoolean() ? type.getUnionTypes().filter((member) => !member.isUndefined()) : [type];
  return only !== undefined && others.length === 0 && (only.getFlags() & (ts.TypeFlags.Literal | ts.TypeFlags.UniqueESSymbol)) !== 0;
};

/**
 * Whether a field that stands among data is called as a brand, of one value,
 * and given none where it is declared: `interface Item { readonly __brand: 'Item'; id: string }`.
 * An object may be cast to such a type or written with the field, so it is
 * there or not, and nothing tells which. `_brand: string` says something of
 * the object, and is data. `type` is what the field is where it stands, which
 * for `__brand: B` is what the generic was given.
 */
export const isBrandAmongData = (field: TsSymbol, type: Type): boolean => {
  if (!BRAND_NAME.test(field.getName()) || !isOneValue(type)) return false;
  const declarations = field.getDeclarations();
  return declarations.length > 0 && declarations.every((each) => Node.isPropertySignature(each) || (Node.isPropertyDeclaration(each) && !each.hasInitializer() && each.getDecorators().length === 0));
};

/** How a function is written: no data has one, and what every function has says nothing of it. */
export const FUNCTION_REF = 'Function';

/** Whether a type can be called or made with `new`. */
export const isFunction = (type: Type): boolean => type.isObject() && (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0);

/** The same with no field of its own beside that. */
export const isBareFunction = (type: Type): boolean => isFunction(type) && type.getProperties().every((field) => field.getName() === 'prototype');

const OF_FUNCTIONS = new Set(['Function', 'CallableFunction', 'NewableFunction', 'Object']);

/** Whether a field is one that every function has, `length` or `prototype`: of `{ a: string } & (() => void)` no data. */
export const isOfFunctions = (declaration: Node, isLib: (path: string) => boolean): boolean => {
  const holder = declaration.getParent();
  return Node.isInterfaceDeclaration(holder) && OF_FUNCTIONS.has(holder.getName()) && isLib(holder.getSourceFile().getFilePath());
};
