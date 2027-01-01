import type { CallExpression, ClassDeclaration, ClassExpression, NewExpression, Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind, VariableDeclarationKind } from 'ts-morph';
import { startLineOf } from './line-numbers.js';
import { quoteInId } from './quoted-values.js';

/**
 * The name a class is known by from where it is held, the one naming every
 * reader shares (R211, R213, R214, R217), so a class gets the same name
 * whichever reader meets it:
 *
 * - a declaration: its own name; `default` for an unnamed default export;
 * - an expression held by a variable of its own: the variable (`Restocker`);
 * - a property of a `const` object literal: its path (`workers.Mailer`), an
 *   element of a `const` array: its index (`workers[0]`), nested as written
 *   (`crew.pool[1]`);
 * - the default export of its file, `export default …` (`default`,
 *   `default.Mailer`, `default[0]`); a module's whole export, `export = …` or
 *   `module.exports = …`, as what `require` hands back: `default`, a
 *   property's path (`Mailer`), an element `default[0]`; a CommonJS named
 *   export, `exports.X = …`, `X` (`X.Mailer`, `X[0]`);
 * - what a function of the repository returns: `<function>()` (`makeWorker()`,
 *   `factories.make()`, `Workers.make()` for a method), where it returns one
 *   such value - a function with several returns of a class, an object or an
 *   array written in place is not told apart;
 * - the expression's own name, where it has one and is held in none of the
 *   places above;
 * - an argument of a call or a `new`: the call and its place,
 *   `register(arg 0)@62` (arguments counted from 0, as core's patterns count
 *   them).
 *
 * `undefined` for a class held anywhere else: a `let` object, an element after
 * a spread, a property assigned to another value, a branch of a condition.
 * Each reader decides what such a class is: a row, or a name by its line.
 */
export const classHeldAs = (cls: ClassDeclaration | ClassExpression): string | undefined => {
  if (Node.isClassDeclaration(cls)) return cls.getName() ?? (cls.isDefaultExport() ? 'default' : undefined);
  const place = placeOf(cls, 0);
  if (place !== undefined && !place.argument) return place.name;
  return cls.getName() ?? place?.name;
};

/** How far a walk out from a value goes: properties, elements and functions returning it, together. */
const MOST_STEPS = 8;

interface Place {
  readonly name: string;
  /** Whether the value is (in) an argument of a call: a class's own name goes before it. */
  readonly argument: boolean;
}

/** Steps past what does not change a value: parentheses, `as`, `satisfies`, `!`. */
const outerOf = (value: TsNode): { at: TsNode; parent: TsNode | undefined } => {
  let at = value;
  let parent = at.getParent();
  while (
    parent !== undefined &&
    (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent) || Node.isSatisfiesExpression(parent) || Node.isNonNullExpression(parent))
  ) {
    at = parent;
    parent = parent.getParent();
  }
  return { at, parent };
};

/** A key written as a name or a string: `Mailer`, `'Mailer'`. */
const keyOf = (key: TsNode): string | undefined =>
  Node.isIdentifier(key) ? key.getText() : Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key) ? key.getLiteralText() : undefined;

/** A path written out after a module's whole export: `Mailer` for `.Mailer`, `default[0]` for `[0]`. */
const afterWhole = (segments: readonly string[]): string => {
  if (segments.length === 0) return 'default';
  const [first] = segments;
  return first !== undefined && first.startsWith('.') ? `${first.slice(1)}${segments.slice(1).join('')}` : `default${segments.join('')}`;
};

/**
 * Where a value is held, walking out through the objects and arrays written
 * around it, as {@link classHeldAs} names a class.
 */
const placeOf = (value: TsNode, depth: number): Place | undefined => {
  const segments: string[] = [];
  let current: TsNode = value;
  for (let step = depth; step < MOST_STEPS; step += 1) {
    const { at, parent } = outerOf(current);
    if (parent === undefined) return undefined;
    if (Node.isVariableDeclaration(parent) && parent.getInitializer() === at && Node.isIdentifier(parent.getNameNode())) {
      // A value of its own is named by any variable holding it; a part of one only by a `const`, which nothing sets again.
      if (segments.length === 0) return { name: parent.getName(), argument: false };
      return parent.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const ? { name: `${parent.getName()}${segments.join('')}`, argument: false } : undefined;
    }
    if (Node.isExportAssignment(parent)) return { name: parent.isExportEquals() ? afterWhole(segments) : `default${segments.join('')}`, argument: false };
    const exported = commonJsExport(at, parent);
    if (exported !== undefined) return { name: exported === 'default' ? afterWhole(segments) : `${exported}${segments.join('')}`, argument: false };
    if (Node.isReturnStatement(parent) || (Node.isArrowFunction(parent) && parent.getBody() === at)) {
      const fn = Node.isArrowFunction(parent) ? parent : functionAround(parent);
      const name = fn === undefined ? undefined : returnedBy(fn, step + 1);
      return name === undefined ? undefined : { name: `${name}()${segments.join('')}`, argument: false };
    }
    if ((Node.isCallExpression(parent) || Node.isNewExpression(parent)) && (parent.getArguments() as TsNode[]).includes(at)) {
      return { name: `${argumentAs(at, parent)}${segments.join('')}`, argument: true };
    }
    if (Node.isPropertyAssignment(parent) && parent.getInitializer() === at) {
      const key = keyOf(parent.getNameNode());
      const object = parent.getParent();
      if (key === undefined || !Node.isObjectLiteralExpression(object)) return undefined;
      segments.unshift(`.${key}`);
      current = object;
      continue;
    }
    if (Node.isArrayLiteralExpression(parent)) {
      const elements = parent.getElements();
      const index = elements.indexOf(at as (typeof elements)[number]);
      // After a spread, where an element sits is not written.
      if (index < 0 || elements.slice(0, index).some((element) => Node.isSpreadElement(element))) return undefined;
      segments.unshift(`[${index}]`);
      current = parent;
      continue;
    }
    return undefined;
  }
  return undefined;
};

/** A function a value can be returned from. */
type Returning = TsNode & { getBody(): TsNode | undefined };

/** Whether a node is a body of its own: a function or a class, whose returns are not the enclosing function's. */
const ownBody = (node: TsNode): boolean =>
  Node.isFunctionDeclaration(node) ||
  Node.isFunctionExpression(node) ||
  Node.isArrowFunction(node) ||
  Node.isMethodDeclaration(node) ||
  Node.isGetAccessorDeclaration(node) ||
  Node.isSetAccessorDeclaration(node) ||
  Node.isConstructorDeclaration(node) ||
  Node.isClassDeclaration(node) ||
  Node.isClassExpression(node) ||
  Node.isClassStaticBlockDeclaration(node);

/** The function a `return` returns from. */
const functionAround = (statement: TsNode): Returning | undefined => {
  for (let at = statement.getParent(); at !== undefined; at = at.getParent()) {
    if (Node.isFunctionDeclaration(at) || Node.isFunctionExpression(at) || Node.isArrowFunction(at) || Node.isMethodDeclaration(at) || Node.isGetAccessorDeclaration(at)) return at;
    if (ownBody(at) || Node.isSourceFile(at)) return undefined;
  }
  return undefined;
};

/** Whether a value written in place is one a return could name a class through: a class, an object, an array. */
const holdsClass = (value: TsNode | undefined): boolean => {
  if (value === undefined) return false;
  let at = value;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isSatisfiesExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
  return Node.isClassExpression(at) || Node.isObjectLiteralExpression(at) || Node.isArrayLiteralExpression(at);
};

/**
 * The name of a function that returns one class, object or array written in
 * place, for `<function>()`: a function declaration's own name (`default` for
 * an unnamed default export); a function held as a value, by where it is held
 * (never an argument: a function handed to a call is called by the callee);
 * a function expression's own name; a method or getter of a class by the
 * class's name, of an object literal by the object's place. `undefined` where
 * it returns several such values, or is not named.
 */
const returnedBy = (fn: Returning, depth: number): string | undefined => {
  if (depth >= MOST_STEPS) return undefined;
  const body = fn.getBody();
  if (body === undefined) return undefined;
  let returned = 0;
  if (Node.isBlock(body)) {
    body.forEachDescendant((node, traversal) => {
      if (ownBody(node)) traversal.skip();
      else if (Node.isReturnStatement(node) && holdsClass(node.getExpression())) returned += 1;
    });
  } else returned = holdsClass(body) ? 1 : 0;
  if (returned > 1) return undefined;
  if (Node.isFunctionDeclaration(fn)) return fn.getName() ?? (fn.isDefaultExport() ? 'default' : undefined);
  if (Node.isMethodDeclaration(fn) || Node.isGetAccessorDeclaration(fn)) {
    const key = keyOf(fn.getNameNode());
    const owner = fn.getParent();
    if (key === undefined || owner === undefined) return undefined;
    if (Node.isClassDeclaration(owner) || Node.isClassExpression(owner)) {
      const cls = Node.isClassDeclaration(owner) ? classHeldAs(owner) : ownedClass(owner, depth);
      return cls === undefined ? undefined : `${cls}.${key}`;
    }
    if (!Node.isObjectLiteralExpression(owner)) return undefined;
    const place = placeOf(owner, depth);
    return place === undefined || place.argument ? undefined : `${place.name}.${key}`;
  }
  const place = placeOf(fn, depth);
  if (place !== undefined && !place.argument) return place.name;
  return Node.isFunctionExpression(fn) ? fn.getName() : undefined;
};

/** A class written as an expression, by {@link classHeldAs}'s naming, the walk's steps counted on. */
const ownedClass = (cls: ClassExpression, depth: number): string | undefined => {
  const place = placeOf(cls, depth);
  if (place !== undefined && !place.argument) return place.name;
  return cls.getName() ?? place?.name;
};

/** A value handed to a call, by the call and its place (R211): `register(arg 0)@62`. */
const argumentAs = (at: TsNode, call: CallExpression | NewExpression): string => {
  const index = (call.getArguments() as TsNode[]).indexOf(at);
  const callee = quoteInId(call.getExpression(), 40).replaceAll(' ', '');
  return `${Node.isNewExpression(call) ? 'new ' : ''}${callee}(arg ${index})@${startLineOf(call)}`;
};

/**
 * What a CommonJS module exports a value as, where it is assigned to its
 * exports (R214): `module.exports = …` is the module's whole export,
 * `default`; `exports.X = …`, `module.exports.X = …` (or `['X']`) is `X`.
 * `module` and `exports` must be the ones the runtime provides - no binding in
 * the code read; `undefined` for anything else.
 */
const commonJsExport =(value: TsNode, parent: TsNode): string | undefined => {
  if (!Node.isBinaryExpression(parent) || parent.getOperatorToken().getKind() !== SyntaxKind.EqualsToken || parent.getRight() !== value) return undefined;
  let left: TsNode = parent.getLeft();
  while (Node.isParenthesizedExpression(left)) left = left.getExpression();
  /** `module.exports`, or `exports`, as the runtime provides them. */
  const isExports = (node: TsNode): boolean => {
    let at = node;
    while (Node.isParenthesizedExpression(at)) at = at.getExpression();
    if (Node.isIdentifier(at)) return at.getText() === 'exports' && providedByRuntime(at);
    return Node.isPropertyAccessExpression(at) && at.getName() === 'exports' && Node.isIdentifier(at.getExpression()) && at.getExpression().getText() === 'module' && providedByRuntime(at.getExpression());
  };
  if (Node.isPropertyAccessExpression(left) && left.getName() === 'exports' && Node.isIdentifier(left.getExpression()) && left.getExpression().getText() === 'module') {
    return providedByRuntime(left.getExpression()) ? 'default' : undefined;
  }
  if (Node.isPropertyAccessExpression(left)) return isExports(left.getExpression()) ? left.getName() : undefined;
  if (Node.isElementAccessExpression(left)) {
    const key = left.getArgumentExpression();
    const named = key !== undefined && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key)) ? key.getLiteralText() : undefined;
    return named !== undefined && isExports(left.getExpression()) ? named : undefined;
  }
  return undefined;
};

/** The declarations that bind a name in a scope: a variable, parameter, function, class or import (R214). */
const BINDINGS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.VariableDeclaration,
  SyntaxKind.Parameter,
  SyntaxKind.BindingElement,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.ClassDeclaration,
  SyntaxKind.ImportClause,
  SyntaxKind.ImportSpecifier,
  SyntaxKind.NamespaceImport,
  SyntaxKind.ImportEqualsDeclaration,
]);

/**
 * Whether a name is one the runtime gives a CommonJS module (`module`,
 * `exports`): bound by no scope around it in the file - no variable,
 * parameter, function, class or import of that name. Asked of the scopes, not
 * of the checker's symbol: in JavaScript the checker takes `exports.X = …` for
 * a CommonJS export even under a `const exports` of the file's own. (A
 * JavaScript module's own `module`, which the checker adds to its names with
 * no binding written, is the runtime's.)
 */
const providedByRuntime = (name: TsNode): boolean => {
  const text = name.getText();
  // Bound once, so every scope's names are there to ask.
  name.getSymbol();
  for (let at = name.getParent(); at !== undefined; at = at.getParent()) {
    const local = (at.compilerNode as { locals?: ReadonlyMap<string, { declarations?: readonly { kind: SyntaxKind }[] }> }).locals?.get(text);
    if (local !== undefined && (local.declarations ?? []).some((declaration) => BINDINGS.has(declaration.kind))) return false;
  }
  return true;
};
