/**
 * Which `with` may stop an exception raised inside it and go on behind it, so
 * that its body ran as far as any of its lines: `suppress(…)`, and what is like
 * it. One answer for everybody who follows the lines of a body.
 *
 * Told by names alone, over all files before any of them is walked. Those that
 * count are the ones listed here and those of the service that are seen to do
 * so; a file, a session, a lock, a client and whatever else is not known lets
 * the exception through, as nearly all of them do.
 */
import { pathOf } from './annotations.js';
import { dropsIn, mayEnd } from './catching.js';
import type { Modules } from './modules.js';
import { lastOf } from './survey.js';
import { walk, type CallExpression, type ClassStatement, type Expression, type FunctionStatement, type Statement } from './syntax/index.js';

type With = Extract<Statement, { kind: 'with' }>;

/** Of other packages. What `tenacity` and `stamina` loop over is one for each attempt. */
const LISTED: ReadonlySet<string> = new Set(
  (
    'contextlib.suppress pytest.raises exceptiongroup.catch exceptiongroup.suppress anyio.move_on_after anyio.move_on_at anyio.CancelScope trio.move_on_after trio.move_on_at trio.CancelScope ' +
    'tenacity.Retrying tenacity.AsyncRetrying stamina.retry_context'
  ).split(' '),
);
/** Functions of other packages that raise, whatever they are handed. */
const RAISES: ReadonlySet<string> = new Set('flask.abort quart.abort bottle.abort werkzeug.exceptions.abort sys.exit pytest.fail pytest.skip pytest.exit pytest.xfail'.split(' '));
/** `with self.assertRaises(ValueError):`. */
const ASSERTS = /^assertRaises(?:Regex)?$/;
/** What the `__exit__` of another gives, or a call that ends something, is no answer of its own. */
const ENDS = /^(?:__a?exit__|a?close|release|disconnect|shutdown|stop|commit|rollback)$/;
const EXITS: ReadonlySet<string> = new Set(['__exit__', '__aexit__']);
/** Those that are made of others, which are made of others. */
const MAX_ROUNDS = 6;

const found = new WeakSet<Statement>();

/** Whether what is behind a `with` may run though its body did not run to its end. */
export const swallows = (statement: With): boolean => found.has(statement);

const bare = (value: Expression): Expression => (value.kind === 'await' || value.kind === 'named' ? bare(value.value) : value);

/** Whether an `__exit__` may say that the exception is dealt with. */
export const saysHandled = ({ body, parameters }: FunctionStatement): boolean => {
  let does = false;
  const raised = parameters.slice(1).map(({ name }) => name);
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    const value = node.kind === 'return' && node.value !== undefined ? bare(node.value) : undefined;
    does ||= value !== undefined && !(value.kind === 'constant' && value.text !== 'True') && !(value.kind === 'call' && ENDS.test(lastOf(value.callee))) && !saysNothingRaised(value, raised);
    return true;
  });
  return does;
};

/** `return kind is None`, which is true where there was no exception to deal with. */
const saysNothingRaised = (value: Expression, raised: readonly string[]): boolean =>
  value.kind === 'binary' && value.operator === 'is' && value.left.kind === 'name' && raised.includes(value.left.id) && value.right.kind === 'constant' && value.right.text === 'None';

/** Whether an exception raised where a function yields may end in it. */
const stopsAtYield = ({ body }: FunctionStatement, raises: (call: CallExpression) => boolean): boolean => {
  let stops = false;
  const yields = (inner: readonly Statement[]): boolean => {
    let does = false;
    walk(inner, (node) => {
      does ||= node.kind === 'other' && node.what.startsWith('Yield');
      return node.kind !== 'function' && node.kind !== 'class';
    });
    return does;
  };
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'with') stops ||= swallows(node) && yields(node.body);
    if (node.kind === 'try') stops ||= yields(node.body) && (dropsIn(node.finalBody) !== 'never' || node.handlers.some((each) => mayEnd(each.body, { isReturnToo: true, raises })));
    return true;
  });
  return stops;
};

interface Given {
  readonly file: string;
  readonly target: Expression;
  readonly value: Expression;
}

/** Finds them all, each once. */
export class Swallowing {
  readonly #withs: { readonly file: string; readonly statement: With }[] = [];
  readonly #given: Given[] = [];
  readonly #functions: { readonly file: string; readonly key: string; readonly fn: FunctionStatement }[] = [];
  readonly #classes = new Map<string, { readonly file: string; readonly statement: ClassStatement }>();
  /** What makes one, or is one: `file name` for a name of a file, `.name` for what is kept on something. */
  readonly #known = new Set<string>();
  /** The last names of those, since nearly every name is none of them. */
  readonly #names = new Set([...LISTED].map((path) => path.slice(path.lastIndexOf('.') + 1)));

  constructor(private readonly modules: Modules) {}

  add(file: string, body: readonly Statement[]): void {
    const visit = (all: readonly Statement[], owner: ClassStatement | undefined): void =>
      walk(all, (node) => {
        if (node.kind === 'class') {
          this.#classes.set(`${file} ${node.name}`, { file, statement: node });
          visit(node.body, node);
          return false;
        }
        if (node.kind === 'function') {
          this.#functions.push({ file, key: owner === undefined ? `${file} ${node.name}` : `.${node.name}`, fn: node });
          visit(node.body, undefined);
          return false;
        }
        if (node.kind === 'with') this.#withs.push({ file, statement: node });
        if (node.kind === 'assignment' && node.value !== undefined) for (const target of node.targets) this.#given.push({ file, target, value: node.value });
        if (node.kind === 'for') this.#given.push({ file, target: node.target, value: node.iterable });
        return true;
      });
    visit(body, undefined);
  }

  find(): void {
    if (this.#withs.length === 0) return;
    for (const [key, { file, statement }] of this.#classes) if (this.#exits(file, statement, MAX_ROUNDS)) this.#keep(key);
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = this.#known.size;
      this.#rename();
      for (const { file, statement } of this.#withs) if (statement.items.some(({ value }) => this.#isOne(file, value))) found.add(statement);
      for (const { file, key, fn } of this.#functions) if (!this.#known.has(key) && this.#gives(file, fn)) this.#keep(key);
      for (const { file, target, value } of this.#given) {
        if ((target.kind === 'name' || target.kind === 'attribute') && this.#isOne(file, value)) this.#keep(target.kind === 'name' ? `${file} ${target.id}` : `.${target.name}`);
      }
      // The names found in the last round are looked for in one more.
      if (this.#known.size === before && round > 0) return;
    }
  }

  #keep(key: string): void {
    this.#known.add(key);
    this.#names.add(key.slice(Math.max(key.lastIndexOf(' '), key.lastIndexOf('.')) + 1));
  }

  /** `from contextlib import suppress as quiet`. */
  #rename(): void {
    for (const [name, path] of this.modules.survey.renamed()) if (this.#names.has(path.slice(path.lastIndexOf('.') + 1))) this.#names.add(name);
  }

  #gives(file: string, fn: FunctionStatement): boolean {
    if (fn.decorators.some((each) => /^(?:async)?contextmanager$/.test(lastOf(each)))) return stopsAtYield(fn, (call) => this.#raises(file, call));
    let gives = false;
    walk(fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      gives ||= node.kind === 'return' && node.value !== undefined && this.#isOne(file, node.value);
      return true;
    });
    return gives;
  }

  /** Whether a call never comes back: `abort(400)`, or a function of the service that only raises. */
  #raises(file: string, { callee }: CallExpression): boolean {
    const paths = this.#pathsOf(file, callee);
    return paths.some((path) => RAISES.has(path) || (callee.kind === 'name' && this.#functions.some(({ key, fn }) => key === path && !fn.async && !mayEnd(fn.body, { isReturnToo: true }))));
  }

  /** Whether a class has an `__exit__` that may do so, itself or from one it is built on. */
  #exits(file: string, { body, bases }: ClassStatement, steps: number): boolean {
    const own = body.filter((each): each is FunctionStatement => each.kind === 'function' && EXITS.has(each.name));
    if (own.length > 0) return own.some(saysHandled);
    if (steps === 0) return false;
    return bases.some((each) =>
      this.#pathsOf(file, each).some((path) => {
        const base = this.#classes.get(path);
        return LISTED.has(path) || (base !== undefined && base.statement.body !== body && this.#exits(base.file, base.statement, steps - 1));
      }),
    );
  }

  #isOne(file: string, value: Expression): boolean {
    const own = bare(value);
    if (own.kind === 'binary') return (own.operator === 'or' || own.operator === 'and') && (this.#isOne(file, own.left) || this.#isOne(file, own.right));
    if (own.kind === 'other' && own.what === 'ConditionalExpression') return own.children.some((each, i) => i !== 1 && 'kind' in each && this.#isOne(file, each as Expression));
    const on = own.kind === 'call' ? own.callee : own;
    if (on.kind !== 'name' && on.kind !== 'attribute') return false;
    const last = lastOf(on);
    if (on.kind === 'attribute' && ASSERTS.test(last)) return true;
    return this.#names.has(last) && this.#pathsOf(file, on).some((path) => LISTED.has(path) || this.#known.has(path));
  }

  /** What a name may be of: a name of a file, something kept under it, or a path of another package. */
  #pathsOf(file: string, value: Expression, steps = MAX_ROUNDS): readonly string[] {
    const path = pathOf(value);
    if (path === undefined) return value.kind === 'attribute' ? [`.${value.name}`] : [];
    const [front = '', ...rest] = path.split('.');
    const kept = rest.length === 0 || this.#isOfAnother(file, front) ? [] : [`.${rest.at(-1) ?? ''}`];
    return [...this.#named(file, front, rest, steps), ...kept];
  }

  /** Whether a name is what another package brings, or made by it, so that no class of the service has what is under it: `db = SQLAlchemy()`. */
  #isOfAnother(file: string, front: string, steps = MAX_ROUNDS): boolean {
    const { survey } = this.modules;
    const imported = survey.importsOf(file, front);
    if (steps === 0) return false;
    if (imported.length > 0) {
      return imported.every((path) => {
        const all = this.modules.locate(path, file);
        return all.length === 0 ? !path.startsWith('.') : all.every((at) => at.name !== undefined && (at.file !== file || at.name !== front) && this.#isOfAnother(at.file, at.name, steps - 1));
      });
    }
    const given = this.#given.filter((each) => each.file === file && each.target.kind === 'name' && each.target.id === front);
    return given.length > 0 && given.every(({ value }) => {
      const by = bare(value);
      const [from] = by.kind === 'call' ? (pathOf(by.callee)?.split('.') ?? []) : [];
      return from !== undefined && from !== front && survey.importsOf(file, from).length > 0 && this.#isOfAnother(file, from, steps - 1);
    });
  }

  #named(file: string, front: string, rest: readonly string[], steps: number): readonly string[] {
    const { survey } = this.modules;
    const imported = survey.importsOf(file, front);
    const own = rest.length === 0 ? [`${file} ${front}`] : [];
    if (steps === 0) return own;
    const stars = imported.length === 0 && rest.length === 0 && !this.#classes.has(`${file} ${front}`) ? survey.starsOf(file).map((module) => `${module}${module.endsWith('.') ? '' : '.'}${front}`) : [];
    return [
      ...own,
      ...[...imported.map((path) => [path, ...rest].join(path.endsWith('.') ? '' : '.')), ...stars].flatMap((whole) => {
        const all = this.modules.locate(whole, file).flatMap((at) => (at.name === undefined ? [] : at.file === file ? [`${file} ${at.name}`] : this.#named(at.file, at.name, [], steps - 1)));
        return all.length === 0 ? [whole] : all;
      }),
    ];
  }
}
