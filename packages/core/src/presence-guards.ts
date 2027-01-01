import { Node, SyntaxKind, ts, type CaseClause, type DefaultClause, type Node as TsNode, type SwitchStatement } from 'ts-morph';
import { isGiven, saysWhatMayBeMissing } from './given-value.js';

/**
 * Whether code that reads a field checks first that the field is there
 * (P395): the client handling its absence, so a field the server never
 * returns is a value it already copes without, not a screen that breaks.
 *
 * A presence check is a use of the value that tells "there" from "not there":
 * optional chaining past it (`row.changes?.added`), a fallback (`v.distance
 * ?? ''`, `||`), a test (`if (d)`, `d ? … : …`, `!d`, `d && …`, `while (d)`),
 * a comparison with `null` or `undefined` (`m == null`), its `typeof` compared, or the key asked of its holder (`'distance' in v`). The
 * value is the field's own or a part of it holding the field: a read of
 * `changes.added` inside `if (changes)` is checked. A check covers the reads
 * that run only where it found the value (R243): in its branch, right of its
 * `&&`, after an `if` that leaves without it. A read beside or after a check
 * that does not leave is as bare as if there were none. A local that holds the
 * field (`const m = v.distance`) is the field: it is checked where every use of
 * the local is. Writing over the value is no use of it, and where something was
 * written for it, it is there (R243).
 *
 * The value the request answered with itself (`profile?.name`, the state
 * still empty) is not the field: only the parts at a field's path or under it
 * count.
 */

/** Wrappers that leave a value as it was, climbed to the use. */
const isWrapper = (node: TsNode): boolean =>
  Node.isParenthesizedExpression(node) ||
  Node.isAsExpression(node) ||
  Node.isTypeAssertion(node) ||
  Node.isSatisfiesExpression(node) ||
  Node.isAwaitExpression(node) ||
  Node.isNonNullExpression(node);

const FALLBACK_OPERATORS: ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.QuestionQuestionToken,
  SyntaxKind.BarBarToken,
  SyntaxKind.AmpersandAmpersandToken,
  SyntaxKind.QuestionQuestionEqualsToken,
  SyntaxKind.BarBarEqualsToken,
  SyntaxKind.AmpersandAmpersandEqualsToken,
]);

/** The ones that come to their right side, and write nothing. */
const HANDS_RIGHT_ON: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken, SyntaxKind.AmpersandAmpersandToken]);

/** The functions of the language that ask whether a value is there, and answer `false` where it is not. */
const ASKS: ReadonlySet<string> = new Set(['Boolean', 'Array.isArray']);

const EQUALITY_OPERATORS:ReadonlySet<SyntaxKind> = new Set([
  SyntaxKind.EqualsEqualsToken,
  SyntaxKind.ExclamationEqualsToken,
  SyntaxKind.EqualsEqualsEqualsToken,
  SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** The methods of a list that ask their callback for a yes or a no. */
const TESTING_METHODS: ReadonlySet<string> = new Set(['filter', 'find', 'findIndex', 'some', 'every']);

/** `null`, `undefined`, `void 0`. */
const isNothing = (node: TsNode): boolean =>
  node.getKind() === SyntaxKind.NullKeyword ||
  (Node.isIdentifier(node) && node.getText() === 'undefined') ||
  Node.isVoidExpression(node);

/** `switch (true)`, each `case` of which is a condition. */
const isOverTrue = (node: TsNode | undefined): node is SwitchStatement => Node.isSwitchStatement(node) && Node.isTrueLiteral(node.getExpression());

/** The `switch (true)` a clause is one of. */
const conditionsAround = (clause: TsNode): SwitchStatement | undefined => {
  const around = clause.getParent()?.getParent();
  return isOverTrue(around) ? around : undefined;
};

/** Whether an expression is the whole condition of what it stands in: of an `if`, a `? :`, a loop or a `case` of `switch (true)`. */
const isConditionOf = (parent: TsNode, at: TsNode): boolean => {
  if (Node.isIfStatement(parent) || Node.isWhileStatement(parent) || Node.isDoStatement(parent)) return parent.getExpression() === at;
  if (Node.isConditionalExpression(parent) || Node.isForStatement(parent)) return parent.getCondition() === at;
  return Node.isCaseClause(parent) && parent.getExpression() === at && conditionsAround(parent) !== undefined;
};

/** How far a condition is followed through names that hold it. */
const MOST_NAMED = 3;

/** Whether a `const` holds what an expression comes to, and is only asked: `const ok = v.id && v.distance; if (!ok) return`. */
const isAskedByName = (condition: TsNode, depth: number): boolean => {
  const name = depth < MOST_NAMED ? nameHolding(condition) : undefined;
  const declaration = name?.getParent();
  if (name === undefined || !Node.isVariableDeclaration(declaration) || declaration.getVariableStatement()?.getDeclarationKind() !== 'const') return false;
  const uses = usesOf(name);
  return uses.length > 0 && uses.every((use) => checksPresence(use, depth + 1));
};

/** Whether the value at `node` is used to tell whether it is there; `depth` names that hold a condition were followed to it. */
export const checksPresence = (node: TsNode, depth = 0): boolean => {
  let at = node;
  let parent = at.getParent();
  while (parent !== undefined && isWrapper(parent)) {
    at = parent;
    parent = at.getParent();
  }
  if (parent === undefined) return false;
  if ((Node.isPropertyAccessExpression(parent) || Node.isElementAccessExpression(parent) || Node.isCallExpression(parent)) && parent.getExpression() === at) {
    return parent.hasQuestionDotToken();
  }
  if (Node.isCallExpression(parent)) return ASKS.has(parent.getExpression().getText());
  if (Node.isBinaryExpression(parent)) {
    const operator = parent.getOperatorToken().getKind();
    if (FALLBACK_OPERATORS.has(operator)) {
      // `if (v.id && v.distance)`: the right side is asked where the whole of it is, `return v.id && v.distance` hands it on.
      return parent.getLeft() === at || (HANDS_RIGHT_ON.has(operator) && (checksPresence(parent, depth) || isAskedByName(parent, depth)));
    }
    if (EQUALITY_OPERATORS.has(operator)) return isNothing(parent.getLeft() === at ? parent.getRight() : parent.getLeft());
    return false;
  }
  if (Node.isTypeOfExpression(parent)) {
    const compared = parent.getParent();
    if (compared === undefined || !Node.isBinaryExpression(compared) || !EQUALITY_OPERATORS.has(compared.getOperatorToken().getKind())) return false;
    const other = compared.getLeft() === parent ? compared.getRight() : compared.getLeft();
    return Node.isStringLiteral(other) || Node.isNoSubstitutionTemplateLiteral(other);
  }
  // `list.filter((v) => v.distance)`: what the callback comes to is a test.
  if (Node.isArrowFunction(parent) && parent.getBody() === at) {
    const call = parent.getParent();
    const on = Node.isCallExpression(call) && call.getArguments()[0] === parent ? call.getExpression() : undefined;
    return Node.isPropertyAccessExpression(on) && TESTING_METHODS.has(on.getName());
  }
  if (Node.isPrefixUnaryExpression(parent)) return parent.getOperatorToken() === SyntaxKind.ExclamationToken;
  return isConditionOf(parent, at);
};

/** An expression as a dotted path, `?.` and `!` taken off: `row.changes`, `this.order.total`; undefined for anything else. */
export const pathText = (node: TsNode): string | undefined => {
  if (Node.isIdentifier(node)) return node.getText();
  if (Node.isThisExpression(node)) return 'this';
  if (Node.isParenthesizedExpression(node) || Node.isNonNullExpression(node) || Node.isAsExpression(node) || Node.isSatisfiesExpression(node)) {
    return pathText(node.getExpression());
  }
  if (Node.isPropertyAccessExpression(node)) {
    const inner = pathText(node.getExpression());
    return inner === undefined ? undefined : `${inner}.${node.getName()}`;
  }
  if (Node.isElementAccessExpression(node)) {
    const key = node.getArgumentExpression();
    if (key === undefined || !(Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key))) return undefined;
    const inner = pathText(node.getExpression());
    return inner === undefined ? undefined : `${inner}.${key.getLiteralValue()}`;
  }
  return undefined;
};

/** The outermost function around a node, where every check on its paths is written. */
const outermostFunction = (node: TsNode): TsNode | undefined => {
  let found: TsNode | undefined;
  for (let at = node.getParent(); at !== undefined; at = at.getParent()) {
    if (Node.isMethodDeclaration(at) || Node.isFunctionDeclaration(at) || Node.isArrowFunction(at) || Node.isFunctionExpression(at) || Node.isGetAccessorDeclaration(at)) {
      found = at;
    }
    if (Node.isClassDeclaration(at) || Node.isSourceFile(at)) break;
  }
  return found;
};

/** One step in from a value to what it was read off: `row.changes` from `row.changes.added`, an element from its list. */
const innerOf = (node: TsNode): { inner: TsNode; field: boolean } | undefined => {
  if (Node.isParenthesizedExpression(node) || Node.isNonNullExpression(node) || Node.isAsExpression(node) || Node.isSatisfiesExpression(node) || Node.isAwaitExpression(node)) {
    return { inner: node.getExpression(), field: false };
  }
  // A fallback hands the value on, `v.address ?? ''`: the field is its left side.
  if (Node.isBinaryExpression(node) && FALLBACK_OPERATORS.has(node.getOperatorToken().getKind())) return { inner: node.getLeft(), field: false };
  if (Node.isPropertyAccessExpression(node)) return { inner: node.getExpression(), field: true };
  if (Node.isElementAccessExpression(node)) {
    const key = node.getArgumentExpression();
    // An element of a list keeps the path; a key written out is a field.
    const field = key !== undefined && (Node.isStringLiteral(key) || Node.isNoSubstitutionTemplateLiteral(key));
    return { inner: node.getExpression(), field };
  }
  return undefined;
};

/** The expressions from the value of a field at `depth` up to the first field, by which a check on it may be written. */
const chainOf = (value: TsNode, depth: number): TsNode[] => {
  const chain: TsNode[] = [];
  let at = value;
  let left = depth;
  while (left > 0) {
    chain.push(at);
    const step = innerOf(at);
    if (step === undefined) break;
    at = step.inner;
    if (step.field) left -= 1;
  }
  return chain;
};

const textsOf = (chain: readonly TsNode[]): ReadonlySet<string> => new Set(chain.map(pathText).filter((text) => text !== undefined));

/** The value a `const` holds, where a condition is its name alone: `const has = v.distance != null`. */
const heldBy = (name: TsNode): TsNode | undefined => {
  if (!Node.isIdentifier(name)) return undefined;
  const declaration = name.getSymbol()?.getDeclarations()[0];
  return Node.isVariableDeclaration(declaration) && declaration.getVariableStatement()?.getDeclarationKind() === 'const' ? declaration.getInitializer() : undefined;
};

const unwrap = (node: TsNode): TsNode => {
  let at = node;
  while (isWrapper(at)) at = (at as unknown as { getExpression(): TsNode }).getExpression();
  return at;
};

/**
 * Whether an expression is the value, or something read off it by `?.`, which
 * is nothing where the value is. `v.name.includes('@')` is not: without the
 * value the condition itself fails.
 */
const hangsOn = (node: TsNode, paths: ReadonlySet<string>, isAsked = true): boolean => {
  const at = unwrap(node);
  const text = pathText(at);
  if (isAsked && text !== undefined && paths.has(text)) return true;
  if (!Node.isPropertyAccessExpression(at) && !Node.isElementAccessExpression(at) && !Node.isCallExpression(at)) return false;
  return hangsOn(at.getExpression(), paths, at.hasQuestionDotToken());
};

/** What `typeof` is asked of, where that is the value. */
const typeOfValue = (node: TsNode, paths: ReadonlySet<string>): boolean => Node.isTypeOfExpression(node) && hangsOn(node.getExpression(), paths);

const RELATIONS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.LessThanToken, SyntaxKind.LessThanEqualsToken, SyntaxKind.GreaterThanToken, SyntaxKind.GreaterThanEqualsToken]);

const isLiteral = (node: TsNode): boolean =>
  Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node) || Node.isNumericLiteral(node) || Node.isTrueLiteral(node) || Node.isFalseLiteral(node);

/**
 * What a condition comes to where the value is absent: `true`, `false`, or
 * undefined where that depends on more than the value.
 */
const whereAbsent = (condition: TsNode, paths: ReadonlySet<string>, depth = 0): boolean | undefined => {
  const node = unwrap(condition);
  if (hangsOn(node, paths)) return false;
  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.ExclamationToken) {
    const inner = whereAbsent(node.getOperand(), paths, depth);
    return inner === undefined ? undefined : !inner;
  }
  if (Node.isCallExpression(node) && ASKS.has(node.getExpression().getText())) {
    const [asked] = node.getArguments();
    if (asked === undefined) return undefined;
    if (node.getExpression().getText() === 'Boolean') return whereAbsent(asked, paths, depth);
    return hangsOn(asked, paths) ? false : undefined;
  }
  if (Node.isIdentifier(node)) {
    const held = depth < MOST_NAMED ? heldBy(node) : undefined;
    return held === undefined ? undefined : whereAbsent(held, paths, depth + 1);
  }
  if (!Node.isBinaryExpression(node)) return undefined;
  const [left, right, operator] = [node.getLeft(), node.getRight(), node.getOperatorToken().getKind()];
  if (operator === SyntaxKind.AmpersandAmpersandToken || operator === SyntaxKind.BarBarToken) {
    const [first, second] = [whereAbsent(left, paths, depth), whereAbsent(right, paths, depth)];
    const settles = operator === SyntaxKind.BarBarToken;
    if (first === settles || second === settles) return settles;
    return first === undefined || second === undefined ? undefined : !settles;
  }
  if (operator === SyntaxKind.InKeyword) {
    const holder = pathText(right);
    return holder !== undefined && isLiteral(left) && paths.has(`${holder}.${(left as unknown as { getLiteralValue(): unknown }).getLiteralValue()}`) ? false : undefined;
  }
  if (RELATIONS.has(operator)) return hangsOn(left, paths) || hangsOn(right, paths) ? false : undefined;
  if (!EQUALITY_OPERATORS.has(operator)) return undefined;
  const isStrict = operator === SyntaxKind.EqualsEqualsEqualsToken || operator === SyntaxKind.ExclamationEqualsEqualsToken;
  const isEquality = operator === SyntaxKind.EqualsEqualsToken || operator === SyntaxKind.EqualsEqualsEqualsToken;
  for (const [asked, other] of [[left, right], [right, left]] as const) {
    if (typeOfValue(asked, paths)) return isLiteral(other) ? isEquality === (other.getText().slice(1, -1) === 'undefined') : undefined;
    if (!hangsOn(asked, paths)) continue;
    // A field that was left out is `undefined`, and `undefined === null` is false.
    if (isNothing(other)) return isEquality === !(isStrict && other.getKind() === SyntaxKind.NullKeyword);
    if (isLiteral(other)) return !isEquality;
  }
  return undefined;
};

/** What ends the process, which the compiler knows only where the types of Node are installed. */
const ENDS_PROCESS: ReadonlySet<string> = new Set(['process.exit', 'process.abort']);

const PROCESS_MODULES: ReadonlySet<string> = new Set(['process', 'node:process']);

/** Whether a name is the `process` of Node: declared for the whole project or by its module, or nowhere that was read. */
const isOfNode = (name: TsNode): boolean =>
  (name.getSymbol()?.getDeclarations() ?? []).every((each) => {
    if (each.getSourceFile().isDeclarationFile()) return true;
    const from = each.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    if (from !== undefined) return PROCESS_MODULES.has(from.getModuleSpecifierValue());
    return Node.isVariableDeclaration(each) && each.getVariableStatement()?.hasDeclareKeyword() === true;
  });

/** Whether what is called ends the process of Node. */
const endsProcess = (called: TsNode): boolean => {
  if (!ENDS_PROCESS.has(pathText(called) ?? '')) return false;
  const name = called.getFirstDescendantByKind(SyntaxKind.Identifier);
  return name !== undefined && isOfNode(name);
};

/** Whether a statement calls what never comes back: `process.exit(1)`, or a function that answers `never`. */
const neverReturns = (statement: TsNode): boolean => {
  if (!Node.isExpressionStatement(statement) && !Node.isReturnStatement(statement)) return false;
  const called = statement.getExpression();
  const call = called === undefined ? undefined : unwrap(called);
  return Node.isCallExpression(call) && (call.getType().isNever() || endsProcess(call.getExpression()));
};

/** Whether nothing after a statement runs once it was run. */
const alwaysLeaves = (statement: TsNode | undefined): boolean => {
  if (statement === undefined) return false;
  if (Node.isReturnStatement(statement) || Node.isThrowStatement(statement) || Node.isContinueStatement(statement) || Node.isBreakStatement(statement) || neverReturns(statement)) return true;
  if (Node.isBlock(statement)) return statement.getStatements().some((each) => alwaysLeaves(each));
  return Node.isIfStatement(statement) && alwaysLeaves(statement.getThenStatement()) && alwaysLeaves(statement.getElseStatement());
};

const ASSIGNS: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.EqualsToken, SyntaxKind.QuestionQuestionEqualsToken, SyntaxKind.BarBarEqualsToken]);

/**
 * Which values written for a field count as something: those that are, or those
 * too of which it is not known. The second is no check, but may be one.
 */
type Given = 'sure' | 'maybe';

/** Whether what is written for the value is something: not `undefined`, nor the value as it was, nor what its type says may be nothing. */
const isSomething = (written: TsNode, paths: ReadonlySet<string>, given: Given): boolean => {
  const node = unwrap(written);
  if (isNothing(node)) return false;
  if (Node.isBinaryExpression(node) && [SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken].includes(node.getOperatorToken().getKind())) {
    return isSomething(node.getRight(), paths, given);
  }
  if (Node.isConditionalExpression(node)) return [node.getWhenTrue(), node.getWhenFalse()].every((each) => isSomething(each, paths, given));
  const text = pathText(node);
  if (text !== undefined && paths.has(text)) return isCovered(node, paths, given);
  if (saysWhatMayBeMissing(node)) return !node.getType().isNullable();
  return isGiven(node) ?? given === 'maybe';
};

/** Whether a statement gives the value: `v.distance ??= 0`. */
const gives = (statement: TsNode, paths: ReadonlySet<string>, given: Given): boolean => {
  if (!Node.isExpressionStatement(statement)) return false;
  const written = statement.getExpression();
  if (!Node.isBinaryExpression(written) || !ASSIGNS.has(written.getOperatorToken().getKind())) return false;
  const text = pathText(written.getLeft());
  return text !== undefined && paths.has(text) && isSomething(written.getRight(), paths, given);
};

/** What a `case` of `switch (true)` comes to where the value is absent. One that is truthy and not `true` is not taken. */
const caseWhereAbsent = (clause: CaseClause, paths: ReadonlySet<string>): boolean | undefined => {
  const condition = clause.getExpression();
  const absent = whereAbsent(condition, paths);
  const type = condition.getType();
  return absent === true && !type.isBoolean() && !type.isBooleanLiteral() ? undefined : absent;
};

/** The clauses of `switch (true)` that may be taken where the value is absent, and whether it may be none of them. */
const takenWhereAbsent = (over: SwitchStatement, paths: ReadonlySet<string>): { clauses: (CaseClause | DefaultClause)[]; mayBeNone: boolean } => {
  const clauses: (CaseClause | DefaultClause)[] = [];
  for (const clause of over.getClauses()) {
    if (!Node.isCaseClause(clause)) continue;
    const absent = caseWhereAbsent(clause, paths);
    if (absent !== false) clauses.push(clause);
    if (absent === true) return { clauses, mayBeNone: false };
  }
  const other = over.getClauses().find(Node.isDefaultClause);
  return other === undefined ? { clauses, mayBeNone: true } : { clauses: [...clauses, other], mayBeNone: false };
};

/** The statements that run from a clause on, into the next where nothing ends it. */
const runFrom = (clause: CaseClause | DefaultClause, over: SwitchStatement): TsNode[] => {
  const all = over.getClauses();
  return all.slice(all.indexOf(clause)).flatMap((each) => each.getStatements());
};

const FUNCTIONS_AND_LOOPS: readonly SyntaxKind[] = [
  SyntaxKind.ArrowFunction, SyntaxKind.FunctionExpression, SyntaxKind.FunctionDeclaration,
  SyntaxKind.ForStatement, SyntaxKind.ForOfStatement, SyntaxKind.ForInStatement, SyntaxKind.WhileStatement, SyntaxKind.DoStatement, SyntaxKind.SwitchStatement,
];

/** Whether a statement of a clause may end the `switch` it is in, after which the code goes on. */
const mayEndSwitch = (statement: TsNode): boolean =>
  Node.isBreakStatement(statement) ||
  statement.forEachDescendant((each, traversal) => {
    if (Node.isBreakStatement(each)) return true;
    if (FUNCTIONS_AND_LOOPS.includes(each.getKind()) && !each.getDescendantsOfKind(SyntaxKind.BreakStatement).some((inner) => inner.getLabel() !== undefined)) traversal.skip();
    return undefined;
  }) === true;

/** The statement of a clause that settles the value or leaves before the `switch` may end. */
const settlingOf = (clause: CaseClause | DefaultClause, over: SwitchStatement, isSettled: (statement: TsNode) => boolean): TsNode | undefined => {
  for (const statement of runFrom(clause, over)) {
    if (mayEndSwitch(statement)) return undefined;
    if (isSettled(statement)) return statement;
  }
  return undefined;
};

/** Whether the value is there wherever the code goes on after a statement. */
const settledAfter = (statement: TsNode, paths: ReadonlySet<string>, given: Given): boolean => {
  if (alwaysLeaves(statement) || gives(statement, paths, given)) return true;
  if (Node.isBlock(statement)) return statement.getStatements().some((each) => settledAfter(each, paths, given));
  if (isOverTrue(statement)) {
    const { clauses, mayBeNone } = takenWhereAbsent(statement, paths);
    return !mayBeNone && clauses.every((clause) => settlingOf(clause, statement, (each) => settledAfter(each, paths, given)) !== undefined);
  }
  if (!Node.isIfStatement(statement)) return false;
  const absent = whereAbsent(statement.getExpression(), paths);
  const taken = [...(absent === false ? [] : [statement.getThenStatement()]), ...(absent === true ? [] : [statement.getElseStatement()])];
  return taken.every((branch) => branch !== undefined && settledAfter(branch, paths, given));
};

/**
 * Whether a part of a clause of `switch (true)` runs only where the value was
 * found. Its condition is asked where none before it held, and its statements
 * run where it holds, or where the clause before it goes on into it.
 */
const isCoveredInSwitch = (clause: CaseClause | DefaultClause, at: TsNode, over: SwitchStatement, paths: ReadonlySet<string>, given: Given): boolean => {
  const all = over.getClauses();
  const { clauses } = takenWhereAbsent(over, paths);
  if (Node.isCaseClause(clause) && at === clause.getExpression()) {
    return all.slice(0, all.indexOf(clause)).some((each) => Node.isCaseClause(each) && caseWhereAbsent(each, paths) === true);
  }
  for (let index = all.indexOf(clause); index >= 0; index -= 1) {
    const each = all[index]!;
    if (each !== clause && each.getStatements().some((statement) => settledAfter(statement, paths, given))) return true;
    if (clauses.includes(each)) return false;
  }
  return true;
};

/** `list.filter((v) => v.distance).map((v) => v.distance.at)`: the paths of a later callback, as the filter before it has them, with its condition. */
const filteredBefore = (callback: TsNode, paths: ReadonlySet<string>): boolean => {
  if (!Node.isArrowFunction(callback) && !Node.isFunctionExpression(callback)) return false;
  const call = callback.getParent();
  const [given] = callback.getParameters();
  if (given === undefined || !Node.isCallExpression(call) || call.getArguments()[0] !== callback) return false;
  const on = call.getExpression();
  const before = Node.isPropertyAccessExpression(on) ? unwrap(on.getExpression()) : undefined;
  if (!Node.isCallExpression(before)) return false;
  const filter = before.getExpression();
  const [test] = before.getArguments();
  if (!Node.isPropertyAccessExpression(filter) || filter.getName() !== 'filter' || !Node.isArrowFunction(test)) return false;
  const name = test.getParameters()[0]?.getName();
  const own = given.getName();
  const there = new Set([...paths].filter((path) => path.startsWith(`${own}.`)).map((path) => `${name}${path.slice(own.length)}`));
  return name !== undefined && there.size > 0 && whereAbsent(test.getBody(), there) === false;
};

/** Whether the code at `value` runs only where one of these paths was found to be there. */
const isCovered = (value: TsNode, paths: ReadonlySet<string>, given: Given = 'sure'): boolean => {
  if (paths.size === 0) return false;
  const scope = outermostFunction(value);
  let at = value;
  for (let parent = at.getParent(); parent !== undefined && at !== scope; at = parent, parent = at.getParent()) {
    if (Node.isIfStatement(parent)) {
      const absent = whereAbsent(parent.getExpression(), paths);
      if ((at === parent.getThenStatement() && absent === false) || (at === parent.getElseStatement() && absent === true)) return true;
    } else if (Node.isConditionalExpression(parent)) {
      const absent = whereAbsent(parent.getCondition(), paths);
      if ((at === parent.getWhenTrue() && absent === false) || (at === parent.getWhenFalse() && absent === true)) return true;
    } else if (Node.isBinaryExpression(parent) && at === parent.getRight()) {
      const operator = parent.getOperatorToken().getKind();
      if (operator === SyntaxKind.AmpersandAmpersandToken && whereAbsent(parent.getLeft(), paths) === false) return true;
      if (operator === SyntaxKind.BarBarToken && whereAbsent(parent.getLeft(), paths) === true) return true;
    } else if (Node.isWhileStatement(parent)) {
      if (at === parent.getStatement() && whereAbsent(parent.getExpression(), paths) === false) return true;
    } else if (Node.isForStatement(parent)) {
      const condition = parent.getCondition();
      if (condition !== undefined && (at === parent.getStatement() || at === parent.getIncrementor()) && whereAbsent(condition, paths) === false) return true;
    } else if (Node.isBlock(parent) || Node.isCaseClause(parent) || Node.isDefaultClause(parent)) {
      const over = Node.isBlock(parent) ? undefined : conditionsAround(parent);
      if (over !== undefined && !Node.isBlock(parent) && isCoveredInSwitch(parent, at, over, paths, given)) return true;
      if (Node.isCaseClause(parent) && at === parent.getExpression()) continue;
      for (const statement of parent.getStatements()) {
        if (statement === at) break;
        if (settledAfter(statement, paths, given)) return true;
      }
    } else if (Node.isCallExpression(parent) && filteredBefore(at, paths)) return true;
  }
  return false;
};

/** Whether a value is written over where it stands, `v.distance = 0`: that reads nothing. */
const isWritten = (node: TsNode): boolean => {
  const parent = node.getParent();
  return Node.isBinaryExpression(parent) && parent.getLeft() === node && parent.getOperatorToken().getKind() === SyntaxKind.EqualsToken;
};

/** Each use of the local a value is held in, but for where it is declared or written. */
const usesOf = (name: TsNode): TsNode[] => {
  const scope = outermostFunction(name);
  const [text, symbol] = [name.getText(), name.getSymbol()];
  if (scope === undefined) return [];
  return scope.getDescendantsOfKind(SyntaxKind.Identifier).filter((each) => {
    if (each === name || each.getText() !== text || isWritten(each)) return false;
    const parent = each.getParent();
    if (Node.isShorthandPropertyAssignment(parent)) return true;
    return each.getSymbol() === symbol;
  });
};

/** The name a field is held by, where its value is what a `const` or a destructuring gives it. */
const nameHolding = (value: TsNode): TsNode | undefined => {
  if (Node.isBindingElement(value)) return Node.isIdentifier(value.getNameNode()) ? value.getNameNode() : undefined;
  let at = value;
  let parent = at.getParent();
  while (parent !== undefined && isWrapper(parent)) {
    at = parent;
    parent = at.getParent();
  }
  return Node.isVariableDeclaration(parent) && parent.getInitializer() === at && Node.isIdentifier(parent.getNameNode()) ? parent.getNameNode() : undefined;
};

const usedChecked = (use: TsNode): boolean => checksPresence(use) || isCovered(use, new Set([use.getText()]));

/**
 * Whether the read of a field whose value is `value`, at a path `depth`
 * fields deep under the answer, is checked for presence: the value or a part
 * of the path above it, down to the first field, is used as a check where it is
 * read, is read only where a check found it, or is held by a local of which
 * each use is.
 */
export const presenceChecked = (value: TsNode, depth: number): boolean => {
  // `const { distance = 0 } = v` has its own way without it.
  if (Node.isBindingElement(value) && value.getInitializer() !== undefined) return true;
  // Written over, it is not missed there.
  if (isWritten(value)) return true;
  const chain = chainOf(value, depth);
  if (!Node.isBindingElement(value) && (chain.some((node) => checksPresence(node)) || isCovered(value, textsOf(chain)))) return true;
  const name = nameHolding(value);
  if (name === undefined) return false;
  const uses = usesOf(name);
  return uses.length > 0 && uses.every(usedChecked);
};

/** What these and a log do with a value is known: none of them tells the code that it is nothing. */
const KNOWN_ROOTS: ReadonlySet<string> = new Set(['console', 'JSON', 'Object', 'String', 'Number', 'Boolean', 'Array', 'Promise', 'structuredClone']);
const LOG_METHODS: ReadonlySet<string> = new Set(['log', 'debug', 'info', 'warn', 'error', 'trace', 'verbose']);

/** Whether a call hands one of these paths to a function that may do anything with it: `validate(v)`, `schema.parse(v)`. */
const isHandedBy = (call: TsNode, paths: ReadonlySet<string>): boolean => {
  if (!Node.isCallExpression(call)) return false;
  const callee = call.getExpression();
  if (KNOWN_ROOTS.has(callee.getText().split(/[.?]/)[0]!)) return false;
  if (Node.isPropertyAccessExpression(callee) && LOG_METHODS.has(callee.getName())) return false;
  return call.getArguments().some((argument) => {
    const text = pathText(unwrap(argument));
    return text !== undefined && paths.has(text);
  });
};

/** Whether an expression hands one of these paths to such a function wherever it runs; what a function made in it does is not. */
const handsOn = (node: TsNode | undefined, paths: ReadonlySet<string>): boolean => {
  if (node === undefined) return false;
  if (isHandedBy(node, paths)) return true;
  return node.forEachDescendant((each, traversal) => {
    if (Node.isArrowFunction(each) || Node.isFunctionExpression(each)) traversal.skip();
    return isHandedBy(each, paths) || undefined;
  }) === true;
};

/** Whether a use of a name asks a yes or a no of it: `if (!ok)`, `ok || fail()`, `ok === false`. */
const asksAnswer = (use: TsNode): boolean => {
  const parent = use.getParent();
  if (Node.isBinaryExpression(parent) && EQUALITY_OPERATORS.has(parent.getOperatorToken().getKind())) {
    const other = parent.getLeft() === use ? parent.getRight() : parent.getLeft();
    if (Node.isTrueLiteral(other) || Node.isFalseLiteral(other)) return true;
  }
  return checksPresence(use);
};

/** Whether a name is only asked, by itself or by a name for what it comes to with others: whoever hands its value on has looked something up. */
const isOnlyAsked = (name: TsNode, depth = 0): boolean => {
  const uses = usesOf(name);
  return uses.length > 0 && uses.every((use) => asksAnswer(use) || isHeldToAsk(use, depth + 1));
};

/** Whether what an expression comes to is held by a `const` that is only asked: `const ok = isWhole(v)`, `const isShort = !isWhole(v)`. */
const isHeldToAsk = (node: TsNode, depth = 0): boolean => {
  if (depth >= MOST_NAMED) return false;
  let at = node;
  let parent = at.getParent();
  while (parent !== undefined && (isWrapper(parent) || Node.isPrefixUnaryExpression(parent) || (Node.isBinaryExpression(parent) && HANDS_RIGHT_ON.has(parent.getOperatorToken().getKind())))) {
    at = parent;
    parent = at.getParent();
  }
  const name = Node.isVariableDeclaration(parent) ? parent.getNameNode() : undefined;
  return name !== undefined && heldBy(name) === at && isOnlyAsked(name, depth);
};

/** Whether a condition hands one of these paths to such a function, in it or by a name for the answer that is only asked: `const ok = isWhole(v); if (!ok) return`. */
const asksByCall = (condition: TsNode | undefined, paths: ReadonlySet<string>, depth = 0): boolean => {
  if (condition === undefined) return false;
  if (handsOn(condition, paths)) return true;
  if (depth >= MOST_NAMED) return false;
  const names = Node.isIdentifier(condition) ? [condition] : condition.getDescendantsOfKind(SyntaxKind.Identifier);
  return names.some((name) => {
    const held = heldBy(name);
    const declared = held?.getFirstAncestorByKind(SyntaxKind.VariableDeclaration)?.getNameNode();
    return held !== undefined && declared !== undefined && asksByCall(held, paths, depth + 1) && isOnlyAsked(declared);
  });
};

/**
 * Whether a statement hands one of these paths to such a function to have it
 * checked: by a call of its own, `await validate(v)`, or in a condition,
 * `if (!isWhole(v))`, `isWhole(v) || fail()`, by a name for the answer too. One
 * whose answer is handed on, `const found = stock.get(v.id)`, looks something up.
 */
const checksByCall = (statement: TsNode, paths: ReadonlySet<string>): boolean => {
  if (Node.isIfStatement(statement)) return asksByCall(statement.getExpression(), paths);
  if (isOverTrue(statement)) return statement.getClauses().some((clause) => Node.isCaseClause(clause) && asksByCall(clause.getExpression(), paths));
  if (!Node.isExpressionStatement(statement)) return false;
  const run = unwrap(statement.getExpression());
  return isHandedBy(run, paths) || (Node.isBinaryExpression(run) && HANDS_RIGHT_ON.has(run.getOperatorToken().getKind()) && asksByCall(run.getLeft(), paths));
};

/** Whether a call stands where such a check does: a statement of its own, a condition, or what a name for the answer holds that is only asked. */
const standsAsCheck = (call: TsNode): boolean => {
  if (isHeldToAsk(call)) return true;
  let at = call;
  for (let parent = at.getParent(); parent !== undefined; at = parent, parent = at.getParent()) {
    if (Node.isExpressionStatement(parent)) return unwrap(parent.getExpression()) === call;
    if (isConditionOf(parent, at)) return true;
    if (Node.isBinaryExpression(parent) && parent.getLeft() === at && HANDS_RIGHT_ON.has(parent.getOperatorToken().getKind())) return true;
    if (Node.isStatement(parent) || Node.isArrowFunction(parent) || Node.isFunctionExpression(parent)) return false;
  }
  return false;
};

/** Whether a statement leaves the function in another way than by a throw, wherever in it that is written. */
const mayLeaveQuietly = (statement: TsNode): boolean =>
  [statement, ...statement.getDescendants()].some((each) => {
    if (!Node.isReturnStatement(each) && !Node.isBreakStatement(each) && !Node.isContinueStatement(each)) return false;
    const around = each.getFirstAncestor((outer) => Node.isArrowFunction(outer) || Node.isFunctionExpression(outer) || outer === statement);
    return each === statement || around === statement;
  });

/** Whether a statement never lets the code go on: it throws in each case, or calls what the compiler knows never returns. */
const alwaysThrows = (statement: TsNode | undefined): boolean => {
  if (statement === undefined) return false;
  if (Node.isThrowStatement(statement) || neverReturns(statement)) return true;
  if (Node.isIfStatement(statement)) return alwaysThrows(statement.getThenStatement()) && alwaysThrows(statement.getElseStatement());
  if (!Node.isBlock(statement)) return false;
  for (const each of statement.getStatements()) {
    if (alwaysThrows(each)) return true;
    if (mayLeaveQuietly(each)) return false;
  }
  return false;
};

/** Whether a `case` of `switch (true)` asked such a function before the part `at` of a clause runs: its own condition, one before it, or any where it is the `default`. */
const isAfterCase = (clause: CaseClause | DefaultClause, at: TsNode, paths: ReadonlySet<string>): boolean => {
  const all = conditionsAround(clause)?.getClauses() ?? [];
  const asked = Node.isDefaultClause(clause) ? all : all.slice(0, all.indexOf(clause) + (Node.isCaseClause(clause) && at === clause.getExpression() ? 0 : 1));
  return asked.some((each) => Node.isCaseClause(each) && asksByCall(each.getExpression(), paths));
};

/** Whether the code at `value` runs after one of these paths was handed to a function not read, or in a `try` whose `catch` goes on. */
const isAfterHanding = (value: TsNode, paths: ReadonlySet<string>): boolean => {
  const scope = outermostFunction(value);
  let at = value;
  for (let parent = at.getParent(); parent !== undefined && at !== scope; at = parent, parent = at.getParent()) {
    if (Node.isTryStatement(parent)) {
      const caught = at === parent.getTryBlock() ? parent.getCatchClause()?.getBlock() : undefined;
      if (caught !== undefined && !alwaysThrows(caught)) return true;
    } else if (Node.isIfStatement(parent) || Node.isWhileStatement(parent)) {
      if (at !== parent.getExpression() && asksByCall(parent.getExpression(), paths)) return true;
    } else if (Node.isConditionalExpression(parent)) {
      if (at !== parent.getCondition() && asksByCall(parent.getCondition(), paths)) return true;
    } else if (Node.isForStatement(parent)) {
      if ((at === parent.getStatement() || at === parent.getIncrementor()) && asksByCall(parent.getCondition(), paths)) return true;
    } else if (Node.isBinaryExpression(parent)) {
      if (at === parent.getRight() && HANDS_RIGHT_ON.has(parent.getOperatorToken().getKind()) && asksByCall(parent.getLeft(), paths)) return true;
    } else if (Node.isBlock(parent) || Node.isCaseClause(parent) || Node.isDefaultClause(parent)) {
      if (!Node.isBlock(parent) && isAfterCase(parent, at, paths)) return true;
      if (Node.isCaseClause(parent) && at === parent.getExpression()) continue;
      for (const statement of parent.getStatements()) {
        if (statement === at) break;
        if (checksByCall(statement, paths)) return true;
      }
    }
  }
  return false;
};

/** A path and every value it is read off, by which it may be handed on: `v.address.city`, `v.address`, `v`. */
const holdersOf = (path: string | undefined): ReadonlySet<string> => {
  const parts = path?.split('.') ?? [];
  return new Set(parts.map((_part, index) => parts.slice(0, index + 1).join('.')).filter((each) => each !== 'this'));
};

/** Whether a function not read, handed the value at `path` or what holds it, may have checked it before the code at `value` counts on it. */
const mayBeCheckedAt = (value: TsNode, path: string | undefined): boolean => {
  const paths = holdersOf(path);
  if (isAfterHanding(value, paths)) return true;
  // The read that hands it on is the check itself, where the value is read again after it.
  let call = value.getParent();
  while (call !== undefined && isWrapper(call)) call = call.getParent();
  if (path === undefined || call === undefined || !isHandedBy(call, paths) || !standsAsCheck(call)) return false;
  const end = call.getEnd();
  return (outermostFunction(value)?.getDescendantsOfKind(value.getKind()) ?? []).some((each) => each.getStart() > end && pathText(each) === path && isAfterHanding(each, paths));
};

/** What a destructuring takes a field out of, as a path. */
const takenOutOf = (value: TsNode): string | undefined => {
  const declaration = value.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  const from = declaration?.getInitializer();
  return from === undefined ? undefined : pathText(unwrap(from));
};

/**
 * Whether the unchecked read of a field at `value` may be checked in a way
 * that is not read here (R243): the field or what holds it was handed to a
 * function before, in a statement of its own or in a condition (`validate(body)`,
 * `if (!isWhole(body))`), or a `catch` around it goes on. A log and calls such
 * as `JSON.stringify(body)` are known not to. So it may be where a value was put
 * in for it of which it is not known whether it is something.
 */
export const mayBeChecked = (value: TsNode, depth: number): boolean => {
  if (mayBeCheckedAt(value, Node.isBindingElement(value) ? takenOutOf(value) : pathText(value))) return true;
  if (!Node.isBindingElement(value) && isCovered(value, textsOf(chainOf(value, depth)), 'maybe')) return true;
  const name = nameHolding(value);
  if (name === undefined) return false;
  const uses = usesOf(name).filter((use) => !usedChecked(use));
  return uses.length > 0 && uses.every((use) => mayBeCheckedAt(use, use.getText()) || isCovered(use, new Set([use.getText()]), 'maybe'));
};

/** Whether a value is used as one that is there: `v.distance!`, `v.distance.at`, `v.distance()`. */
const countsOn = (node: TsNode): boolean => {
  let at = node;
  let parent = at.getParent();
  while (parent !== undefined && isWrapper(parent)) {
    if (Node.isNonNullExpression(parent)) return true;
    at = parent;
    parent = at.getParent();
  }
  return (Node.isPropertyAccessExpression(parent) || Node.isElementAccessExpression(parent) || Node.isCallExpression(parent)) && parent.getExpression() === at && !parent.hasQuestionDotToken();
};

/** Whether the field at an expression is declared as one that may be left out. */
const mayBeLeftOut = (node: TsNode): boolean => {
  const symbol = Node.isPropertyAccessExpression(node) ? node.getNameNode().getSymbol() : undefined;
  if (symbol === undefined) return false;
  return symbol.hasFlags(ts.SymbolFlags.Optional) || symbol.getDeclarations().some((each) => Node.isPropertyDeclaration(each) && each.getDecorator('IsOptional') !== undefined);
};

/**
 * Whether a field that may be left out, read with no check, is used as one that
 * is there (R243): `body.reason!.trim()` fails without it, whatever its type says.
 */
export const countsOnOptional = (value: TsNode, depth: number): boolean => {
  if (chainOf(value, depth).some((node) => mayBeLeftOut(node) && countsOn(node))) return true;
  const name = mayBeLeftOut(unwrap(value)) ? nameHolding(value) : undefined;
  return name !== undefined && usesOf(name).some((use) => countsOn(use) && !usedChecked(use));
};

/** What code does where a field it checks for is absent, where the check leaves the function (P405). */
export type AbsenceExit = 'returns' | 'throws';

/** How a statement leaves, where it always does: a `return` or a `throw`, alone or last in a block. What never comes back fails as a `throw` does. */
const leavesBy = (statement: TsNode): AbsenceExit | undefined => {
  if (neverReturns(statement)) return 'throws';
  if (Node.isReturnStatement(statement)) return 'returns';
  if (Node.isThrowStatement(statement)) return 'throws';
  if (Node.isBlock(statement)) {
    const last = statement.getStatements().at(-1);
    return last === undefined ? undefined : leavesBy(last);
  }
  return undefined;
};

/**
 * What the code does where the field read at `value` (a path `depth` fields
 * deep) is absent, where an `if` testing its absence - the field itself, a
 * part of the path above it, or the local it is held in - leaves the function
 * before the read, or is the read (P405): `if (!evt.roomId) return;` makes a
 * message without `roomId` end the handler early, not fail it. Undefined where
 * no such check is written (a fallback, `?.`, or a check that does not leave).
 */
export const absenceExit = (value: TsNode, depth: number): AbsenceExit | undefined => {
  const found = Node.isBindingElement(value) ? undefined : exitBefore(value, textsOf(chainOf(value, depth)));
  if (found !== undefined) return found;
  const name = nameHolding(value);
  if (name === undefined) return undefined;
  const paths = new Set([name.getText()]);
  for (const use of usesOf(name)) {
    const exit = exitBefore(use, paths);
    if (exit !== undefined) return exit;
  }
  return undefined;
};

const exitBefore = (value: TsNode, paths: ReadonlySet<string>): AbsenceExit | undefined => {
  const scope = outermostFunction(value);
  if (scope === undefined || paths.size === 0) return undefined;
  const isIn = (part: TsNode | undefined): boolean => part !== undefined && part.getStart() <= value.getStart() && value.getEnd() <= part.getEnd();
  for (const check of scope.getDescendantsOfKind(SyntaxKind.IfStatement)) {
    // The check stands in a block around the read: one in another branch guards nothing here.
    const block = check.getParent();
    if (block === undefined || !isIn(block)) continue;
    const condition = check.getExpression();
    const absent = check.getEnd() <= value.getStart() || isIn(check) ? whereAbsent(condition, paths) : undefined;
    const taken = absent === undefined ? undefined : absent ? check.getThenStatement() : check.getElseStatement();
    if (taken === undefined || isIn(taken)) continue;
    const exit = leavesBy(taken);
    if (exit !== undefined) return exit;
  }
  for (const over of scope.getDescendantsOfKind(SyntaxKind.SwitchStatement)) {
    if (!isOverTrue(over) || !isIn(over.getParent()) || (over.getEnd() > value.getStart() && !isIn(over))) continue;
    const { clauses, mayBeNone } = takenWhereAbsent(over, paths);
    const last = clauses.at(-1);
    // Any other clause that may be taken is for something else, as the `else` of an `if` is.
    if (mayBeNone || last === undefined || !Node.isCaseClause(last) || isIn(last)) continue;
    const leaving = settlingOf(last, over, (statement) => leavesBy(statement) !== undefined);
    const exit = leaving === undefined ? undefined : leavesBy(leaving);
    if (exit !== undefined) return exit;
  }
  return undefined;
};
