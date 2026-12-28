/**
 * What is said anywhere in a service about a name (P436), gathered before a
 * line of it is walked: which functions have to do with routes, what is changed
 * in place, and what is used at all. All by the bare name, so an answer here is
 * never more than "may be".
 */
import { importsOf } from './scope.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type FunctionStatement, type Module, type SyntaxNode } from './syntax/index.js';

/** Methods that change what they are called on. */
const CHANGES: ReadonlySet<string> = new Set(
  'append extend insert remove pop clear update setdefault add discard sort reverse popitem appendleft extendleft'.split(' '),
);

const VERB = /^(get|post|put|patch|delete|head|options|trace|route|websocket|websocket_route|api_route)$/;
const REGISTERS = /^(include_router|add_api_route|add_api_websocket_route|add_route|add_websocket_route|mount|api_route|routes)$/;
const MAKES = /(FastAPI|APIRouter)$/;

/** A body as small as this is read for what it gives back, whatever it is about. */
const SMALL = 60;

export const lastOf = (expression: Expression): string =>
  expression.kind === 'name' ? expression.id : expression.kind === 'attribute' ? expression.name : expression.kind === 'subscript' ? lastOf(expression.object) : '';

/** `orders.routes.add` as written, and `.add` where the front of it is no name. */
const dotted = (expression: Expression): string => {
  if (expression.kind === 'name') return expression.id;
  return expression.kind === 'attribute' ? `${dotted(expression.object)}.${expression.name}` : '';
};

/** What a function does, and how it can be called: a method only on something. */
interface Doing {
  readonly fn: FunctionStatement;
  /** How a call of it is told: by its file and name, and a method by its name alone. */
  readonly names: readonly string[];
  readonly file: string;
  readonly calls: ReadonlySet<string>;
  readonly direct: boolean;
}

/** `return router.get(path)`, a helper that gives the decorator of a route. `return cache.get(key)` is no such thing. */
const givesDecorator = (value: Expression | undefined): boolean => {
  if (value?.kind !== 'call' || value.callee.kind !== 'attribute' || !VERB.test(value.callee.name)) return false;
  const path = value.args[0] ?? value.keywords.find(({ name }) => name === 'path')?.value;
  const [front] = path?.kind === 'fstring' ? path.parts : [];
  const isAddress = (path?.kind === 'string' && path.value.startsWith('/')) || (typeof front === 'string' && front.startsWith('/'));
  return isAddress || /app|api|router/i.test(lastOf(value.callee.object));
};

/** How the handler of an exception may answer 401 or 403: it says one of them, or no status at all; or it hands on the one it is given. */
const refusesBy = (fn: FunctionStatement): 'itself' | 'handing' | undefined => {
  let own = false;
  let hands = false;
  let says = false;
  walk(fn.body, (node) => {
    own ||= (node.kind === 'number' && /^40[13]$/.test(node.text)) || (node.kind === 'attribute' && /(^|_)(401|403|UNAUTHORIZED|FORBIDDEN)(_|$)/.test(node.name));
    hands ||= node.kind === 'attribute' && /(^|_)(status|status_code)$/.test(node.name);
    says ||= (node.kind === 'number' && /^[2-5]\d\d$/.test(node.text)) || (node.kind === 'attribute' && /^HTTP_\d+_/.test(node.name));
  });
  if (own) return 'itself';
  return hands ? 'handing' : says ? undefined : 'itself';
};

const isRegistering = (node: SyntaxNode): boolean => {
  if (node.kind === 'name') return MAKES.test(node.id);
  if (node.kind === 'attribute') return REGISTERS.test(node.name) || MAKES.test(node.name);
  if (node.kind === 'function' || node.kind === 'class') {
    return node.decorators.some((each) => each.kind === 'call' && each.callee.kind === 'attribute' && VERB.test(each.callee.name));
  }
  if (node.kind === 'return') return givesDecorator(node.value);
  if (node.kind !== 'call') return false;
  // `app.host(…)`, where `request.url.host` is a text; `app.get("/x")(handler)`.
  if (node.callee.kind === 'attribute') return node.callee.name === 'host' || node.callee.name === 'add_middleware';
  return node.callee.kind === 'call' && node.callee.callee.kind === 'attribute' && VERB.test(node.callee.callee.name);
};

const doingOf = (fn: FunctionStatement, names: readonly string[], file: string): Doing => {
  const calls = new Set<string>();
  let direct = false;
  walk(fn.body, (node) => {
    direct ||= isRegistering(node);
    if (node.kind === 'call') calls.add(dotted(node.callee));
  });
  return { fn, names, calls, direct, file };
};

/** Whether a body is a few lines at most. */
export const isSmall = (fn: FunctionStatement): boolean => {
  let count = 0;
  walk(fn.body, () => {
    count += 1;
    return count <= SMALL;
  });
  return count <= SMALL;
};

/** Whether an exception is one of Python's own, by how it is called. */
export const isPythons = (name: string): boolean => /^(Base)?Exception$|^[A-Z]\w*(Error|Warning|Iteration|Interrupt|Exit)$/.test(name) && PYTHONS.has(name);

const PYTHONS: ReadonlySet<string> = new Set(
  (
    'BaseException Exception ArithmeticError AssertionError AttributeError BlockingIOError BrokenPipeError BufferError ChildProcessError ConnectionAbortedError ConnectionError ' +
    'ConnectionRefusedError ConnectionResetError EOFError EnvironmentError FileExistsError FileNotFoundError FloatingPointError IOError ImportError IndexError InterruptedError ' +
    'IsADirectoryError KeyError LookupError MemoryError ModuleNotFoundError NameError NotADirectoryError NotImplementedError OSError OverflowError PermissionError ProcessLookupError ' +
    'RecursionError ReferenceError RuntimeError StopAsyncIteration StopIteration SyntaxError SystemError TimeoutError TypeError UnboundLocalError UnicodeDecodeError UnicodeEncodeError ' +
    'UnicodeError ValueError ZeroDivisionError'
  ).split(' '),
);

/** What some of Python's exceptions are built on; every other of them is on `Exception` alone. */
const ABOVE: Readonly<Record<string, string>> = {
  KeyError: 'LookupError',
  IndexError: 'LookupError',
  UnicodeError: 'ValueError',
  UnicodeDecodeError: 'UnicodeError',
  UnicodeEncodeError: 'UnicodeError',
  ZeroDivisionError: 'ArithmeticError',
  OverflowError: 'ArithmeticError',
  FloatingPointError: 'ArithmeticError',
  ModuleNotFoundError: 'ImportError',
  UnboundLocalError: 'NameError',
  NotImplementedError: 'RuntimeError',
  RecursionError: 'RuntimeError',
  ConnectionError: 'OSError',
  ConnectionAbortedError: 'ConnectionError',
  ConnectionRefusedError: 'ConnectionError',
  ConnectionResetError: 'ConnectionError',
  BrokenPipeError: 'ConnectionError',
  BlockingIOError: 'OSError',
  ChildProcessError: 'OSError',
  FileExistsError: 'OSError',
  FileNotFoundError: 'OSError',
  InterruptedError: 'OSError',
  IsADirectoryError: 'OSError',
  NotADirectoryError: 'OSError',
  PermissionError: 'OSError',
  ProcessLookupError: 'OSError',
  TimeoutError: 'OSError',
};
/** One thing by two names. */
const ALSO: Readonly<Record<string, string>> = { IOError: 'OSError', EnvironmentError: 'OSError' };

/** One of Python's exceptions, and each it is built on. */
export const pythonsAbove = (name: string): readonly string[] => {
  const own = ALSO[name] ?? name;
  if (own === 'BaseException') return [own];
  if (own === 'Exception') return [own, 'BaseException'];
  return [own, ...pythonsAbove(ABOVE[own] ?? 'Exception')];
};

const OVERRIDES = 'dependency_overrides';

/** The keys of a dict written out; `undefined` for what is not read. */
const keysOf = (value: Expression): readonly (Expression | undefined)[] => (value.kind === 'dict' ? value.entries.map(({ key }) => key) : [undefined]);

export class Survey {
  readonly #doing: Doing[] = [];
  /** What each file imports, by the name it has there, every one a name is given in the order they are written. */
  readonly #imports = new Map<string, ReadonlyMap<string, readonly string[]>>();
  readonly #functions = new Set<string>();
  readonly #set: { readonly file: string; readonly path: string }[] = [];
  #setIn: ReadonlySet<string> | undefined;
  /** The modules each file imports everything of, without naming it. */
  readonly #stars = new Map<string, string[]>();
  #renamed: readonly (readonly [string, string])[] | undefined;
  readonly #used = new Set<string>();
  readonly #changed = new Set<string>();
  readonly #given = new Set<string>();
  /** The exceptions a handler makes a refusal of, each by its name as written and its file. */
  readonly #handlers: { readonly file: string; readonly path: string; readonly by: string | FunctionStatement }[] = [];
  #refusals: Survey['answered'] | undefined;
  /** What is put in the place of in `app.dependency_overrides`, as written; empty where that was not read. */
  readonly overrides: { readonly file: string; readonly path: string }[] = [];
  /** Functions a type of a field is checked by: `AfterValidator(check)`. */
  readonly validators = new Set<string>();
  #concerned: ReadonlySet<FunctionStatement> | undefined;

  constructor(private readonly locate: (path: string, file: string) => readonly { readonly file: string; readonly name?: string }[]) {}

  add(file: string, { body }: Module): void {
    const imports = new Map<string, string[]>();
    walk(body, (node) => {
      if (node.kind === 'import' || node.kind === 'from-import') {
        for (const [name, path] of importsOf(node)) {
          const had = imports.get(name);
          if (had === undefined) imports.set(name, [path]);
          else if (had.at(-1) !== path) had.push(path);
        }
        if (node.kind === 'from-import' && node.star) this.#stars.set(file, [...this.starsOf(file), '.'.repeat(node.level) + node.module]);
      }
    });
    this.#imports.set(file, imports);
    this.#visit(body, file, undefined);
  }

  #visit(nodes: readonly SyntaxNode[], file: string, owner: { readonly name: string; readonly making: boolean } | undefined): void {
    for (const node of nodes) {
      this.#note(node, owner?.making === true, file);
      if (node.kind === 'class') this.#visit(childrenOf(node), file, { name: node.name, making: false });
      else if (node.kind === 'function') {
        const isMaker = node.name === '__init__' && owner !== undefined;
        const name = isMaker ? owner.name : node.name;
        this.#functions.add(name);
        this.#doing.push(doingOf(node, owner === undefined || isMaker ? [`${file}:${name}`, `*${name}`] : [`.${name}`], file));
        this.#visit(childrenOf(node), file, isMaker ? { name: owner.name, making: true } : undefined);
      } else {
        this.#visit(childrenOf(node), file, isStatement(node) ? owner : owner?.making === true ? owner : undefined);
      }
    }
  }

  #note(node: SyntaxNode, making: boolean, file: string): void {
    if (node.kind === 'name') this.#used.add(node.id);
    else if (node.kind === 'attribute') this.#used.add(node.name);
    else if (node.kind === 'string') {
      // `uvicorn.run("shop.main:create_app", factory=True)`.
      const [, name] = /[:.](\w+)(?:\(\))?$/.exec(node.value) ?? [];
      if (name !== undefined) this.#used.add(name);
    } else if (node.kind === 'call') this.#calls(node, file);
    else if (node.kind === 'function') {
      for (const each of node.decorators) if (each.kind === 'call' && lastOf(each.callee) === 'exception_handler') this.#answers(each.args[0], file, node);
    }
    else if (node.kind === 'augmented') this.#changed.add(lastOf(node.target));
    else if (node.kind === 'assignment' && node.value !== undefined) {
      for (const target of node.targets) {
        if (target.kind === 'subscript' && lastOf(target.object) === OVERRIDES) this.#overrides(target.indexes, file);
        if (target.kind === 'attribute' && target.name === OVERRIDES) this.#overrides(keysOf(node.value), file);
        if (target.kind === 'subscript') this.#changed.add(lastOf(target.object));
        const isOwn = target.kind === 'attribute' && target.object.kind === 'name' && target.object.id === 'self';
        if (target.kind === 'attribute' && !(making && isOwn)) {
          this.#given.add(target.name);
          this.#set.push({ file, path: dotted(target) });
        }
      }
    } else if (node.kind === 'other' && node.what === 'DeleteStatement') {
      for (const each of node.children) if (each.kind === 'subscript') this.#changed.add(lastOf(each.object));
    }
  }

  #answers(type: Expression | undefined, file: string, by: string | FunctionStatement): void {
    if (type === undefined) return;
    for (const each of type.kind === 'tuple' || type.kind === 'list' ? type.items : [type]) this.#handlers.push({ file, path: each.kind === 'number' ? each.text : dotted(each), by });
  }

  /** Every exception a handler may make a refusal of, as written in its file; `hands` where that is for the exception to say. */
  get answered(): readonly { readonly file: string; readonly path: string; readonly hands: boolean }[] {
    this.#refusals ??= this.#handlers.flatMap(({ file, path, by }) => {
      // A handler handed over by its name is read where there is only one of it.
      const all = typeof by === 'string' ? this.#doing.filter(({ fn }) => fn.name === by).map(({ fn }) => fn) : [by];
      const [only] = all;
      const how = only === undefined || all.length > 1 ? 'itself' : refusesBy(only);
      return how === undefined ? [] : [{ file, path, hands: how === 'handing' }];
    });
    return this.#refusals;
  }

  /** The path a name of a file was imported by, at any depth of it: the last where there are several. */
  importedIn(file: string, name: string): string | undefined {
    return this.#imports.get(file)?.get(name)?.at(-1);
  }

  /** Every path a name of a file is imported by, at any depth of it. */
  importsOf(file: string, name: string): readonly string[] {
    return this.#imports.get(file)?.get(name) ?? [];
  }

  /** The modules a file imports everything of. */
  starsOf(file: string): readonly string[] {
    return this.#stars.get(file) ?? [];
  }

  /** Each name that is imported under another, and the path it is of. */
  renamed(): readonly (readonly [name: string, path: string])[] {
    this.#renamed ??= [...this.#imports.values()].flatMap((each) => [...each].flatMap(([name, paths]) => paths.flatMap((path) => (path === name || path.endsWith(`.${name}`) ? [] : [[name, path] as const]))));
    return this.#renamed;
  }

  /** The paths one file imports. */
  pathsOf(file: string): readonly string[] {
    return [...(this.#imports.get(file)?.values() ?? [])].flat();
  }

  get paths(): readonly string[] {
    return [...this.#imports.values()].flatMap((each) => [...each.values()].flat());
  }

  #overrides(keys: readonly (Expression | undefined)[], file: string): void {
    for (const key of keys) this.overrides.push({ file, path: key === undefined ? '' : dotted(key) });
  }

  #calls({ callee, args, keywords }: CallExpression, file: string): void {
    if (callee.kind === 'attribute' && lastOf(callee.object) === OVERRIDES && (callee.name === 'update' || callee.name === 'setdefault')) this.#overrides(callee.name === 'update' ? args.flatMap(keysOf) : args.slice(0, 1), file);
    if (/^(After|Before|Wrap|Plain)Validator$/.test(lastOf(callee))) for (const each of args.slice(0, 1)) this.validators.add(lastOf(each));
    if (lastOf(callee) === 'add_exception_handler') this.#answers(args[0] ?? keywords[0]?.value, file, lastOf(args[1] ?? keywords.at(-1)?.value ?? callee));
    for (const { name, value } of keywords) if (name === 'exception_handlers' && value.kind === 'dict') for (const { key, value: by } of value.entries) this.#answers(key, file, lastOf(by));
    if (callee.kind === 'attribute' && CHANGES.has(callee.name)) this.#changed.add(lastOf(callee.object));
    if (callee.kind !== 'name' || callee.id !== 'setattr') return;
    if (args[1]?.kind === 'string') this.#given.add(args[1].value);
  }

  /** Whether anything names it but where it is defined and imported. */
  isUsed(name: string): boolean {
    return this.#used.has(name);
  }

  /** Whether a list or a dict of this name is changed in place anywhere. */
  isChanged(name: string): boolean {
    return this.#changed.has(name);
  }

  /** Whether an attribute of this name is given a value from outside the class that has it. */
  isGiven(name: string): boolean {
    return this.#given.has(name);
  }

  /** Whether a name of a module is given another value from outside it: `settings.PREFIX = "/b"`, where that is a module. */
  isSet(file: string, name: string): boolean {
    this.#setIn ??= new Set(
      this.#set.flatMap(({ file: from, path }) => {
        const [front = '', ...rest] = path.split('.');
        return (this.#imports.get(from)?.get(front) ?? []).flatMap((imported) => this.locate([imported, ...rest].join('.'), from).flatMap((at) => (at.name === undefined ? [] : [`${at.file}:${at.name}`])));
      }),
    );
    return this.#setIn.has(`${file}:${name}`);
  }

  isFunction(name: string): boolean {
    return this.#functions.has(name);
  }

  /** Whether a function may register a route, itself or by what it calls. */
  isConcerned(fn: FunctionStatement): boolean {
    this.#concerned ??= this.#spread();
    return this.#concerned.has(fn);
  }

  /** What a call may be of: a function of the file, one it imports, or a method of that name on something else. */
  #calledBy(call: string, file: string, steps = 8): readonly string[] {
    const [front = '', ...rest] = call.split('.');
    const last = call.slice(call.lastIndexOf('.') + 1);
    const path = this.importedIn(file, front);
    if (path === undefined) return rest.length > 0 ? [`.${last}`] : [`${file}:${last}`, ...(this.#stars.has(file) ? [`*${last}`] : [])];
    const found = this.locate([path.endsWith('.') ? path.slice(0, -1) : path, ...rest].join('.'), file);
    return [
      // A method of something imported: `service.register(app)`.
      ...(rest.length > 0 ? [`.${last}`] : []),
      ...found.flatMap((at) => (at.name === undefined ? [] : at.file !== file && steps > 0 && this.#imports.get(at.file)?.has(at.name) === true ? this.#calledBy(at.name, at.file, steps - 1) : [`${at.file}:${at.name}`, ...(this.#stars.has(at.file) ? [`*${at.name}`] : [])])),
    ];
  }

  #spread(): ReadonlySet<FunctionStatement> {
    const callers = new Map<string, Doing[]>();
    for (const each of this.#doing) {
      for (const called of new Set([...each.calls].flatMap((call) => this.#calledBy(call, each.file)))) {
        const had = callers.get(called);
        if (had === undefined) callers.set(called, [each]);
        else had.push(each);
      }
    }
    const found = this.#doing.filter(({ direct }) => direct);
    const concerned = new Set(found.map(({ fn }) => fn));
    for (let each = found.pop(); each !== undefined; each = found.pop()) {
      for (const caller of each.names.flatMap((name) => callers.get(name) ?? [])) {
        if (concerned.has(caller.fn)) continue;
        concerned.add(caller.fn);
        found.push(caller);
      }
    }
    return concerned;
  }
}
