/**
 * Python source text into the tree of `ast.ts` (P435).
 *
 * The one module that knows the parser. What the grammar cannot follow is a
 * `broken` statement, and the statements around it are read. Three rules
 * decide what is broken, all of them on the side of saying less:
 *
 * - an error inside a statement breaks that statement, and only the innermost:
 *   a broken line of a function leaves the function;
 * - what the parser makes of the rest of a broken statement is broken with it.
 *   Such a piece stands on the line of the error, or deeper than the block it
 *   is said to be in, which no statement of Python does;
 * - a file with any error is read again in pieces (`chunks.ts`), so an error
 *   ends at the next decorator, definition or import of the module.
 */
import { parser } from '@lezer/python';
import {
  walk,
  type BrokenStatement,
  type CallExpression,
  type DictEntry,
  type ExceptHandler,
  type Expression,
  type ImportedName,
  type KeywordArgument,
  type MatchCase,
  type Module,
  type Parameter,
  type ParameterKind,
  type Position,
  type Span,
  type Statement,
  type WithItem,
} from './ast.js';
import { chunkStarts } from './chunks.js';
import { literalOf, unescaped } from './strings.js';

type Tree = ReturnType<typeof parser.parse>;
type Node = Tree['topNode'];
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The text of a statement cannot be followed. Caught where its block is built. */
class Unreadable extends Error {}

/** Marks and brackets, which the tree of ours does not hold. */
const LAYOUT: ReadonlySet<string> = new Set(['(', ')', '[', ']', '{', '}', ',', ':', ';']);

/** Expressions the grammar keeps outside its group of that name. */
const EXPRESSIONS: ReadonlySet<string> = new Set([
  'NamedExpression',
  'ConditionalExpression',
  'LambdaExpression',
  'YieldExpression',
  'BinaryExpression',
  'UnaryExpression',
]);

/** The parts of a `{value!r:format}` that are not its value. */
const FORMATS: ReadonlySet<string> = new Set(['FormatSpec', 'FormatConversion', 'FormatSelfDoc']);

const DEFINITIONS: ReadonlySet<string> = new Set(['FunctionDefinition', 'ClassDefinition']);

const partsOf = (node: Node): Node[] => {
  const parts: Node[] = [];
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.name !== 'Comment') parts.push(child);
  }
  return parts;
};

/**
 * Errors the grammar reports where Python has none: a bare `yield`, a number
 * that ends in its dot, and a class pattern with nothing between its
 * brackets. None of them leaves anything out of the tree.
 */
const isHarmless = (error: Node): boolean => {
  const parent = error.parent;
  if (error.from !== error.to || parent === null || error.nextSibling !== null) return false;
  const first = parent.firstChild;
  if (parent.name === 'YieldStatement' || parent.name === 'YieldExpression') return first?.name === 'yield';
  // `case str():` has no pattern between its brackets.
  if (parent.name === 'LiteralPattern') return first?.type.isError === true && parent.prevSibling?.name === '(' && parent.nextSibling?.name === ')' && parent.parent?.name === 'PatternArgList';
  return parent.name === 'MemberExpression' && first?.name === 'Number';
};

const isError = (node: Node): boolean => node.type.isError && !isHarmless(node);

const isStatement = (node: Node): boolean => node.type.is('Statement') || node.name === 'StatementGroup';

const named = (parts: readonly Node[], name: string): Node | undefined => parts.find((part) => part.name === name);

/** The value, or the end of the reading of this statement. */
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Unreadable();
  return value;
};

/** One `word, head, Body` of an `if` or a `try`. */
interface Clause {
  readonly word: string;
  readonly head: readonly Node[];
  readonly body: Node;
}

const clausesOf = (parts: readonly Node[]): Clause[] => {
  const clauses: Clause[] = [];
  let run: Node[] = [];
  for (const part of parts) {
    if (part.name !== 'Body') {
      run.push(part);
      continue;
    }
    const [word, ...head] = run;
    clauses.push({ word: required(word).name, head, body: part });
    run = [];
  }
  if (run.length > 0) throw new Unreadable();
  return clauses;
};

/** One piece of a file being read. */
class Reading {
  constructor(
    private readonly text: string,
    /** Where the piece starts in the file. */
    private readonly offset: number,
    /** Offsets of the lines of the whole file. */
    private readonly lines: readonly number[],
  ) {}

  module(): Statement[] {
    return this.block(partsOf(parser.parse(this.text).topNode), 1);
  }

  private at(offset: number): Position {
    const absolute = offset + this.offset;
    let low = 0;
    let high = this.lines.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((this.lines[middle] ?? 0) <= absolute) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: absolute - (this.lines[low] ?? 0) + 1 };
  }

  private position(node: Node): Position {
    return this.at(node.from);
  }

  private textOf(node: Node): string {
    return this.text.slice(node.from, node.to);
  }

  /** The node of a block runs on over the blank lines after it; the statement does not. */
  private span(node: Node): Span {
    const length = this.textOf(node).trimEnd().length;
    return { ...this.position(node), endLine: this.at(node.from + Math.max(0, length - 1)).line };
  }

  /**
   * The statements of a block. `column` is where each must start, `undefined`
   * where the block is written on the line of its owner.
   */
  private block(parts: readonly Node[], column: number | undefined): Statement[] {
    const out: Statement[] = [];
    const isFragment = (at: Position): boolean => column !== undefined && at.column !== column;
    /** Pieces of one broken statement are one, however many the parser made. */
    const breakAt = (span: Span): void => {
      const last = out.at(-1);
      if (last?.kind === 'broken' && (span.line <= last.endLine || isFragment(span))) {
        out[out.length - 1] = { ...last, endLine: Math.max(last.endLine, span.endLine) };
      } else {
        out.push({ kind: 'broken', line: span.line, column: span.column, endLine: span.endLine });
      }
    };
    // Set after a broken decorator the parser left without what it decorates.
    let orphaned = false;
    for (const part of parts) {
      const span = this.span(part);
      const last = out.at(-1);
      const sameLine = last !== undefined && last.endLine === span.line;
      if (isError(part) && sameLine && last.kind !== 'broken') {
        // What stands before the error on its line is the front of a broken statement.
        out.pop();
        breakAt({ ...last, endLine: span.endLine });
      } else if (isError(part) || isFragment(span) || (sameLine && last.kind === 'broken')) {
        breakAt(span);
      } else if (orphaned && last?.kind === 'broken' && DEFINITIONS.has(part.name)) {
        // Not a function without a decorator: one whose decorator was not read.
        out[out.length - 1] = { ...last, endLine: span.endLine };
        orphaned = false;
      } else {
        orphaned = false;
        for (const statement of this.statements(part)) {
          if (statement.kind !== 'broken') {
            out.push(statement);
            continue;
          }
          breakAt(statement);
          orphaned = part.name === 'DecoratedStatement' && !DEFINITIONS.has(part.lastChild?.name ?? '');
        }
      }
    }
    return out;
  }

  private statements(node: Node): Statement[] {
    const parts = partsOf(node);
    if (node.name === 'StatementGroup' && !parts.some(isError)) {
      return parts.filter(isStatement).flatMap((part) => this.statements(part));
    }
    try {
      return [this.statement(node)];
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      return [{ kind: 'broken', ...this.span(node) }];
    }
  }

  /** The parts of a node, none of which may be an error. */
  private sound(node: Node): Node[] {
    const parts = partsOf(node);
    if (parts.some(isError)) throw new Unreadable();
    return parts;
  }

  private body(node: Node): Statement[] {
    const parts = partsOf(node).filter((part) => part.name !== ':');
    const first = parts.findIndex(isStatement);
    // An error before the first statement is the owner's: no colon, or no body.
    if (first === -1 || parts.slice(0, first).some(isError)) throw new Unreadable();
    const start = this.position(required(parts[first]));
    return this.block(parts, start.line === this.position(node).line ? undefined : start.column);
  }

  private optionalBody(node: Node | undefined): Statement[] {
    return node === undefined ? [] : this.body(node);
  }

  private statement(node: Node): Statement {
    const span = this.span(node);
    const parts = this.sound(node);
    switch (node.name) {
      case 'ImportStatement':
        return this.importOf(parts, span);
      case 'AssignStatement':
        return this.assignment(parts, span);
      case 'UpdateStatement': {
        const at = parts.findIndex((part) => part.name === 'UpdateOp');
        const operator = this.textOf(required(parts[at]));
        const target = this.joined(parts.slice(0, at));
        return { kind: 'augmented', ...span, target, operator, value: this.joined(parts.slice(at + 1)) };
      }
      case 'ExpressionStatement':
        return { kind: 'expression', ...span, value: this.joined(parts) };
      case 'ReturnStatement':
        if (parts.length === 1) return { kind: 'return', ...span };
        return { kind: 'return', ...span, value: this.joined(parts.slice(1)) };
      case 'DecoratedStatement':
        return this.decorated(parts, span);
      case 'FunctionDefinition':
      case 'ClassDefinition':
        return this.definition(node, span, []);
      case 'WithStatement':
        return this.withOf(parts, span);
      case 'ForStatement':
        return this.forOf(parts, span);
      case 'WhileStatement': {
        const [own, orElse] = clausesOf(parts);
        const { head, body } = required(own);
        const test = this.joined(head);
        return { kind: 'while', ...span, test, body: this.body(body), orElse: this.optionalBody(orElse?.body) };
      }
      case 'IfStatement': {
        const clauses = clausesOf(parts);
        const branches = clauses
          .filter((clause) => clause.word !== 'else')
          .map((clause) => ({ test: this.joined(clause.head), body: this.body(clause.body) }));
        const orElse = clauses.find((clause) => clause.word === 'else');
        return { kind: 'if', ...span, branches, orElse: this.optionalBody(orElse?.body) };
      }
      case 'TryStatement':
        return this.tryOf(parts, span);
      case 'MatchStatement':
        return this.matchOf(parts, span);
      default:
        return { kind: 'other', ...span, what: node.name, children: this.within(parts) };
    }
  }

  private importOf(parts: readonly Node[], span: Span): Statement {
    const at = parts.findIndex((part) => part.name === 'import');
    const names: Mutable<ImportedName>[] = [];
    let current: Mutable<ImportedName> | undefined;
    let aliased = false;
    for (const part of parts.slice(at + 1)) {
      if (part.name === ',') current = undefined;
      else if (part.name === 'as') aliased = true;
      else if (part.name === 'VariableName') {
        const text = this.textOf(part);
        if (current === undefined) {
          current = { ...this.position(part), name: text };
          names.push(current);
        } else if (aliased) current.alias = text;
        else current.name += `.${text}`;
        aliased = false;
      }
    }
    if (at === 0) return { kind: 'import', ...span, names };
    const source = parts.slice(1, at);
    const words = source.filter((part) => part.name === 'VariableName');
    const firstWord = words[0];
    const dots = firstWord === undefined ? source : source.slice(0, source.indexOf(firstWord));
    return {
      kind: 'from-import',
      ...span,
      level: dots.reduce((sum, part) => sum + this.textOf(part).length, 0),
      module: words.map((part) => this.textOf(part)).join('.'),
      names,
      star: parts.at(-1)?.name === '*',
    };
  }

  private assignment(parts: readonly Node[], span: Span): Statement {
    const groups: Node[][] = [[]];
    let annotation: Expression | undefined;
    for (const part of parts) {
      if (part.name === 'AssignOp') groups.push([]);
      else if (part.name === 'TypeDef') annotation = this.typeOf(part);
      else groups.at(-1)?.push(part);
    }
    const targets = groups.map((group) => this.joined(group));
    const value = targets.length > 1 ? targets.pop() : undefined;
    return {
      kind: 'assignment',
      ...span,
      targets,
      ...(annotation === undefined ? {} : { annotation }),
      ...(value === undefined ? {} : { value }),
    };
  }

  /** `: T` and `-> T`. */
  private typeOf(node: Node): Expression {
    return this.joined(this.sound(node));
  }

  private decorated(parts: readonly Node[], span: Span): Statement {
    const definition = required(parts.at(-1));
    if (!DEFINITIONS.has(definition.name)) throw new Unreadable();
    const decorators = parts.slice(0, -1).map((part) => this.decorator(part));
    return this.definition(definition, { ...this.position(definition), endLine: span.endLine }, decorators);
  }

  private decorator(node: Node): Expression {
    let expression: Expression | undefined;
    for (const part of this.sound(node)) {
      if (part.name === 'VariableName' && expression === undefined) {
        expression = this.expression(part);
      } else if (part.name === 'VariableName') {
        const object = required(expression);
        expression = { kind: 'attribute', line: object.line, column: object.column, object, name: this.textOf(part) };
      } else if (part.name === 'ArgList') {
        expression = this.call(required(expression), part);
      }
    }
    return required(expression);
  }

  private definition(node: Node, span: Span, decorators: readonly Expression[]): Statement {
    const parts = this.sound(node);
    const name = this.textOf(required(named(parts, 'VariableName')));
    const body = required(named(parts, 'Body'));
    const typed = named(parts, 'TypeParamList');
    if (typed !== undefined) this.checked(typed);
    if (node.name === 'ClassDefinition') {
      const list = named(parts, 'ArgList');
      const { args: bases, keywords } = list === undefined ? { args: [], keywords: [] } : this.arguments(list);
      const typeParameters = typed === undefined ? [] : partsOf(typed).flatMap((part) => (part.name === 'TypeParam' ? partsOf(part).slice(0, 1).map((each) => this.textOf(each)) : []));
      return { kind: 'class', ...span, name, ...(typeParameters.length === 0 ? {} : { typeParameters }), decorators, bases, keywords, body: this.body(body) };
    }
    const parameters = this.parameters(required(named(parts, 'ParamList')));
    const returns = named(parts, 'TypeDef');
    return {
      kind: 'function',
      ...span,
      name,
      async: parts[0]?.name === 'async',
      decorators,
      parameters,
      ...(returns === undefined ? {} : { returns: this.typeOf(returns) }),
      body: this.body(body),
    };
  }

  private parameters(list: Node): Parameter[] {
    const out: Mutable<Parameter>[] = [];
    let ordinary: ParameterKind = 'positional';
    let marked: ParameterKind | undefined;
    let current: Mutable<Parameter> | undefined;
    let previous: Node | undefined;
    for (const part of this.sound(list)) {
      if (previous !== undefined && this.isSlash(previous, part)) {
        for (const each of out) each.kind = 'positional-only';
      }
      previous = part;
      if (part.name === ',') {
        current = undefined;
        marked = undefined;
      } else if (part.name === '*') {
        marked = 'rest';
        ordinary = 'keyword-only';
      } else if (part.name === '**') {
        marked = 'keyword-rest';
      } else if (part.name === 'TypeDef') {
        required(current).annotation = this.typeOf(part);
      } else if (part.name === 'VariableName' && current === undefined) {
        current = { ...this.position(part), name: this.textOf(part), kind: marked ?? ordinary };
        out.push(current);
      } else if (!LAYOUT.has(part.name) && part.name !== 'AssignOp') {
        required(current).default = this.expression(part);
      }
    }
    return out;
  }

  /** The grammar names no node for the `/` of a parameter list: it is what stands between two marks. */
  private isSlash(before: Node, after: Node): boolean {
    if (before.name !== ',' || (after.name !== ',' && after.name !== ')')) return false;
    return this.text.slice(before.to, after.from).replace(/#[^\n]*/g, '').trim() === '/';
  }

  private withOf(parts: readonly Node[], span: Span): Statement {
    const body = required(named(parts, 'Body'));
    const items: Mutable<WithItem>[] = [];
    let aliased = false;
    for (const part of parts) {
      if (part === body || LAYOUT.has(part.name) || part.name === 'async' || part.name === 'with') continue;
      if (part.name === 'as') {
        aliased = true;
        continue;
      }
      const value = this.expression(part);
      if (aliased) required(items.at(-1)).target = value;
      else items.push({ value });
      aliased = false;
    }
    return { kind: 'with', ...span, async: parts[0]?.name === 'async', items, body: this.body(body) };
  }

  private forOf(parts: readonly Node[], span: Span): Statement {
    const isAsync = parts[0]?.name === 'async';
    const [own, orElse] = clausesOf(isAsync ? parts.slice(1) : parts);
    const { head, body } = required(own);
    const middle = head.findIndex((part) => part.name === 'in');
    if (middle === -1) throw new Unreadable();
    return {
      kind: 'for',
      ...span,
      async: isAsync,
      target: this.joined(head.slice(0, middle)),
      iterable: this.joined(head.slice(middle + 1)),
      body: this.body(body),
      orElse: this.optionalBody(orElse?.body),
    };
  }

  private tryOf(parts: readonly Node[], span: Span): Statement {
    const clauses = clausesOf(parts);
    const bodyOf = (word: string): Statement[] =>
      this.optionalBody(clauses.find((clause) => clause.word === word)?.body);
    const handlers = clauses
      .filter((clause) => clause.word === 'except')
      .map((clause): ExceptHandler => {
        const head = clause.head.filter((part) => part.name !== '*');
        const as = head.findIndex((part) => part.name === 'as');
        const types = as === -1 ? head : head.slice(0, as);
        const alias = as === -1 ? undefined : head[as + 1];
        return {
          ...(types.length === 0 ? {} : { type: this.joined(types) }),
          ...(alias === undefined ? {} : { name: this.textOf(alias) }),
          body: this.body(clause.body),
        };
      });
    return { kind: 'try', ...span, body: bodyOf('try'), handlers, orElse: bodyOf('else'), finalBody: bodyOf('finally') };
  }

  private matchOf(parts: readonly Node[], span: Span): Statement {
    const list = required(named(parts, 'MatchBody'));
    const subject = this.joined(parts.slice(1, parts.indexOf(list)));
    const cases = this.sound(list)
      .filter((part) => part.name === 'MatchClause')
      .map((clause): MatchCase => {
        const inner = this.sound(clause);
        const guard = named(inner, 'Guard');
        const body = required(named(inner, 'Body'));
        const patterns = inner.slice(1).filter((part) => part !== guard && part !== body);
        const position = this.position(required(patterns[0]));
        return {
          pattern: { kind: 'other', ...position, what: patterns.length === 1 && patterns[0]?.name === 'CapturePattern' ? 'CapturePattern' : 'pattern', children: this.inPattern(patterns) },
          ...(guard === undefined ? {} : { guard: this.joined(this.sound(guard).slice(1)) }),
          body: this.body(body),
        };
      });
    return { kind: 'match', ...span, subject, cases };
  }

  /** One expression, or the tuple several make without brackets. */
  private joined(parts: readonly Node[]): Expression {
    const items = this.items(parts);
    const first = required(items[0]);
    if (named(parts, ',') === undefined) return first;
    return { kind: 'tuple', line: first.line, column: first.column, items };
  }

  /** The expressions of a comma-separated list, the star before one kept with it. */
  private items(parts: readonly Node[]): Expression[] {
    const out: Expression[] = [];
    let star: Node | undefined;
    for (const part of parts) {
      if (LAYOUT.has(part.name)) continue;
      if (part.name === '*') {
        star = part;
        continue;
      }
      const value = this.expression(part);
      out.push(star === undefined ? value : { kind: 'starred', ...this.position(star), value });
      star = undefined;
    }
    return out;
  }

  private call(callee: Expression, list: Node): CallExpression {
    return { kind: 'call', line: callee.line, column: callee.column, callee, ...this.arguments(list) };
  }

  private arguments(list: Node): { args: Expression[]; keywords: KeywordArgument[] } {
    const args: Expression[] = [];
    const keywords: KeywordArgument[] = [];
    const groups: Node[][] = [[]];
    for (const part of this.sound(list).slice(1, -1)) {
      if (part.name === ',') groups.push([]);
      else groups.at(-1)?.push(part);
    }
    for (const group of groups) {
      const [first, second] = group;
      if (first === undefined) continue;
      const position = this.position(first);
      if (first.name === '**') {
        keywords.push({ ...position, value: this.argument(group.slice(1)) });
      } else if (second?.name !== 'AssignOp') {
        args.push(this.argument(group));
      } else if (this.textOf(second) === '=') {
        keywords.push({ ...position, name: this.textOf(first), value: this.argument(group.slice(2)) });
      } else {
        args.push({ kind: 'named', ...position, target: this.expression(first), value: this.argument(group.slice(2)) });
      }
    }
    return { args, keywords };
  }

  /** One argument; a comprehension with no brackets of its own is several parts. */
  private argument(group: readonly Node[]): Expression {
    if (named(group, 'for') === undefined) return this.joined(group);
    const position = this.position(required(group[0]));
    return { kind: 'other', ...position, what: 'ComprehensionExpression', children: this.within(group) };
  }

  /** What a pattern captures and compares with, without what it only names: the class of `Point(x=0)`, its `x`, and `colours.RED`. */
  private inPattern(parts: readonly Node[]): Expression[] {
    return parts.flatMap((part) => {
      if (part.name === 'AttributePattern') return [];
      if (EXPRESSIONS.has(part.name) || part.type.is('Expression')) return [this.expression(part)];
      const inner = this.sound(part);
      return this.inPattern(part.name === 'ClassPattern' || part.name === 'KeywordPattern' ? inner.slice(1) : inner);
    });
  }

  /** Every expression among these parts, for a form the tree has no name for. */
  private within(parts: readonly Node[]): Expression[] {
    return parts.flatMap((part) =>
      part.type.is('Expression') || EXPRESSIONS.has(part.name) ? [this.expression(part)] : this.within(this.sound(part)),
    );
  }

  /** Refuses a node with an error anywhere in it, where the node is not read further. */
  private checked(node: Node): void {
    for (const part of this.sound(node)) this.checked(part);
  }

  private expression(node: Node): Expression {
    const position = this.position(node);
    const parts = this.sound(node);
    switch (node.name) {
      case 'VariableName':
        return { kind: 'name', ...position, id: this.textOf(node) };
      case 'Number':
        return { kind: 'number', ...position, text: this.textOf(node) };
      case 'Boolean':
      case 'None':
      case 'Ellipsis':
        return { kind: 'constant', ...position, text: this.textOf(node) };
      case 'String':
      case 'FormatString':
        return this.string([node], position);
      case 'ContinuedString':
        return this.string(parts, position);
      case 'ParenthesizedExpression':
        return this.joined(parts);
      case 'MemberExpression':
        return this.member(node, parts, position);
      case 'CallExpression': {
        const [callee, list] = parts;
        return this.call(this.expression(required(callee)), required(list));
      }
      case 'ArrayExpression':
        return { kind: 'list', ...position, items: this.items(parts) };
      case 'TupleExpression':
        return { kind: 'tuple', ...position, items: this.items(parts) };
      case 'SetExpression':
        return { kind: 'set', ...position, items: this.items(parts) };
      case 'DictionaryExpression':
        return { kind: 'dict', ...position, entries: this.entries(parts) };
      case 'UnaryExpression':
        if (this.textOf(required(parts[0])) === 'not') return this.logical(node);
        return { kind: 'other', ...position, what: node.name, children: this.within(parts) };
      case 'BinaryExpression': {
        if (this.isLogical(node)) return this.logical(node);
        const operator = parts.slice(1, -1).map((part) => this.textOf(part)).join(' ');
        const [left, right] = [required(parts[0]), required(parts.at(-1))];
        return { kind: 'binary', ...position, operator, left: this.expression(left), right: this.expression(right) };
      }
      case 'AwaitExpression':
        return { kind: 'await', ...position, value: this.joined(parts.slice(1)) };
      case 'NamedExpression': {
        const [target, value] = [required(parts[0]), required(parts[2])];
        return { kind: 'named', ...position, target: this.expression(target), value: this.expression(value) };
      }
      default:
        return { kind: 'other', ...position, what: node.name, children: this.within(parts) };
    }
  }

  private isLogical(node: Node): boolean {
    return node.name === 'BinaryExpression' && node.firstChild?.nextSibling !== null && ['and', 'or'].includes(this.textOf(required(node.firstChild?.nextSibling ?? undefined)));
  }

  /**
   * `not a and b` is `(not a) and b` to Python, and `not (a and b)` to the
   * grammar: the words of a chain are put together again by their precedence.
   */
  private logical(node: Node): Expression {
    const chain: (Node | 'and' | 'or')[] = [];
    const nots = new Set<Node>();
    const flatten = (each: Node): void => {
      const parts = this.sound(each);
      const [first, second] = parts;
      if (this.isLogical(each)) {
        flatten(required(first));
        chain.push(this.textOf(required(second)) === 'and' ? 'and' : 'or');
        flatten(required(parts.at(-1)));
      } else if (each.name === 'UnaryExpression' && first !== undefined && this.textOf(first) === 'not') {
        nots.add(each);
        chain.push(each);
        flatten(required(parts.at(-1)));
      } else chain.push(each);
    };
    flatten(node);
    let at = 0;
    const operand = (): Expression => {
      const each = chain[at];
      at += 1;
      if (each === undefined || typeof each === 'string') throw new Unreadable();
      return nots.has(each) ? { kind: 'other', ...this.position(each), what: 'NotExpression', children: [operand()] } : this.expression(each);
    };
    const joined = (operator: 'and' | 'or', part: () => Expression): Expression => {
      let left = part();
      while (chain[at] === operator) {
        at += 1;
        const { line, column } = left;
        left = { kind: 'binary', line, column, operator, left, right: part() };
      }
      return left;
    };
    return joined('or', () => joined('and', operand));
  }

  private member(node: Node, parts: readonly Node[], position: Position): Expression {
    const [object, second, name] = parts;
    // `5.` and `5.e3`: the grammar takes the dot of a number for that of an attribute.
    if (object?.name === 'Number') return { kind: 'number', ...position, text: this.textOf(node) };
    const value = this.expression(required(object));
    if (second?.name === 'Subscript') {
      return { kind: 'subscript', ...position, object: value, indexes: this.items(this.sound(second)) };
    }
    return { kind: 'attribute', ...position, object: value, name: this.textOf(required(name)) };
  }

  private entries(parts: readonly Node[]): DictEntry[] {
    const out: DictEntry[] = [];
    let key: Expression | undefined;
    let spread = false;
    for (const part of parts) {
      if (LAYOUT.has(part.name)) continue;
      if (part.name === '**') {
        spread = true;
        continue;
      }
      const value = this.expression(part);
      if (key === undefined && !spread) {
        key = value;
        continue;
      }
      out.push(key === undefined ? { value } : { key, value });
      key = undefined;
      spread = false;
    }
    return out;
  }

  /** One string, or several side by side. */
  private string(literals: readonly Node[], position: Position): Expression {
    const parts: (string | Expression)[] = [];
    let bytes = false;
    const add = (text: string): void => {
      const last = parts.at(-1);
      if (typeof last === 'string') parts[parts.length - 1] = last + text;
      else if (text !== '') parts.push(text);
    };
    for (const node of literals) {
      const literal = required(literalOf(this.textOf(node)));
      if (!literal.closed) throw new Unreadable();
      bytes ||= literal.prefix.includes('b');
      const formatted = node.name === 'FormatString';
      let from = node.from + literal.from;
      const plain = (to: number): void => {
        const text = unescaped(this.text.slice(from, to), literal.prefix);
        add(formatted ? text.replaceAll('{{', '{').replaceAll('}}', '}') : text);
      };
      for (const hole of this.sound(node)) {
        if (hole.name !== 'FormatReplacement') continue;
        plain(hole.from);
        parts.push(this.hole(hole));
        from = hole.to;
      }
      plain(node.from + literal.to);
    }
    if (named(literals, 'FormatString') !== undefined) return { kind: 'fstring', ...position, parts };
    const [value] = parts;
    return { kind: 'string', ...position, value: typeof value === 'string' ? value : '', bytes };
  }

  /** What an f-string puts in. How it is formatted changes the text, so a formatted value is `other`. */
  private hole(node: Node): Expression {
    const parts = this.sound(node);
    const value = this.joined(parts.filter((part) => !FORMATS.has(part.name)));
    const formats = parts.filter((part) => FORMATS.has(part.name));
    if (formats.length === 0) return value;
    const children = [value, ...this.within(formats)];
    return { kind: 'other', line: value.line, column: value.column, what: 'FormatReplacement', children };
  }
}

const lineOffsets = (text: string): number[] => {
  const out = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) out.push(at + 1);
  return out;
};

const brokenIn = (body: readonly Statement[]): BrokenStatement[] => {
  const out: BrokenStatement[] = [];
  walk(body, (node) => {
    if (node.kind === 'broken') out.push(node);
  });
  return out;
};

/**
 * The parser cuts what stands deeper than some thousands of its states, and
 * what it leaves is an error in a tree at least this deep. No statement anyone
 * wrote by hand is.
 */
const CUT_DEPTH = 400;

/** The lines where the tree of a text gets that deep. */
const deepLines = (text: string): number[] => {
  const lines: number[] = [];
  const cursor = parser.parse(text).cursor();
  let depth = 0;
  let line = 1;
  let at = 0;
  for (;;) {
    if (depth === CUT_DEPTH) {
      for (; at < cursor.from; at += 1) if (text.charCodeAt(at) === 10) line += 1;
      if (lines.at(-1) !== line) lines.push(line);
    }
    if (cursor.firstChild()) {
      depth += 1;
      continue;
    }
    while (!cursor.nextSibling()) {
      if (!cursor.parent()) return lines;
      depth -= 1;
    }
  }
};

const BYTE_ORDER_MARK = '\ufeff';

/**
 * A form feed is white space, and one at the front of a line starts its
 * indentation again. The grammar knows neither. One among other text of a line
 * with a quote may be a string's, and stays.
 */
const withoutFormFeeds = (text: string): string =>
  text.includes('\f')
    ? text.replace(/^[ \t]*\f[ \t\f]*?(?=[^ \t\f]|$)|^[^"'\n]*\f[^"'\n]*$/gm, (line) =>
        /^[ \t\f]*$/.test(line) ? line.slice(line.lastIndexOf('\f') + 1) : line.replaceAll('\f', ' '),
      )
    : text;

/** Reads the text of one file. A line ends the same whichever way the file ends it. */
export const parseModule = (source: string): Module => {
  const unmarked = source.startsWith(BYTE_ORDER_MARK) ? source.slice(BYTE_ORDER_MARK.length) : source;
  const text = withoutFormFeeds(unmarked.replace(/\r\n?/g, '\n'));
  const lines = lineOffsets(text);
  const whole = new Reading(text, 0, lines).module();
  if (brokenIn(whole).length === 0) return { body: whole, broken: [] };

  const starts = chunkStarts(text);
  const body = starts.flatMap((start, i) => new Reading(text.slice(start, starts[i + 1]), start, lines).module());
  const deep = deepLines(text);
  const broken = brokenIn(body).map((each): BrokenStatement =>
    deep.some((line) => line >= each.line && line <= each.endLine) ? { ...each, deep: true } : each,
  );
  return { body, broken };
};
