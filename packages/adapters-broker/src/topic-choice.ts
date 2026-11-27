import { evaluateExpression, methodNamedOn, type ClassMethod } from '@flowatlas/core';
import type { ArrowFunction, ClassDeclaration, FunctionDeclaration, FunctionExpression, MethodDeclaration, Node as TsNode, Statement } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';

/** A function a consumer's messages are handed to. */
export type TopicHandlerFunction = ArrowFunction | FunctionExpression | MethodDeclaration | FunctionDeclaration;

/** One branch of a choice on the topic: the topics it takes and the method it runs. */
export interface TopicBranch {
  readonly topics: readonly string[];
  readonly handler: ClassMethod;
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

/** The property of what the handler is handed that names the topic. */
const TOPIC = 'topic';

const EQUAL: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.EqualsEqualsToken]);

const peel = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
  return at;
};

const said = (node: TsNode): string => node.getText().replace(/\s+/g, ' ').slice(0, 60);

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

/**
 * Reads the choice a handler makes on the topic, where it makes one: the
 * topic is a property of what it is handed - destructured in the parameter
 * (`({ topic, message })`) or in its body, or read off the parameter
 * (`payload.topic`). `undefined` where it chooses nothing on the topic.
 */
export const readTopicChoice = (fn: TopicHandlerFunction, owner: ClassDeclaration): TopicChoice | undefined => {
  const body = fn.getBody();
  if (body === undefined || !Node.isBlock(body)) return undefined;
  const [parameter] = fn.getParameters();
  if (parameter === undefined) return undefined;

  // Where the topic is bound to a name of its own, and the name the whole of what is handed is bound to.
  const topicNames = new Set<TsNode>();
  const wholeNames = new Set<TsNode>();
  const bindTopic = (pattern: TsNode): void => {
    if (!Node.isObjectBindingPattern(pattern)) return;
    for (const element of pattern.getElements()) {
      const key = element.getPropertyNameNode()?.getText() ?? element.getName();
      if (key === TOPIC && Node.isIdentifier(element.getNameNode())) topicNames.add(element);
    }
  };
  const nameNode = parameter.getNameNode();
  if (Node.isIdentifier(nameNode)) wholeNames.add(parameter);
  else bindTopic(nameNode);

  const declarationOf = (node: TsNode): TsNode | undefined => (Node.isIdentifier(node) ? node.getSymbol()?.getDeclarations()[0] : undefined);
  const isWhole = (node: TsNode): boolean => {
    const declaration = declarationOf(peel(node));
    return declaration !== undefined && wholeNames.has(declaration);
  };
  // `const { topic } = payload` and `const topic = payload.topic` in the body.
  for (const declaration of body.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    if (nestedIn(declaration, fn)) continue;
    const value = declaration.getInitializer();
    if (value === undefined) continue;
    const name = declaration.getNameNode();
    if (Node.isObjectBindingPattern(name) && isWhole(value)) bindTopic(name);
    const read = peel(value);
    if (Node.isIdentifier(name) && Node.isPropertyAccessExpression(read) && read.getName() === TOPIC && isWhole(read.getExpression())) topicNames.add(declaration);
  }
  const isTopic = (expression: TsNode): boolean => {
    const node = peel(expression);
    if (Node.isPropertyAccessExpression(node)) return node.getName() === TOPIC && isWhole(node.getExpression());
    const declaration = declarationOf(node);
    return declaration !== undefined && topicNames.has(declaration);
  };
  if (topicNames.size === 0 && wholeNames.size === 0) return undefined;

  const branches: TopicBranch[] = [];
  const unread: { line: number; text: string; why: string }[] = [];

  /** The method of the class a branch runs: the first `this.<method>(…)` it calls. */
  const handlerOf = (statements: readonly TsNode[]): ClassMethod | undefined => {
    for (const statement of statements) {
      const calls = [statement, ...statement.getDescendants()].filter((node) => Node.isCallExpression(node) && !nestedIn(node, fn));
      for (const call of calls) {
        if (!Node.isCallExpression(call)) continue;
        const callee = call.getExpression();
        if (!Node.isPropertyAccessExpression(callee) || !Node.isThisExpression(callee.getExpression())) continue;
        const method = methodNamedOn(owner, callee.getName());
        if (method !== undefined) return method;
      }
    }
    return undefined;
  };
  const branch = (topics: readonly string[], statements: readonly TsNode[], at: TsNode): void => {
    if (topics.length === 0) return;
    const handler = handlerOf(statements);
    if (handler === undefined) {
      unread.push({ line: at.getStartLineNumber(), text: topics.join(', '), why: 'the branch calls no method of the class' });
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
