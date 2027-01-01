import { MOST_CHOICES, methodNamedOn, nameReadNowhere, UNREAD_PART, type Bindings, type FlowatlasConfig } from '@flowatlas/core';
import { Node, SyntaxKind, VariableDeclarationKind, type ArrowFunction, type FunctionDeclaration, type FunctionExpression, type MethodDeclaration, type Node as TsNode } from 'ts-morph';
import { isResolved, NO_PART_READ, resolveChannelName, type ChannelResolution } from './channel-name.js';
import { heldValues, type Held } from './forwarded.js';
import { quoteOf } from './row-site.js';

/**
 * A name a channel is built as, out of text and values (R221).
 *
 * `emit(eventName(entity, action), batch)` with `const eventName = (entity,
 * action) => \`${entity}.${action}\`` names its channel in the helper, out of
 * what the call hands it: the template is the name, its holes what each call
 * hands the helper's parameters. Read as an expression, the call was a value
 * nothing could read, and every publish through the helper was a
 * `channel-const-unresolved` row. Here the name is followed through the
 * `const`s it is kept in and into the helpers of the repository's own it is
 * answered by - a function, a `const` arrow, a method of the class - each one's
 * parameters bound to what the call hands it, a destructured one key by key,
 * to the template or the `+` of text it is made by. Each value is then read
 * where it is decided: here, or - where it is a parameter of the function the
 * publish is written in - at each call of that function, as P267 reads a name
 * handed in whole.
 */
export interface ComputedName {
  readonly head: string;
  readonly parts: readonly ComputedPart[];
  /** The helpers the name was answered by, outermost first. */
  readonly through: readonly string[];
}

interface ComputedPart {
  readonly value: TsNode;
  readonly bound: Bindings;
  readonly tail: string;
}

/** How deep a name is followed through `const`s, bindings and helpers. */
const MOST_LINKS = 8;

const peeled = (node: TsNode): TsNode => {
  let current = node;
  for (let step = 0; step < 8; step += 1) {
    if (
      Node.isParenthesizedExpression(current) ||
      Node.isAsExpression(current) ||
      Node.isNonNullExpression(current) ||
      Node.isSatisfiesExpression(current) ||
      Node.isTypeAssertion(current) ||
      Node.isAwaitExpression(current)
    ) {
      current = current.getExpression();
      continue;
    }
    return current;
  }
  return current;
};

const declarationOf = (node: TsNode): TsNode | undefined => {
  const parent = node.getParent();
  const symbol =
    parent !== undefined && Node.isShorthandPropertyAssignment(parent) && parent.getNameNode() === node ? parent.getValueSymbol() : node.getSymbol();
  const declaration = symbol?.getDeclarations()[0];
  if (declaration !== undefined && Node.isImportSpecifier(declaration)) return symbol?.getAliasedSymbol()?.getDeclarations()[0];
  return declaration;
};

/** Whether a node is written in this repository, not in an installed package or a declaration file. */
const isOwn = (node: TsNode): boolean => {
  const file = node.getSourceFile();
  return !file.isInNodeModules() && !file.isDeclarationFile();
};

export type OwnFunction = FunctionDeclaration | ArrowFunction | FunctionExpression | MethodDeclaration;

/** The function of the repository's own a callee names: a function, a `const` arrow or function, or a method of the class `this` is. */
export const ownFunctionOf = (callee: TsNode): { fn: OwnFunction; name: string } | undefined => {
  const peeledCallee = peeled(callee);
  if (Node.isPropertyAccessExpression(peeledCallee) && Node.isThisExpression(peeled(peeledCallee.getExpression()))) {
    const owner = peeledCallee.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    const method = owner === undefined ? undefined : methodNamedOn(owner, peeledCallee.getName());
    return method !== undefined && Node.isMethodDeclaration(method) && method.getBody() !== undefined && isOwn(method)
      ? { fn: method, name: peeledCallee.getName() }
      : undefined;
  }
  if (!Node.isIdentifier(peeledCallee)) return undefined;
  const declaration = declarationOf(peeledCallee);
  if (declaration === undefined || !isOwn(declaration)) return undefined;
  const name = peeledCallee.getText();
  if (Node.isFunctionDeclaration(declaration)) return declaration.getBody() === undefined ? undefined : { fn: declaration, name };
  if (!Node.isVariableDeclaration(declaration)) return undefined;
  if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
  const initializer = declaration.getInitializer();
  const fn = initializer === undefined ? undefined : peeled(initializer);
  return fn !== undefined && (Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) ? { fn, name } : undefined;
};

/** The one value a function answers with: its expression body, or the one `return` of its own it writes. */
export const answerOf = (fn: OwnFunction): TsNode | undefined => {
  const body = fn.getBody();
  if (body === undefined) return undefined;
  if (!Node.isBlock(body)) return body;
  const returns = body
    .getDescendantsOfKind(SyntaxKind.ReturnStatement)
    .filter((statement) => statement.getFirstAncestor((ancestor) => Node.isFunctionLikeDeclaration(ancestor) || Node.isArrowFunction(ancestor) || Node.isFunctionExpression(ancestor)) === fn);
  const [only, ...rest] = returns;
  return only === undefined || rest.length > 0 ? undefined : only.getExpression();
};

/** What a record written out holds under one key, as a value: nothing past a spread or a computed key. */
const memberOf = (record: TsNode, key: string, bound: Bindings): TsNode | undefined => {
  let current = peeled(record);
  for (let step = 0; step < MOST_LINKS && Node.isIdentifier(current); step += 1) {
    const declaration = declarationOf(current);
    const handed = declaration === undefined ? undefined : bound.get(declaration);
    if (handed === undefined) break;
    current = peeled(handed);
  }
  if (!Node.isObjectLiteralExpression(current)) return undefined;
  const properties = current.getProperties();
  for (let index = properties.length - 1; index >= 0; index -= 1) {
    const property = properties[index];
    if (property === undefined || Node.isSpreadAssignment(property)) return undefined;
    if (Node.isPropertyAssignment(property) || Node.isShorthandPropertyAssignment(property)) {
      const name = property.getNameNode();
      if (Node.isComputedPropertyName(name)) return undefined;
      const text = Node.isStringLiteral(name) ? name.getLiteralValue() : name.getText();
      if (text !== key) continue;
      return Node.isPropertyAssignment(property) ? property.getInitializer() : property.getNameNode();
    }
  }
  return undefined;
};

/**
 * A function's parameters, each bound to what a call hands it, or to its
 * default; each name a destructured parameter takes out, to the key of the
 * record the call writes.
 */
export const handedTo = (fn: OwnFunction, written: readonly TsNode[], bound: Bindings): Bindings => {
  const handed = new Map(bound);
  fn.getParameters().forEach((parameter, index) => {
    const argument = written[index] ?? parameter.getInitializer();
    if (argument === undefined) return;
    const name = parameter.getNameNode();
    if (Node.isObjectBindingPattern(name)) {
      for (const element of name.getElements()) {
        if (element.getDotDotDotToken() !== undefined) continue;
        const key = element.getPropertyNameNode()?.getText() ?? element.getName();
        const member = memberOf(argument, key, bound) ?? element.getInitializer();
        if (member !== undefined) handed.set(element, member);
      }
      return;
    }
    handed.set(parameter, argument);
  });
  return handed;
};

/** The parts a name is written as: a template's text and holes, the operands of a `+` of text. */
const partsOf = (node: TsNode, bound: Bindings): { head: string; parts: ComputedPart[] } | undefined => {
  if (Node.isTemplateExpression(node)) {
    return {
      head: node.getHead().getLiteralText(),
      parts: node.getTemplateSpans().map((span) => ({ value: span.getExpression(), bound, tail: span.getLiteral().getLiteralText() })),
    };
  }
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind() === SyntaxKind.PlusToken) {
    const sides = [node.getLeft(), node.getRight()].map((side) => peeled(side));
    // Only text joined to text: `a + b` of two values may be a sum.
    if (!sides.some((side) => Node.isStringLiteral(side) || Node.isNoSubstitutionTemplateLiteral(side) || Node.isTemplateExpression(side) || Node.isBinaryExpression(side))) return undefined;
    let head = '';
    const parts: ComputedPart[] = [];
    for (const side of sides) {
      const text = Node.isStringLiteral(side) || Node.isNoSubstitutionTemplateLiteral(side) ? side.getLiteralValue() : undefined;
      const inner = text === undefined ? partsOf(side, bound) : undefined;
      const pieces = text !== undefined ? { head: text, parts: [] } : (inner ?? { head: '', parts: [{ value: side, bound, tail: '' }] });
      const last = parts.at(-1);
      if (last === undefined) head += pieces.head;
      else parts[parts.length - 1] = { ...last, tail: last.tail + pieces.head };
      parts.push(...pieces.parts);
    }
    return parts.length === 0 ? undefined : { head, parts };
  }
  return undefined;
};

/**
 * The name an expression is built as, followed through the `const`s it is
 * kept in, the parameters bound on the way and the helpers of the repository
 * it is answered by; `undefined` where it is not built of parts at all.
 */
export const computedNameOf = (expression: TsNode, bound: Bindings = new Map(), through: readonly string[] = [], depth = 0): ComputedName | undefined => {
  if (depth > MOST_LINKS) return undefined;
  const node = peeled(expression);
  const parts = partsOf(node, bound);
  if (parts !== undefined) return { ...parts, through };
  if (Node.isIdentifier(node)) {
    const declaration = declarationOf(node);
    if (declaration === undefined) return undefined;
    const handed = bound.get(declaration);
    if (handed !== undefined) return computedNameOf(handed, bound, through, depth + 1);
    if (Node.isVariableDeclaration(declaration) && declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const && isOwn(declaration)) {
      const initializer = declaration.getInitializer();
      return initializer === undefined ? undefined : computedNameOf(initializer, bound, through, depth + 1);
    }
    return undefined;
  }
  if (Node.isCallExpression(node)) {
    const own = ownFunctionOf(node.getExpression());
    if (own === undefined) return undefined;
    const answer = answerOf(own.fn);
    if (answer === undefined) return undefined;
    return computedNameOf(answer, handedTo(own.fn, node.getArguments(), bound), [...through, own.name], depth + 1);
  }
  return undefined;
};

/** Each value of a computed name, as the walk out from the publish reads it (P267). */
export const heldParts = (name: ComputedName, site: TsNode): Held[] =>
  name.parts.map((part): Held => {
    const held = heldValues(part.value, [], site, part.bound);
    // A parameter of a helper the call handed nothing waits on no caller of
    // the publish: the helper's callers are other calls than this one.
    if (held.kind === 'parameter' && site.getFirstAncestor((node) => node === held.parameter.getParent()) === undefined) {
      return { kind: 'unread', expression: part.value, why: `${quoteOf(part.value)} is handed nothing by the call.` };
    }
    return held;
  });

/** The pieces one value of a name may be: what it reads as where it is written, or one part nobody read. */
const piecesOf = (held: Held | undefined, config: Pick<FlowatlasConfig, 'sharedPackages'>, depth: number): string[] => {
  if (held === undefined || held.kind !== 'written') return [UNREAD_PART];
  const choices = held.choices ?? [held.expression];
  if (choices.length === 0) return [UNREAD_PART];
  const pieces = choices.flatMap((choice): string[] => {
    // A value that is itself a name built of parts (a helper's answer).
    const inner = depth < 2 ? computedNameOf(choice) : undefined;
    if (inner !== undefined) {
      const read = composedName(inner, heldParts(inner, choice), config, depth + 1);
      return isResolved(read) ? [...read.names] : [UNREAD_PART];
    }
    const read = resolveChannelName(choice, config);
    return isResolved(read) && read.chosen === undefined ? [...read.names] : [UNREAD_PART];
  });
  return [...new Set(pieces)];
};

/**
 * A computed name read from what each of its values is (P267's `Held`): every
 * name its values may make, up to as many as one address may stand for, every
 * value not read a `${…}`; none read anywhere is no channel, as a template of
 * holes alone is not (R183).
 */
export const composedName = (
  name: ComputedName,
  values: readonly (Held | undefined)[],
  config: Pick<FlowatlasConfig, 'sharedPackages'>,
  depth = 0,
): ChannelResolution => {
  let names: string[] = [name.head];
  let pattern = name.head;
  for (const [index, part] of name.parts.entries()) {
    const pieces = piecesOf(values[index], config, depth);
    const [only] = pieces;
    pattern += (pieces.length === 1 && only !== undefined ? only : UNREAD_PART) + part.tail;
    const next = names.length * pieces.length > MOST_CHOICES ? [UNREAD_PART] : pieces;
    names = names.flatMap((prefix) => next.map((piece) => prefix + piece + part.tail));
  }
  names = [...new Set(names)];
  const text = name.through.length === 0 ? pattern : `${name.through.at(-1) ?? ''}(…)`;
  if (names.every((each) => nameReadNowhere(each))) return { unresolved: 'channel-dynamic', text, why: NO_PART_READ };
  const [first] = names;
  return {
    name: names.length === 1 && first !== undefined ? first : pattern,
    names,
    via: names.some((each) => each.includes(UNREAD_PART)) ? 'template' : 'literal',
  };
};

/** How much of a name is not read: the parts nobody read, none read at all the most. */
export const unreadIn = (resolution: ChannelResolution): number =>
  isResolved(resolution) ? Math.max(0, ...resolution.names.map((each) => each.split(UNREAD_PART).length - 1)) : Number.POSITIVE_INFINITY;
