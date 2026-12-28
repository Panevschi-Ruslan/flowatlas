/**
 * A module of a FastAPI service, walked in the order it runs (P435, P436).
 *
 * An application or a router is what the name in front of the decorator means
 * at that line, by the import and never by how it is spelled. A call of a
 * function of the service is followed into its body with what it is handed, so
 * `create_app()`, `register(app)` and a loop over a list written out come to
 * the same notes as the lines written where they are called. What nobody is
 * seen calling is read on its own, with nothing known of what it is handed.
 *
 * What is found is noted, and written once every module was walked
 * (`write.ts`): a service that loses a route in silence is a service that
 * answers "nothing calls this" wrongly.
 */
import { isHttpMethod, makeSymbolId } from '@flowatlas/core';
import {
  loosened,
  amongOf,
  isPlain,
  oneOf,
  OTHER,
  UNREAD,
  type Calling,
  type ClassInfo,
  type Dependency,
  type FunctionInfo,
  type Given,
  type Handed,
  type Making,
  type Meaning,
  type Reads,
  type Registration,
} from './meaning.js';
import { dropsIn, raisesAgain, type Catching, type Caught } from './catching.js';
import { isYield } from './conditions.js';
import { givesOf, isHttpException, type Modules } from './modules.js';
import type { CallNote, JoinNote, Note, TouchNote } from './notes.js';
import { onlyWatches } from './packages.js';
import { capturesOf, importsOf, Names, namesBoundIn, namesIn, Scope } from './scope.js';
import { isSmall, lastOf } from './survey.js';
import { swallows } from './swallowing.js';
import {
  childrenOf,
  isStatement,
  walk,
  type AssignmentStatement,
  type CallExpression,
  type ClassStatement,
  type Expression,
  type FunctionStatement,
  type Module,
  type Position,
  type Statement,
} from './syntax/index.js';

const APPLICATIONS: ReadonlySet<string> = new Set(['fastapi.FastAPI', 'fastapi.applications.FastAPI']);
const ROUTERS: ReadonlySet<string> = new Set(['fastapi.APIRouter', 'fastapi.routing.APIRouter']);
/** A route that holds another application. */
const MOUNTS: ReadonlySet<string> = new Set(['fastapi.routing.Mount', 'starlette.routing.Mount', 'starlette.routing.Host']);
/** What a class built on an application or a router may define and still be one: nothing that has to do with where a route is. */
const PLACING = /^(__call__|__new__|__getattribute__|__getattr__|get|post|put|patch|delete|head|options|trace|route|websocket|websocket_route|api_route|api_websocket_route|include_router|add_api_route|add_api_websocket_route|add_route|add_websocket_route|mount|host|routes|router|prefix|build_middleware_stack|setup)$/;

/**
 * Middleware of the framework that hands a request on with the path it came
 * with, so an application inside one answers where it did.
 */
const HARMLESS =
  /^(fastapi|starlette)\.middleware\.(cors\.CORSMiddleware|gzip\.GZipMiddleware|trustedhost\.TrustedHostMiddleware|httpsredirect\.HTTPSRedirectMiddleware|sessions\.SessionMiddleware)$/;

/** What middleware is written in, where an application is made with it. */
const MIDDLEWARE = /^(fastapi|starlette)\.middleware\.Middleware$/;

const DEPENDS = /^fastapi\.(params?\.|param_functions\.)?(Depends|Security)$/;
const ANNOTATED: ReadonlySet<string> = new Set(['typing.Annotated', 'typing_extensions.Annotated']);
const OPTIONAL = 'typing.Optional';
const CAST = 'typing.cast';
const PARTIAL = 'functools.partial';
/** Says the value a field has, its first argument or `default`. */
const FIELDS: ReadonlySet<string> = new Set(['pydantic.Field', 'pydantic.fields.Field', 'dataclasses.field']);

/** Decorators that leave what a function gives back as it is. */
const TRANSPARENT: ReadonlySet<string> = new Set([
  'functools.lru_cache',
  'functools.cache',
  'functools.cached_property',
  'functools.wraps',
  'typing.no_type_check',
  'typing.override',
  'typing_extensions.override',
  'abc.abstractmethod',
]);
const BUILT_IN_MARKS: ReadonlySet<string> = new Set(['property', 'staticmethod', 'classmethod']);
const PROPERTIES: ReadonlySet<string> = new Set(['property', 'cached_property']);

/** Calls nothing comes back from. */
const EXITS: ReadonlySet<string> = new Set(['sys.exit', 'os._exit']);
/** Built in, and only says something about what it is handed. */
const TELLING: ReadonlySet<string> = new Set(['str', 'repr', 'print', 'len', 'type', 'id', 'isinstance', 'hasattr', 'bool', 'hash']);
const BUILT_IN_EXITS: ReadonlySet<string> = new Set(['exit', 'quit']);
/** Built in, and leaves a list it is handed as it is. */
const READING: ReadonlySet<string> = new Set(['sorted', 'len', 'zip', 'enumerate', 'list', 'tuple', 'set', 'frozenset', 'reversed', 'print', 'str', 'dict', 'iter', 'any', 'all', 'isinstance']);
/** Attributes of a list or a dict that leave it as it is. */
const LOOKING: ReadonlySet<string> = new Set(['items', 'values', 'keys', 'get', 'copy', 'index', 'count']);

/** Built in, and neither raises for what it is handed nor calls it. */
const SILENT: ReadonlySet<string> = new Set([
  ...TELLING,
  ...'super any all bool bytearray callable classmethod dict dir enumerate format frozenset getattr globals hex issubclass iter list locals object oct ord property range reversed set setattr slice sorted staticmethod sum tuple vars zip'.split(' '),
]);
const BUILT_INS: ReadonlySet<string> = new Set('abs aiter anext ascii bin bytes chr compile complex delattr divmod exit float input int max memoryview min next open pow quit round __import__'.split(' '));

const BUILT_IN_TYPES: ReadonlySet<string> = new Set(['str', 'bytes', 'int', 'float', 'bool', 'dict', 'list', 'set', 'frozenset', 'tuple']);

/** Decorators that are one method each. */
const VERBS: ReadonlySet<string> = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
/** The decorator that is handed its methods. */
const API_ROUTE = 'api_route';
/** The call that is handed its methods. */
const ADD_API_ROUTE = 'add_api_route';
/** Decorators that register a way in this does not draw. */
const OTHER_DECORATORS: ReadonlySet<string> = new Set(['trace', 'route', 'websocket', 'websocket_route']);

const isDecorator = (name: string): boolean => VERBS.has(name) || name === API_ROUTE || OTHER_DECORATORS.has(name);

/** Calls that add routes or move them. */
const REGISTERING: ReadonlySet<string> = new Set([
  'include_router',
  ADD_API_ROUTE,
  'add_api_websocket_route',
  'add_route',
  'add_websocket_route',
  'mount',
]);
/** The ones another library may have too. Theirs is told by a first argument that is no address. */
const SHARED_CALLS: ReadonlySet<string> = new Set(['add_route', 'add_websocket_route', 'mount']);

/** Whether no other library is known to have a method of this name. */
const isFrameworks = (name: string): boolean => name === API_ROUTE || (REGISTERING.has(name) && !SHARED_CALLS.has(name));

/** What changes the list of routes an application keeps. */
const LIST_CHANGES: ReadonlySet<string> = new Set(['append', 'extend', 'insert', 'remove', 'pop', 'clear']);

/** The ones only a list has: a dict of that name can be popped too. */
const ADDS: ReadonlySet<string> = new Set(['append', 'extend', 'insert']);

/** Where a function is handed over to be called, and the place it is handed in. */
const HANDING: ReadonlyMap<string, number> = new Map([
  ['add_task', 0],
  ['run_in_threadpool', 0],
  ['to_thread', 0],
  ['run_sync', 0],
  ['run_in_executor', 1],
]);
/** What a coroutine is handed to, to run beside what goes on. */
const STARTING: ReadonlySet<string> = new Set(['create_task', 'ensure_future', 'run_coroutine_threadsafe']);

/** Calls followed inside calls. */
const MAX_DEPTH = 10;
/** The same, for a function that has nothing to do with routes and is read for what it gives back. */
const MAX_SMALL_DEPTH = 3;
/** Calls followed in a whole service, and of those with nothing to do with routes from one function. */
const MAX_CALLS = 20_000;
const MAX_SMALL_CALLS = 200;
/** A list longer than this is not gone through one by one. */
const MAX_ITEMS = 300;

export const isKnown = ({ kind }: Meaning): boolean => kind === 'application' || kind === 'router';

/** The list of routes of an application, or of something imported that may be one. */
const isRoutes = (meaning: Meaning): boolean => meaning.kind === 'routes' || (meaning.kind === 'import' && meaning.path.endsWith('.routes'));

/** A dotted expression as written, `…` for a part that is neither a name nor an attribute. */
const written = (expression: Expression): string => {
  if (expression.kind === 'name') return expression.id;
  if (expression.kind === 'call') return `${written(expression.callee)}(…)`;
  return expression.kind === 'attribute' ? `${written(expression.object)}.${expression.name}` : '…';
};

const argumentOf = (call: CallExpression, position: number, name: string): Expression | undefined =>
  call.args[position] ?? call.keywords.find((keyword) => keyword.name === name)?.value;

const argumentsOf = (call: CallExpression): Expression[] => [...call.args, ...call.keywords.map(({ value }) => value)];

const isSpread = (call: CallExpression): boolean => call.args.some((each) => each.kind === 'starred') || call.keywords.some(({ name }) => name === undefined);

const isSelf = (expression: Expression): boolean => expression.kind === 'name' && (expression.id === 'self' || expression.id === 'cls');

const isNone = (expression: Expression): boolean => expression.kind === 'constant' && expression.text === 'None';

const EMPTY: Meaning = { kind: 'text', text: '' };

const sequence = (items: readonly Meaning[], fixed = true): Meaning => ({ kind: 'sequence', items, whole: true, fixed });

/** What all the modules of a service have in common while they are walked. */
export class Walked {
  order = 0;
  calls = 0;
  small = 0;
  /** The functions being run, each inside the one before. */
  readonly running: FunctionStatement[] = [];
}

/** One time a body runs. */
interface Frame extends Calling {
  /** What each call came to, asked once however often it is needed. */
  readonly results: Map<CallExpression, Meaning>;
  readonly returns: Meaning[];
  readonly info: FunctionInfo | undefined;
  readonly self: Meaning | undefined;
  /** Whether a call was followed here. */
  readonly followed: boolean;
  /** Whether this is the one time the calls written in a body are noted. */
  readonly noting: boolean;
  /** What may stop an exception raised at the line being read, the nearest first. */
  within: readonly Catching[];
  /** Whether that line runs once the handler has: after a `yield`. */
  after: boolean;
  /** The statements that do. */
  readonly behind: ReadonlySet<Statement>;
  /** The names exceptions were caught under around it. */
  caught: readonly string[];
}

interface Place {
  /** Under an `if`, a `try`, a loop or a `match`: it may not run. */
  readonly conditional: boolean;
  /** What a function here is called after: `outer.` or `Class.`. */
  readonly inside: string;
  readonly owner?: ClassInfo;
}

/** Where a body stands: what its functions see around them, and what waits for it to be over. */
interface Around {
  readonly place: Place;
  readonly scope: Scope;
  readonly later: (() => void)[];
}

/** How an expression is used: called, kept in a name or dropped, or handed to something. */
type Use = 'called' | 'kept' | 'handed';

/** A module walked in the order it runs. */
export class ModuleRoutes {
  readonly notes: Note[] = [];
  readonly calls: CallNote[] = [];
  readonly touches: TouchNote[] = [];
  /** Every application and router a call here made. */
  readonly made: Making[] = [];
  readonly functions: FunctionInfo[] = [];
  readonly classes: ClassInfo[] = [];
  #top: Scope['later'] = () => undefined;
  #frame: Frame = { results: new Map(), returns: [], roots: [], depth: 0, conditional: false, info: undefined, self: undefined, followed: false, noting: true, within: [], after: false, behind: new Set(), caught: [] };
  readonly #ids = new Map<FunctionStatement | ClassStatement, string>();
  readonly #counts = new Map<string, number>();
  /** Lists of the module that something else may hold and change. */
  readonly #held: ReadonlySet<string>;
  /** Calls and functions handed over to be run, and by what. */
  readonly #handing = new Map<Expression, string>();

  constructor(
    readonly file: string,
    private readonly module: Module,
    private readonly service: string,
    private readonly modules: Modules,
    private readonly walked: Walked,
  ) {
    this.#held = heldElsewhere(module.body, modules);
  }

  get body(): readonly Statement[] {
    return this.module.body;
  }

  walk(): void {
    const scope = new Scope(this.module.body);
    const names = new Names(scope);
    this.modules.record(this.file, (name) => names.meaningOf(name));
    this.#top = scope.later;
    this.modules.readBy(this.file, this.#reads(scope.later));
    this.#within(this.module.body, names, scope, { conditional: false, inside: '' });
  }

  /** A body, then the functions in it, which run when all of it has. */
  #within(body: readonly Statement[], names: Names, scope: Scope, place: Place): void {
    const later: (() => void)[] = [];
    this.#body(body, names, { place, scope, later });
    for (const run of later) run();
  }

  #body(body: readonly Statement[], names: Names, around: Around): void {
    for (const statement of body) {
      const { after, behind } = this.#frame;
      this.#frame.after = after || behind.has(statement);
      this.#statement(statement, names, around);
      this.#frame.after = after;
    }
  }

  #at({ line, column }: Position, { conditional }: { readonly conditional: boolean }): Omit<Note, 'kind'> & { at: Position; order: number; roots: readonly FunctionInfo[]; conditional: boolean } {
    this.walked.order += 1;
    return { at: { line, column }, order: this.walked.order, roots: this.#frame.roots, conditional: conditional || this.#frame.conditional };
  }

  #statement(statement: Statement, names: Names, around: Around): void {
    const scan = (...expressions: readonly (Expression | undefined)[]): void => {
      for (const each of expressions) if (each !== undefined) this.#scan(each, names, 'handed', around.place);
    };
    const branch = { ...around, place: { ...around.place, conditional: true } };
    const run = (body: readonly Statement[], from: Names): Names => {
      this.#body(body, from, branch);
      return from;
    };
    switch (statement.kind) {
      case 'import':
      case 'from-import':
        if (statement.kind === 'from-import' && statement.star) this.#star('.'.repeat(statement.level) + statement.module, names);
        for (const [name, path] of importsOf(statement)) names.bind(name, { meaning: { kind: 'import', path, file: this.file } });
        break;
      case 'assignment':
        this.#assignment(statement, names, around.place);
        break;
      case 'augmented':
        scan(statement.value);
        this.#touches(statement.target, names);
        this.#routesChanged(statement.target, statement, names, around.place);
        for (const name of namesIn(statement.target)) names.bind(name, { meaning: UNREAD });
        break;
      case 'expression':
        this.#scan(statement.value, names, 'kept', around.place);
        if (this.#exits(statement.value, names)) names.ended = true;
        break;
      case 'function':
        this.#function(statement, names, around);
        break;
      case 'class':
        this.#class(statement, names, around);
        break;
      case 'if': {
        const [only] = statement.branches;
        if (statement.branches.length === 1 && only !== undefined && statement.orElse.length === 0 && lastOf(only.test) === 'TYPE_CHECKING') {
          // What a type is imported from, for the annotations that name it.
          this.#body(only.body, names, around);
          break;
        }
        const branches = statement.branches.map(({ test, body }) => {
          scan(test);
          return run(body, names.fork());
        });
        names.join([...branches, run(statement.orElse, names.fork())]);
        break;
      }
      case 'try': {
        const { within, caught } = this.#frame;
        const drops = dropsIn(statement.finalBody);
        const handlers = statement.handlers.map(({ type, name, body }) => ({ types: type === undefined ? undefined : this.#caught(type, names), again: raisesAgain(body, name) }));
        this.#frame.within = [{ handlers, drops }, ...within];
        const tried = run(statement.body, names.fork());
        // What a handler raises is past the others, and not past the `finally`.
        this.#frame.within = drops === 'never' ? within : [{ handlers: [], drops }, ...within];
        const handled = statement.handlers.map(({ type, name, body }) => {
          const from = names.forkFromWithin(tried);
          if (type !== undefined) this.#scan(type, from, 'handed', branch.place);
          if (name !== undefined) from.bind(name, { meaning: UNREAD });
          if (name !== undefined) this.#frame.caught = [...caught, name];
          const ran = run(body, from);
          this.#frame.caught = caught;
          return ran;
        });
        names.join([run(statement.orElse, tried), ...handled]);
        this.#frame.within = within;
        this.#body(statement.finalBody, names, around);
        break;
      }
      case 'with': {
        for (const { value, target } of statement.items) {
          scan(value);
          this.#enters(value, names);
          if (target !== undefined) for (const name of namesIn(target)) names.bind(name, { meaning: UNREAD });
        }
        const { within } = this.#frame;
        this.#frame.within = [...this.#managers(statement.items, names), ...within];
        if (swallows(statement)) {
          const inside = run(statement.body, names.fork());
          names.join([names.forkFromWithin(inside), inside]);
        } else {
          this.#body(statement.body, names, around);
        }
        this.#frame.within = within;
        break;
      }
      case 'for':
      case 'while': {
        scan(statement.kind === 'for' ? statement.iterable : statement.test);
        const items = statement.kind === 'for' ? this.#itemsOf(statement.iterable, names) : undefined;
        if (statement.kind === 'for' && items !== undefined && items.length <= MAX_ITEMS) {
          this.#each(statement.target, items, statement.body, names, around);
          this.#body(statement.orElse, names, around);
          break;
        }
        const inside = names.fork();
        // The second time round, what the first bound is there already.
        for (const name of namesBoundIn(statement.body)) inside.doubt(name);
        if (statement.kind === 'for') for (const name of namesIn(statement.target)) inside.bind(name, { meaning: UNREAD });
        names.join([names.fork(), run(statement.body, inside)]);
        names.join([names.fork(), run(statement.orElse, names.fork())]);
        break;
      }
      case 'match': {
        scan(statement.subject);
        const cases = statement.cases.map(({ pattern, guard, body }) => {
          const from = names.fork();
          for (const name of capturesOf(pattern)) from.doubt(name);
          if (guard !== undefined) this.#scan(guard, from, 'handed', branch.place);
          return run(body, from);
        });
        names.join([names.fork(), ...cases]);
        break;
      }
      case 'return':
        // The decorator of a route a followed call gives back is a route where it is used, and none here.
        if (this.#frame.followed && statement.value?.kind === 'call' && this.#meaningOf(statement.value, names).kind === 'registration') scan(...argumentsOf(statement.value));
        else scan(statement.value);
        if (statement.value !== undefined && !names.ended) this.#frame.returns.push(this.#meaningOf(statement.value, names));
        names.ended = true;
        break;
      case 'other':
        if (statement.what === 'DeleteStatement') {
          for (const each of statement.children) this.#touches(each, names);
          for (const name of statement.children.flatMap(namesIn)) names.bind(name, { meaning: UNREAD });
        } else if (statement.what !== 'ScopeStatement') {
          scan(...statement.children);
        }
        if (statement.what === 'RaiseStatement') {
          this.#raised(statement.children[0], names);
          names.ended = true;
        }
        break;
      default:
    }
  }

  /** `raise unauthorized`, whose status says whether the function can refuse. */
  #raised(raised: Expression | undefined, names: Names): void {
    const { info, noting, caught } = this.#frame;
    // What was caught and is raised again is said by the `except` around it.
    if (!noting || info === undefined || raised === undefined || (raised.kind === 'name' && caught.includes(raised.id))) return;
    const what = raised.kind === 'call' ? raised.callee : raised;
    const { line, column } = what;
    const note = { from: info, on: undefined, text: written(what), name: lastOf(what), line, raised: true as const, written: raised, ...this.#around() };
    if (what.kind === 'name' && names.possible(what.id) === undefined) {
      this.calls.push({ ...note, callee: UNREAD, builtIn: what.id });
      return;
    }
    const thrown = this.modules.follow(this.#meaningOf(raised, names));
    // `raise Denied` makes one with nothing handed to it.
    const made = thrown.kind === 'class' ? this.#meaningOf({ kind: 'call', callee: what, args: [], keywords: [], line, column }, names) : thrown;
    this.calls.push({ ...note, callee: made.kind === 'unread' && made.among === undefined ? this.modules.follow(this.#meaningOf(what, names)) : made });
  }

  /** What stands around the line being read, for a call or a `raise` on it. */
  #around(): Pick<CallNote, 'within' | 'after'> {
    const { within, after } = this.#frame;
    return { within, ...(after ? { after } : {}) };
  }

  /** Something used where a method of it may run that nobody wrote a call of. */
  #touches(expression: Expression, names: Names): void {
    const { info, noting, after, results } = this.#frame;
    if (!noting || info === undefined) return;
    const add = (on: Meaning, name?: string): void => void (isPlain(on) || this.touches.push({ from: info, on, after, ...(name === undefined ? {} : { name }) }));
    if (expression.kind === 'attribute') add(this.#meaningOf(expression.object, names), expression.name);
    if (expression.kind === 'subscript') add(this.#meaningOf(expression.object, names));
    // What a call gives back is known once it was followed, and a name before.
    const call = expression.kind === 'await' ? expression.value : expression;
    if (call.kind === 'call') add(results.get(call) ?? UNREAD);
    else if (expression.kind !== 'name' || names.possible(expression.id) !== undefined) add(this.#meaningOf(expression, names));
  }

  /** `with checked(token):` runs `__enter__` of what it is given, though nobody wrote the call. */
  #enters(value: Expression, names: Names): void {
    const { info, noting } = this.#frame;
    if (!noting || info === undefined) return;
    const found = this.modules.follow(this.#meaningOf(value, names));
    const add = (callee: Meaning): void => void this.calls.push({ from: info, callee, on: undefined, text: written(value), name: '__enter__', line: value.line, nameless: true, ...this.#around() });
    // One that a call gives back is read, or not, by that call.
    if (value.kind !== 'call' && found.kind !== 'instance') add(UNREAD);
    if (found.kind !== 'instance') return;
    if (this.modules.follow(found.of).kind !== 'class') {
      if (value.kind !== 'call') add({ kind: 'method', on: found, name: '__enter__', text: '' });
      return;
    }
    for (const name of ['__enter__', '__aenter__']) {
      const member = this.modules.attributeOf(found, name);
      if (member?.kind === 'function') add(member);
    }
  }

  /** The classes an `except` names. */
  #caught(type: Expression, names: Names): readonly Caught[] {
    if (type.kind === 'tuple') return type.items.flatMap((each) => this.#caught(each, names));
    return [{ name: lastOf(type), meaning: type.kind === 'name' && names.possible(type.id) === undefined ? undefined : this.#meaningOf(type, names) }];
  }

  /** What each thing of a `with` may stop, the last one the nearest. */
  #managers(items: Extract<Statement, { kind: 'with' }>['items'], names: Names): readonly Catching[] {
    return items
      .flatMap(({ value }): Catching[] => {
        if (value.kind !== 'call') return [];
        // `with open(path)`.
        if (value.callee.kind === 'name' && BUILT_INS.has(value.callee.id) && names.possible(value.callee.id) === undefined) return [];
        const found = this.modules.follow(this.#meaningOf(value.callee, names));
        if (found.kind === 'import' && found.path === 'contextlib.suppress') {
          return [{ handlers: [{ types: value.args.flatMap((each) => this.#caught(each, names)), again: 'never' }], drops: 'never' }];
        }
        return [];
      })
      .reverse();
  }

  /** `from module import *`. */
  #star(from: string, names: Names): void {
    const brought = this.modules.starred(from, this.file);
    if (brought !== undefined) {
      const front = from.endsWith('.') ? from : `${from}.`;
      for (const name of brought) names.bind(name, { meaning: { kind: 'import', path: `${front}${name}`, file: this.file } });
      return;
    }
    const may = (name: string): boolean => this.modules.mayStarBind(from, name, this.file);
    names.scope.star(may);
    names.doubtThose(may);
  }

  /** A loop over a list written out, gone through one by one. */
  #each(target: Expression, items: readonly Meaning[], body: readonly Statement[], names: Names, around: Around): void {
    let leaves = false;
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      leaves ||= node.kind === 'other' && (node.what === 'BreakStatement' || node.what === 'ContinueStatement');
      return true;
    });
    const place = leaves ? { ...around, place: { ...around.place, conditional: true } } : around;
    const frame = this.#frame;
    for (const item of items) {
      if (names.ended) break;
      this.#frame = { ...frame, results: new Map() };
      this.#give(target, item, names);
      this.#body(body, names, place);
    }
    this.#frame = frame;
  }

  /** What a loop goes over, one by one; `undefined` where that is not all known. */
  #itemsOf(expression: Expression, names: Names): readonly Meaning[] | undefined {
    if (expression.kind === 'call') {
      const { callee, args } = expression;
      if (callee.kind === 'attribute' && args.length === 0 && ['items', 'keys', 'values'].includes(callee.name)) {
        const table = this.modules.follow(this.#meaningOf(callee.object, names));
        if (table.kind !== 'table') return undefined;
        if (!table.whole) return undefined;
        return table.entries.map(([key, value]) => (callee.name === 'items' ? sequence([key, value]) : callee.name === 'keys' ? key : value));
      }
      if (callee.kind === 'name' && names.possible(callee.id) === undefined && expression.keywords.length === 0) {
        const all = args.map((each) => this.#itemsOf(each, names));
        const [first] = all;
        if (['list', 'tuple', 'sorted', 'reversed', 'set'].includes(callee.id) && all.length === 1) return first;
        if (callee.id === 'enumerate' && all.length === 1) return first?.map((each) => sequence([OTHER, each]));
        if (callee.id === 'zip' && first !== undefined) {
          const rest = all.flatMap((each) => (each === undefined ? [] : [each]));
          // What a list nobody read is paired with is still known, each with something not read.
          return first.map((_, i) => sequence(rest.length === all.length ? rest.map((each) => each[i] ?? UNREAD) : all.map((each) => each?.[i] ?? UNREAD)));
        }
      }
    }
    const meaning = this.modules.follow(this.#meaningOf(expression, names));
    if (meaning.kind === 'table') return meaning.whole ? meaning.entries.map(([key]) => key) : undefined;
    return meaning.kind === 'sequence' && meaning.whole ? meaning.items : undefined;
  }

  /** Binds a target to what it is given. */
  #give(target: Expression, given: Meaning, names: Names): void {
    if (target.kind === 'name') {
      names.bind(target.id, { meaning: this.#kept(target.id, given) });
      return;
    }
    if (target.kind !== 'tuple' && target.kind !== 'list') return;
    const meaning = this.modules.follow(given);
    const parts = meaning.kind === 'sequence' && meaning.whole && meaning.items.length === target.items.length && !target.items.some((each) => each.kind === 'starred') ? meaning.items : undefined;
    target.items.forEach((item, i) => {
      if (parts !== undefined) this.#give(item, parts[i] ?? UNREAD, names);
      else for (const name of namesIn(item)) names.bind(name, { meaning: UNREAD });
    });
  }

  /** A list as a name keeps it: not all of it is known where something may change it. */
  #kept(name: string, meaning: Meaning): Meaning {
    return this.#held.has(name) || this.modules.survey.isChanged(name) ? loosened(meaning) : meaning;
  }

  #exits(expression: Expression, names: Names): boolean {
    if (expression.kind !== 'call') return false;
    const { callee } = expression;
    if (callee.kind === 'name' && BUILT_IN_EXITS.has(callee.id) && names.possible(callee.id) === undefined) return true;
    const meaning = this.#meaningOf(callee, names);
    return meaning.kind === 'import' && EXITS.has(meaning.path);
  }

  /**
   * `app = VersionedFastAPI(app)`: from here the name is something made of the
   * application, which may serve it anywhere. Under another name
   * (`handler = Mangum(app)`) it is a second way in, and the first is left.
   */
  #wrapped(targets: readonly Expression[], value: Expression, names: Names, place: Place): void {
    const had = targets.flatMap(namesIn).flatMap((name) => names.possible(name) ?? []);
    if (had.length === 0) return;
    walk([value], (node) => {
      if (node.kind !== 'call') return;
      const callee = this.#meaningOf(node.callee, names);
      if (callee.kind === 'import' && (HARMLESS.test(callee.path) || APPLICATIONS.has(callee.path))) return;
      if (this.#givenBack(node, callee, names) !== undefined) return;
      if (node.callee.kind === 'name' && TELLING.has(node.callee.id) && names.possible(node.callee.id) === undefined) return;
      const back = this.#meaningOf(node, names);
      const meanings = argumentsOf(node).flatMap((each) => this.#meaningsIn(each, names)).flatMap((meaning): Meaning[] => {
        // What a function of the service gives back is the application itself.
        if ('made' in meaning && back.kind === 'application' && meaning.made.every((made) => back.made.includes(made))) return [];
        const same = had.some(({ meaning: before }) =>
          'made' in meaning && 'made' in before
            ? meaning.made.some((made) => before.made.includes(made))
            : meaning.kind === 'import' && before.kind === 'import' && meaning.path === before.path,
        );
        return same ? [meaning] : [];
      });
      if (meanings.length > 0) this.notes.push({ kind: 'wrap', meanings, by: `${written(node.callee)}(…)`, ...this.#at(node, place) });
    });
  }

  /** What a value may be or hold: every meaning of a name, and those in a list or either side of a condition. */
  #meaningsIn(expression: Expression, names: Names): Meaning[] {
    switch (expression.kind) {
      case 'name':
        return (names.possible(expression.id) ?? []).map(({ meaning }) => meaning);
      case 'list':
      case 'tuple':
      case 'set':
      case 'dict':
      case 'starred':
      case 'other':
        return childrenOf(expression).flatMap((each) => (isStatement(each) ? [] : this.#meaningsIn(each, names)));
      default:
        return [this.#meaningOf(expression, names)];
    }
  }

  /** The argument a function of the service only hands back. */
  #givenBack(call: CallExpression, callee: Meaning, names: Names): Expression | undefined {
    const at = callee.kind === 'function' ? callee.gives : callee.kind === 'import' ? this.modules.givesAt(callee.path, this.file) : undefined;
    const given = at === undefined ? undefined : call.args[at];
    return given === undefined || call.args.slice(0, (at ?? 0) + 1).some((each) => each.kind === 'starred') || names.ended ? undefined : given;
  }

  #assignment({ targets, annotation, value, line, column }: AssignmentStatement, names: Names, place: Place): void {
    if (annotation !== undefined) this.#scan(annotation, names, 'handed', place);
    if (value === undefined) {
      return;
    }
    this.#scan(value, names, targets.every((target) => target.kind === 'name') ? 'kept' : 'handed', place);
    this.#wrapped(targets, value, names, place);
    // Every target is given the one value, as it was before any of them was bound.
    const meaning = this.#meaningOf(value, names);
    const typed = annotation !== undefined && this.#isVague(meaning) ? this.#typed(annotation, names) : undefined;
    for (const target of targets) {
      this.#named(target, meaning);
      if (target.kind === 'attribute') {
        this.#keep(target, typed ?? meaning, names);
        if (target.name === 'prefix') this.#moves(this.#meaningOf(target.object, names));
      }
      if (target.kind !== 'name') this.#touches(target, names);
      if (target.kind === 'attribute' || target.kind === 'subscript') this.#routesChanged(target, { line, column }, names, place);
      else this.#give(target, typed ?? meaning, names);
    }
  }

  /** `router.prefix = …`: which of its routes were registered before that is not followed, so none has an address. */
  #moves(on: Meaning): void {
    for (const each of this.modules.followAll(on)) if (each.kind === 'router') for (const made of each.made) made.prefix = UNREAD;
  }

  /** The first name a thing is given is what a row calls it. */
  #named(target: Expression, meaning: Meaning): void {
    if (target.kind === 'tuple' && meaning.kind === 'sequence') {
      target.items.forEach((item, i) => {
        const part = meaning.items[i];
        if (part !== undefined) this.#named(item, part);
      });
      return;
    }
    if (target.kind !== 'name' && target.kind !== 'attribute') return;
    if (isKnown(meaning) && 'made' in meaning) for (const made of meaning.made) if (made.name === '') made.name = written(target);
    if (meaning.kind === 'instance' && meaning.site?.name === '') meaning.site.name = written(target);
  }

  /** `self.app = FastAPI()`: what the object keeps under the name; not read where it is given two things. */
  #keep(target: Extract<Expression, { kind: 'attribute' }>, meaning: Meaning, names: Names): void {
    const on = this.modules.follow(this.#meaningOf(target.object, names));
    if (on.kind !== 'instance' || on.fields === undefined) return;
    const had = on.fields.get(target.name);
    const given = this.#kept(target.name, meaning);
    on.fields.set(target.name, had === undefined ? given : oneOf([had, given]));
  }

  /** `app.router.routes = [...]`, `app.routes += [...]`, `app.router = other`. */
  #routesChanged(target: Expression, at: Position, names: Names, place: Place): void {
    const list = target.kind === 'subscript' ? target.object : target;
    if (list.kind !== 'attribute' && list.kind !== 'name') return;
    const meaning = this.#meaningOf(list, names);
    const router = list.kind === 'attribute' && list.name === 'router' && this.modules.follow(this.#meaningOf(list.object, names)).kind === 'application';
    if (!isRoutes(meaning) && !router) return;
    this.#row(meaning, 'routes', `${written(list)} = …`, 'the list of routes is changed by hand, which is not followed', at, place);
  }

  #function(fn: FunctionStatement, names: Names, { place, scope, later }: Around): void {
    const label = `${place.inside}${fn.name}`;
    const id = this.#idOf(fn, label);
    const decorators = fn.decorators.map((each) => ({ each, meaning: this.#meaningOf(each.kind === 'call' ? each.callee : each, names) }));
    const isTransparent = ({ each, meaning }: { readonly each: Expression; readonly meaning: Meaning }): boolean =>
      (meaning.kind === 'import' && TRANSPARENT.has(meaning.path)) || (each.kind === 'name' && BUILT_IN_MARKS.has(each.id) && names.possible(each.id) === undefined);
    const defaults = new Map<string, Meaning>();
    for (const { name, default: value } of fn.parameters) if (value !== undefined) defaults.set(name, this.#meaningOf(value, names));
    const { owner } = place;
    const outer = this.#frame;
    const info: FunctionInfo = new Defined(
      {
        fn,
        file: this.file,
        id,
        label,
        owner,
        decorated: decorators.some((each) => !isTransparent(each)),
        marks: fn.decorators.map((each) => lastOf(each.kind === 'call' ? each.callee : each)),
        wrappers: decorators.flatMap((each) => (isTransparent(each) ? [] : [each.meaning])),
        decorations: decorators.flatMap((decorator, place) => {
          if (isTransparent(decorator)) return [];
          const { each, meaning } = decorator;
          return [{ place, what: meaning, text: written(each.kind === 'call' ? each.callee : each), line: each.line, ...(each.kind === 'call' ? { handed: this.#handedBy(each, names) } : {}) }];
        }),
        outer: outer.info,
        around: (name) => oneOf((scope.later(name) ?? []).map(({ meaning }) => meaning)),
        reads: this.#reads(scope.later),
        run: (given) => this.#run(info, scope, defaults, given, outer),
      },
      (what) => this.#apart(() => what(new Names(new Scope([], scope.later)))),
      (annotation, seen) => this.#typed(annotation, seen),
      (parameter, seen) => this.#dependenciesOf(parameter, seen),
    );
    this.functions.push(info);
    const self = owner === undefined ? undefined : this.#anyone(owner);
    const meaning: Meaning = { kind: 'function', registers: registersInside(fn), ...givingBack(fn), info };
    fn.decorators.forEach((decorator, at) => this.#decorator(meaning, decorator, at, names, place));
    for (const { annotation, default: value } of fn.parameters) {
      if (annotation !== undefined) this.#scan(annotation, names, 'handed', place);
      if (value !== undefined) this.#scan(value, names, 'handed', place);
    }
    names.bind(fn.name, { meaning });
    later.push(() => void this.#run(info, scope, new Map(), undefined, outer, self));
  }

  /** Reads something at a time of its own, whatever is being run. */
  #apart<T>(what: () => T): T {
    const frame = this.#frame;
    this.#frame = { ...frame, results: new Map(), roots: [], info: undefined, noting: false, within: [], after: false, behind: new Set(), caught: [] };
    try {
      return what();
    } finally {
      this.#frame = frame;
    }
  }

  /** An object of a class nobody was seen making. */
  #anyone(owner: ClassInfo): Meaning {
    return { kind: 'instance', of: { kind: 'class', own: new Set(), open: true, info: owner }, fields: owner.anyone, typed: true };
  }

  /** Runs a body: with what it is `given`, or once on its own, with nobody calling it. */
  #run(info: FunctionInfo, scope: Scope, defaults: ReadonlyMap<string, Meaning>, given: Given | undefined, outer: Frame, anyone?: Meaning): Meaning {
    const { fn, owner, marks } = info;
    const { running } = this.walked;
    if (running.includes(fn)) return UNREAD;
    const own = new Scope(fn.body, scope.later);
    const inside = new Names(own);
    const isMethod = owner !== undefined && !marks.includes('staticmethod');
    const self = given === undefined ? anyone : given.self;
    const [first] = fn.parameters;
    const type = owner === undefined ? undefined : ({ kind: 'class', own: new Set<string>(), open: true, info: owner } as const);
    const receiver = !isMethod ? undefined : marks.includes('classmethod') || fn.name === '__new__' ? type : self;
    const parameters = isMethod && first !== undefined ? fn.parameters.slice(1) : fn.parameters;
    const frame: Frame = {
      results: new Map(),
      returns: [],
      roots: given === undefined ? [...outer.roots, info] : given.by.roots,
      depth: given === undefined ? outer.depth : given.by.depth + 1,
      conditional: given === undefined ? outer.conditional : given.by.conditional,
      info,
      self: receiver,
      followed: given !== undefined,
      noting: given === undefined && outer.noting,
      within: [],
      after: false,
      behind: given === undefined ? behindYield(fn) : new Set(),
      caught: [],
    };
    const before = this.#frame;
    running.push(fn);
    this.#frame = frame;
    if (given === undefined) this.walked.small = 0;
    else info.callers.push(given.by.roots);
    try {
      if (isMethod && first !== undefined) inside.bind(first.name, { meaning: receiver ?? UNREAD });
      this.#parameters(parameters, defaults, given, inside);
      this.#within(fn.body, inside, own, { conditional: false, inside: `${info.label}.` });
    } finally {
      this.#frame = before;
      running.pop();
    }
    return isGenerator(fn) ? UNREAD : oneOf(frame.returns);
  }

  #parameters(parameters: FunctionStatement['parameters'], defaults: ReadonlyMap<string, Meaning>, given: Given | undefined, inside: Names): void {
    let place = 0;
    for (const { name, kind, annotation } of parameters) {
      const at = place;
      if (kind.startsWith('positional')) place += 1;
      let meaning: Meaning = UNREAD;
      if (given !== undefined && !given.open) {
        if (kind === 'rest') meaning = sequence(given.placed.slice(at));
        else if (kind !== 'keyword-rest') meaning = given.named.get(name) ?? (kind === 'keyword-only' ? undefined : given.placed[at]) ?? defaults.get(name) ?? UNREAD;
      }
      if (annotation !== undefined && !kind.endsWith('rest') && this.#isVague(meaning)) meaning = this.#typed(annotation, inside) ?? meaning;
      inside.bind(name, { meaning });
    }
  }

  /** Whether an annotation says more of a thing than what it was read as: what a call of another package gives back is only that. */
  #isVague(meaning: Meaning): boolean {
    return meaning.kind === 'unread' || (meaning.kind === 'instance' && this.modules.follow(meaning.of).kind === 'import');
  }

  /** A thing of the class an annotation names, where it is one of this service, or of a package. */
  #typed(annotation: Expression, names: Names): Meaning | undefined {
    const type = this.#typeOf(annotation, names);
    if (type === undefined) return isBuiltIn(annotation, names) ? OTHER : undefined;
    const of = this.modules.follow(type);
    // An application or a router is told from the others by what made it, which no annotation says.
    if (of.kind === 'import' ? isMaker(of.path) : of.kind !== 'class' || this.#makes(of) !== undefined) return undefined;
    return { kind: 'instance', of: type, typed: true };
  }

  /** The class an annotation names: `X`, `"X"`, `X | None`, `Optional[X]`, `Annotated[X, …]`. */
  #typeOf(annotation: Expression, names: Names): Meaning | undefined {
    switch (annotation.kind) {
      case 'string': {
        const [front, ...rest] = annotation.value.replace(/\s*\|\s*None$/, '').split('.');
        if (front === undefined || !/^[\w.]+$/.test(annotation.value.replace(/\s*\|\s*None$/, ''))) return undefined;
        const { line, column } = annotation;
        const path = rest.reduce<Expression>((object, name) => ({ kind: 'attribute', object, name, line, column }), { kind: 'name', id: front, line, column });
        return this.#typeOf(path, names);
      }
      case 'name':
      case 'attribute': {
        const meaning = this.modules.follow(this.#meaningOf(annotation, names));
        if (meaning.kind === 'annotated') return meaning.type;
        return meaning.kind === 'class' || meaning.kind === 'import' ? meaning : undefined;
      }
      case 'subscript': {
        const on = this.modules.follow(this.#meaningOf(annotation.object, names));
        const [first] = annotation.indexes;
        const isThin = on.kind === 'import' && (ANNOTATED.has(on.path) || on.path === OPTIONAL);
        if (isThin) return first === undefined ? undefined : this.#typeOf(first, names);
        return on.kind === 'class' ? on : undefined;
      }
      case 'binary':
        if (annotation.operator !== '|') return undefined;
        if (isNone(annotation.right)) return this.#typeOf(annotation.left, names);
        return isNone(annotation.left) ? this.#typeOf(annotation.right, names) : undefined;
      default:
        return undefined;
    }
  }

  /** What one parameter depends on: by its default, or in its annotation. */
  #dependenciesOf({ annotation, default: value }: FunctionStatement['parameters'][number], names: Names): readonly Dependency[] {
    const found: Dependency[] = [];
    if (value !== undefined) {
      const meaning = this.modules.follow(this.#meaningOf(value, names));
      const among = amongOf(meaning);
      if (meaning.kind === 'depends') found.push(meaning.dependency);
      else if (among.some((each) => each.kind === 'depends')) {
        // `Depends(a) if … else Depends(b)`, and with nothing to depend on in one of the two.
        const all = among.map((each) => (each.kind === 'depends' ? each.dependency : undefined));
        const { file, line } = all.find((each) => each !== undefined) ?? { file: this.file, line: value.line };
        found.push({ on: { ...UNREAD, among: all.map((each) => (each === undefined ? OTHER : (each.on ?? UNREAD))) }, security: all.some((each) => each?.security === true), text: all.flatMap((each) => each?.text ?? []).join(' or '), file, line });
      }
    }
    if (annotation !== undefined && (annotation.kind === 'subscript' || annotation.kind === 'name' || annotation.kind === 'attribute')) {
      const meaning = this.modules.follow(this.#meaningOf(annotation, names));
      // The default wins over what the annotation says.
      if (meaning.kind === 'annotated' && found.length === 0) found.push(...meaning.depends.map((each) => (each.on === undefined && meaning.type !== undefined ? { ...each, on: meaning.type } : each)));
    }
    return found.map((each) => {
      if (each.on !== undefined || annotation === undefined) return each;
      const on = this.#typeOf(annotation, names);
      return on === undefined ? each : { ...each, on, text: written(annotation) };
    });
  }

  #reads(later: Scope['later']): Reads {
    return {
      file: this.file,
      of: (expression) => this.#apart(() => this.modules.follow(this.#meaningOf(expression, new Names(new Scope([], later))))),
      isFree: (name) => later(name) === undefined,
      isLocal: (name) => later(name) !== undefined && later(name) !== this.#top(name),
    };
  }

  #class(statement: ClassStatement, names: Names, { place, scope, later }: Around): void {
    for (const each of statement.decorators) this.#decorates(each, names, place);
    for (const each of [...statement.bases, ...statement.keywords.map(({ value }) => value)]) {
      this.#scan(each, names, 'handed', place);
    }
    const label = `${place.inside}${statement.name}`;
    // Its body runs here and sees the names of here; its functions see past it.
    const inside = new Names(new Scope(statement.body, (name) => names.possible(name)));
    const bound = new Set(namesBoundIn(statement.body));
    const fields = new Map<string, Expression>();
    for (const each of statement.body) {
      const [target] = each.kind === 'assignment' ? each.targets : [];
      if (each.kind === 'assignment' && each.annotation !== undefined && target?.kind === 'name') fields.set(target.id, each.annotation);
    }
    const typed = (name: string): Meaning | undefined => {
      const annotation = fields.get(name);
      return annotation === undefined ? undefined : this.#apart(() => this.#typed(annotation, new Names(new Scope([], scope.later))));
    };
    const info: ClassInfo = {
      name: label,
      file: this.file,
      line: statement.line,
      id: this.#idOf(statement, label),
      statement,
      bases: statement.bases.map((base) => this.#meaningOf(base.kind === 'subscript' ? base.object : base, names)),
      member: (name) => {
        const meaning = bound.has(name) ? inside.meaningOf(name) : undefined;
        return meaning === undefined || meaning.kind === 'unread' ? (typed(name) ?? meaning) : meaning;
      },
      anyone: new Map(),
      reads: this.#reads((name) => {
        if (!bound.has(name)) return scope.later(name);
        const own = inside.meaningOf(name);
        return [{ meaning: own.kind === 'class' ? own : UNREAD }];
      }),
    };
    this.classes.push(info);
    this.#body(statement.body, inside, { place: { conditional: place.conditional, inside: `${label}.`, owner: info }, scope, later });
    const open = statement.keywords.length > 0 || statement.bases.some((base) => !this.#isBare(base, names));
    // One that registers routes anywhere may do it for the others: `get` calls `self._add`, which calls `app.api_route`.
    const registers = statement.body.some((each) => each.kind === 'function' && registersInside(each));
    const own = registers ? [] : statement.body.flatMap((each) => (each.kind === 'function' ? [each.name] : []));
    names.bind(statement.name, { meaning: { kind: 'class', own: new Set(own), open, info } });
  }

  /** A base that adds no way to register a route. */
  #isBare(base: Expression, names: Names): boolean {
    if (base.kind === 'subscript') return this.#isBare(base.object, names);
    if (base.kind === 'name' && ['object', 'dict', 'list', 'str', 'int', 'Exception'].includes(base.id) && names.possible(base.id) === undefined) return true;
    const meaning = this.modules.follow(this.#meaningOf(base, names));
    return meaning.kind === 'import' ? this.modules.isBareBase(meaning.path) : meaning.kind === 'class' && !meaning.open;
  }

  /**
   * The id of a function by its name. A module may define one name twice, and
   * a decorated function is registered whether or not the name is taken again,
   * so the second is `name@2`: told apart, and unmoved by a line added above.
   */
  #idOf(statement: FunctionStatement | ClassStatement, name: string): string {
    const known = this.#ids.get(statement);
    if (known !== undefined) return known;
    const count = (this.#counts.get(name) ?? 0) + 1;
    this.#counts.set(name, count);
    const id = makeSymbolId(this.service, this.file, count === 1 ? name : `${name}@${count}`);
    this.#ids.set(statement, id);
    return id;
  }

  #meaningOf(expression: Expression, names: Names): Meaning {
    switch (expression.kind) {
      case 'name':
        return names.meaningOf(expression.id);
      case 'attribute':
        return this.#attribute(expression.object, expression.name, expression, names);
      case 'call':
        return this.#resultOnce(expression, names, false);
      case 'await':
        return expression.value.kind === 'call' ? this.#resultOnce(expression.value, names, true) : UNREAD;
      case 'named':
        return this.#meaningOf(expression.value, names);
      case 'string':
        return expression.bytes ? OTHER : { kind: 'text', text: expression.value };
      case 'fstring':
        return { kind: 'sum', parts: expression.parts.map((part): Meaning => (typeof part === 'string' ? { kind: 'text', text: part } : this.#shown(part, names))) };
      case 'number':
        return Number.isInteger(Number(expression.text)) ? { kind: 'number', values: [Number(expression.text)] } : OTHER;
      case 'constant':
        return { ...OTHER, said: expression.text };
      case 'list':
      case 'tuple':
      case 'set':
        return this.#sequence(expression, names);
      case 'dict': {
        const whole = expression.entries.every(({ key }) => key !== undefined);
        const entries = expression.entries.flatMap(({ key, value }) => (key === undefined ? [] : [[this.#meaningOf(key, names), this.#meaningOf(value, names)] as const]));
        return { kind: 'table', entries, whole };
      }
      case 'subscript':
        return this.#subscript(expression, names);
      case 'binary':
        return expression.operator === '+' ? this.#added(this.#meaningOf(expression.left, names), this.#meaningOf(expression.right, names)) : UNREAD;
      case 'other': {
        const [yes, , no] = expression.children;
        if (expression.what !== 'ConditionalExpression' || yes === undefined || no === undefined || expression.children.length !== 3) return UNREAD;
        return oneOf([this.#meaningOf(yes, names), this.#meaningOf(no, names)]);
      }
      default:
        return UNREAD;
    }
  }

  /** What an f-string puts in: a format may change it, so only a value alone is read. */
  #shown(part: Expression, names: Names): Meaning {
    return part.kind === 'other' ? UNREAD : this.#meaningOf(part, names);
  }

  #sequence({ items, kind }: Extract<Expression, { kind: 'list' | 'tuple' | 'set' }>, names: Names): Meaning {
    const all: Meaning[] = [];
    let whole = true;
    for (const item of items) {
      if (item.kind !== 'starred') {
        all.push(this.#meaningOf(item, names));
        continue;
      }
      const more = this.modules.follow(this.#meaningOf(item.value, names));
      if (more.kind === 'sequence' && more.whole) all.push(...more.items);
      else whole = false;
    }
    return { kind: 'sequence', items: all, whole, fixed: kind === 'tuple' };
  }

  #added(left: Meaning, right: Meaning): Meaning {
    const [a, b] = [this.modules.follow(left), this.modules.follow(right)];
    if (a.kind === 'sequence' && b.kind === 'sequence') return { kind: 'sequence', items: [...a.items, ...b.items], whole: a.whole && b.whole, fixed: a.fixed };
    return { kind: 'sum', parts: [left, right] };
  }

  #subscript({ object, indexes }: Extract<Expression, { kind: 'subscript' }>, names: Names): Meaning {
    const on = this.modules.follow(this.#meaningOf(object, names));
    const [index] = indexes;
    if (index === undefined) return UNREAD;
    if (on.kind === 'import' && ANNOTATED.has(on.path)) {
      const [first, ...rest] = indexes;
      const inner = first === undefined ? undefined : this.modules.follow(this.#meaningOf(first, names));
      const depends = rest.flatMap((each) => {
        const meaning = this.#meaningOf(each, names);
        return meaning.kind === 'depends' ? [meaning.dependency] : [];
      });
      return {
        kind: 'annotated',
        type: first === undefined ? undefined : this.#typeOf(first, names),
        depends: depends.length > 0 || inner?.kind !== 'annotated' ? depends : inner.depends,
      };
    }
    if (on.kind === 'import' && on.path === OPTIONAL) return this.#meaningOf(index, names);
    if (on.kind === 'sequence' && on.whole && index.kind === 'number') return on.items[Number(index.text)] ?? UNREAD;
    if (on.kind === 'table' && on.whole) {
      const key = this.modules.textOf(this.#meaningOf(index, names))?.text;
      const [found, more] = on.entries.filter(([each]) => key !== undefined && this.modules.textOf(each)?.text === key);
      return found === undefined || more !== undefined ? UNREAD : found[1];
    }
    return UNREAD;
  }

  #attribute(object: Expression, name: string, whole: Expression, names: Names): Meaning {
    const on = this.#meaningOf(object, names);
    return this.#attributeOf(on, name, written(whole));
  }

  #attributeOf(on: Meaning, name: string, text: string): Meaning {
    const to = this.modules.follow(on);
    if (to.kind === 'application' || to.kind === 'router' || to.kind === 'around') {
      // The router of an application is where its own routes are kept: the two are one place.
      if (name === 'router' && to.kind !== 'router') return { kind: 'application', made: to.made };
      if (name === 'routes' && to.kind !== 'around') return { kind: 'routes' };
    }
    const own = to.kind === 'instance' || to.kind === 'class' || to.kind === 'super' || to.kind === 'text' || to.kind === 'number' ? this.modules.attributeOf(to, name) : undefined;
    if (own?.kind === 'function' && own.info.marks.some((mark) => PROPERTIES.has(mark))) return this.#invoke(own, undefined, true);
    if (own?.kind === 'function' || (own !== undefined && own.kind !== 'unread' && !isDecorator(name) && !REGISTERING.has(name))) return own;
    if (isDecorator(name) || REGISTERING.has(name)) return { kind: 'method', on: isKnown(to) ? to : on, name, text };
    if (to.kind === 'import') return this.modules.attributeOf(to, name) ?? UNREAD;
    if (to.kind === 'field') return { kind: 'field', on: to, name };
    if (to.kind === 'registration') {
      // `request.headers.get("x").strip()`: a `get` that is no route's is of the package it is asked of.
      const { on: asked, method } = to.registration;
      const on = this.modules.follow(asked);
      const from = on.kind === 'instance' ? this.modules.follow(on.of) : on;
      return from.kind === 'import' && this.modules.isOutside(from) && !isMaker(from.path) ? { ...from, path: `${from.path}.${method}.${name}` } : UNREAD;
    }
    const of = to.kind === 'instance' ? this.modules.follow(to.of) : UNREAD;
    // What a thing of another package has is that package's.
    if (of.kind === 'import' && this.modules.isOutside(of)) return this.modules.attributeOf(of, name) ?? UNREAD;
    return UNREAD;
  }

  /** What a call gives back, the first time it is asked. */
  #resultOnce(call: CallExpression, names: Names, awaited: boolean): Meaning {
    const { results } = this.#frame;
    const known = results.get(call);
    if (known !== undefined) return known;
    // A call that comes back to itself by the names it uses is not read.
    results.set(call, UNREAD);
    const result = this.#result(call, names, awaited);
    results.set(call, result);
    return result;
  }

  #result(call: CallExpression, names: Names, awaited: boolean): Meaning {
    if (call.callee.kind === 'name' && names.possible(call.callee.id) === undefined) {
      if (call.callee.id === 'getattr') return this.#got(call, names);
      if (call.callee.id === 'super' && this.#frame.info?.owner !== undefined) return { kind: 'super', of: this.#frame.info.owner, self: this.#frame.self };
      if (['list', 'tuple', 'sorted', 'reversed', 'zip', 'enumerate'].includes(call.callee.id)) {
        const items = this.#itemsOf(call, names);
        return items === undefined ? UNREAD : sequence(items);
      }
    }
    const callee = this.modules.called(this.#meaningOf(call.callee, names));
    if (callee.kind === 'method') return isDecorator(callee.name) ? { kind: 'registration', registration: this.#registration(call, callee, names) } : UNREAD;
    if (callee.kind === 'registration') return call.args[0] === undefined ? UNREAD : this.#meaningOf(call.args[0], names);
    if (callee.kind === 'function') {
      const back = this.#invoke(callee, { call, names }, awaited);
      const said = !this.#isVague(back) || callee.info.decorated || (callee.info.fn.async && !awaited) ? undefined : callee.info.returns;
      if (back.kind !== 'unread') return said ?? back;
      const given = this.#givenBack(call, callee, names);
      if (given !== undefined) return this.#meaningOf(given, names);
      return said ?? UNREAD;
    }
    const back = this.#givenBack(call, callee, names);
    if (back !== undefined) return this.#meaningOf(back, names);
    if (callee.kind === 'import' && HARMLESS.test(callee.path)) {
      const [inside] = argumentsOf(call).map((each) => this.#meaningOf(each, names)).filter((each) => each.kind === 'application' || each.kind === 'around');
      if (inside !== undefined && 'made' in inside) return { kind: 'around', made: inside.made };
    }
    if (callee.kind === 'class') return this.#constructed(callee, call, names);
    if (callee.kind === 'import' && DEPENDS.test(callee.path)) return { kind: 'depends', dependency: this.#dependency(call, callee.path, names) };
    // `Wrapper(app)` may hand on what it was given, whoever wrote it.
    if (call.args.some((argument) => isKnown(this.modules.follow(this.#meaningOf(argument, names))))) return UNREAD;
    if (callee.kind === 'other') return OTHER;
    if (callee.kind === 'instance') {
      // `SessionLocal()`, where that is a `sessionmaker(…)`: a thing of the package that made it.
      const of = this.modules.follow(callee.of);
      if (of.kind === 'import' && this.modules.isOutside(of) && callee.bound === undefined) return { kind: 'instance', of: { ...of, path: `${of.path}.__call__` } };
    }
    if (callee.kind !== 'import') return UNREAD;
    const { path } = callee;
    if (path === PARTIAL && call.args[0] !== undefined) {
      const handed = this.#handedBy(call, names);
      const [of = UNREAD, ...placed] = handed.placed;
      return { kind: 'instance', of: callee, site: { file: this.file, line: call.line, call, name: '' }, bound: { ...handed, of, placed } };
    }
    if (isMaker(path)) return this.#make(APPLICATIONS.has(path) ? 'application' : 'router', call, names);
    if (path === CAST) return call.args[1] === undefined ? UNREAD : this.#meaningOf(call.args[1], names);
    if (FIELDS.has(path)) {
      const value = argumentOf(call, 0, 'default');
      return value === undefined ? UNREAD : this.#meaningOf(value, names);
    }
    return { kind: 'instance', of: callee, site: { file: this.file, line: call.line, call, name: '' }, ...(isHttpException(path) ? { status: this.#statusOf(call, 0, names) } : {}) };
  }

  #handedBy(call: CallExpression, names: Names): Handed {
    return {
      placed: call.args.map((each) => (each.kind === 'starred' ? UNREAD : this.#meaningOf(each, names))),
      named: new Map(call.keywords.flatMap(({ name, value }) => (name === undefined ? [] : [[name, this.#meaningOf(value, names)] as const]))),
      open: isSpread(call),
    };
  }

  /** What an exception of the framework is handed to answer with. */
  #statusOf(call: CallExpression, position: number, names: Names): Meaning {
    const said = call.keywords.find(({ name }) => name === 'status_code')?.value;
    if (said !== undefined) return this.#meaningOf(said, names);
    if (call.args.slice(0, position + 1).some((each) => each.kind === 'starred')) return UNREAD;
    const placed = call.args[position];
    if (placed !== undefined) return this.#meaningOf(placed, names);
    // `HTTPException(**DENIED)`.
    for (const { name, value } of call.keywords) {
      const table = name === undefined ? this.modules.follow(this.#meaningOf(value, names)) : OTHER;
      if (table.kind !== 'table') {
        if (name === undefined) return UNREAD;
        continue;
      }
      const found = table.entries.filter(([key]) => this.modules.textOf(key)?.text === 'status_code').at(-1);
      if (!table.whole) return UNREAD;
      if (found !== undefined) return found[1];
    }
    return UNREAD;
  }

  /** `super().__init__(status_code=401)` in an exception of the service: what it answers with is kept on the object. */
  #initialised(call: CallExpression, names: Names): void {
    const { callee } = call;
    if (callee.kind !== 'attribute' || callee.name !== '__init__') return;
    const on = this.modules.follow(this.#meaningOf(callee.object, names));
    const isSuper = on.kind === 'super';
    // What the class below keeps on the object, `self.optional = optional`, is kept on this one.
    if (isSuper && this.modules.attributeOf(on, '__init__')?.kind === 'function') {
      this.#meaningOf(call, names);
      return;
    }
    if (isSuper ? !this.modules.isBuiltOn(on.of, isHttpException) : on.kind !== 'import' || !isHttpException(on.path)) return;
    const self = isSuper ? on.self : this.#frame.self;
    if (self?.kind === 'instance') self.fields?.set('status_code', this.#statusOf(call, isSuper ? 0 : 1, names));
  }

  /** Whether calling a class makes an application or a router: one of the framework, or one built on it that leaves its routes where they are. */
  #makes(callee: Meaning): Making['kind'] | undefined {
    if (callee.kind !== 'class') return undefined;
    const kind = this.modules.isBuiltOn(callee.info, (path) => APPLICATIONS.has(path)) ? 'application' : this.modules.isBuiltOn(callee.info, (path) => ROUTERS.has(path)) ? 'router' : undefined;
    return kind;
  }

  #make(kind: Making['kind'], call: CallExpression, names: Names): Meaning {
    const keyword = (name: string): Expression | undefined => call.keywords.find((each) => each.name === name)?.value;
    const prefix = keyword('prefix');
    const dependencies = keyword('dependencies');
    const making: Making = {
      kind,
      call,
      file: this.file,
      line: call.line,
      name: '',
      prefix: kind === 'application' ? EMPTY : isSpread(call) ? UNREAD : prefix === undefined ? EMPTY : this.#meaningOf(prefix, names),
      dependencies: isSpread(call) ? UNREAD : dependencies === undefined ? undefined : this.#meaningOf(dependencies, names),
      ownRoutes: keyword('route_class') !== undefined,
      roots: this.#frame.roots,
    };
    this.made.push(making);
    if (kind === 'application') this.#madeWith(making, keyword('middleware'), names);
    return { kind, made: [making] };
  }

  /** `FastAPI(middleware=[Middleware(Timing)])`, the first of which is the outermost. */
  #madeWith(making: Making, list: Expression | undefined, names: Names): void {
    if (list === undefined || isNone(list)) return;
    const all = list.kind === 'list' ? [...list.items].reverse() : [undefined];
    for (const each of all) {
      const maker = each?.kind === 'call' ? this.modules.follow(this.#meaningOf(each.callee, names)) : UNREAD;
      const what = each?.kind === 'call' && maker.kind === 'import' && MIDDLEWARE.test(maker.path) ? argumentOf(each, 0, 'cls') : undefined;
      this.notes.push({
        kind: 'middleware',
        on: { kind: 'application', made: [making] },
        what: what === undefined ? UNREAD : this.#meaningOf(what, names),
        source: `${written(making.call.kind === 'call' ? making.call.callee : making.call)}(middleware=…)`,
        text: what === undefined ? '' : written(what),
        ...this.#at(each ?? list, { conditional: this.#conditional }),
      });
    }
  }

  /**
   * An application or a router handed to a call that is not followed: what is
   * put in front of the one, or includes the other, is then not known.
   */
  #lends(call: CallExpression, names: Names, place: Place): void {
    const { callee } = call;
    if (callee.kind === 'name' && names.possible(callee.id) === undefined) return;
    const to = this.modules.follow(this.#meaningOf(callee, names));
    if (to.kind !== 'import' && to.kind !== 'unread' && to.kind !== 'field' && to.kind !== 'instance') return;
    if (to.kind === 'import' && (isMaker(to.path) || HARMLESS.test(to.path) || MOUNTS.has(to.path) || DEPENDS.test(to.path))) return;
    if (callee.kind === 'attribute' && this.modules.follow(this.#meaningOf(callee.object, names)).kind === 'super') return;
    const inside = (meaning: Meaning, steps = 2): readonly Meaning[] => {
      const found = this.modules.follow(meaning);
      if (steps === 0 || (found.kind !== 'sequence' && found.kind !== 'table')) return amongOf(found);
      return (found.kind === 'sequence' ? found.items : found.entries.map(([, value]) => value)).flatMap((each) => inside(each, steps - 1));
    };
    const all = argumentsOf(call).flatMap((each) => inside(this.#meaningOf(each.kind === 'starred' ? each.value : each, names)));
    const routers = all.filter(({ kind }) => kind === 'router');
    const by = `${written(callee)}(…)`;
    if (routers.length > 0) this.notes.push({ kind: 'handed', meanings: routers, by, ...this.#at(call, place) });
    const applications = to.kind === 'import' && this.modules.isOutside(to) && onlyWatches(to.path) ? [] : all.filter(({ kind }) => kind === 'application');
    for (const on of applications) this.notes.push({ kind: 'middleware', on, what: UNREAD, source: by, text: '', ...this.#at(call, place) });
  }

  #constructed(callee: Extract<Meaning, { kind: 'class' }>, call: CallExpression, names: Names): Meaning {
    const kind = this.#makes(callee);
    if (kind !== undefined) return definesPlacing(callee.info, this.modules) ? UNREAD : this.#make(kind, call, names);
    const site = { file: this.file, line: call.line, call, name: '' };
    const init = this.modules.memberOf(callee.info, '__init__');
    if (init === undefined) {
      const handed = new Map(call.keywords.flatMap(({ name, value }) => (name === undefined ? [] : [[name, this.#meaningOf(value, names)] as const])));
      // A dataclass is handed its fields by their place too, and any of them where that is not read.
      const fields = callee.info.statement.body.flatMap((each) => (each.kind === 'assignment' && each.annotation !== undefined ? each.targets.flatMap(namesIn) : []));
      const isPlaced = callee.info.bases.length === 0 && !isSpread(call);
      if (!isPlaced && (call.args.length > 0 || isSpread(call))) for (const name of fields) if (!handed.has(name)) handed.set(name, UNREAD);
      if (isPlaced) call.args.forEach((each, i) => void (fields[i] !== undefined && handed.set(fields[i], this.#meaningOf(each, names))));
      const isGiven = (call.args.length > 0 || call.keywords.length > 0) && this.modules.isBuiltOn(callee.info, isHttpException);
      return { kind: 'instance', of: callee, site, ...(handed.size === 0 ? {} : { handed }), ...(isGiven ? { status: this.#statusOf(call, 0, names) } : {}) };
    }
    if (init.kind !== 'function') return { kind: 'instance', of: callee, site };
    const instance: Meaning = { kind: 'instance', of: callee, site, fields: new Map() };
    const ran = this.#invoke({ ...init, self: instance }, { call, names }, true);
    // Where it was not run, what it keeps is what it would with nobody making it.
    return ran === SKIPPED ? { kind: 'instance', of: callee, site, fields: callee.info.anyone } : instance;
  }

  /** Follows a call into the function, where it may have to do with a route, or is a few lines whose answer is asked for. */
  #invoke({ info, self }: Extract<Meaning, { kind: 'function' }>, by: { readonly call: CallExpression; readonly names: Names } | undefined, awaited: boolean): Meaning {
    const { walked } = this;
    const given = by?.call.args.map((each) => (each.kind === 'starred' ? UNREAD : this.#meaningOf(each, by.names))) ?? [];
    const named = new Map<string, Meaning>();
    for (const each of by?.call.keywords ?? []) if (each.name !== undefined && by !== undefined) named.set(each.name, this.#meaningOf(each.value, by.names));
    const hands = [...given, ...named.values()].some((each) => isKnown(this.modules.follow(each)) || each.kind === 'method');
    const { depth, roots, conditional } = this.#frame;
    if (hands || this.modules.survey.isConcerned(info.fn)) {
      if (depth >= MAX_DEPTH || walked.calls >= MAX_CALLS) return SKIPPED;
      walked.calls += 1;
    } else {
      if (depth >= MAX_SMALL_DEPTH || walked.small >= MAX_SMALL_CALLS || !isSmall(info.fn)) return SKIPPED;
      walked.small += 1;
    }
    const back = info.run({
      self,
      placed: given,
      named,
      open: by !== undefined && isSpread(by.call),
      by: { roots, depth, conditional: conditional || this.#conditional },
    });
    return info.decorated || (info.fn.async && !awaited) ? UNREAD : back;
  }

  /** Whether the statement being read may not run. */
  #conditional = false;

  /** `Depends(f)`, `Security(f, scopes=[…])`, `Depends()`. */
  #dependency(call: CallExpression, path: string, names: Names): Dependency {
    const handed = argumentOf(call, 0, 'dependency');
    return {
      on: handed === undefined || isNone(handed) ? undefined : this.#meaningOf(handed, names),
      security: path.endsWith('Security'),
      text: handed === undefined ? '' : written(handed),
      file: this.file,
      line: call.line,
      ...(handed === undefined ? {} : { asked: { value: handed, reads: this.#reads(names.scope.later) } }),
    };
  }

  /** `getattr(app, "get")`, and `getattr(app, verb)`, which may be any of them. */
  #got(call: CallExpression, names: Names): Meaning {
    const [object, wanted] = call.args;
    if (object === undefined || wanted === undefined) return UNREAD;
    const name = this.modules.textOf(this.#meaningOf(wanted, names))?.text;
    const on = this.#meaningOf(object, names);
    if (name !== undefined) return this.#attributeOf(on, name, `${written(object)}.${name}`);
    return { kind: 'method', on, name: 'route', text: `${written(object)}.route` };
  }

  #registration(call: CallExpression, { on, name, text }: Extract<Meaning, { kind: 'method' }>, names: Names): Registration {
    const argument = argumentOf(call, 0, 'path');
    const path = argument === undefined ? UNREAD : this.#meaningOf(argument, names);
    const read = this.modules.textOf(path)?.text;
    const pathText = read !== undefined ? JSON.stringify(read) : argument === undefined ? '' : written(argument);
    const dependencies = call.keywords.find((keyword) => keyword.name === 'dependencies')?.value;
    const spread = call.keywords.some((keyword) => keyword.name === undefined);
    return {
      on,
      method: name,
      text,
      path,
      pathText,
      methods: this.#methods(call, name, names),
      dependencies: spread ? UNREAD : dependencies === undefined ? undefined : this.#meaningOf(dependencies, names),
      call,
      reads: this.#reads(names.scope.later),
    };
  }

  /** The methods of a route, upper case, and whether that is all of them. */
  #methods(call: CallExpression, method: string, names: Names): Registration['methods'] {
    if (method !== API_ROUTE && method !== ADD_API_ROUTE) return { read: [method.toUpperCase()], all: true };
    // Handed none, the framework serves GET. A `**` may hand it some.
    if (call.keywords.some((keyword) => keyword.name === undefined)) return { read: [], all: false };
    const given = call.keywords.find((keyword) => keyword.name === 'methods')?.value;
    if (given === undefined || isNone(given)) return { read: ['GET'], all: true };
    const list = this.modules.follow(this.#meaningOf(given, names));
    if (list.kind !== 'sequence' || !list.whole) return { read: [], all: false };
    const methods = list.items.map((item) => this.modules.textOf(item)?.text.toUpperCase());
    const read = methods.filter((each): each is string => each !== undefined && isHttpMethod(each) && each !== 'ALL');
    return { read: [...new Set(read)], all: read.length === methods.length && read.length > 0 };
  }

  #decorator(handler: Meaning, decorator: Expression, at: number, names: Names, place: Place): void {
    const meaning = this.#meaningOf(decorator, names);
    if (meaning.kind === 'registration') {
      this.notes.push({ kind: 'route', registration: meaning.registration, handler, answers: '', place: at, ...this.#at(decorator, place) });
      if (decorator.kind === 'call') for (const each of argumentsOf(decorator)) this.#scan(each, names, 'handed', place);
      return;
    }
    if (decorator.kind === 'call' && decorator.callee.kind === 'attribute' && decorator.callee.name === 'middleware') {
      const on = this.modules.follow(this.#meaningOf(decorator.callee.object, names));
      if (on.kind === 'application') this.notes.push({ kind: 'middleware', on, what: handler, source: written(decorator.callee), text: '', ...this.#at(decorator, place) });
    }
    const maker = decorator.kind === 'call' ? this.#meaningOf(decorator.callee, names) : meaning;
    if (maker.kind === 'import' || maker.kind === 'function' || maker.kind === 'unread') {
      const [first] = decorator.kind === 'call' ? decorator.args : [];
      const addressed = first !== undefined && this.modules.textOf(this.#meaningOf(first, names))?.text.startsWith('/') === true;
      const symbol = written(decorator.kind === 'call' ? decorator.callee : decorator);
      this.notes.push({ kind: 'imported', meaning: maker, symbol, addressed, ...this.#at(decorator, place) });
    }
    this.#decorates(decorator, names, place);
  }

  /**
   * A decorator that is no route by itself, or is on a class: a route in it, or
   * in what it is handed (`@traced(app.get("/x"))`), is in the place of one.
   */
  #decorates(decorator: Expression, names: Names, place: Place): void {
    const meaning = this.#meaningOf(decorator, names);
    if (meaning.kind === 'registration') {
      this.#handed(decorator, meaning, 'called', place);
      if (decorator.kind === 'call') for (const each of argumentsOf(decorator)) this.#scan(each, names, 'handed', place);
      return;
    }
    if (decorator.kind !== 'call') {
      this.#scan(decorator, names, 'handed', place);
      return;
    }
    this.#call(decorator, names, 'handed', place);
    this.#scan(decorator.callee, names, 'called', place);
    for (const each of argumentsOf(decorator)) {
      if (each.kind === 'call' && this.#meaningOf(each, names).kind === 'registration') this.#decorates(each, names, place);
      else this.#scan(each, names, 'handed', place);
    }
  }

  /** Every call in an expression that registers routes, and every way to register them handed to something else. */
  #scan(expression: Expression, names: Names, use: Use, place: Place): void {
    this.#seen(expression, names, use, place);
    if (expression.kind === 'attribute' || use === 'handed') this.#touches(expression, names);
  }

  #seen(expression: Expression, names: Names, use: Use, place: Place): void {
    if (expression.kind === 'name') {
      this.#handed(expression, this.#meaningOf(expression, names), use, place);
      return;
    }
    if (expression.kind === 'attribute') {
      const meaning = this.#meaningOf(expression, names);
      this.#handed(expression, meaning, use, place);
      this.#scan(expression.object, names, 'kept', place);
      return;
    }
    if (expression.kind === 'named') {
      this.#scan(expression.value, names, 'handed', place);
      const meaning = this.#meaningOf(expression.value, names);
      this.#named(expression.target, meaning);
      for (const name of namesIn(expression.target)) names.mayBind(name, { meaning });
      return;
    }
    if (expression.kind === 'await' && expression.value.kind === 'call') this.#meaningOf(expression, names);
    if (expression.kind !== 'call') {
      this.#scanInside(expression, names, place);
      return;
    }
    const conditional = this.#conditional;
    this.#conditional = place.conditional;
    if (this.#frame.noting && this.#frame.info !== undefined) this.#noteCall(expression, this.#frame.info, names);
    const served = this.#served(expression, names, place) || this.#puts(expression, names, place);
    if (!served) {
      this.#call(expression, names, use, place);
      this.#lends(expression, names, place);
    }
    this.#conditional = conditional;
    const { callee } = expression;
    if (callee.kind === 'attribute') this.#touches(callee, names);
    if (callee.kind === 'attribute') this.#scan(callee.object, names, 'kept', place);
    else if (!served) this.#scan(callee, names, 'called', place);
    for (const each of argumentsOf(expression)) if (!served || isStatement(each) || each.kind !== 'name') this.#scan(each, names, 'handed', place);
  }

  /** What is in an expression that is no call. */
  #scanInside(expression: Expression, names: Names, place: Place): void {
    for (const child of childrenOf(expression)) if (!isStatement(child)) this.#scan(child, names, 'handed', place);
  }

  /** `app.middleware("http")(timing)`. */
  #puts(call: CallExpression, names: Names, place: Place): boolean {
    const { callee, args } = call;
    if (callee.kind !== 'call' || callee.callee.kind !== 'attribute' || callee.callee.name !== 'middleware' || args[0] === undefined) return false;
    const on = this.modules.follow(this.#meaningOf(callee.callee.object, names));
    if (on.kind !== 'application') return false;
    this.notes.push({ kind: 'middleware', on, what: this.#meaningOf(args[0], names), source: written(callee.callee), text: written(args[0]), ...this.#at(call, place) });
    return true;
  }

  /** `app.get("/x")(handler)`: a route, where what it is handed is a function of the service. */
  #served(call: CallExpression, names: Names, place: Place): boolean {
    const [handed] = call.args;
    if (call.callee.kind === 'name' || handed === undefined) return false;
    const registering = this.#meaningOf(call.callee, names);
    if (registering.kind !== 'registration' || !isKnown(this.modules.follow(registering.registration.on))) return false;
    const handler = this.modules.follow(this.#meaningOf(handed, names));
    if (handler.kind !== 'function') return false;
    this.notes.push({ kind: 'route', registration: registering.registration, handler, answers: written(handed), ...this.#at(call, place) });
    return true;
  }

  /** `register(app.get)`, `compose(app.get("/x"))`, `reg(handler)`: a route this does not see being written. */
  #handed(expression: Expression, meaning: Meaning, use: Use, place: Place): void {
    if (use === 'kept') return;
    if (meaning.kind === 'registration') {
      const { on, method, text, path, pathText } = meaning.registration;
      // Of something not read, only a call of the decorator is one: `cache.get("a")` is a value like any other.
      if (!isKnown(on) && method !== API_ROUTE && !(use === 'called' && this.modules.textOf(path)?.text.startsWith('/') === true)) return;
      this.#row(on, method, `${text}(${pathText})`, 'a route registered by calling its decorator is not followed', expression, place);
    } else if (meaning.kind === 'method' && use === 'handed' && (isKnown(meaning.on) || isFrameworks(meaning.name))) {
      const join: JoinNote | undefined =
        meaning.name === 'mount'
          ? {
              kind: 'join',
              how: 'mount',
              under: { meaning: meaning.on, expression },
              handed: [],
              prefix: UNREAD,
              dependencies: undefined,
              within: this.#frame.info?.fn,
              text: meaning.text,
              open: true,
              said: true,
              ...this.#at(expression, place),
            }
          : undefined;
      if (join !== undefined) this.notes.push(join);
      this.#row(meaning.on, meaning.name, meaning.text, `${meaning.name} is handed on, and what it registers there is not followed`, expression, place, join);
    }
  }

  #call(call: CallExpression, names: Names, use: Use, place: Place): void {
    const { callee } = call;
    this.#initialised(call, names);
    const meaning = this.modules.follow(this.#meaningOf(callee, names));
    if (meaning.kind === 'import' || meaning.kind === 'class') {
      const isMaking = meaning.kind === 'import' ? isMaker(meaning.path) : this.#makes(meaning) !== undefined;
      if (isMaking) this.#meaningOf(call, names);
      if (isMaking && call.keywords.some((keyword) => keyword.name === 'routes' && !(keyword.value.kind === 'list' && keyword.value.items.length === 0))) {
        this.#row(UNREAD, 'routes', `${written(callee)}(routes=…)`, 'a list of routes handed to it is not followed', call, place);
      }
      if (meaning.kind === 'import' && MOUNTS.has(meaning.path)) this.#joins(call, undefined, 'mount', names, place, false, this.#listed.get(call));
    }
    if (meaning.kind === 'function' || meaning.kind === 'class') {
      const init = meaning.kind === 'class' ? this.modules.memberOf(meaning.info, '__init__') : meaning;
      const hands = argumentsOf(call).some((each) => isKnown(this.modules.follow(this.#meaningOf(each, names))));
      if (hands || (init?.kind === 'function' && this.modules.survey.isConcerned(init.info.fn))) this.#meaningOf(call, names);
    }
    if (meaning.kind === 'method') {
      if (isDecorator(meaning.name)) this.#handed(call, this.#meaningOf(call, names), use, place);
      else this.#registers(call, meaning, names, place);
      return;
    }
    if (callee.kind === 'name' && callee.id === 'setattr' && call.args[0] !== undefined && call.args[1] !== undefined) {
      const name = this.modules.textOf(this.#meaningOf(call.args[1], names))?.text;
      if (name === undefined || name === 'prefix') this.#moves(this.#meaningOf(call.args[0], names));
    }
    if (callee.kind !== 'attribute') return;
    const { object } = callee;
    const on = this.modules.follow(this.#meaningOf(object, names));
    if (callee.name === 'host' && isKnown(on)) {
      this.#row(UNREAD, 'host', `${written(callee)}(…)`, 'what host adds or moves is not followed', call, place, this.#joins(call, callee, 'host', names, place));
      return;
    }
    if (callee.name === 'add_middleware' && on.kind === 'application') {
      const what = argumentOf(call, 0, 'middleware_class');
      if (what !== undefined) this.notes.push({ kind: 'middleware', on, what: this.#meaningOf(what, names), source: written(callee), text: written(what), ...this.#at(call, place) });
      return;
    }
    if (!LIST_CHANGES.has(callee.name)) return;
    const list = this.#meaningOf(object, names);
    if (isRoutes(list)) {
      // `app.router.routes.append(Mount("/v1", sub))` says as much as `app.mount("/v1", sub)`.
      const isMounts = this.#listMounts(call, object, names);
      if (!isMounts) this.#row(list, 'routes', `${written(callee)}(…)`, 'the list of routes is changed by hand, which is not followed', call, place);
    } else if (object.kind === 'attribute' && object.name === 'routes' && !isSelf(object.object) && ADDS.has(callee.name)) {
      this.#row(this.#meaningOf(object.object, names), 'routes', `${written(callee)}(…)`, 'the list of routes is changed by hand, which is not followed', call, place);
    }
  }

  /** `Mount(…)` put in the list of routes of something, and that something. */
  readonly #listed = new Map<CallExpression, NonNullable<JoinNote['under']>>();

  /** Whether all that is put in a list of routes is mounted applications. */
  #listMounts(call: CallExpression, list: Expression, names: Names): boolean {
    if (call.callee.kind !== 'attribute' || !ADDS.has(call.callee.name) || list.kind !== 'attribute') return false;
    const under = { meaning: this.#meaningOf(list.object, names), expression: list.object };
    const added = call.args.slice(call.callee.name === 'insert' ? 1 : 0).flatMap((each) => (each.kind === 'list' || each.kind === 'tuple' ? each.items : [each]));
    if (added.length === 0 || !isKnown(this.modules.follow(under.meaning))) return false;
    return added.every((each) => {
      if (each.kind !== 'call') return false;
      const maker = this.modules.follow(this.#meaningOf(each.callee, names));
      if (maker.kind !== 'import' || !MOUNTS.has(maker.path) || maker.path.endsWith('Host')) return false;
      this.#listed.set(each, under);
      return true;
    });
  }

  /** `include_router`, `mount` and the `add_…_route` calls. */
  #registers(call: CallExpression, method: Extract<Meaning, { kind: 'method' }>, names: Names, place: Place): void {
    const { on, name, text } = method;
    const first = call.args[0] ?? call.keywords.find((keyword) => keyword.name === 'path')?.value;
    const path = first === undefined ? undefined : this.modules.textOf(this.#meaningOf(first, names))?.text;
    // `session.mount("https://", …)`: the framework refuses what is no address.
    if (!isKnown(on) && SHARED_CALLS.has(name) && path !== undefined && path !== '' && !path.startsWith('/')) return;
    // What a class built on a router does to itself is read where one of it is used.
    if (this.#isOwn(on)) return;
    if (name === 'mount' && !isKnown(on) && !this.#canMount(call, names)) return;
    if (name === 'mount' || name === 'include_router') {
      this.#joins(call, call.callee, name, names, place);
      return;
    }
    const endpoint = argumentOf(call, 1, name === 'add_route' ? 'route' : 'endpoint');
    if (name === ADD_API_ROUTE && isKnown(on) && !call.args.some((each) => each.kind === 'starred')) {
      const handler = endpoint === undefined ? UNREAD : this.modules.follow(this.#meaningOf(endpoint, names));
      this.notes.push({ kind: 'route', registration: this.#registration(call, method, names), handler, answers: endpoint === undefined ? '' : written(endpoint), ...this.#at(call, place) });
      return;
    }
    // An application is served by `add_route` too, being something a request can be handed to.
    const served = name !== 'add_route' || endpoint === undefined ? UNREAD : this.modules.follow(this.#meaningOf(endpoint, names));
    if (served.kind === 'application' || served.kind === 'around') this.#joins(call, call.callee, 'mount', names, place, true);
    this.#row(on, name, `${text}(…)`, `what ${name} adds or moves is not followed`, call, place);
  }

  /** An object of a class that is an application or a router, and leaves the routes where they are put. */
  #isOwn(on: Meaning): boolean {
    const of = on.kind === 'super' ? on.of : on.kind === 'instance' && on.of.kind === 'class' ? on.of.info : undefined;
    return of !== undefined && this.#makes({ kind: 'class', own: new Set(), open: true, info: of }) !== undefined && !definesPlacing(of, this.modules);
  }

  /**
   * Whether a `mount` of something not read can be the framework's: a path and
   * an application, by place or by name. `volume.mount(device)` is not.
   */
  #canMount(call: CallExpression, names: Names): boolean {
    if (isSpread(call)) return true;
    const others = call.keywords.some(({ name = '' }) => !['path', 'app', 'name'].includes(name));
    const path = argumentOf(call, 0, 'path');
    return !others && call.args.length <= 3 && argumentOf(call, 1, 'app') !== undefined && path !== undefined && this.#canBePath(path, names);
  }

  /** Whether a path the framework takes may be written this way: it starts with a slash. */
  #canBePath(expression: Expression, names: Names): boolean {
    const text = this.modules.textOf(this.#meaningOf(expression, names))?.text;
    if (text !== undefined) return text === '' || text.startsWith('/');
    switch (expression.kind) {
      case 'binary':
        return expression.operator === '+' && this.#canBePath(expression.left, names);
      case 'fstring': {
        const [first] = expression.parts;
        return typeof first !== 'string' || first === '' || first.startsWith('/');
      }
      case 'number':
      case 'constant':
      case 'list':
      case 'tuple':
      case 'set':
      case 'dict':
        return false;
      default:
        return true;
    }
  }

  /** Notes a call that serves what it is handed under an address of its own. */
  #joins(call: CallExpression, by: Expression | undefined, how: JoinNote['how'], names: Names, place: Place, said = false, on?: JoinNote['under']): JoinNote {
    const method = by === undefined ? undefined : this.#meaningOf(by, names);
    const under =
      by?.kind === 'attribute'
        ? { meaning: method?.kind === 'method' ? method.on : this.#meaningOf(by.object, names), expression: by.object }
        : method?.kind === 'method' && by !== undefined
          ? { meaning: method.on, expression: by }
          : on;
    const spread = isSpread(call);
    const keyword = (name: string): Expression | undefined => call.keywords.find((each) => each.name === name)?.value;
    const isInclude = how === 'include_router';
    const routes = keyword('routes');
    const given = isInclude ? [argumentOf(call, 0, 'router')] : [argumentOf(call, 1, 'app'), routes];
    // `include_router(router, **OPTIONS)` says which router, and not where.
    const named = isInclude && spread && !call.args.some((each) => each.kind === 'starred') && given[0] !== undefined;
    const handed = (spread && !named ? argumentsOf(call) : given).flatMap((expression) =>
      expression === undefined ? [] : [{ meaning: this.#meaningOf(expression, names), expression }],
    );
    const path = isInclude ? keyword('prefix') : argumentOf(call, 0, 'path');
    const dependencies = keyword('dependencies');
    const note: JoinNote = {
      kind: 'join',
      how,
      ...(under === undefined ? {} : { under }),
      handed,
      prefix: spread ? UNREAD : path === undefined ? (isInclude ? EMPTY : UNREAD) : this.#meaningOf(path, names),
      dependencies: spread ? UNREAD : dependencies === undefined ? undefined : this.#meaningOf(dependencies, names),
      within: this.#frame.info?.fn,
      text: `${written(call.callee)}(…)`,
      ...(spread && !named ? { open: true as const } : {}),
      ...(said || how === 'host' ? { said: true as const } : {}),
      ...this.#at(call, place),
    };
    this.notes.push(note);
    return note;
  }

  #row(on: Meaning, method: string, symbol: string, why: string, at: Position, place: Place, join?: JoinNote): void {
    this.notes.push({ kind: 'row', on, method, symbol, why, ...(join === undefined ? {} : { join }), ...this.#at(at, place) });
  }

  // The calls of a body, for the edges between functions.

  #noteCall(call: CallExpression, from: FunctionInfo, names: Names): void {
    const { callee } = call;
    const name = lastOf(callee);
    const { line } = call;
    const at = HANDING.get(name);
    if (at !== undefined) {
      const handed = argumentOf(call, at, 'func');
      const meaning = handed === undefined ? UNREAD : this.#meaningOf(handed, names);
      const isBound = meaning.kind === 'instance' && meaning.bound !== undefined;
      if (handed?.kind !== 'other' && handed?.kind !== 'name' && handed?.kind !== 'attribute' && !isBound) {
        this.calls.push({ from, callee: UNREAD, on: undefined, text: '', name, line, via: name, nameless: true, ...this.#around() });
      } else if (handed !== undefined && handed.kind !== 'other') {
        const on = handed.kind === 'attribute' ? this.#meaningOf(handed.object, names) : undefined;
        this.calls.push({ from, callee: meaning, on, text: written(handed), name: lastOf(handed), line, via: name, ...this.#around() });
      }
    }
    if (STARTING.has(name)) for (const each of call.args) if (each.kind === 'call') this.#handing.set(each, name);
    const via = this.#handing.get(call);
    const meaning = this.#meaningOf(callee, names);
    if (callee.kind !== 'name' && callee.kind !== 'attribute') {
      if (!isPlain(meaning)) this.calls.push({ from, callee: meaning, on: undefined, text: written(callee), name, line, nameless: true, written: call, ...this.#around() });
      return;
    }
    if (callee.kind === 'name' && names.possible(callee.id) === undefined) {
      // `sorted(all, key=rank)` calls what it is handed.
      const by = call.keywords.find((each) => each.name === 'key')?.value;
      const run = by === undefined ? undefined : this.#meaningOf(by, names);
      if (run !== undefined && by?.kind !== 'other') this.calls.push({ from, callee: run, on: undefined, text: '', name, line, nameless: true, ...this.#around() });
      // `ValueError("…")` is no more than the thing that is raised.
      if (!SILENT.has(callee.id) && !BUILT_INS.has(callee.id) && !/^[A-Z]\w*(Error|Exception|Warning|Exit|Interrupt|Iteration)$|^Exception$/.test(callee.id)) this.calls.push({ from, callee: UNREAD, on: undefined, text: callee.id, name, line, nameless: true, written: call, ...this.#around() });
      return;
    }
    const on = callee.kind === 'attribute' ? this.#meaningOf(callee.object, names) : undefined;
    this.calls.push({ from, callee: meaning, on, text: written(callee), name, line, written: call, ...(via === undefined ? {} : { via }), ...this.#around() });
  }
}

/** What a call that was not followed gives back: told from one that gave back nothing read. */
const SKIPPED: Meaning = { kind: 'unread' };

/** A function as defined, with what is asked of its parameters looked up when it is asked. */
class Defined implements FunctionInfo {
  readonly fn: FunctionStatement;
  readonly file: string;
  readonly id: string;
  readonly label: string;
  readonly owner: ClassInfo | undefined;
  readonly decorated: boolean;
  readonly marks: readonly string[];
  readonly wrappers: readonly Meaning[];
  readonly decorations: FunctionInfo['decorations'];
  readonly outer: FunctionInfo | undefined;
  readonly around: (name: string) => Meaning;
  readonly reads: Reads;
  readonly run: (given: Given) => Meaning;
  readonly callers: (readonly FunctionInfo[])[] = [];
  #depends: ReadonlyMap<string, readonly Dependency[]> | undefined;
  #returns: Meaning | undefined;

  constructor(
    { fn, file, id, label, owner, decorated, marks, wrappers, decorations, outer, around, reads, run }: Omit<FunctionInfo, 'depends' | 'dependsOf' | 'returns' | 'callers'>,
    private readonly read: <T>(what: (names: Names) => T) => T,
    private readonly typed: (annotation: Expression, names: Names) => Meaning | undefined,
    private readonly dependencies: (parameter: FunctionStatement['parameters'][number], names: Names) => readonly Dependency[],
  ) {
    this.fn = fn;
    this.file = file;
    this.id = id;
    this.label = label;
    this.owner = owner;
    this.decorated = decorated;
    this.marks = marks;
    this.wrappers = wrappers;
    this.decorations = decorations;
    this.outer = outer;
    this.around = around;
    this.reads = reads;
    this.run = run;
  }

  get depends(): readonly Dependency[] {
    this.#depends ??= this.read((names) => new Map(this.fn.parameters.map((each) => [each.name, this.dependencies(each, names)])));
    return [...this.#depends.values()].flat();
  }

  readonly dependsOf = (parameter: string): readonly Dependency[] => (this.depends.length === 0 ? [] : (this.#depends?.get(parameter) ?? []));

  get returns(): Meaning | undefined {
    const { returns } = this.fn;
    if (returns !== undefined) this.#returns ??= this.read((names) => this.typed(returns, names));
    return this.#returns;
  }
}

/** `dict[str, int] | None`: a thing of Python's own, with no method of this service. */
const isBuiltIn = (annotation: Expression, names: Names): boolean => {
  if (annotation.kind === 'subscript') return isBuiltIn(annotation.object, names);
  if (annotation.kind === 'binary') return annotation.operator === '|' && (isNone(annotation.left) || isBuiltIn(annotation.left, names)) && (isNone(annotation.right) || isBuiltIn(annotation.right, names));
  return annotation.kind === 'name' && BUILT_IN_TYPES.has(annotation.id) && names.possible(annotation.id) === undefined;
};

const isMaker = (path: string): boolean => APPLICATIONS.has(path) || ROUTERS.has(path);

/** Whether a class built on an application or a router changes how a route is placed, itself or in a class of this service it is built on. */
const definesPlacing = (info: ClassInfo, modules: Modules, steps = 8): boolean =>
  steps === 0 ||
  info.statement.body.some((each) => {
    if (each.kind === 'function') return each.name === '__init__' ? !makesAsIs(each) : PLACING.test(each.name) && !passesOn(each);
    return each.kind === 'assignment' && each.targets.flatMap(namesIn).some((name) => PLACING.test(name));
  }) ||
  info.bases.some((each) => {
    const base = modules.follow(each);
    if (base.kind === 'class') return definesPlacing(base.info, modules, steps - 1);
    return !(base.kind === 'import' && (isMaker(base.path) || modules.isBareBase(base.path)));
  });

/** Whether what a class is made with goes on to the framework with nothing done about the prefix or the routes. */
const makesAsIs = (fn: FunctionStatement): boolean => {
  let touches = fn.parameters.some(({ name }) => name === 'prefix');
  let makes = false;
  walk(fn.body, (node) => {
    if (node.kind === 'string') touches ||= node.value === 'prefix' || node.value === 'routes';
    else if (node.kind === 'name') touches ||= node.id === 'prefix';
    else if (node.kind === 'attribute') {
      touches ||= node.name === 'prefix' || node.name === 'routes' || node.name === 'router' || REGISTERING.has(node.name) || isDecorator(node.name);
      makes ||= node.name === '__init__';
    } else if (node.kind === 'call') touches ||= node.keywords.some(({ name }) => name === 'prefix' || name === 'routes' || name === 'dependencies');
  });
  return makes && !touches;
};

/** Whether a method that registers a route hands the path and the methods on as they came. */
const passesOn = (fn: FunctionStatement): boolean => {
  if (!isDecorator(fn.name) && fn.name !== ADD_API_ROUTE) return false;
  const [, path] = fn.parameters;
  if (path === undefined) return false;
  let count = 0;
  let isWhole = !namesBoundIn(fn.body).includes(path.name);
  walk(fn.body, (node) => {
    if (node.kind !== 'call' || node.callee.kind !== 'attribute' || (!isDecorator(node.callee.name) && node.callee.name !== ADD_API_ROUTE)) return;
    // `kwargs.get("name")` is no route.
    const { object } = node.callee;
    if (!isSelf(object) && !(object.kind === 'call' && object.callee.kind === 'name' && object.callee.id === 'super')) return;
    count += 1;
    const given = argumentOf(node, 0, 'path');
    const isSame = given?.kind === 'name' && given.id === path.name;
    const rest = fn.parameters.some(({ kind }) => kind === 'keyword-rest');
    const handsMethods = VERBS.has(fn.name) ? node.callee.name === fn.name : node.keywords.some(({ name, value }) => name === undefined || (name === 'methods' && value.kind === 'name' && value.id === 'methods'));
    const handsRest = !rest || node.keywords.some(({ name }) => name === undefined);
    isWhole &&= isSame && handsMethods && handsRest;
  });
  return isWhole && count === 1;
};

const givingBack = (fn: FunctionStatement): { readonly gives?: number } => {
  const gives = givesOf(fn);
  return gives === undefined ? {} : { gives };
};

/** The statements of a function that run once what it yielded was used: for a dependency, once the handler has. */
const behindYield = (fn: FunctionStatement): ReadonlySet<Statement> => {
  const found = new Set<Statement>();
  if (!isGenerator(fn)) return found;
  const yields = (nodes: readonly (Statement | Expression)[]): boolean => isGenerator({ ...fn, body: nodes.filter(isStatement) }) || nodes.some((each) => !isStatement(each) && yieldsIn(each));
  /** Whether what comes after a body is behind; `undefined` where nothing does. */
  const go = (body: readonly Statement[], from: boolean): boolean | undefined => {
    let after = from;
    for (const each of body) {
      if (after) {
        found.add(each);
        continue;
      }
      const past = through(each);
      if (past === undefined) return undefined;
      after = past;
    }
    return after;
  };
  const all = (ways: readonly (boolean | undefined)[]): boolean | undefined => {
    const on = ways.filter((each) => each !== undefined);
    return on.length === 0 ? undefined : on.every(Boolean);
  };
  const through = (statement: Statement): boolean | undefined => {
    switch (statement.kind) {
      case 'return':
        return undefined;
      case 'other':
        return statement.what === 'RaiseStatement' ? undefined : isYield(statement) || yields(statement.children);
      case 'if':
        return all([...statement.branches.map(({ body }) => go(body, false)), go(statement.orElse, false)]);
      case 'with':
        return go(statement.body, false);
      case 'try': {
        const [first] = statement.body;
        // Nothing but what it is given back can go wrong where it begins with one.
        const isFirst = first !== undefined && first.kind !== 'if' && first.kind !== 'try' && first.kind !== 'with' && yields([first]);
        const tried = go(statement.body, false);
        const ways = [tried === undefined ? undefined : go(statement.orElse, tried), ...statement.handlers.map(({ body }) => go(body, isFirst))];
        const past = all(ways);
        return go(statement.finalBody, past ?? isFirst) === undefined ? undefined : past;
      }
      case 'for':
      case 'while':
      case 'match':
        for (const body of statement.kind === 'match' ? statement.cases.map((each) => each.body) : [statement.body, statement.orElse]) go(body, false);
        return false;
      case 'assignment':
      case 'expression':
        return statement.value !== undefined && yields([statement.value]);
      default:
        return false;
    }
  };
  go(fn.body, false);
  return found;
};

const yieldsIn = (expression: Expression): boolean => {
  let does = false;
  walk([expression], (node) => {
    does ||= isYield(node);
  });
  return does;
};

const isGenerator = ({ body }: FunctionStatement): boolean => {
  let yields = false;
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    yields ||= node.kind === 'other' && node.what.startsWith('Yield');
    return true;
  });
  return yields;
};

/** Whether a method of a class may itself register a route with what it is handed. */
const registersInside = (fn: FunctionStatement): boolean => {
  let found = false;
  walk(fn.body, (node) => {
    found ||= node.kind === 'attribute' && (isDecorator(node.name) || REGISTERING.has(node.name));
  });
  return found;
};

/** The names of lists something else holds too, and may change: given to another name, put in something, or handed to what is not read. */
const heldElsewhere = (body: readonly Statement[], { survey }: Modules): Set<string> => {
  const names = new Set<string>();
  const add = (...expressions: readonly (Expression | undefined)[]): void => {
    for (const each of expressions) if (each?.kind === 'name') names.add(each.id);
  };
  // `for at, router in …` gives names to parts, and puts nothing in anything.
  const targets = new Set<Expression>();
  walk(body, (node) => {
    if (node.kind === 'for') targets.add(node.target);
    else if (node.kind === 'assignment') for (const each of node.targets) targets.add(each);
    if (node.kind === 'attribute' && !LOOKING.has(node.name)) add(node.object);
    else if (node.kind === 'call') {
      const { callee } = node;
      const isRead = callee.kind === 'name' && (READING.has(callee.id) || survey.isFunction(callee.id));
      if (!isRead) add(...node.args, ...node.keywords.filter(({ name }) => name !== undefined && name !== 'methods' && name !== 'dependencies' && name !== 'tags').map(({ value }) => value));
    } else if (node.kind === 'assignment' || node.kind === 'named') add(node.value);
    else if (node.kind === 'list' || node.kind === 'tuple') add(...(targets.has(node) ? [] : node.items));
    else if (node.kind === 'dict') add(...node.entries.map(({ value }) => value));
  });
  return names;
};
