/**
 * Whether a value is `{}` as it is written in the code, and stays so (R243).
 *
 * To the checker the literal `{}`, a value declared as an empty type and one
 * nobody typed are the same type. Only of the first is it known that it has no
 * fields, so the code is asked, and it answers for the plainest ways alone: the
 * literal in the place that is read, or a constant or function of its own that
 * nothing else in the code so much as names. A call is no more harmless than an
 * assignment, whatever it is called, so with one beside the place that is read
 * nothing is known.
 */
import type { Node as TsNode, ObjectLiteralExpression, Type, VariableDeclaration } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { answersOf } from './open-shape.js';

const MAX_STEPS = 8;

type Literals = ReadonlySet<ObjectLiteralExpression>;

/** Past what is written around a value and leaves it as it is. */
const bare = (node: TsNode): TsNode => {
  let at = node;
  while (
    Node.isParenthesizedExpression(at) ||
    Node.isSatisfiesExpression(at) ||
    Node.isNonNullExpression(at) ||
    Node.isAwaitExpression(at) ||
    (Node.isAsExpression(at) && at.getTypeNode()?.getText() === 'const')
  ) {
    at = at.getExpression();
  }
  return at;
};

/** Whether an identifier is what a function returns, as it is: not in a field of it and not in a call. */
const isReturned = (identifier: TsNode, fn: TsNode | undefined): boolean => {
  if (fn === undefined) return false;
  return answersOf(fn).some((answer) => bare(answer) === identifier);
};

const functionAround = (node: TsNode): TsNode | undefined => node.getFirstAncestor((up) => Node.isFunctionLikeDeclaration(up) || Node.isFunctionExpression(up));

/** The other places in the code that name a constant, but for its declaration and the one that is read. */
const othersOf = (declaration: VariableDeclaration, read: TsNode): TsNode[] => {
  const name = declaration.getNameNode();
  const symbol = name.getSymbol();
  const scope = declaration.getVariableStatement()?.getParent() ?? declaration.getSourceFile();
  return scope.getDescendantsOfKind(SyntaxKind.Identifier).filter((each) => {
    if (each === name || each === read || each.getText() !== name.getText()) return false;
    const up = each.getParent();
    if (Node.isShorthandPropertyAssignment(up)) return up.getValueSymbol() === symbol;
    // `export { body }` names it by a symbol of its own.
    return each.getSymbol() === symbol || Node.isExportSpecifier(up);
  });
};

/** What a constant is where it is read, if that is the one thing the code does with it; each `return` of one function is one. */
const constantAt = (read: TsNode, declarations: readonly TsNode[] | undefined, steps: number, within: TsNode | undefined): Literals | undefined => {
  const [declaration, ...more] = declarations ?? [];
  if (more.length > 0 || !Node.isVariableDeclaration(declaration) || declaration.getTypeNode() !== undefined || !Node.isIdentifier(declaration.getNameNode())) return undefined;
  const statement = declaration.getVariableStatement();
  if (statement === undefined || statement.isExported() || statement.getDeclarationKind() !== 'const') return undefined;
  const owner = functionAround(declaration);
  // What a function gives of a constant that is not its own, the next one it is given to may have filled.
  if (within !== undefined && owner !== within) return undefined;
  const others = othersOf(declaration, read);
  if (others.length > 0 && !(isReturned(read, owner) && others.every((each) => isReturned(each, owner)))) return undefined;
  return literalsAt(declaration.getInitializer(), steps, within);
};

/** The one function a call by name is of, or undefined for a method, a parameter or one that is not to be seen. */
const calledFunction = (called: TsNode): TsNode | undefined => {
  if (!Node.isIdentifier(called)) return undefined;
  const [declaration, ...more] = called.getSymbol()?.getDeclarations() ?? [];
  if (more.length > 0) return undefined;
  if (Node.isFunctionDeclaration(declaration)) return declaration;
  if (!Node.isVariableDeclaration(declaration) || declaration.getVariableStatement()?.getDeclarationKind() !== 'const') return undefined;
  const made = declaration.getInitializer();
  return Node.isArrowFunction(made) || Node.isFunctionExpression(made) ? made : undefined;
};

const allOf = (nodes: readonly TsNode[], steps: number, within: TsNode | undefined): Literals | undefined => {
  const found = new Set<ObjectLiteralExpression>();
  for (const node of nodes) {
    const literals = literalsAt(node, steps, within);
    if (literals === undefined) return undefined;
    for (const literal of literals) found.add(literal);
  }
  return found.size === 0 ? undefined : found;
};

/** What a function gives back, each object made anew in every call. */
const givenBy = (fn: TsNode, steps: number): Literals | undefined => {
  if (!Node.isFunctionLikeDeclaration(fn) && !Node.isFunctionExpression(fn)) return undefined;
  if ((Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn) || Node.isMethodDeclaration(fn)) && fn.isGenerator()) return undefined;
  return allOf(answersOf(fn), steps, fn);
};

/**
 * The object literals the value at a place is, as nothing but they: undefined
 * wherever it may be another, or something may have been put into one.
 */
const literalsAt = (node: TsNode | undefined, steps: number, within?: TsNode): Literals | undefined => {
  if (node === undefined || steps === 0) return undefined;
  const at = bare(node);
  if (Node.isObjectLiteralExpression(at)) return new Set([at]);
  if (Node.isArrayLiteralExpression(at)) return allOf(at.getElements(), steps - 1, within);
  if (Node.isIdentifier(at)) return constantAt(at, at.getSymbol()?.getDeclarations(), steps - 1, within);
  if (Node.isCallExpression(at)) {
    const fn = calledFunction(at.getExpression());
    return fn === undefined ? undefined : givenBy(fn, steps - 1);
  }
  return givenBy(at, steps - 1);
};

/** The same for a field of an object that is itself known. One a spread after it may replace is written `unknown` by the reader. */
const literalsInField = (property: TsNode, holder: Literals | undefined): Literals | undefined => {
  if (!Node.isPropertyAssignment(property) && !Node.isShorthandPropertyAssignment(property)) return undefined;
  const object = property.getParent();
  if (!Node.isObjectLiteralExpression(object) || holder?.has(object) !== true) return undefined;
  return Node.isPropertyAssignment(property)
    ? literalsAt(property.getInitializer(), MAX_STEPS, undefined)
    : constantAt(property.getNameNode(), property.getValueSymbol()?.getDeclarations(), MAX_STEPS, undefined);
};

/** The literal a type is of; in JavaScript a constant and the object it is made with are one symbol, declared where the constant is. */
const literalOf = (declaration: TsNode): ObjectLiteralExpression | undefined => {
  const made = Node.isVariableDeclaration(declaration) ? declaration.getInitializer() : declaration;
  const at = made === undefined ? undefined : bare(made);
  return Node.isObjectLiteralExpression(at) ? at : undefined;
};

const isInObject =(site: TsNode): boolean => Node.isPropertyAssignment(site) || Node.isShorthandPropertyAssignment(site);

/** A value as it is written in the code, asked for only where its type has nothing to say. */
export class WrittenValue {
  readonly #type: Type;
  readonly #site: TsNode;
  readonly #holder: WrittenValue | undefined;
  #found: { literals: Literals | undefined } | undefined;

  /** `holder` is the object that is being read, where this is a field of one. */
  constructor(type: Type, site: TsNode, holder?: WrittenValue) {
    this.#type = type;
    this.#site = site;
    this.#holder = holder;
  }

  /** Whether it is an object written with no fields. */
  isEmpty(): boolean {
    const literals = this.#literals();
    return literals !== undefined && [...literals].every((literal) => literal.getProperties().length === 0);
  }

  #literals(): Literals | undefined {
    this.#found ??= { literals: this.#read() };
    return this.#found.literals;
  }

  /** What the code says it is, where the checker says it of the same objects. */
  #read(): Literals | undefined {
    const made = (this.#type.getSymbol()?.getDeclarations() ?? []).map(literalOf);
    if (made.length === 0 || made.includes(undefined)) return undefined;
    const holder = this.#holder === undefined ? undefined : this.#holder.#literals();
    const literals = isInObject(this.#site) ? literalsInField(this.#site, holder) : literalsAt(this.#site, MAX_STEPS);
    return literals !== undefined && made.every((each) => each !== undefined && literals.has(each)) ? literals : undefined;
  }
}

/** Whether what a type is of, where it is read, is an object written with no fields. */
export const isWrittenEmpty = (type: Type, site: TsNode): boolean => new WrittenValue(type, site).isEmpty();
