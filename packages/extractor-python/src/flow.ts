/**
 * Which applications can be what a mount is handed (P435).
 *
 * `for path, sub in SUBS: app.mount(path, sub)` serves an application at an
 * address nobody wrote next to it. Drawing its routes where it is made would
 * be a wrong address, so the question here is the opposite of the usual one:
 * not what a name is, but everything it could be. Names are followed back
 * through what is assigned, iterated, handed to a parameter or put in a
 * container, in every module of the service and in no order, since a list may
 * be filled anywhere.
 *
 * Only what is handed to a mount is asked about. An application handed to a
 * server, a middleware or a function that mounts nothing is not touched.
 */
import type { Modules } from './modules.js';
import { capturesOf, importsOf, namesIn } from './scope.js';
import {
  childrenOf,
  isStatement,
  walk,
  type CallExpression,
  type Expression,
  type FunctionStatement,
  type Statement,
} from './syntax/index.js';

/** What could be mounted. `open` where the source does not say all of it. */
export interface Reach {
  readonly made: ReadonlySet<Expression>;
  readonly open: boolean;
}

interface Source {
  readonly value: Expression;
  readonly scope: FlowScope;
}

interface Function {
  readonly fn: FunctionStatement;
  readonly scope: FlowScope;
  /** The class it is a method of. */
  readonly owner?: string;
}

class FlowScope {
  readonly sources = new Map<string, Source[]>();
  readonly parameters = new Map<string, { readonly of: Function; readonly index: number }>();
  readonly imports = new Map<string, string[]>();
  readonly functions = new Map<string, Function[]>();
  readonly classes = new Set<string>();
  readonly stars: string[] = [];
  /** Names a `global` or a `nonlocal` gives to the scopes around. */
  readonly passed = new Set<string>();

  constructor(
    readonly file: string,
    readonly parent?: FlowScope,
  ) {}

  binds(name: string): boolean {
    return [this.sources, this.parameters, this.imports, this.functions, this.classes].some((each) => each.has(name));
  }
}

/** Built in, and hands back at most what it is handed. */
const BUILT_IN: ReadonlySet<string> = new Set(
  (
    'abs all any bool bytes dict enumerate filter float frozenset getattr int isinstance iter len list map max min next object ' +
    'open print property range repr reversed set sorted str sum super tuple type zip __file__ __name__ self cls ' +
    'Exception ImportError KeyError RuntimeError ValueError TypeError'
  ).split(' '),
);

/** Modules that hand back whatever they are told the name of. */
const BY_NAME: ReadonlySet<string> = new Set(['importlib', 'pkgutil', 'inspect']);

/** Serves files, whatever it is handed. */
const FILES = /^(fastapi|starlette)\.staticfiles\.StaticFiles$/;

/** Methods whose arguments do not stay in what they are called on. */
const REGISTERS = /^(mount|host|include_router|add_\w+|get|post|put|patch|delete|head|options)$/;

const push = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const had = map.get(key);
  if (had === undefined) map.set(key, [value]);
  else had.push(value);
};

const argumentsOf = (call: CallExpression): Expression[] => [...call.args, ...call.keywords.map(({ value }) => value)];

const isSelf = (expression: Expression): boolean => expression.kind === 'name' && (expression.id === 'self' || expression.id === 'cls');

export class Flow {
  readonly #modules = new Map<string, FlowScope>();
  readonly #scopes = new Map<FunctionStatement, FlowScope>();
  /** What is given to an attribute of this name, of anything. */
  readonly #attributes = new Map<string, Source[]>();
  readonly #methods = new Map<string, Function[]>();
  /** The calls of what has this name, and the ones it is handed to. */
  readonly #calls = new Map<string, { readonly call: CallExpression; readonly scope: FlowScope }[]>();
  readonly #handed = new Map<string, { readonly call: CallExpression; readonly scope: FlowScope }[]>();
  /** Functions kept somewhere, to be called from who knows where. */
  readonly #kept = new Set<string>();
  readonly #puts: { readonly name: string; readonly source: Source }[] = [];
  readonly #applications = new Map<string, Expression[]>();
  readonly #made = new Set<Expression>();

  constructor(private readonly modules: Modules) {}

  add(file: string, body: readonly Statement[]): void {
    const scope = new FlowScope(file);
    this.#modules.set(file, scope);
    this.#body(body, scope, scope);
  }

  /** Says a call makes an application. All of them are said before the first question. */
  makes(file: string, call: Expression): void {
    if (this.#made.has(call)) return;
    this.#made.add(call);
    push(this.#applications, file, call);
  }

  get applications(): ReadonlySet<Expression> {
    return this.#made;
  }

  /** Every application an expression could be, written in this function of a file. */
  reach(expression: Expression, file: string, within: FunctionStatement | undefined): Reach {
    // A list filled from a function, or from another module: whose it is is known once every module was read.
    for (const { name, source } of this.#puts.splice(0)) {
      const holder = holding(name, source.scope);
      if (holder !== undefined) push(holder.sources, name, source);
      for (const path of holder?.imports.get(name) ?? []) {
        for (const at of this.modules.locate(path, source.scope.file)) {
          const target = this.#modules.get(at.file);
          if (at.name !== undefined && target !== undefined) push(target.sources, at.name, source);
        }
      }
    }
    const scope = (within === undefined ? undefined : this.#scopes.get(within)) ?? this.#modules.get(file);
    if (scope === undefined) return { made: new Set(), open: true };
    const search = new Search();
    try {
      this.#expression(expression, scope, true, search);
    } catch (error) {
      // Names given by names given by names, past what can be followed: it could be anything.
      if (!(error instanceof RangeError)) throw error;
      search.open = true;
    }
    return search;
  }

  // What is said where.

  #body(body: readonly Statement[], scope: FlowScope, outside: FlowScope, owner?: string): void {
    for (const statement of body) this.#statement(statement, scope, outside, owner);
  }

  /** `outside` is the scope a function here sees around it, which is not that of a class. */
  #statement(statement: Statement, scope: FlowScope, outside: FlowScope, owner?: string): void {
    switch (statement.kind) {
      case 'import':
      case 'from-import':
        for (const [name, path] of importsOf(statement)) push(scope.imports, name, path);
        if (statement.kind === 'from-import' && statement.star) scope.stars.push('.'.repeat(statement.level) + statement.module);
        return;
      case 'function':
        this.#function(statement, scope, outside, owner);
        return;
      case 'class': {
        scope.classes.add(statement.name);
        const inside = new FlowScope(scope.file, scope);
        this.#body(statement.body, inside, outside, statement.name);
        for (const [name, sources] of inside.sources) for (const each of sources) push(this.#attributes, name, each);
        break;
      }
      case 'assignment':
        if (statement.value !== undefined) for (const target of statement.targets) this.#bind(target, statement.value, scope);
        break;
      case 'augmented':
        this.#bind(statement.target, statement.value, scope);
        break;
      case 'for':
        this.#bind(statement.target, statement.iterable, scope);
        break;
      case 'with':
        for (const { value, target } of statement.items) if (target !== undefined) this.#bind(target, value, scope);
        break;
      case 'match':
        for (const { pattern } of statement.cases) for (const name of capturesOf(pattern)) this.#give(name, statement.subject, scope);
        break;
      default:
    }
    for (const child of childrenOf(statement)) {
      if (isStatement(child)) {
        if (statement.kind !== 'class') this.#statement(child, scope, outside, owner);
      } else {
        this.#note(child, scope, 'kept');
      }
    }
  }

  #function(fn: FunctionStatement, scope: FlowScope, outside: FlowScope, owner?: string): void {
    const own = new FlowScope(scope.file, outside);
    const known: Function = { fn, scope: own, ...(owner === undefined ? {} : { owner }) };
    this.#scopes.set(fn, own);
    if (owner === undefined) push(scope.functions, fn.name, known);
    else push(this.#methods, fn.name, known);
    fn.parameters.forEach(({ name, default: value }, index) => {
      own.parameters.set(name, { of: known, index });
      if (value !== undefined) push(own.sources, name, { value, scope: outside });
    });
    walk(fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'other' && node.what === 'ScopeStatement') for (const name of node.children.flatMap(namesIn)) own.passed.add(name);
      return true;
    });
    for (const each of fn.decorators) this.#note(each, scope, 'called');
    this.#body(fn.body, own, own);
  }

  #give(name: string, value: Expression, scope: FlowScope): void {
    push(scope.sources, name, { value, scope });
    if (!scope.passed.has(name)) return;
    for (let at = scope.parent; at !== undefined; at = at.parent) push(at.sources, name, { value, scope });
  }

  #bind(target: Expression, value: Expression, scope: FlowScope): void {
    if (target.kind === 'attribute') push(this.#attributes, target.name, { value, scope });
    else if (target.kind === 'subscript') this.#put(target.object, value, scope);
    else for (const name of namesIn(target)) this.#give(name, value, scope);
  }

  /** A value put in something: `SUBS[path] = sub`, `SUBS.append(sub)`. */
  #put(into: Expression, value: Expression, scope: FlowScope): void {
    if (into.kind === 'name') {
      if (!isSelf(into)) this.#puts.push({ name: into.id, source: { value, scope } });
    } else if (into.kind === 'attribute') {
      push(this.#attributes, into.name, { value, scope });
      this.#put(into.object, value, scope);
    } else if (into.kind === 'call') {
      this.#put(into.callee, value, scope);
    } else if (into.kind === 'subscript') {
      this.#put(into.object, value, scope);
    }
  }

  /** The calls in an expression, and how each name in it is used. */
  #note(expression: Expression, scope: FlowScope, use: 'called' | 'handed' | 'kept'): void {
    if (expression.kind === 'name' || expression.kind === 'attribute') {
      if (use === 'kept') this.#kept.add(lastOf(expression, scope));
      if (expression.kind === 'attribute') this.#note(expression.object, scope, 'called');
      return;
    }
    if (expression.kind === 'call') {
      const { callee } = expression;
      push(this.#calls, lastOf(callee, scope), { call: expression, scope });
      for (const each of argumentsOf(expression)) {
        if (each.kind === 'name' || each.kind === 'attribute') push(this.#handed, lastOf(each, scope), { call: expression, scope });
        this.#note(each, scope, 'handed');
        if (callee.kind === 'attribute' && !REGISTERS.test(callee.name)) this.#put(callee.object, each, scope);
      }
      if (callee.kind === 'name' && callee.id === 'setattr') {
        const [object, name, value] = expression.args;
        if (name?.kind === 'string' && value !== undefined) push(this.#attributes, name.value, { value, scope });
        else if (object !== undefined && value !== undefined) this.#put(object, value, scope);
      }
      this.#note(callee, scope, 'called');
      return;
    }
    if (expression.kind === 'named') this.#bind(expression.target, expression.value, scope);
    if (expression.kind === 'other' && expression.what.includes('Comprehension')) {
      // The tree does not tell its targets from its values: each name of it may be anything of it.
      for (const name of expression.children.flatMap(namesIn)) if (!scope.binds(name)) this.#give(name, expression, scope);
    }
    for (const child of childrenOf(expression)) if (!isStatement(child)) this.#note(child, scope, 'kept');
  }

  // What could be there.

  /** `whole` where the value may be the expression itself, and not only something it is made with. */
  #expression(expression: Expression, scope: FlowScope, whole: boolean, search: Search): void {
    switch (expression.kind) {
      case 'name':
        this.#name(expression.id, scope, whole, search);
        return;
      case 'attribute': {
        const paths = pathsOf(expression, scope);
        if (paths.length > 0) {
          for (const path of paths) this.#import(path, scope.file, whole, search);
          return;
        }
        const known = this.#attribute(expression.name, whole, search);
        if (!isSelf(expression.object)) this.#expression(expression.object, scope, whole, search);
        else if (!known && whole) search.open = true;
        return;
      }
      case 'call': {
        if (this.#made.has(expression)) {
          search.made.add(expression);
          return;
        }
        const { callee } = expression;
        const paths = pathsOf(callee, scope);
        if (paths.length > 0 && paths.every((path) => FILES.test(path))) return;
        if (callee.kind === 'name' && callee.id === 'getattr' && holding('getattr', scope) === undefined) {
          const [object, name] = expression.args;
          if (object !== undefined && name?.kind === 'string') {
            this.#expression({ kind: 'attribute', object, name: name.value, line: expression.line, column: expression.column }, scope, whole, search);
            return;
          }
          if (object !== undefined && isSelf(object) && whole) search.open = true;
        }
        this.#expression(callee, scope, whole, search);
        // `import_from_string("shop.admin:app")`, whoever wrote it.
        for (const each of argumentsOf(expression)) {
          if (each.kind === 'string' && /^\w+([.:]\w+)+$/.test(each.value)) this.#import(each.value.replace(':', '.'), scope.file, whole, search);
        }
        // `zip(paths, subs)` holds what it is handed; `Wrapper(sub)` is another thing, made with it.
        const holds = callee.kind === 'name' && BUILT_IN.has(callee.id);
        for (const each of argumentsOf(expression)) this.#expression(each, scope, whole && holds, search);
        return;
      }
      case 'subscript':
        this.#expression(expression.object, scope, whole, search);
        return;
      case 'dict':
        for (const { key, value } of expression.entries) {
          if (key !== undefined) this.#expression(key, scope, false, search);
          this.#expression(value, scope, whole, search);
        }
        return;
      case 'fstring':
        return;
      default:
        for (const child of childrenOf(expression)) if (!isStatement(child)) this.#expression(child, scope, whole, search);
    }
  }

  #name(name: string, from: FlowScope, whole: boolean, search: Search): void {
    const scope = holding(name, from);
    if (scope === undefined) {
      this.#unbound(name, from, whole, search);
      return;
    }
    if (!search.enter(scope, name, whole)) return;
    for (const { value, scope: at } of scope.sources.get(name) ?? []) this.#expression(value, at, whole, search);
    for (const path of scope.imports.get(name) ?? []) this.#import(path, scope.file, whole, search);
    for (const each of scope.functions.get(name) ?? []) this.#given(each, whole, search);
    const parameter = scope.parameters.get(name);
    if (parameter !== undefined) this.#parameter(parameter.of, parameter.index, whole, search);
  }

  #unbound(name: string, scope: FlowScope, whole: boolean, search: Search): void {
    if (BUILT_IN.has(name)) return;
    let found = false;
    for (const star of this.#modules.get(scope.file)?.stars ?? []) {
      for (const at of this.modules.locate(star, scope.file)) {
        const there = at.name === undefined ? this.#modules.get(at.file) : undefined;
        if (there === undefined || (!there.binds(name) && there.stars.length === 0) || !search.enter(there, `* ${name}`, whole)) continue;
        found = true;
        this.#name(name, there, whole, search);
      }
    }
    if (whole && !found) search.open = true;
  }

  #attribute(name: string, whole: boolean, search: Search): boolean {
    const sources = this.#attributes.get(name);
    const methods = this.#methods.get(name);
    if (search.enter(this.#attributes, name, whole)) {
      for (const { value, scope } of sources ?? []) this.#expression(value, scope, whole, search);
      for (const each of methods ?? []) this.#given(each, whole, search);
    }
    return sources !== undefined || methods !== undefined;
  }

  /** What a function gives back. */
  #given({ fn, scope }: Function, whole: boolean, search: Search): void {
    if (!search.enter(scope, 'return', whole)) return;
    walk(fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'return' && node.value !== undefined) this.#expression(node.value, scope, whole, search);
      if (node.kind === 'other' && node.what.startsWith('Yield')) for (const each of node.children) this.#expression(each, scope, whole, search);
      return true;
    });
  }

  #import(path: string, file: string, whole: boolean, search: Search): void {
    if (BY_NAME.has(path.split('.')[0] ?? '') || /^sys\.modules\b/.test(path)) {
      if (whole) search.open = true;
      return;
    }
    // `shop.registry.SUBS.values`: the longest front that is a module, a name of it, and what is asked of that.
    for (let end = path.length; end > 0; end = path.lastIndexOf('.', end - 1)) {
      const all = this.modules.locate(path.slice(0, end), file);
      if (all.length === 0) continue;
      for (const at of all) {
        const scope = this.#modules.get(at.file);
        // The module itself, whose attributes are asked for where nobody can follow.
        if (at.name === undefined) for (const each of this.#applications.get(at.file) ?? []) search.made.add(each);
        else if (scope === undefined) search.open ||= whole;
        else if (scope.binds(at.name)) this.#name(at.name, scope, whole, search);
        else this.#unbound(at.name, scope, whole, search);
      }
      for (const each of path.slice(end + 1).split('.')) if (each !== '') this.#attribute(each, whole, search);
      return;
    }
  }

  /** Everything a parameter is ever handed. */
  #parameter({ fn, owner }: Function, index: number, whole: boolean, search: Search): void {
    const parameter = fn.parameters[index];
    if (parameter === undefined || (owner !== undefined && index === 0 && isSelf({ kind: 'name', id: parameter.name, line: 0, column: 0 }))) return;
    const isStatic = fn.decorators.some((each) => each.kind === 'name' && each.id === 'staticmethod');
    const at = owner === undefined || isStatic ? index : index - 1;
    const names = fn.name === '__init__' && owner !== undefined ? [owner, '__init__'] : [fn.name];
    const calls = names.flatMap((name) => this.#calls.get(name) ?? []);
    for (const { call, scope: from } of calls) {
      const spread = call.args.some((each) => each.kind === 'starred') || call.keywords.some(({ name }) => name === undefined);
      const named = call.keywords.filter(({ name }) => name === parameter.name || parameter.kind === 'keyword-rest').map(({ value }) => value);
      const placed = parameter.kind === 'rest' ? call.args.slice(at) : call.args.slice(at, at + 1);
      for (const each of spread ? argumentsOf(call) : [...named, ...placed]) this.#expression(each, from, whole, search);
    }
    const handed = names.flatMap((name) => this.#handed.get(name) ?? []);
    // `partial(wire, app, sub)`, `map(wire, subs)`.
    for (const { call, scope: from } of handed) for (const each of argumentsOf(call)) this.#expression(each, from, whole, search);
    const isCalledElsewhere = fn.decorators.length > (isStatic ? 1 : 0) || names.some((name) => this.#kept.has(name));
    if (whole && (isCalledElsewhere || (calls.length === 0 && handed.length === 0))) search.open = true;
  }
}

class Search implements Reach {
  readonly made = new Set<Expression>();
  open = false;
  readonly #seen = new Map<object, Set<string>>();

  /** Whether a name is asked about for the first time. */
  enter(of: object, name: string, whole: boolean): boolean {
    const seen = this.#seen.get(of) ?? new Set<string>();
    this.#seen.set(of, seen);
    const key = `${whole ? 'whole' : 'part'} ${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }
}

/** The scope a name is of, seen from one inside it. */
const holding = (name: string, from: FlowScope): FlowScope | undefined => {
  let scope: FlowScope | undefined = from;
  while (scope !== undefined && (!scope.binds(name) || scope.passed.has(name))) scope = scope.parent;
  return scope;
};

const importsFor = (name: string, from: FlowScope): readonly string[] => {
  for (let scope: FlowScope | undefined = from; scope !== undefined; scope = scope.parent) {
    const paths = scope.imports.get(name);
    if (paths !== undefined) return paths;
    if (scope.parameters.has(name)) return [];
  }
  return [];
};

/** The dotted paths of an expression that starts at an import: one for each module it is imported from, in a branch or a `try`. */
const pathsOf = (expression: Expression, scope: FlowScope): readonly string[] => {
  if (expression.kind === 'name') return [...new Set(importsFor(expression.id, scope))];
  return expression.kind === 'attribute' ? pathsOf(expression.object, scope).map((front) => `${front}.${expression.name}`) : [];
};

/** The name of what is called, by its import and not by what it is called here. */
const lastOf = (expression: Expression, scope: FlowScope): string => {
  if (expression.kind === 'attribute') return expression.name;
  if (expression.kind !== 'name') return '';
  return importsFor(expression.id, scope).at(-1)?.split('.').at(-1) ?? expression.id;
};
