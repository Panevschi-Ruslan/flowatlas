/**
 * The small tree the reader works on (P435).
 *
 * Our own rather than the parser's, so the parser can be replaced without
 * touching what reads the tree. It holds what a reading that runs nothing
 * asks about, and nothing about layout: brackets, commas and comments are
 * gone. What is not named here is `other` with its children, so a call inside
 * a comprehension or a lambda is still found by {@link walk}.
 *
 * A statement the parser could not follow is `broken` and holds nothing but
 * where it is: there is no field to read from it by mistake.
 */

/** Where a node starts: both 1-based, the column in UTF-16 units. */
export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface NameExpression extends Position {
  readonly kind: 'name';
  readonly id: string;
}

export interface AttributeExpression extends Position {
  readonly kind: 'attribute';
  readonly object: Expression;
  readonly name: string;
}

/** Adjacent literals are one string; `value` has its escapes read. */
export interface StringExpression extends Position {
  readonly kind: 'string';
  readonly value: string;
  readonly bytes: boolean;
}

/** The parts in order: text with its escapes read, and the values put in. */
export interface FormatStringExpression extends Position {
  readonly kind: 'fstring';
  readonly parts: readonly (string | Expression)[];
}

export interface NumberExpression extends Position {
  readonly kind: 'number';
  readonly text: string;
}

/** `True`, `False`, `None` and `...`, as written. */
export interface ConstantExpression extends Position {
  readonly kind: 'constant';
  readonly text: string;
}

export interface SequenceExpression extends Position {
  readonly kind: 'list' | 'tuple' | 'set';
  readonly items: readonly Expression[];
}

/** An entry with no key is `**value`. */
export interface DictEntry {
  readonly key?: Expression;
  readonly value: Expression;
}

export interface DictExpression extends Position {
  readonly kind: 'dict';
  readonly entries: readonly DictEntry[];
}

/** A keyword argument with no name is `**value`; a positional `*value` is `starred`. */
export interface KeywordArgument extends Position {
  readonly name?: string;
  readonly value: Expression;
}

export interface CallExpression extends Position {
  readonly kind: 'call';
  readonly callee: Expression;
  readonly args: readonly Expression[];
  readonly keywords: readonly KeywordArgument[];
}

/** `object[index, ...]`; a slice among the indexes is `other`. */
export interface SubscriptExpression extends Position {
  readonly kind: 'subscript';
  readonly object: Expression;
  readonly indexes: readonly Expression[];
}

/** Arithmetic, comparison, `and` and `or`; the operator as written. */
export interface BinaryExpression extends Position {
  readonly kind: 'binary';
  readonly operator: string;
  readonly left: Expression;
  readonly right: Expression;
}

export interface AwaitExpression extends Position {
  readonly kind: 'await';
  readonly value: Expression;
}

export interface StarredExpression extends Position {
  readonly kind: 'starred';
  readonly value: Expression;
}

/** `target := value`. */
export interface NamedExpression extends Position {
  readonly kind: 'named';
  readonly target: Expression;
  readonly value: Expression;
}

/** `what` is a word for a person reading a dump, not a promise. */
export interface OtherExpression extends Position {
  readonly kind: 'other';
  readonly what: string;
  readonly children: readonly Expression[];
}

export type Expression =
  | NameExpression
  | AttributeExpression
  | StringExpression
  | FormatStringExpression
  | NumberExpression
  | ConstantExpression
  | SequenceExpression
  | DictExpression
  | CallExpression
  | SubscriptExpression
  | BinaryExpression
  | AwaitExpression
  | StarredExpression
  | NamedExpression
  | OtherExpression;

/** A statement's place: where it starts, and the last line holding text of it. */
export interface Span extends Position {
  readonly endLine: number;
}

export interface ImportedName extends Position {
  readonly name: string;
  readonly alias?: string;
}

/** `import a.b as c, d`. */
export interface ImportStatement extends Span {
  readonly kind: 'import';
  readonly names: readonly ImportedName[];
}

/** `from <level dots><module> import name as alias`; `module` may be empty. */
export interface FromImportStatement extends Span {
  readonly kind: 'from-import';
  readonly level: number;
  readonly module: string;
  readonly names: readonly ImportedName[];
  /** `from a import *`. */
  readonly star: boolean;
}

/** `a = b = value`, `a: T = value` and `a: T`. */
export interface AssignmentStatement extends Span {
  readonly kind: 'assignment';
  readonly targets: readonly Expression[];
  readonly annotation?: Expression;
  readonly value?: Expression;
}

/** `target += value`. */
export interface AugmentedStatement extends Span {
  readonly kind: 'augmented';
  readonly target: Expression;
  readonly operator: string;
  readonly value: Expression;
}

export type ParameterKind = 'positional-only' | 'positional' | 'keyword-only' | 'rest' | 'keyword-rest';

export interface Parameter extends Position {
  readonly name: string;
  readonly kind: ParameterKind;
  readonly annotation?: Expression;
  readonly default?: Expression;
}

export interface FunctionStatement extends Span {
  readonly kind: 'function';
  readonly name: string;
  readonly async: boolean;
  /** Top first, as written. The function's own position is its `def`, not theirs. */
  readonly decorators: readonly Expression[];
  readonly parameters: readonly Parameter[];
  readonly returns?: Expression;
  readonly body: readonly Statement[];
}

export interface ClassStatement extends Span {
  readonly kind: 'class';
  readonly name: string;
  readonly typeParameters?: readonly string[];
  readonly decorators: readonly Expression[];
  readonly bases: readonly Expression[];
  readonly keywords: readonly KeywordArgument[];
  readonly body: readonly Statement[];
}

export interface WithItem {
  readonly value: Expression;
  readonly target?: Expression;
}

export interface WithStatement extends Span {
  readonly kind: 'with';
  readonly async: boolean;
  readonly items: readonly WithItem[];
  readonly body: readonly Statement[];
}

export interface ForStatement extends Span {
  readonly kind: 'for';
  readonly async: boolean;
  readonly target: Expression;
  readonly iterable: Expression;
  readonly body: readonly Statement[];
  readonly orElse: readonly Statement[];
}

export interface WhileStatement extends Span {
  readonly kind: 'while';
  readonly test: Expression;
  readonly body: readonly Statement[];
  readonly orElse: readonly Statement[];
}

export interface IfBranch {
  readonly test: Expression;
  readonly body: readonly Statement[];
}

export interface IfStatement extends Span {
  readonly kind: 'if';
  /** The `if` and each `elif`. */
  readonly branches: readonly IfBranch[];
  readonly orElse: readonly Statement[];
}

export interface ExceptHandler {
  readonly type?: Expression;
  readonly name?: string;
  readonly body: readonly Statement[];
}

export interface TryStatement extends Span {
  readonly kind: 'try';
  readonly body: readonly Statement[];
  readonly handlers: readonly ExceptHandler[];
  readonly orElse: readonly Statement[];
  readonly finalBody: readonly Statement[];
}

export interface MatchCase {
  /** `other`, holding the names and literals of the pattern. */
  readonly pattern: Expression;
  readonly guard?: Expression;
  readonly body: readonly Statement[];
}

export interface MatchStatement extends Span {
  readonly kind: 'match';
  readonly subject: Expression;
  readonly cases: readonly MatchCase[];
}

export interface ReturnStatement extends Span {
  readonly kind: 'return';
  readonly value?: Expression;
}

export interface ExpressionStatement extends Span {
  readonly kind: 'expression';
  readonly value: Expression;
}

/** `del`, `raise`, `assert`, `global`, `pass`, a type alias and the rest. */
export interface OtherStatement extends Span {
  readonly kind: 'other';
  readonly what: string;
  readonly children: readonly Expression[];
}

/** A statement the parser could not follow. Nothing is read from it. */
export interface BrokenStatement extends Span {
  readonly kind: 'broken';
  /** Its text goes deeper than the parser follows, which may be all that is wrong. Set in `Module.broken` only. */
  readonly deep?: true;
}

export type Statement =
  | ImportStatement
  | FromImportStatement
  | AssignmentStatement
  | AugmentedStatement
  | FunctionStatement
  | ClassStatement
  | WithStatement
  | ForStatement
  | WhileStatement
  | IfStatement
  | TryStatement
  | MatchStatement
  | ReturnStatement
  | ExpressionStatement
  | OtherStatement
  | BrokenStatement;

export interface Module {
  readonly body: readonly Statement[];
  /** Every broken statement at any depth, in the order of the file. */
  readonly broken: readonly BrokenStatement[];
}

export type SyntaxNode = Statement | Expression;

const present = <T>(...items: readonly (T | undefined)[]): T[] =>
  items.filter((item): item is T => item !== undefined);

const valuesOf = (items: readonly { readonly value: Expression }[]): Expression[] => items.map((item) => item.value);

/** What is directly inside a node, in the order of the file. */
export const childrenOf = (node: SyntaxNode): readonly SyntaxNode[] => {
  switch (node.kind) {
    case 'attribute':
      return [node.object];
    case 'fstring':
      return node.parts.filter((part): part is Expression => typeof part !== 'string');
    case 'list':
    case 'tuple':
    case 'set':
      return node.items;
    case 'dict':
      return node.entries.flatMap((entry) => present(entry.key, entry.value));
    case 'call':
      return [node.callee, ...node.args, ...valuesOf(node.keywords)];
    case 'subscript':
      return [node.object, ...node.indexes];
    case 'binary':
      return [node.left, node.right];
    case 'await':
    case 'starred':
    case 'expression':
      return [node.value];
    case 'named':
    case 'augmented':
      return [node.target, node.value];
    case 'other':
      return node.children;
    case 'assignment':
      return [...node.targets, ...present(node.annotation, node.value)];
    case 'function': {
      const typed = node.parameters.flatMap((each) => present(each.annotation, each.default));
      return [...node.decorators, ...typed, ...present(node.returns), ...node.body];
    }
    case 'class':
      return [...node.decorators, ...node.bases, ...valuesOf(node.keywords), ...node.body];
    case 'with':
      return [...node.items.flatMap((item) => present(item.value, item.target)), ...node.body];
    case 'for':
      return [node.target, node.iterable, ...node.body, ...node.orElse];
    case 'while':
      return [node.test, ...node.body, ...node.orElse];
    case 'if':
      return [...node.branches.flatMap((branch) => [branch.test, ...branch.body]), ...node.orElse];
    case 'try': {
      const handled = node.handlers.flatMap((handler) => [...present(handler.type), ...handler.body]);
      return [...node.body, ...handled, ...node.orElse, ...node.finalBody];
    }
    case 'match': {
      const cases = node.cases.flatMap((each) => [...present(each.pattern, each.guard), ...each.body]);
      return [node.subject, ...cases];
    }
    case 'return':
      return present(node.value);
    default:
      return [];
  }
};

/**
 * Every node under these, each before what is inside it. `visit` answering
 * `false` leaves the inside of that node out.
 */
export const walk = (nodes: readonly SyntaxNode[], visit: (node: SyntaxNode) => boolean | void): void => {
  for (const node of nodes) {
    if (visit(node) !== false) walk(childrenOf(node), visit);
  }
};

/** Whether a node is a statement: only a statement says where it ends. */
export const isStatement = (node: SyntaxNode): node is Statement => 'endLine' in node;
