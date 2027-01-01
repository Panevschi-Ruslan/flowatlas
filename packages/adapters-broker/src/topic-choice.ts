import { evaluateExpression, methodNamedOn } from '@flowatlas/core';
import type { ArrowFunction, ClassDeclaration, FunctionDeclaration, FunctionExpression, MethodDeclaration, Node as TsNode, Statement } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { functionBehind, type HandlerTarget } from './constructed.js';
import { quoteOnOneLine } from './row-site.js';

/** A function a consumer's messages are handed to. */
export type TopicHandlerFunction = ArrowFunction | FunctionExpression | MethodDeclaration | FunctionDeclaration;

/**
 * One branch of a choice on the topic: the topics it takes and what it runs -
 * a method of the class, or a function of the repository's own, written in
 * the same file or imported (R200).
 */
export interface TopicBranch {
  readonly topics: readonly string[];
  readonly handler: HandlerTarget;
  readonly line: number;
}

/**
 * What a handler handed every message of a subscription chooses on the topic
 * it arrived on (P412), as a consumer's handler is read for the type of
 * message it chooses on (P358): each branch a `switch` or an `if` on the topic
 * runs, and each place the choice is not read, with why.
 */
export interface TopicChoice {
  readonly branches: readonly TopicBranch[];
  readonly unread: readonly { readonly line: number; readonly text: string; readonly why: string }[];
}

/** Where the topic sits in what the handler is handed, where the description says nothing: `payload.topic`. */
export const TOPIC_PATH: readonly string[] = ['topic'];

const EQUAL: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.EqualsEqualsToken]);

const peel = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
  return at;
};

const said = (node: TsNode): string => quoteOnOneLine(node);

/** A string the code states: a literal, a `const`, an enum member. */
const stated = (node: TsNode): string | undefined => {
  const value = evaluateExpression(node);
  return value.resolved && typeof value.value === 'string' ? value.value : undefined;
};

/** Whether a node is inside another function than the one read. */
const nestedIn = (node: TsNode, fn: TsNode): boolean => {
  const around = node.getFirstAncestor(
    (each) => Node.isArrowFunction(each) || Node.isFunctionExpression(each) || Node.isFunctionDeclaration(each) || Node.isMethodDeclaration(each),
  );
  return around !== fn;
};

/** Nothing bound: a branch's function is read where the choice is written. */
const NOTHING_BOUND = new Map();

/**
 * Reads the choice a handler makes on the topic, where it makes one: the
 * topic is a property of what it is handed, at `path` - `['topic']` for
 * `({ topic, message })` or `payload.topic`, `['batch', 'topic']` for a
 * batch's `({ batch }) => batch.topic` (R200) - destructured in the parameter
 * or in its body, or read off it. A branch runs a method of `owner`, where the
 * handler is written in a class, or a function of the repository's own (R200).
 * `undefined` where it chooses nothing on the topic.
 */
export const readTopicChoice = (
  fn: TopicHandlerFunction,
  owner: ClassDeclaration | undefined,
  path: readonly string[] = TOPIC_PATH,
): TopicChoice | undefined => {
  const body = fn.getBody();
  if (body === undefined || !Node.isBlock(body)) return undefined;
  const [parameter] = fn.getParameters();
  if (parameter === undefined || path.length === 0) return undefined;

  /** How much of the path each name is bound to: 0 the whole of what is handed, the path's length the topic itself. */
  const depths = new Map<TsNode, number>();
  const bind = (pattern: TsNode, depth: number): void => {
    if (!Node.isObjectBindingPattern(pattern) || depth >= path.length) return;
    for (const element of pattern.getElements()) {
      const name = element.getNameNode();
      const key = element.getPropertyNameNode()?.getText() ?? (Node.isIdentifier(name) ? name.getText() : undefined);
      if (key !== path[depth]) continue;
      if (Node.isIdentifier(name)) depths.set(element, depth + 1);
      else bind(name, depth + 1);
    }
  };
  const nameNode = parameter.getNameNode();
  if (Node.isIdentifier(nameNode)) depths.set(parameter, 0);
  else bind(nameNode, 0);

  const declarationOf = (node: TsNode): TsNode | undefined => (Node.isIdentifier(node) ? node.getSymbol()?.getDeclarations()[0] : undefined);
  /** How much of the path an expression has read, `undefined` where it is off the path. */
  const depthOf = (expression: TsNode): number | undefined => {
    const node = peel(expression);
    if (Node.isPropertyAccessExpression(node)) {
      const read = depthOf(node.getExpression());
      return read !== undefined && read < path.length && node.getName() === path[read] ? read + 1 : undefined;
    }
    const declaration = declarationOf(node);
    return declaration === undefined ? undefined : depths.get(declaration);
  };
  // `const { topic } = payload`, `const topic = payload.topic`, `const { batch } = payload` in the body.
  for (const declaration of body.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (nestedIn(declaration, fn)) continue;
    const value = declaration.getInitializer();
    if (value === undefined) continue;
    const read = depthOf(value);
    if (read === undefined) continue;
    const name = declaration.getNameNode();
    if (Node.isIdentifier(name)) depths.set(declaration, read);
    else bind(name, read);
  }
  const isTopic = (expression: TsNode): boolean => depthOf(expression) === path.length;
  if (depths.size === 0) return undefined;

  const branches: TopicBranch[] = [];
  const unread: { line: number; text: string; why: string }[] = [];

  /**
   * What a branch runs: the first `this.<method>(…)` of the class it calls,
   * and where it calls none, the first function of the repository's own it
   * calls by name (R200) - a library's function is none.
   */
  const handlerOf = (statements: readonly TsNode[]): HandlerTarget | undefined => {
    const calls = statements.flatMap((statement) => [statement, ...statement.getDescendants()].filter((node) => Node.isCallExpression(node) && !nestedIn(node, fn)));
    for (const call of calls) {
      if (!Node.isCallExpression(call) || owner === undefined) continue;
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || !Node.isThisExpression(callee.getExpression())) continue;
      const method = methodNamedOn(owner, callee.getName());
      if (method !== undefined) return { kind: 'method', method };
    }
    for (const call of calls) {
      if (!Node.isCallExpression(call)) continue;
      const callee = peel(call.getExpression());
      if (!Node.isIdentifier(callee)) continue;
      const target = functionBehind(callee, owner, NOTHING_BOUND);
      if (target?.kind === 'function') return target;
    }
    return undefined;
  };
  const branch = (topics: readonly string[], statements: readonly TsNode[], at: TsNode): void => {
    if (topics.length === 0) return;
    const handler = handlerOf(statements);
    if (handler === undefined) {
      unread.push({
        line: at.getStartLineNumber(),
        text: topics.join(', '),
        why: owner === undefined ? "the branch calls no function of the repository's own" : "the branch calls no method of the class and no function of the repository's own",
      });
      return;
    }
    branches.push({ topics, handler, line: at.getStartLineNumber() });
  };

  /** The topics a condition compares the topic with, `undefined` where it compares nothing with it, `null` where it does in a way not read. */
  const compared = (condition: TsNode): string[] | undefined | null => {
    const node = peel(condition);
    if (!Node.isBinaryExpression(node)) return undefined;
    const operator = node.getOperatorToken().getKind();
    if (operator === SyntaxKind.BarBarToken) {
      const left = compared(node.getLeft());
      const right = compared(node.getRight());
      if (left === undefined && right === undefined) return undefined;
      return left === null || right === null || left === undefined || right === undefined ? null : [...left, ...right];
    }
    const [left, right] = [node.getLeft(), node.getRight()];
    const topicSide = isTopic(left) ? right : isTopic(right) ? left : undefined;
    if (topicSide === undefined) return undefined;
    if (!EQUAL.has(operator)) return null;
    const value = stated(topicSide);
    return value === undefined ? null : [value];
  };

  for (const statement of body.getDescendantsOfKind(SyntaxKind.SwitchStatement)) {
    if (nestedIn(statement, fn) || !isTopic(statement.getExpression())) continue;
    let topics: string[] = [];
    for (const clause of statement.getClauses()) {
      if (Node.isDefaultClause(clause)) {
        topics = [];
        continue;
      }
      const value = stated(clause.getExpression());
      if (value === undefined) unread.push({ line: clause.getStartLineNumber(), text: said(clause.getExpression()), why: 'the case is not a topic the code states' });
      else topics.push(value);
      const statements: Statement[] = clause.getStatements();
      if (statements.length === 0) continue;
      branch(topics, statements, clause);
      topics = [];
    }
  }

  for (const statement of body.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    if (nestedIn(statement, fn)) continue;
    // Read once, from the head of its chain of `else if`s.
    const parent = statement.getParent();
    if (Node.isIfStatement(parent) && parent.getElseStatement() === statement) continue;
    let at: TsNode | undefined = statement;
    while (at !== undefined && Node.isIfStatement(at)) {
      const topics = compared(at.getExpression());
      if (topics === undefined) break;
      if (topics === null) {
        unread.push({ line: at.getStartLineNumber(), text: said(at.getExpression()), why: 'the condition compares the topic with something not read' });
      } else {
        const then = at.getThenStatement();
        branch(topics, Node.isBlock(then) ? then.getStatements() : [then], at);
      }
      at = at.getElseStatement();
    }
  }

  return branches.length === 0 && unread.length === 0 ? undefined : { branches, unread };
};
