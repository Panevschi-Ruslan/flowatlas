/**
 * Whether what is written for a value is something, where the compiler does not
 * say (R243).
 *
 * Without `strictNullChecks` a `string | undefined` is `string` to it, so
 * `if (!reason) reason = other` says nothing of whether `other` is there. What is
 * written still does: a text is something, `other?: string` may be nothing, and
 * of a name nothing was declared for nothing is known.
 */
import { Node, SyntaxKind, type BindingElement, type Node as TsNode, type TypeNode } from 'ts-morph';
import { answersOf } from './types/open-shape.js';

const MOST_STEPS = 6;

/** Whether the compiler tells a type that may be nothing from one that may not. */
export const saysWhatMayBeMissing = (node: TsNode): boolean => {
  const { strict, strictNullChecks } = node.getProject().getCompilerOptions();
  return strictNullChecks ?? strict ?? false;
};

/** All of them have to be something: one that may be nothing settles it, and one nothing is known of leaves it open. */
const everyOf = (parts: readonly (boolean | undefined)[]): boolean | undefined =>
  parts.includes(false) ? false : parts.length === 0 || parts.includes(undefined) ? undefined : true;

/** Whether a declared type is always something: `string` is, `string | null` and `Promise<Order | undefined>` are not. */
const isAlwaysThere = (written: TypeNode, steps: number): boolean | undefined => {
  if (steps === 0) return undefined;
  if (Node.isUnionTypeNode(written)) return everyOf(written.getTypeNodes().map((each) => isAlwaysThere(each, steps - 1)));
  if (Node.isParenthesizedTypeNode(written)) return isAlwaysThere(written.getTypeNode(), steps - 1);
  if (Node.isLiteralTypeNode(written)) return written.getLiteral().getKind() !== SyntaxKind.NullKeyword;
  const kind = written.getKind();
  if (kind === SyntaxKind.UndefinedKeyword || kind === SyntaxKind.VoidKeyword) return false;
  if (kind === SyntaxKind.AnyKeyword || kind === SyntaxKind.UnknownKeyword) return undefined;
  if (!Node.isTypeReference(written)) return true;
  const [first] = written.getTypeArguments();
  if (written.getTypeName().getText() === 'Promise') return first === undefined ? undefined : isAlwaysThere(first, steps - 1);
  const declared = written.getTypeName().getSymbol()?.getDeclarations()[0];
  if (Node.isTypeParameterDeclaration(declared)) return undefined;
  const alias = Node.isTypeAliasDeclaration(declared) ? declared.getTypeNode() : undefined;
  return alias === undefined ? true : isAlwaysThere(alias, steps - 1);
};

/** Whether what a function with no declared answer gives back is something, each time it is called. */
const isAnswerThere = (fn: TsNode, steps: number): boolean | undefined => {
  const body = Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn) || Node.isMethodDeclaration(fn) || Node.isArrowFunction(fn) ? fn.getBody() : undefined;
  if (Node.isBlock(body)) {
    const last = body.getStatements().at(-1);
    if (!Node.isReturnStatement(last) && !Node.isThrowStatement(last)) return undefined;
  }
  return everyOf(answersOf(fn).map((answer) => isGiven(answer, steps - 1)));
};

/** Whether a name can be given another value later, which that of `const { reason } = body` and of a parameter is not taken to be. */
const isWrittenOver = (taken: BindingElement): boolean => {
  const holder = taken.getFirstAncestor((each) => Node.isParameterDeclaration(each) || Node.isVariableDeclarationList(each));
  return !Node.isParameterDeclaration(holder) && !(Node.isVariableDeclarationList(holder) && holder.getDeclarationKind() === 'const');
};

/** Whether what `const { reason } = body` takes out is something, by the field it is taken out of. */
const isTakenThere = (taken: BindingElement, steps: number): boolean | undefined => {
  const holder = taken.getParent();
  if (!Node.isObjectBindingPattern(holder) || taken.getDotDotDotToken() !== undefined || isWrittenOver(taken)) return undefined;
  const name = taken.getPropertyNameNode() ?? taken.getNameNode();
  if (!Node.isIdentifier(name)) return undefined;
  const declarations = holder.getType().getProperty(name.getText())?.getDeclarations() ?? [];
  if (declarations.length === 0) return undefined;
  const value = taken.getInitializer();
  if (value === undefined) return everyOf(declarations.map((each) => isDeclaredThere(each, steps - 1)));
  // The value beside it is for a field that is missing, and not for one that is `null`.
  const written = declarations.map((each) => (Node.isPropertySignature(each) || Node.isPropertyDeclaration(each) ? each.getTypeNode() : undefined));
  return everyOf([isGiven(value, steps - 1), ...written.map((each) => (each === undefined ? undefined : isAlwaysThere(each, steps - 1)))]);
};

const isDeclaredThere = (declaration: TsNode, steps: number): boolean | undefined => {
  if (Node.isBindingElement(declaration)) return isTakenThere(declaration, steps);
  if (Node.isEnumMember(declaration) || Node.isFunctionDeclaration(declaration) || Node.isClassDeclaration(declaration) || Node.isMethodDeclaration(declaration)) return true;
  if (Node.isPropertyAssignment(declaration)) return isGiven(declaration.getInitializerOrThrow(), steps - 1);
  if (Node.isParameterDeclaration(declaration) && declaration.hasInitializer()) return true;
  if (!Node.isParameterDeclaration(declaration) && !Node.isPropertySignature(declaration) && !Node.isPropertyDeclaration(declaration) && !Node.isVariableDeclaration(declaration)) return undefined;
  if (!Node.isVariableDeclaration(declaration) && declaration.hasQuestionToken()) return false;
  const written = declaration.getTypeNode();
  if (written !== undefined) return isAlwaysThere(written, steps - 1);
  const isConst = Node.isVariableDeclaration(declaration) && declaration.getVariableStatement()?.getDeclarationKind() === 'const';
  const value = isConst ? declaration.getInitializer() : undefined;
  return value === undefined ? undefined : isGiven(value, steps - 1);
};

/** Whether a `?.` on the way to what is read may end it there, as in `order.buyer?.name.trim()`. A pair of brackets ends the way. */
const mayEndOnTheWay = (node: TsNode): boolean => {
  if (Node.isNonNullExpression(node)) return mayEndOnTheWay(node.getExpression());
  if (!Node.isPropertyAccessExpression(node) && !Node.isElementAccessExpression(node) && !Node.isCallExpression(node)) return false;
  return node.hasQuestionDotToken() || mayEndOnTheWay(node.getExpression());
};

const COMES_TO_ONE_SIDE: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken]);

/** `true` where a value is something whenever it is written, `false` where it is declared as one that may be nothing, undefined where neither was read. */
export const isGiven = (node: TsNode, steps = MOST_STEPS): boolean | undefined => {
  if (steps <= 0) return undefined;
  if (Node.isParenthesizedExpression(node) || Node.isAwaitExpression(node) || Node.isAsExpression(node) || Node.isSatisfiesExpression(node) || Node.isNonNullExpression(node)) return isGiven(node.getExpression(), steps);
  if (node.getKind() === SyntaxKind.NullKeyword || Node.isVoidExpression(node) || (Node.isIdentifier(node) && node.getText() === 'undefined')) return false;
  if (Node.isConditionalExpression(node)) return everyOf([node.getWhenTrue(), node.getWhenFalse()].map((each) => isGiven(each, steps - 1)));
  if (Node.isBinaryExpression(node)) {
    const operator = node.getOperatorToken().getKind();
    if (COMES_TO_ONE_SIDE.has(operator)) return isGiven(node.getRight(), steps - 1);
    return operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.CommaToken ? undefined : true;
  }
  if (mayEndOnTheWay(node)) return false;
  if (Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)) {
    const declarations = node.getSymbol()?.getDeclarations() ?? [];
    return everyOf(declarations.map((each) => isDeclaredThere(each, steps)));
  }
  if (Node.isCallExpression(node)) {
    const called = node.getProject().getTypeChecker().getResolvedSignature(node)?.getDeclaration();
    if (called === undefined) return undefined;
    const written = Node.isReturnTyped(called) ? called.getReturnTypeNode() : undefined;
    return written === undefined ? isAnswerThere(called, steps) : isAlwaysThere(written, steps - 1);
  }
  return Node.isElementAccessExpression(node) || Node.isYieldExpression(node) ? undefined : true;
};
