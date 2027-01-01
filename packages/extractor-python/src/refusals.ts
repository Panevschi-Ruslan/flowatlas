/**
 * Whether a dependency refuses a request (P436).
 *
 * Two of the answers are certain, and each has a closed list behind it. `sure`:
 * the function is of one of the shapes in `conditions.ts`. `no`: every call in
 * it was followed into this service and read to its end, or is of a function
 * known to refuse nobody; no method runs in it that nobody wrote a call of; and
 * no 401 or 403 is raised anywhere in all of that. Between them, `likely` is
 * one where a refusal was seen, and `maybe` one where something was not read.
 *
 * What comes out of a function is worked out from what comes out of the ones
 * it calls, however deep, until nothing changes any more: functions that call
 * each other are no different from the rest.
 */
import type { Calls, Target } from './calls.js';
import type { Catching, Caught, Often } from './catching.js';
import { REFUSED, Shapes } from './conditions.js';
import { amongOf, isPlain, numbersOf, type ClassInfo, type Decoration, type Dependency, type FunctionInfo, type Meaning } from './meaning.js';
import { isHttpException, type Modules } from './modules.js';
import type { CallNote, TouchNote } from './notes.js';
import { isPlainWrapper, type Packages } from './packages.js';
import { pythonsAbove } from './survey.js';
import { saysHandled } from './swallowing.js';
import { walk, type Expression } from './syntax/index.js';
import type { Thrown, Way } from './values.js';

export type Verdict = 'sure' | 'likely' | 'maybe' | 'no';

type Get = (key: string) => readonly Thrown[];

const REFUSING: ReadonlySet<number> = new Set([401, 403]);

/** More kinds of exception than this are no longer told apart. */
const MAX_THROWN = 24;
const MAX_ROUNDS = 60;

const SCHEME = /^fastapi\.security\./;
const EVERYTHING: ReadonlySet<string> = new Set(['Exception', 'BaseException']);
/** Methods a class runs by itself when one of it is made, and marks of those a model does. */
const MAKING: ReadonlySet<string> = new Set(['__new__', '__post_init__', 'model_post_init']);
const CHECKING: ReadonlySet<string> = new Set(['validator', 'root_validator', 'field_validator', 'model_validator']);
const PROPERTIES: ReadonlySet<string> = new Set(['property', 'cached_property']);
/** Methods of an object that Python runs for an operator, a test, a loop, a text of it: all but those that make it, or that are noted where they run. */
const OPERATOR = /^__(?!init__|new__|post_init__|init_subclass__|call__|enter__|aenter__|exit__|aexit__|getattr__|getattribute__|setattr__|delattr__|class_getitem__|get_pydantic|set_name__|del__|reduce|getstate__|setstate__)\w+__$/;
/** The same, for an attribute of any name. */
const ANY_ATTRIBUTE = ['__getattribute__', '__getattr__', '__setattr__'] as const;
/** `requires(scopes)` of Starlette: turns away whoever has not all of them, with a 403, the status it is told, or a redirect. */
const REQUIRES = 'starlette.authentication.requires';
const UNKNOWN: Thrown = { refuses: false };
/** What stands in for a dependency may be anything. */
const REPLACED: Thrown = { refuses: false, replaced: true };

/** What a constant says: `auto_error=False`. */
const saidBy = (expression: Expression | undefined): 'on' | 'off' | undefined => {
  if (expression?.kind !== 'constant') return undefined;
  return expression.text === 'False' ? 'off' : expression.text === 'True' ? 'on' : undefined;
};

export class Refusals {
  readonly #from = new Map<string, CallNote[]>();
  readonly #touched = new Map<string, TouchNote[]>();
  readonly #written = new Map<Expression, CallNote[]>();
  readonly #inside = new Map<string, FunctionInfo[]>();
  readonly #infos = new Map<string, FunctionInfo>();
  readonly #known = new Map<string, readonly Thrown[]>();
  readonly #operators = new Map<string, readonly FunctionInfo[]>();
  /** Methods of any class here that run for an operator, or for an attribute by its name. */
  readonly #anywhere = new Map<string, FunctionInfo[]>();
  readonly #shapes: Shapes;
  #answered: readonly { readonly path: string; readonly type: Meaning; readonly hands: boolean }[] | undefined;
  #unseen: boolean | undefined;
  #replaced: ReadonlySet<string> | undefined;

  constructor(
    calls: readonly CallNote[],
    touches: readonly TouchNote[],
    functions: readonly FunctionInfo[],
    private readonly targets: Calls,
    private readonly modules: Modules,
    private readonly packages: Packages,
  ) {
    for (const note of calls) {
      push(this.#from, note.from.id, note);
      if (note.written !== undefined) push(this.#written, note.written, note);
    }
    for (const touch of touches) push(this.#touched, touch.from.id, touch);
    for (const info of functions) {
      this.#infos.set(info.id, info);
      for (let at = info.outer; at !== undefined; at = at.outer) push(this.#inside, at.id, info);
      if (info.owner === undefined) continue;
      if (OPERATOR.test(info.fn.name)) push(this.#anywhere, 'operators', info);
      else if (ANY_ATTRIBUTE.some((name) => name === info.fn.name)) push(this.#anywhere, 'attributes', info);
      else if (isProperty(info)) push(this.#anywhere, `.${info.fn.name}`, info);
    }
    this.#shapes = new Shapes({
      notesOf: (call) => this.#written.get(call) ?? [],
      raised: (what) => this.#raisedFor(what),
      functionOf: (callee) => this.#functionOf(callee),
      schemeOf: (on) => this.schemeOf(on),
      isOfScheme: (note, from) => this.#isOfScheme(note, from),
      pathOf: (of) => packages.pathOf(of),
      isKnown: (of) => packages.isListed(packages.pathOf(of)),
      isPlain: (of) => of !== undefined && isPlain(modules.follow(of)),
      catches: (names, thrown) => this.#catches(names, thrown),
      mayDrop: (manager) => this.#mayDrop(manager),
      isWrapped: (info) => info.wrappers.some((each) => !this.#isQuietWrapper(each)),
      follow: (meaning) => modules.follow(meaning),
      attributeOf: (on, name) => modules.attributeOf(on, name),
    });
  }

  /** Whether what is handed to `Depends` refuses. */
  of(on: Meaning | undefined): Verdict {
    if (on === undefined) return 'maybe';
    const all = this.#settled((get) => this.#asked(on, get));
    const among = amongOf(this.modules.called(on));
    return !all.some(({ replaced }) => replaced === true) && among.every((each) => this.#shapes.ofDependency(this.modules.called(each)).length > 0) ? 'sure' : verdictOf(all);
  }

  /** Whether `app.dependency_overrides` may put another in the place of a dependency, or of what it runs. */
  mayBeReplaced(on: Meaning): boolean {
    return this.#settled((get) => this.#asked(on, get)).some(({ replaced }) => replaced === true);
  }

  /** Whether all a function of the service raises itself is of another status: a 404 where a feature is off. */
  isOther(on: Meaning): boolean {
    const target = this.targets.targetOf(on);
    const raised = target.kind === 'function' ? (this.#from.get(target.info.id) ?? []).filter((note) => note.raised === true) : [];
    return raised.length > 0 && raised.every((note) => this.#raised(note).length === 0);
  }

  /**
   * Whether a request may be refused by what no call in front of a route shows:
   * a handler here that makes a 401 or 403 of an exception anything may raise,
   * or that was not read; or a validator of a model that raises one. No route is
   * said to be open then.
   */
  get answersUnseen(): boolean {
    this.#unseen ??= this.#handled.some(({ path, type, hands }) => !hands && type.kind !== 'class' && !OF_REFUSALS.test(path) && !this.#isHttp(type)) || [...this.#infos.values()].some((info) => this.#isValidator(info) && this.#settled((get) => get(`called\n${info.id}`)).some(({ refuses }) => refuses));
    return this.#unseen;
  }

  #isValidator({ owner, fn, marks }: FunctionInfo): boolean {
    if (marks.some((mark) => CHECKING.has(mark)) || this.modules.survey.validators.has(fn.name)) return true;
    return owner !== undefined && (MAKING.has(fn.name) || fn.name === '__init__') && this.modules.isBuiltOn(owner, (path) => path.startsWith('pydantic.'));
  }

  /** Whether `app.dependency_overrides` puts another in the place of a dependency: of any, where one was not read. */
  #isReplaced(on: Meaning): boolean {
    this.#replaced ??= new Set(this.modules.survey.overrides.map(({ file, path }) => placeOf(this.modules.namedIn(file, path)) ?? ANY));
    return this.#replaced.size > 0 && (this.#replaced.has(ANY) || this.#replaced.has(placeOf(this.modules.follow(on)) ?? ''));
  }

  /** Whether a decorator below the one that registers a handler refuses in front of it. */
  ofDecorator(decoration: Decoration): Verdict {
    const { what, handed } = decoration;
    const found = this.modules.called(what);
    // Another route of the same function, or middleware by the same name.
    if (found.kind === 'method' || found.kind === 'registration') {
      const on = this.modules.follow(found.kind === 'method' ? found.on : found.registration.on);
      return on.kind === 'application' || on.kind === 'router' ? 'no' : 'maybe';
    }
    if (found.kind === 'import' && this.modules.isOutside(found)) {
      if (found.path === REQUIRES) return this.#requires(decoration);
      return isPlainWrapper(found.path) ? 'no' : 'maybe';
    }
    if (found.kind !== 'function') return 'maybe';
    const { info, self } = found;
    const inside = this.#inside.get(info.id) ?? [];
    const [first] = self === undefined ? info.fn.parameters : info.fn.parameters.slice(1);
    // `@checked` hands it the handler, and `@checked("admin")` hands that to what comes back.
    const direct = handed === undefined ? [first?.name] : inside.filter(({ outer }) => outer?.id === info.id).map(({ fn }) => fn.parameters[0]?.name);
    const handler = new Set(direct.flatMap((name) => (name === undefined ? [] : [name])));
    if (handler.size === 0) return 'maybe';
    const all = [info, ...inside];
    const runs = all.filter(({ id }) => this.#from.get(id)?.some(({ text }) => handler.has(text)) === true);
    if (runs.length > 0 && runs.every((each) => this.#shapes.ofFunction(each, 'called', undefined, handler).length > 0)) return 'sure';
    return verdictOf(this.#settled((get) => all.flatMap(({ id }) => get(`called\n${id}\n${[...handler].join()}`))));
  }

  #requires({ handed }: Decoration): Verdict {
    if (handed === undefined || handed.open) return 'maybe';
    const scopes = this.modules.follow(handed.placed[0] ?? handed.named.get('scopes') ?? { kind: 'unread' });
    if (scopes.kind === 'text') return 'sure';
    if (scopes.kind !== 'sequence') return 'likely';
    return scopes.items.length > 0 ? 'sure' : scopes.whole ? 'no' : 'likely';
  }

  /** The function calling a thing runs, where no other may take its place. */
  #functionOf(callee: Meaning): FunctionInfo | undefined {
    if (amongOf(this.modules.called(callee)).length > 1) return undefined;
    const target = this.targets.targetOf(callee);
    return target.kind === 'function' && this.targets.overriding(target.info).length === 0 ? target.info : undefined;
  }

  /** Whether a call in a scheme of the service is of the one of the framework: `super().__call__(request)`. */
  #isOfScheme({ name, on, callee }: CallNote, { owner }: FunctionInfo): boolean {
    return name === '__call__' && on?.kind === 'super' && owner !== undefined && this.modules.isBuiltOn(owner, (path) => SCHEME.test(path)) && this.targets.targetOf(callee).kind !== 'function';
  }

  /** Whether an object of a class of `fastapi.security` refuses a request that brings nothing; `undefined` where a thing is none. */
  schemeOf(on: Meaning): 'on' | 'off' | 'unread' | undefined {
    const { modules } = this;
    const found = modules.follow(on);
    if (found.kind !== 'instance') return undefined;
    const of = modules.follow(found.of);
    if (of.kind === 'import' ? !SCHEME.test(of.path) : of.kind !== 'class' || !modules.isBuiltOn(of.info, (path) => SCHEME.test(path))) return undefined;
    // `scheme.auto_error = False`, once it is made.
    if (modules.survey.isGiven('auto_error')) return 'unread';
    const given = found.site?.call?.keywords.find(({ name }) => name === 'auto_error');
    if (given !== undefined) return saidBy(given.value) ?? 'unread';
    if (found.site?.call?.keywords.some(({ name }) => name === undefined) === true) return 'unread';
    // By its place: `OAuth2PasswordBearer("token", None, None, None, False)`. The first few are texts.
    if (found.site?.call?.args.some((each, at) => each.kind !== 'string' && (at > 1 || of.kind === 'class' || each.kind === 'constant' || each.kind === 'starred')) === true) return 'unread';
    return of.kind === 'class' ? this.#autoOf(of.info) : 'on';
  }

  /** The same, as the class says it: by what it hands on, or the default of what it takes. */
  #autoOf({ statement }: ClassInfo): 'on' | 'off' | 'unread' {
    let mentioned = false;
    let handed: 'on' | 'off' | undefined;
    let taken: 'on' | 'off' | undefined;
    walk(statement.body, (node) => {
      if (node.kind === 'call') {
        const given = node.keywords.find(({ name }) => name === 'auto_error');
        if (given === undefined) return;
        mentioned = true;
        handed ??= saidBy(given.value);
      } else if (node.kind === 'function') {
        const given = node.parameters.find(({ name }) => name === 'auto_error');
        if (given === undefined) return;
        mentioned = true;
        taken ??= saidBy(given.default);
      }
    });
    return handed ?? taken ?? (mentioned ? 'unread' : 'on');
  }

  /** What comes out of a thing, with everything below it worked out. */
  #settled(what: (get: Get) => readonly Thrown[]): readonly Thrown[] {
    for (const key of keysOf(what)) this.#settle(key);
    return what((key) => this.#known.get(key) ?? []);
  }

  #settle(root: string): void {
    if (this.#known.has(root)) return;
    // Everything below it, what is called before what calls it.
    const order: string[] = [];
    const seen = new Set([root]);
    const needsOf = (key: string): readonly string[] => keysOf((get) => this.#outOf(key, get));
    const stack = [{ key: root, needs: needsOf(root), at: 0 }];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const next = top.needs[top.at];
      top.at += 1;
      if (next === undefined) {
        order.push(top.key);
        stack.pop();
      } else if (!seen.has(next) && !this.#known.has(next)) {
        seen.add(next);
        stack.push({ key: next, needs: needsOf(next), at: 0 });
      }
    }
    const values = new Map<string, readonly Thrown[]>();
    const get: Get = (key) => this.#known.get(key) ?? values.get(key) ?? [];
    const told = (all: readonly Thrown[]): string => all.map(keyOf).sort().join('\n');
    let changed = true;
    for (let round = 0; changed && round < MAX_ROUNDS; round += 1) {
      changed = false;
      for (const key of order) {
        const next = this.#outOf(key, get);
        if (told(next) !== told(get(key))) changed = true;
        values.set(key, next);
      }
    }
    for (const key of order) this.#known.set(key, changed ? [UNKNOWN] : get(key));
    // What is called first, so that none is looked into from far above.
    this.#shapes.prepare(
      order.flatMap((key) => {
        const [way = '', id = '', handler] = key.split('\n');
        const info = handler === undefined ? this.#infos.get(id) : undefined;
        return info === undefined ? [] : [{ info, way: way as Way }];
      }),
    );
  }

  /** What comes out of one function, a way and an id, given what comes out of the ones it asks about; or of any method there is of a name. */
  #outOf(key: string, get: Get): readonly Thrown[] {
    const [front = '', name = '', around] = key.split('\n');
    if (front === 'named' || front === 'anywhere') {
      const all = front === 'named' ? this.targets.methodsNamed(name) : (this.#anywhere.get(name) ?? []);
      return thrownOnce(unknown(all.flatMap(({ id }) => get(`called\n${id}`))));
    }
    const info = this.#infos.get(name);
    if (info === undefined) return [UNKNOWN];
    const way = front as Way;
    const handler = around?.split(',') ?? [];
    const out: Thrown[] = [];
    // Called by another function, what a parameter depends on is not run: it is handed the thing.
    if (way !== 'called') {
      for (const each of info.depends) out.push(...this.#ofDependency(each, get));
    }
    for (const note of this.#from.get(info.id) ?? []) {
      // The handler ran by then, or is what this is around.
      if ((note.after === true && way !== 'called') || handler.includes(note.text)) continue;
      out.push(...this.#past(this.#ofNote(note, get, info, way), note.within));
    }
    for (const touch of this.#touched.get(info.id) ?? []) if (!touch.after || way === 'called') out.push(...this.#ofTouch(touch, get));
    // What a decorator that was not read does with any of it is its own affair.
    if (info.wrappers.some((each) => !this.#isQuietWrapper(each))) out.push(UNKNOWN);
    return thrownOnce(out);
  }

  #ofDependency({ on }: Dependency, get: Get): readonly Thrown[] {
    return on === undefined ? [UNKNOWN] : this.#asked(on, get);
  }

  /** What comes out of a thing handed to `Depends`. */
  #asked(on: Meaning, get: Get): readonly Thrown[] {
    const out = this.#askedAsIs(on, get);
    return this.#isReplaced(on) ? [REPLACED, ...out] : out;
  }

  #askedAsIs(on: Meaning, get: Get): readonly Thrown[] {
    const found = this.modules.called(on);
    const among = amongOf(found);
    if (among.length > 1) return among.flatMap((each) => this.#asked(each, get));
    const scheme = this.schemeOf(found);
    const target = this.targets.targetOf(found);
    if (scheme !== undefined && target.kind !== 'function') return scheme === 'off' ? [] : [REFUSED];
    if (target.kind === 'function') return this.#ofFunction(target.info, found, scheme === undefined || scheme === 'unread' ? 'asked' : scheme, get);
    return found.kind === 'other' ? [] : this.#ofTarget(target, found, undefined, get);
  }

  /** What comes out of a function, or of a class it makes one of. */
  #ofFunction(info: FunctionInfo, found: Meaning, way: Way, get: Get): readonly Thrown[] {
    const out = get(`${way}\n${info.id}`);
    if (found.kind !== 'class') return out;
    return [...out, ...this.#ofMaking(found.info, get), ...(this.packages.isQuietClass(found.info) ? [] : [UNKNOWN])];
  }

  /** What a class runs by itself when one of it is made. */
  #ofMaking(info: ClassInfo, get: Get): readonly Thrown[] {
    return info.statement.body.flatMap((each) => {
      if (each.kind !== 'function') return [];
      const member = MAKING.has(each.name) ? this.modules.memberOf(info, each.name) : undefined;
      return member?.kind === 'function' ? get(`called\n${member.info.id}`) : [];
    });
  }

  #ofNote(note: CallNote, get: Get, info: FunctionInfo, way: Way): readonly Thrown[] {
    if (note.raised === true) return this.#raised(note);
    // It runs once the answer is out.
    if (note.via === 'add_task') return [];
    const found = this.modules.called(note.callee);
    if (this.#isOfScheme({ ...note, callee: found }, info)) return way === 'off' ? [] : [REFUSED];
    const among = amongOf(found);
    if (among.length > 1) return among.flatMap((each) => this.#ofOne(this.modules.called(each), note, get));
    return this.#ofOne(found, note, get);
  }

  #ofOne(found: Meaning, note: CallNote, get: Get): readonly Thrown[] {
    return this.schemeOf(found) !== undefined ? this.#asked(found, get) : this.#ofTarget(this.targets.targetOf(found), found, note, get);
  }

  /** What comes out of a call: of a function of the service, of one of a package, or of something not read. */
  #ofTarget(target: Target, found: Meaning, note: CallNote | undefined, get: Get): readonly Thrown[] {
    // `partial(check, "admin")` of what is not read is as good as that.
    if (found.kind === 'instance' && found.bound !== undefined && target.kind !== 'function') return this.#ofTarget(target, this.modules.called(found.bound.of), note, get);
    switch (target.kind) {
      case 'function':
        return [...this.#ofFunction(target.info, found, note === undefined ? 'asked' : 'called', get), ...this.targets.overriding(target.info).flatMap(({ id }) => get(`called\n${id}`))];
      case 'nothing': {
        const of = found.kind === 'instance' ? this.modules.follow(found.of) : found;
        if (of.kind !== 'class') return [];
        return this.packages.isQuietClass(of.info) ? this.#ofMaking(of.info, get) : [UNKNOWN];
      }
      case 'outside':
      case 'unread': {
        const path = this.packages.pathOf(found);
        const quiet = path === undefined ? 'no' : this.packages.isQuiet(path);
        if (quiet === 'yes') return [];
        // `session.get(User, id).get()`: what a package gives back may be a thing of this service.
        if (quiet === 'giving' && note !== undefined) return get(`named\n${note.name}`);
        const on = note?.on === undefined ? undefined : this.modules.follow(note.on);
        if (note === undefined || on === undefined) return [UNKNOWN];
        if (isPlain(on)) return [];
        // A method nobody here wrote, of a class all of which is known, unless one built on it has its own.
        const of = on.kind === 'instance' ? this.modules.follow(on.of) : on;
        const info = of.kind === 'class' ? of.info : of.kind === 'super' ? of.of : undefined;
        if (info === undefined || !this.packages.isQuietClass(info) || this.modules.attributeOf(of, note.name) !== undefined) return [UNKNOWN];
        // `super()` is of the classes above, and nothing below takes the place of what it asks for.
        return of.kind === 'super' ? [] : get(`named\n${note.name}`);
      }
    }
  }

  /**
   * What comes out of a thing used where Python may run a method of it: any of
   * its operators, since which one an expression runs depends on the other side
   * too; and for an attribute, a property of that name.
   */
  #ofTouch(touch: TouchNote, get: Get): readonly Thrown[] {
    const { on, name } = touch;
    const found = this.modules.follow(on);
    const among = amongOf(found);
    if (among.length > 1) return among.flatMap((each) => this.#ofTouch({ ...touch, on: each }, get));
    const of = found.kind === 'instance' ? this.modules.follow(found.of) : found;
    const run = (all: readonly FunctionInfo[]): readonly Thrown[] =>
      all.flatMap((info) => [info, ...this.targets.overriding(info)]).flatMap(({ id }) => get(`called\n${id}`));
    if (of.kind === 'class' || of.kind === 'super') {
      const info = of.kind === 'class' ? of.info : of.of;
      if (name === undefined) return found.kind === 'instance' ? run(this.#operatorsOf(info)) : [];
      const member = this.modules.memberOf(info, name);
      // Reading one, and giving it something, are two functions of one name.
      const own = (this.#anywhere.get(`.${name}`) ?? []).filter(({ owner }) => owner !== undefined && this.#isBelow(info, owner));
      const any = ANY_ATTRIBUTE.flatMap((each) => {
        const method = this.modules.memberOf(info, each);
        return method?.kind === 'function' ? [method.info] : [];
      });
      // A field whose value has a `__get__` of its own.
      const kept = member === undefined || member.kind === 'function' ? [] : this.#descriptorOf(member);
      return run([...own, ...any, ...kept]);
    }
    if (found.kind !== 'unread' && found.kind !== 'field' && found.kind !== 'instance' && found.kind !== 'import' && found.kind !== 'registration' && found.kind !== 'method') return [];
    const path = this.packages.pathOf(found);
    if (path !== undefined && this.packages.isQuiet(path) === 'yes') return [];
    return name === undefined ? get('anywhere\noperators') : [...get(`anywhere\n.${name}`), ...get('anywhere\nattributes')];
  }

  #descriptorOf(member: Meaning): readonly FunctionInfo[] {
    const found = this.modules.follow(member);
    const of = found.kind === 'instance' ? this.modules.follow(found.of) : found;
    const gets = found.kind === 'instance' && of.kind === 'class' ? this.modules.memberOf(of.info, '__get__') : undefined;
    return gets?.kind === 'function' ? [gets.info] : [];
  }

  /** The operators a class has, itself or from what it is built on. */
  #operatorsOf(info: ClassInfo, steps = 8): readonly FunctionInfo[] {
    const known = this.#operators.get(info.id);
    if (known !== undefined || steps === 0) return known ?? [];
    this.#operators.set(info.id, []);
    const own = info.statement.body.flatMap((each) => {
      const member = each.kind === 'function' && OPERATOR.test(each.name) ? this.modules.memberOf(info, each.name) : undefined;
      return member?.kind === 'function' ? [member.info] : [];
    });
    const above = info.bases.flatMap((each) => {
      const base = this.modules.follow(each);
      return base.kind === 'class' ? this.#operatorsOf(base.info, steps - 1) : [];
    });
    const all = [...own, ...above];
    this.#operators.set(info.id, all);
    return all;
  }

  #isQuietWrapper(wrapper: Meaning): boolean {
    const found = this.modules.follow(wrapper);
    if (found.kind === 'method' || found.kind === 'registration') {
      const on = this.modules.follow(found.kind === 'method' ? found.on : found.registration.on);
      return on.kind === 'application' || on.kind === 'router';
    }
    const path = found.kind === 'import' ? this.packages.pathOf(found) : undefined;
    return path !== undefined && isPlainWrapper(path);
  }

  // What is raised.

  #raised({ callee, builtIn }: CallNote): readonly Thrown[] {
    // What a handler makes of one of Python's own is asked of the whole service: `answersUnseen`.
    if (builtIn !== undefined) return [];
    return amongOf(this.modules.follow(callee)).flatMap((each) => this.#raisedOne(this.modules.follow(each)));
  }

  /** What one `raise` raises, for a shape: `refuses` where that is a 401 or a 403 whichever it is. */
  #raisedFor(what: Expression): readonly Thrown[] {
    const notes = (this.#written.get(what) ?? []).filter(({ raised }) => raised === true);
    return notes.flatMap(({ callee, builtIn }): readonly Thrown[] => {
      if (builtIn !== undefined) return [{ builtIn, refuses: false }];
      return amongOf(this.modules.follow(callee)).map((each) => {
        const found = this.modules.follow(each);
        const of = found.kind === 'instance' ? this.modules.follow(found.of) : found;
        const numbers = this.#isHttp(of) ? this.#statusOf(found) : undefined;
        return { of, refuses: numbers !== undefined && numbers.length > 0 && numbers.every((number) => REFUSING.has(number)) };
      });
    });
  }

  #raisedOne(found: Meaning): readonly Thrown[] {
    const of = found.kind === 'instance' ? this.modules.follow(found.of) : found;
    if (of.kind !== 'import' && of.kind !== 'class') return [UNKNOWN];
    const numbers = this.#statusOf(found);
    const says = numbers?.some((each) => REFUSING.has(each)) === true;
    if (this.#isHttp(of)) return numbers !== undefined && !says ? [] : [{ of, refuses: says }];
    if (numbers === undefined || of.kind !== 'class') return [{ of, refuses: false }];
    const handlers = this.#handlersOf(of);
    // A 404 stays one, unless a handler answers it with something else.
    if (!says) return handlers.some(({ hands }) => !hands) ? [{ of, refuses: false }] : [];
    return [{ of, refuses: handlers.length > 0 }];
  }

  /** The handlers here that answer an exception of the service, or one it is built on. */
  #handlersOf(of: Extract<Meaning, { kind: 'class' }>): readonly { readonly hands: boolean }[] {
    return this.#handled.filter(({ path, type }) => (type.kind === 'class' ? this.#isBelow(of.info, type.info) : !path.includes('.') && this.#isBuiltIn(of, path)));
  }

  get #handled(): readonly { readonly path: string; readonly type: Meaning; readonly hands: boolean }[] {
    this.#answered ??= this.modules.survey.answered.map(({ file, path, hands }) => ({ path, type: this.modules.namedIn(file, path), hands }));
    return this.#answered;
  }

  #isHttp(of: Meaning): boolean {
    return of.kind === 'import' ? isHttpException(of.path) : of.kind === 'class' && this.modules.isBuiltOn(of.info, isHttpException);
  }

  /** What an exception answers with: as it was made, as its `__init__` hands it on, or as its class says. */
  #statusOf(found: Meaning): readonly number[] | undefined {
    if (found.kind !== 'instance') return undefined;
    const of = this.modules.follow(found.of);
    const status = found.status ?? found.fields?.get('status_code') ?? (of.kind === 'class' ? this.modules.memberOf(of.info, 'status_code') : undefined);
    return status === undefined ? undefined : numbersOf(this.modules.follow(status));
  }

  // What stops it on the way.

  /** What is left of these once they are past every `try` and `with` around the line. */
  #past(all: readonly Thrown[], within: readonly Catching[]): readonly Thrown[] {
    let left = all;
    for (const { handlers, drops } of within) {
      if (left.length === 0 || drops === 'always') return [];
      left = left.filter((each) => {
        for (const { types, again } of handlers) if ((types === undefined ? 'always' : this.#catches(types, each)) === 'always') return again !== 'never';
        return true;
      });
    }
    return left;
  }

  #catches(types: readonly Caught[], thrown: Thrown): Often {
    const all = types.map((each) => this.#catchesOne(each, thrown));
    return all.includes('always') ? 'always' : all.includes('sometimes') ? 'sometimes' : 'never';
  }

  #catchesOne({ name, meaning }: Caught, { of, builtIn }: Thrown): Often {
    if (meaning === undefined) {
      if (EVERYTHING.has(name)) return 'always';
      if (builtIn !== undefined) return pythonsAbove(builtIn).includes(name) ? 'always' : 'never';
      if (of === undefined) return 'sometimes';
      return this.#isBuiltIn(of, name) ? 'always' : of.kind === 'class' || this.#isHttp(of) ? 'never' : 'sometimes';
    }
    const type = this.modules.follow(meaning);
    if (type.kind === 'sequence' && type.whole) return this.#catches(type.items.map((each) => ({ name: '', meaning: each })), { ...(of === undefined ? {} : { of }), ...(builtIn === undefined ? {} : { builtIn }), refuses: false });
    if (of === undefined || (type.kind !== 'import' && type.kind !== 'class')) return builtIn !== undefined && type.kind === 'class' ? 'never' : 'sometimes';
    if (type.kind === 'class') {
      if (of.kind === 'class') return this.#isBelow(of.info, type.info) ? 'always' : this.#isHttp(of) || this.packages.isQuietClass(of.info) ? 'never' : 'sometimes';
      return this.#isHttp(of) ? 'never' : 'sometimes';
    }
    if (of.kind === 'import' && of.path === type.path) return 'always';
    if (isHttpException(type.path)) {
      if (!this.#isHttp(of)) return of.kind === 'class' && this.packages.isQuietClass(of.info) ? 'never' : 'sometimes';
      // The framework's is built on the one of Starlette, and not the other way round.
      const isBase = type.path.startsWith('starlette.');
      const isOurs = (path: string): boolean => isHttpException(path) && path.startsWith('fastapi.');
      const isBelow = of.kind === 'import' ? isOurs(of.path) : of.kind === 'class' && this.modules.isBuiltOn(of.info, isOurs);
      return isBase || isBelow ? 'always' : 'never';
    }
    if (of.kind === 'class') return this.modules.isBuiltOn(of.info, (path) => path === type.path) ? 'always' : this.packages.isQuietClass(of.info) ? 'never' : 'sometimes';
    return this.#isHttp(of) ? 'never' : 'sometimes';
  }

  #isBelow(info: ClassInfo, above: ClassInfo, steps = 8): boolean {
    if (info.id === above.id) return true;
    return (
      steps > 0 &&
      info.bases.some((each) => {
        const base = this.modules.follow(each);
        return base.kind === 'class' && this.#isBelow(base.info, above, steps - 1);
      })
    );
  }

  /** Whether a class is built on one of Python's own, by its name. */
  #isBuiltIn(of: Meaning, name: string, steps = 8): boolean {
    if (of.kind !== 'class' || steps === 0) return false;
    return of.info.statement.bases.some((each, i) => (each.kind === 'name' && each.id === name) || this.#isBuiltIn(this.modules.follow(of.info.bases[i] ?? { kind: 'unread' }), name, steps - 1));
  }

  /** Whether the thing of a `with` may stop what is raised in it: one that was not read may. */
  #mayDrop(manager: Meaning): boolean {
    const found = this.modules.follow(manager);
    if (found.kind === 'class') {
      return ['__exit__', '__aexit__'].some((name) => {
        const exit = this.modules.memberOf(found.info, name);
        return exit?.kind === 'function' && saysHandled(exit.info.fn);
      });
    }
    if (found.kind === 'unread') return true;
    if (found.kind === 'import' || found.kind === 'instance') {
      const path = this.packages.pathOf(found);
      return path === undefined || this.packages.isQuiet(path) !== 'yes';
    }
    if (found.kind !== 'function' || !found.info.marks.some((mark) => mark === 'contextmanager' || mark === 'asynccontextmanager')) return false;
    let may = false;
    walk(found.info.fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'try' && node.handlers.length > 0) {
        walk(node.body, (inner) => {
          may ||= inner.kind === 'other' && inner.what.startsWith('Yield');
        });
      }
      return true;
    });
    return may;
  }
}

const ANY = '*';
/** What a handler may be for that is a refusal already, or is raised with a status of its own. */
const OF_REFUSALS = /^(40[13]|(.*\.)?HTTP_40[13]_\w+|(.*\.)?HTTPException)$/;

/** What tells one thing handed to `Depends` from another. */
const placeOf = (of: Meaning): string | undefined => {
  if (of.kind === 'function' || of.kind === 'class') return of.info.id;
  return of.kind === 'instance' && of.site !== undefined ? `${of.site.file}:${of.site.line}` : undefined;
};

const isProperty = ({ marks }: FunctionInfo): boolean => marks.some((mark) => PROPERTIES.has(mark) || mark === 'setter');

/** The keys something asks for, once each. */
const keysOf = (what: (get: Get) => unknown): readonly string[] => {
  const keys = new Set<string>();
  what((key) => {
    keys.add(key);
    return [];
  });
  return [...keys];
};

const push = <K, T>(to: Map<K, T[]>, key: K, value: T): void => {
  const had = to.get(key);
  if (had === undefined) to.set(key, [value]);
  else had.push(value);
};

const verdictOf = (all: readonly Thrown[]): Verdict => (all.some(({ refuses }) => refuses) ? 'likely' : all.length > 0 ? 'maybe' : 'no');

const keyOf = ({ of, builtIn, refuses, replaced }: Thrown): string => `${refuses ? '!' : replaced === true ? '*' : ''}${builtIn ?? (of?.kind === 'class' ? of.info.id : of?.kind === 'import' ? of.path : '')}`;

/** The same, of things of which nobody can say that they are what runs. */
const unknown = (all: readonly Thrown[]): readonly Thrown[] => all.map((each) => (each.refuses ? { ...each, refuses: false } : each));

const thrownOnce = (all: readonly Thrown[]): readonly Thrown[] => {
  const once = [...new Map(all.map((each) => [keyOf(each), each])).values()];
  return once.length > MAX_THROWN ? [...once.filter(({ refuses }) => refuses).slice(0, MAX_THROWN), ...once.filter(({ replaced }) => replaced === true), UNKNOWN] : once;
};
