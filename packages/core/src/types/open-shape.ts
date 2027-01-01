/**
 * Whether an object may have fields its type does not name, and which of those
 * it names may hold something else (R239).
 *
 * The checker drops what it does not know: `{ ...payload, name }` with
 * `payload: object` is `{ name: string }` to it, exactly as if nothing else were
 * there. Read as it is, that says every other field is missing. The object that
 * was written still shows what was spread into it, so that is asked too.
 * `Object.assign({}, payload, { name })` is the same object written otherwise.
 */
import type { CallExpression, Node as TsNode, ObjectLiteralExpression, Symbol as TsSymbol, Type } from 'ts-morph';
import { Node, SyntaxKind, ts } from 'ts-morph';
import { isFunction } from './intersection-parts.js';

/** Nothing is known of its fields: `any`, `unknown`, `object`, or a type nobody has put in yet. */
const UNREAD = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Instantiable;

const MAX_STEPS = 8;

/** An object put together in the source, later parts over earlier ones. */
type Made = ObjectLiteralExpression | CallExpression;

/** `payload`, for the `rest` of `const { id, ...rest } = payload`, which has the fields nobody knows of too. */
const restSource = (node: TsNode): TsNode | undefined => {
  if (!Node.isIdentifier(node)) return undefined;
  const element = node.getSymbol()?.getDeclarations().find(Node.isBindingElement);
  if (element?.getDotDotDotToken() === undefined) return undefined;
  const holder = element.getParent().getParent();
  return Node.isVariableDeclaration(holder) ? (holder.getInitializer() ?? holder) : holder;
};

/** The objects written in the source that a type is of. */
const writtenAs = (type: Type): ObjectLiteralExpression[] => (type.getSymbol()?.getDeclarations() ?? []).filter(Node.isObjectLiteralExpression);

/** `Partial<T>`, and any other type that takes the names of its fields from a type parameter: those of its constraint are not all. `Pick<T, "name">` names them. */
const isMappedOverUnknown = (type: Type): boolean => {
  if ((type.getObjectFlags() & ts.ObjectFlags.Mapped) === 0) return false;
  const { constraintType } = type.compilerType as { constraintType?: ts.Type };
  return ((constraintType?.flags ?? 0) & ts.TypeFlags.Instantiable) !== 0;
};

const isOpenValue = (node: TsNode, steps: number): boolean => isOpen((restSource(node) ?? node).getType(), steps);

const isOpen = (type: Type, steps: number): boolean => {
  if (steps === 0 || (type.getFlags() & UNREAD) !== 0) return true;
  if (type.isUnion()) return type.getUnionTypes().some((each) => isOpen(each, steps - 1));
  if (type.isIntersection()) return type.getIntersectionTypes().some((each) => isOpen(each, steps - 1));
  if (!type.isObject() || type.isArray() || type.isTuple()) return false;
  if (type.getStringIndexType() !== undefined || isMappedOverUnknown(type)) return true;
  const written = writtenAs(type);
  if (written.length === 0) return type.getProperties().length === 0 && !isFunction(type);
  return written.some((each) => each.getProperties().some((property) => Node.isSpreadAssignment(property) && isOpenValue(property.getExpression(), steps - 1)));
};

export const isOpenShape = (type: Type): boolean => isOpen(type, MAX_STEPS);

/** A type made of a type parameter that is none itself: `T["name"]`, `keyof T`, a condition on `T`. */
export const isUnsettled = (type: Type): boolean => !type.isTypeParameter() && (type.getFlags() & ts.TypeFlags.Instantiable) !== 0;

/**
 * The type a value was declared with, where that is made of a type parameter:
 * where it is used the checker says the constraint in its place, as if it were
 * all there is.
 */
export const declaredUnsettled = (site: TsNode): Type | undefined => {
  if (!Node.isIdentifier(site)) return undefined;
  const declared = site.getSymbol()?.getValueDeclaration()?.getType();
  return declared !== undefined && (declared.getFlags() & ts.TypeFlags.Instantiable) !== 0 ? declared : undefined;
};

/** What such a type is whatever `T` will be: `string`, of `T["name"]` where `T extends { name: string }`. */
export const settledAs = (type: Type): Type | undefined => {
  if ((type.getFlags() & ts.TypeFlags.IndexedAccess) === 0) return undefined;
  return type.getConstraint();
};

/** Whether a type parameter is one that this declaration has itself. */
export const isParameterOf = (type: Type, declaration: TsNode | undefined): boolean =>
  declaration !== undefined && (type.getSymbol()?.getDeclarations() ?? []).some((each) => each.getParent() === declaration);

/** The constraint of a type parameter, where it says something of whatever is put in: the fields it has, or the kind of value it is. */
export const tellingConstraint = (type: Type): Type | undefined => {
  let constraint = type.getConstraint();
  // `U extends T`, and what `T` extends.
  for (let step = 0; step < MAX_STEPS && constraint?.isTypeParameter() === true; step += 1) constraint = constraint.getConstraint();
  const base = constraint?.getBaseTypeOfLiteralType();
  if (base !== undefined && (base.isString() || base.isNumber() || base.isBoolean())) return base;
  if (constraint === undefined || (!constraint.isObject() && !constraint.isIntersection()) || constraint.isArray() || constraint.isTuple()) return undefined;
  return constraint.getProperties().length > 0 ? constraint : undefined;
};

const isAssign = (node: TsNode): node is CallExpression => Node.isCallExpression(node) && node.getExpression().getText() === 'Object.assign';

/** The expressions a function with no declared answer gives back. */
export const answersOf = (fn: TsNode): TsNode[] => {
  if (!Node.isFunctionLikeDeclaration(fn) || fn.getReturnTypeNode() !== undefined) return [];
  const body = Node.isArrowFunction(fn) ? fn.getBody() : undefined;
  if (body !== undefined && !Node.isBlock(body)) return [body];
  return fn
    .getDescendantsOfKind(SyntaxKind.ReturnStatement)
    .filter((each) => each.getFirstAncestor((up) => Node.isFunctionLikeDeclaration(up) || Node.isFunctionExpression(up)) === fn)
    .flatMap((each) => each.getExpression() ?? []);
};

/** Where in the source the object at a place was put together, as far as that is written: by name, and not past a declared type. */
const madeAt = (node: TsNode | undefined, steps: number): Made[] => {
  if (node === undefined || steps === 0) return [];
  const next = (each: TsNode | undefined): Made[] => madeAt(each, steps - 1);
  if (Node.isObjectLiteralExpression(node) || isAssign(node)) return [node];
  if (Node.isParenthesizedExpression(node) || Node.isAwaitExpression(node) || Node.isSatisfiesExpression(node) || Node.isNonNullExpression(node)) return next(node.getExpression());
  if (Node.isConditionalExpression(node)) return [...next(node.getWhenTrue()), ...next(node.getWhenFalse())];
  if (Node.isArrayLiteralExpression(node)) return node.getElements().flatMap(next);
  if (Node.isShorthandPropertyAssignment(node)) return (node.getValueSymbol()?.getDeclarations() ?? []).flatMap(next);
  if (Node.isPropertyAssignment(node)) return next(node.getInitializer());
  if (Node.isVariableDeclaration(node)) return node.getTypeNode() === undefined ? next(node.getInitializer()) : [];
  if (Node.isIdentifier(node)) return (node.getSymbol()?.getDeclarations() ?? []).filter(Node.isVariableDeclaration).flatMap(next);
  if (Node.isCallExpression(node)) return (node.getExpression().getSymbol()?.getDeclarations() ?? []).flatMap(next);
  return answersOf(node).flatMap(next);
};

/** What the last word on a field is: the declarations it may be of, or nothing where something unknown may have replaced it. */
export interface LastWritten {
  readonly from: readonly TsSymbol[];
  readonly isReplaceable: boolean;
  /** More than one part writes it. */
  readonly isRewritten: boolean;
}

const lastWritten = (made: Made, steps: number): Map<string, LastWritten> => {
  const fields = new Map<string, LastWritten>();
  if (steps === 0) return fields;
  const write = (name: string, symbol: TsSymbol, isSure: boolean, isReplaceable: boolean): void => {
    const before = fields.get(name);
    const kept = isSure ? undefined : before;
    fields.set(name, {
      from: [...(kept?.from ?? []), symbol],
      isReplaceable: isReplaceable || kept?.isReplaceable === true,
      isRewritten: before !== undefined,
    });
  };
  const spread = (value: TsNode): void => {
    if (isOpenValue(value, steps - 1)) for (const [name, field] of fields) fields.set(name, { ...field, isReplaceable: true });
    const within = replaceableIn([...writtenAs(value.getType()), ...madeAt(value, steps - 1)], steps - 1);
    // Those of its constraint, for a type parameter.
    for (const symbol of value.getType().getProperties()) write(symbol.getName(), symbol, !symbol.hasFlags(ts.SymbolFlags.Optional), within.has(symbol.getName()));
  };
  if (Node.isCallExpression(made)) {
    for (const each of made.getArguments()) spread(each);
    return fields;
  }
  for (const property of made.getProperties()) {
    const symbol = property.getSymbol();
    if (Node.isSpreadAssignment(property)) spread(property.getExpression());
    else if (symbol !== undefined) write(symbol.getName(), symbol, true, false);
  }
  return fields;
};

const replaceableIn = (made: readonly Made[], steps: number): ReadonlySet<string> =>
  new Set(made.flatMap((each) => [...lastWritten(each, steps)].flatMap(([name, { isReplaceable }]) => (isReplaceable ? [name] : []))));

/**
 * The fields written before something whose fields are not known, which may
 * replace them: `name`, of `{ name: 1, ...payload }`. They are there, and what
 * they hold is not known.
 */
export const replaceableFields = (type: Type): ReadonlySet<string> => replaceableIn(writtenAs(type), MAX_STEPS);

/**
 * All fields of an intersection whose parts do not settle them, because it was
 * put together in an order the type does not say: `Object.assign({ name: 1 }, payload)`
 * is `{ name: number } & object`, whichever came first. Nothing where no field
 * is written twice.
 */
export const rewrittenFields = (type: Type, site: TsNode): ReadonlyMap<string, LastWritten> | undefined => {
  const text = type.getText();
  const found = madeAt(site, MAX_STEPS)
    .filter((made) => made.getType().getText() === text)
    .map((made) => lastWritten(made, MAX_STEPS));
  return found.find((fields) => [...fields.values()].some((field) => field.isReplaceable || field.isRewritten));
};
