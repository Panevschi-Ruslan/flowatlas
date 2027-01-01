import { declarationOf, evaluateExpression, MOST_CHOICES } from '@flowatlas/core';
import type { Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind, VariableDeclarationKind } from 'ts-morph';
import { quoteOnOneLine } from './row-site.js';

/**
 * A channel name chosen from an object literal of names (P416).
 *
 * A routing key or a topic is often picked by a private helper holding a
 * table of names and returning `table[kind] || 'orders.unknown'`. Every value
 * of the table is a name the code states, so the publish goes to one of a
 * known, finite set of channels - which one is decided when the code runs, as
 * a topic a handler chooses between branches is (P412). Read here: the table
 * written where the name is handed over, in a `const` it is bound to, or
 * returned by a function or method of the repository's own one call away.
 *
 * All or nothing. A spread, a computed property name, a method, or a value
 * not read makes the table not read, and the name is left to the readings
 * after this one, as before: a partial set would say the other names are not
 * reached.
 */
export interface LookupChoice {
  /** Every name the lookup may give, the fallback last; never empty, at most `MOST_CHOICES`. */
  readonly names: readonly string[];
  /** The lookup as written: `routingKeys[type]`. */
  readonly lookup: string;
  /** The name the code falls back to where the table holds no entry for the key (`|| 'x'`, `?? 'x'`). */
  readonly fallback?: string;
}

/** How many `const` bindings are followed to the lookup or the call returning it. */
const MOST_BINDINGS = 4;

const peel = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at) || Node.isSatisfiesExpression(at) || Node.isTypeAssertion(at)) {
    at = at.getExpression();
  }
  return at;
};

/** A `const`'s value, through names bound to names; the node itself where it is no such name. */
const heldValue = (node: TsNode): TsNode => {
  let at = peel(node);
  for (let step = 0; step < MOST_BINDINGS && Node.isIdentifier(at); step += 1) {
    const declaration = at.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isVariableDeclaration(declaration)) break;
    if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) break;
    const value = declaration.getInitializer();
    if (value === undefined) break;
    at = peel(value);
  }
  return at;
};

type Callable = Exclude<ReturnType<typeof callee>, undefined>;

/** The function of the repository's own a call runs: a method of the class (or one it extends), a function, or a `const` holding one. */
const callee = (call: TsNode) => {
  if (!Node.isCallExpression(call)) return undefined;
  const target = peel(call.getExpression());
  if (Node.isPropertyAccessExpression(target) && target.getExpression().getKind() === SyntaxKind.ThisKeyword) {
    let owner = call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    for (let depth = 0; owner !== undefined && depth < 4; depth += 1) {
      const method = owner.getMethod(target.getName());
      if (method !== undefined) return method.getBody() === undefined ? undefined : method;
      owner = owner.getBaseClass();
    }
    return undefined;
  }
  if (!Node.isIdentifier(target)) return undefined;
  const declaration = declarationOf(target);
  if (declaration === undefined || declaration.getSourceFile().isDeclarationFile()) return undefined;
  if (Node.isFunctionDeclaration(declaration)) return declaration.getBody() === undefined ? undefined : declaration;
  if (Node.isVariableDeclaration(declaration) && declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) {
    const value = declaration.getInitializer();
    const fn = value === undefined ? undefined : peel(value);
    if (fn !== undefined && (Node.isArrowFunction(fn) || Node.isFunctionExpression(fn))) return fn;
  }
  return undefined;
};

/** The one expression a function answers with: its arrow body, or its only `return`. */
const answerOf = (fn: Callable): TsNode | undefined => {
  const body = fn.getBody();
  if (body === undefined) return undefined;
  if (!Node.isBlock(body)) return body;
  const returns = body.getDescendantsOfKind(SyntaxKind.ReturnStatement).filter(
    (statement) => statement.getFirstAncestor((each) => Node.isFunctionDeclaration(each) || Node.isMethodDeclaration(each) || Node.isArrowFunction(each) || Node.isFunctionExpression(each)) === fn,
  );
  if (returns.length !== 1) return undefined;
  return returns[0]?.getExpression();
};

/** The object literal a table is written as: in a `const`, or in a `readonly` field of the class. */
const tableLiteral = (expression: TsNode): TsNode | undefined => {
  const held = heldValue(expression);
  if (Node.isObjectLiteralExpression(held)) return held;
  if (Node.isPropertyAccessExpression(held) && held.getExpression().getKind() === SyntaxKind.ThisKeyword) {
    const declaration = held.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isPropertyDeclaration(declaration) || !declaration.isReadonly()) return undefined;
    const value = declaration.getInitializer();
    const literal = value === undefined ? undefined : peel(value);
    return literal !== undefined && Node.isObjectLiteralExpression(literal) ? literal : undefined;
  }
  return undefined;
};

/** A string the code states. */
const stated = (node: TsNode): string | undefined => {
  const value = evaluateExpression(node);
  return value.resolved && typeof value.value === 'string' ? value.value : undefined;
};

/** Every entry of a table, by its key; `undefined` where any entry is not read. */
const entriesOf = (literal: TsNode): [string, string][] | undefined => {
  if (!Node.isObjectLiteralExpression(literal)) return undefined;
  const entries: [string, string][] = [];
  for (const property of literal.getProperties()) {
    if (Node.isPropertyAssignment(property)) {
      const name = property.getNameNode();
      if (!Node.isIdentifier(name) && !Node.isStringLiteral(name) && !Node.isNumericLiteral(name) && !Node.isNoSubstitutionTemplateLiteral(name)) return undefined;
      const value = property.getInitializer();
      const read = value === undefined ? undefined : stated(value);
      if (read === undefined) return undefined;
      entries.push([Node.isIdentifier(name) ? name.getText() : name.getLiteralText(), read]);
      continue;
    }
    if (Node.isShorthandPropertyAssignment(property)) {
      const read = stated(property.getNameNode());
      if (read === undefined) return undefined;
      entries.push([property.getName(), read]);
      continue;
    }
    // A spread, a method, an accessor: what the table holds is not all written here.
    return undefined;
  }
  return entries;
};

/**
 * The keys a key may be, where its type is a union of string literals;
 * `undefined` where it may be any. A key cast to such a type is not taken at
 * its word: the cast is a claim nothing checked, and the fallback it would
 * rule out may be where the publish goes.
 */
const keysOf = (key: TsNode): Set<string> | undefined => {
  if (Node.isAsExpression(key) || Node.isTypeAssertion(key)) return undefined;
  const type = key.getType();
  const members = type.isUnion() ? type.getUnionTypes() : [type];
  if (members.length === 0 || !members.every((member) => member.isStringLiteral())) return undefined;
  return new Set(members.map((member) => String(member.getLiteralValue())));
};

/** `table[key]`, `table[key] || 'x'`, `table[key] ?? 'x'`, read as a choice. */
const lookupAt = (node: TsNode): LookupChoice | undefined => {
  let at = peel(node);
  let fallback: string | undefined;
  let orElse: '||' | '??' | undefined;
  if (Node.isBinaryExpression(at)) {
    const operator = at.getOperatorToken().getKind();
    if (operator !== SyntaxKind.BarBarToken && operator !== SyntaxKind.QuestionQuestionToken) return undefined;
    fallback = stated(at.getRight());
    if (fallback === undefined) return undefined;
    orElse = operator === SyntaxKind.BarBarToken ? '||' : '??';
    at = peel(at.getLeft());
  }
  if (!Node.isElementAccessExpression(at)) return undefined;
  const key = at.getArgumentExpression();
  const literal = tableLiteral(at.getExpression());
  if (key === undefined || literal === undefined) return undefined;
  const entries = entriesOf(literal);
  if (entries === undefined || entries.length === 0) return undefined;
  const keyed = stated(key);
  const keys = keyed !== undefined ? new Set([keyed]) : keysOf(key);
  const table = new Map(entries);
  // In the table's order, whatever order the key's type lists its members in.
  const picked = entries.filter(([name]) => keys === undefined || keys.has(name)).map(([, value]) => value);
  // An empty name falls through `||` to the fallback, and names nothing under `??`.
  const named = picked.filter((value) => value !== '');
  const missed = keys === undefined || [...keys].some((each) => !table.has(each)) || (orElse === '||' && named.length < picked.length);
  const names = [...new Set([...named, ...(fallback !== undefined && fallback !== '' && missed ? [fallback] : [])])];
  if (names.length === 0 || names.length > MOST_CHOICES) return undefined;
  return {
    names,
    lookup: quoteOnOneLine(at),
    ...(fallback !== undefined && missed && fallback !== '' ? { fallback } : {}),
  };
};

/**
 * The names a channel expression is chosen from, where it is a lookup into a
 * table of names - written there, held in a `const`, or returned by a
 * function or method one call away - and `undefined` where it is not one, or
 * the table is not read whole.
 */
export const lookupChoiceOf = (expression: TsNode): LookupChoice | undefined => {
  const held = heldValue(expression);
  const direct = lookupAt(held);
  if (direct !== undefined) return direct;
  const fn = callee(held);
  if (fn === undefined) return undefined;
  const answer = answerOf(fn);
  return answer === undefined ? undefined : lookupAt(heldValue(answer));
};
