import { decoratorExportedName, decoratorName, type Bindings } from '@flowatlas/core';
import { Node, SyntaxKind, type CallExpression, type Decorator, type Node as TsNode } from 'ts-morph';
import { handedTo, ownFunctionOf } from './computed-name.js';

/**
 * A handler marked by a decorator of the repository's own that applies one a
 * description knows (R221).
 *
 * A service that tags its listeners writes its own decorator round the
 * framework's: `function OnBatchEvent(event) { return (target, key,
 * descriptor) => { OnEvent(event)(target, key, descriptor); }; }`, and every
 * listener is `@OnBatchEvent(ACCOUNT_BILLED)`. Matched by name, none of those
 * was a listener, and each channel had a publisher and no handler. So a
 * decorator written on a method whose name no description knows is followed
 * into its body, when the repository declares it, for a call of a decorator a
 * description does know: applied there and then (`OnEvent(e)(t, k, d)`),
 * handed to `applyDecorators(OnEvent(e), ...)`, or answered (`return
 * OnEvent(e)`) - any call of it in the body. Its parameters are bound to the
 * arguments the use hands it, so what the known decorator is handed is read
 * where the use writes it. A decorator of the repository's own called there
 * is followed the same way, a few levels deep.
 */
export interface OwnDecoratorUse {
  /** The decorator written on the handler. */
  readonly use: Decorator;
  /** The decorator written on the handler, then each of the repository's own it calls on the way, outermost first. */
  readonly through: readonly string[];
  /** The call of the known decorator, in the innermost one's body. */
  readonly applied: CallExpression;
  /** Each parameter on the way bound to what it is handed: the use's arguments first. */
  readonly bound: Bindings;
}

/** How many decorators of the repository's own are followed one into another. */
export const MOST_WRAPPERS = 3;

/** Whether an identifier names the known decorator itself: spelled so (or imported under another name) and not declared in this repository. */
const isKnown = (identifier: TsNode, name: string): boolean => {
  if (!Node.isIdentifier(identifier)) return false;
  const exported = identifier.getSymbol()?.getAliasedSymbol()?.getName();
  if (identifier.getText() !== name && exported !== name) return false;
  return ownFunctionOf(identifier) === undefined;
};

const applicationsIn = (
  use: Decorator,
  callee: TsNode,
  written: readonly TsNode[],
  bound: Bindings,
  through: readonly string[],
  name: string,
  depth: number,
): OwnDecoratorUse[] => {
  const own = ownFunctionOf(callee);
  if (own === undefined) {
    // `export const OnOrderPlaced = OnEvent('order.placed')`, written `@OnOrderPlaced`.
    const declaration = Node.isIdentifier(callee) ? (callee.getSymbol()?.getAliasedSymbol() ?? callee.getSymbol())?.getDeclarations()[0] : undefined;
    const made = declaration !== undefined && Node.isVariableDeclaration(declaration) && !declaration.getSourceFile().isInNodeModules() && !declaration.getSourceFile().isDeclarationFile() ? declaration.getInitializer() : undefined;
    return made !== undefined && Node.isCallExpression(made) && isKnown(made.getExpression(), name) ? [{ use, through, applied: made, bound }] : [];
  }
  const handed = handedTo(own.fn, written, bound);
  const body = own.fn.getBody();
  if (body === undefined) return [];
  const calls = [...(Node.isCallExpression(body) ? [body] : []), ...body.getDescendantsOfKind(SyntaxKind.CallExpression)];
  return calls.flatMap((call): OwnDecoratorUse[] => {
    const inner = call.getExpression();
    if (isKnown(inner, name)) return [{ use, through, applied: call, bound: handed }];
    if (depth + 1 >= MOST_WRAPPERS || !Node.isIdentifier(inner) || ownFunctionOf(inner) === undefined) return [];
    return applicationsIn(use, inner, call.getArguments(), handed, [...through, inner.getText()], name, depth + 1);
  });
};

/**
 * Every place a decorator of the repository's own on a node applies the
 * known decorator `name`, each such decorator's in the order they are
 * written (`@OnRecordEvent('member', Deleted) @OnRecordEvent('member',
 * Destroyed)` listens to both); none where the node is marked with `name`
 * itself, or with nothing of the repository's that applies it.
 */
export const ownDecoratorUses = (node: { getDecorators(): Decorator[] }, name: string): OwnDecoratorUse[] => {
  const decorators = node.getDecorators();
  if (decorators.some((decorator) => decoratorName(decorator) === name || decoratorExportedName(decorator) === name)) return [];
  return decorators.flatMap((decorator) => {
    const expression = decorator.getExpression();
    const callee = Node.isCallExpression(expression) ? expression.getExpression() : expression;
    if (!Node.isIdentifier(callee)) return [];
    const written = Node.isCallExpression(expression) ? expression.getArguments() : [];
    return applicationsIn(decorator, callee, written, new Map(), [callee.getText()], name, 0);
  });
};

/**
 * The argument of the use an argument of the known decorator's call is, where
 * it is handed on as it is - through the parameters on the way and the
 * `const`s they are kept in - or `undefined`.
 */
export const useArgumentAt = (application: OwnDecoratorUse, index: number): number | undefined => {
  const written = application.use.getArguments();
  let current: TsNode | undefined = application.applied.getArguments()[index];
  for (let step = 0; step < 8 && current !== undefined; step += 1) {
    while (Node.isParenthesizedExpression(current) || Node.isAsExpression(current) || Node.isNonNullExpression(current)) current = current.getExpression();
    const at = written.indexOf(current);
    if (at >= 0) return at;
    if (!Node.isIdentifier(current)) return undefined;
    const declaration = current.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined) return undefined;
    const handed = application.bound.get(declaration);
    if (handed !== undefined) {
      current = handed;
      continue;
    }
    // `const e = event`: a name kept under another in the decorator's body.
    const kept = Node.isVariableDeclaration(declaration) && Node.isIdentifier(declaration.getNameNode()) ? declaration.getInitializer() : undefined;
    if (kept === undefined || !Node.isIdentifier(kept)) return undefined;
    current = kept;
  }
  return undefined;
};
