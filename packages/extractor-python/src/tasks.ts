/**
 * The tasks of Celery (P440): a function that is one is a way in under the
 * name Celery registers it by, and whoever sends it leads there.
 *
 * A task has no channel. Its queue is one all applications of a broker share
 * by default, and a message on it is run by whichever knows the name, so the
 * name is what joins a sender to a task, and the queue is only noted.
 *
 * The name Celery makes for a task that is given none is the module's, as it
 * is imported, and the function's (`gen_task_name` in `celery.app.utils`):
 * one file can be imported by two names, and as `__main__`, so where nothing
 * says which it is, the name is a guess.
 */
import { makeEntryId, makeEntryReference, makeLeafId, makeTaskEntryKey, REACHES_META, type Confidence, type GraphBuilder } from '@flowatlas/core';
import { literalOf } from './annotations.js';
import { argumentAt, BrokerReading, isOpenCall, leftOut, notMet, notSaid, type Asking, type Found } from './broker-reading.js';
import { askedIn, nameOf, type Name } from './channel-names.js';
import type { Calls } from './calls.js';
import type { FunctionInfo } from './meaning.js';
import type { Modules } from './modules.js';
import { written } from './requests.js';
import type { Located, Place, Thing, Values } from './settings.js';
import { lastOf } from './survey.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type Position } from './syntax/index.js';

const ADAPTER = 'celery';
const APP = /^celery(?:\.app(?:\.base)?)?\.Celery$/;
const CURRENT_APP = 'celery.current_app';
const SHARED = /^celery(?:\.app)?\.shared_task$/;
const CANVAS = /^celery(?:\.canvas)?\.(chain|group|chord|signature|subtask)$/;

/** Make a message for a task, which something else sends. */
const SIGNS: ReadonlySet<string> = new Set(['s', 'si', 'signature', 'subtask', 'chunks', 'map', 'starmap']);
const RUNS: ReadonlySet<string> = new Set(['delay', 'apply_async']);
const METHODS: ReadonlySet<string> = new Set([...SIGNS, ...RUNS, 'send_task', 'add_periodic_task', 'register_task', 'config_from_object', 'update', 'replace', 'start', 'worker_main']);
/** By a bare name; `''` is what a call gives, called: `chord(header)(callback)`. */
const MAKERS: ReadonlySet<string> = new Set(['signature', 'subtask', 'chain', 'group', 'chord', '']);
/** The names a schedule has in a module of settings: Celery's own, and that of its settings in Django's. */
const SCHEDULES: ReadonlySet<string> = new Set(['beat_schedule', 'CELERY_BEAT_SCHEDULE', 'CELERYBEAT_SCHEDULE']);
const ROUTES: ReadonlySet<string> = new Set(['task_routes', 'CELERY_TASK_ROUTES', 'CELERY_ROUTES']);

const TASK_HINT = 'Give the task a name in its decorator, name="orders.expire", and send it by the function or by that name as text, so that who sends it leads to it.';
const APP_HINT = 'Nothing to do where the others only stand in for it. To have it read, make the application in one place.';
const SCHEDULE_HINT ='Write the schedule as a dict of dicts, each with the name of its task as text, or hand add_periodic_task the task as task.s().';

/** Steps an expression is followed for what it is made of. */
const MAX_STEPS = 12;

export interface TaskWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
}

interface Task {
  readonly info: FunctionInfo;
  readonly entry: string;
  readonly reference: string;
  readonly confidence: Confidence;
  /** Where another function has the same name: `apart` where each is of an application of its own, so that the one that is sent is the one that runs. */
  readonly shared?: 'apart' | 'one';
}

interface Declared extends Omit<Task, 'shared'> {
  readonly name: string;
  readonly spelling: string;
  readonly queue: string | undefined;
  /** What tells its application from another; none for a shared task, and where that is not known. */
  readonly app: string | undefined;
}

/** What is sent: a task of this service, or one by its name alone. */
interface Target {
  readonly task?: Task;
  readonly name: Name;
}

const weaker = (one: Confidence, other: Confidence): Confidence => (one === 'static' ? other : one);

export class Tasks {
  readonly #reading: BrokerReading;
  readonly #found: Found = { calls: [], loops: [], makes: [], kept: new Map() };
  readonly #tasks = new Map<string, Task>();
  /** The functions under each name. */
  readonly #declarations = new Map<string, Declared[]>();
  /** The signatures that are seen sent. */
  readonly #sent = new Set<CallExpression>();
  readonly #ids = new Map<string, number>();
  /** The queue each task is routed to by the settings, by its name. */
  readonly #routes = new Map<string, string>();
  #modulesOf: ReadonlyMap<string, ReadonlySet<string>> | undefined;
  #isNamedOwn: boolean | undefined;
  /** The files that start an application themselves. */
  #mains: ReadonlySet<string> | undefined;
  /** The tasks by the name each is sent by; the first of two that share one. */
  readonly #byReference = new Map<string, Task>();

  constructor(
    private readonly values: Values,
    private readonly modules: Modules,
    private readonly calls: Calls,
    private readonly options: TaskWriting,
  ) {
    this.#reading = new BrokerReading(values, modules);
  }

  write(): void {
    const { functions, bodies, asking } = this.values;
    if (!this.modules.survey.paths.some((path) => path === 'celery' || path.startsWith('celery.'))) return;
    asking.grow((asking.limit - asking.taken) / 5);
    for (const info of functions) this.#reading.scan(info.fn.body, this.values.placeOf(info), info, METHODS, MAKERS, this.#found);
    for (const [file, body] of bodies) this.#reading.scan(body, this.values.moduleOf(file), undefined, METHODS, MAKERS, this.#found);
    this.#settings(ROUTES, (dict) => this.#route(dict));
    for (const info of functions) this.#declared(info);
    for (const all of this.#declarations.values()) this.#enter(all);
    for (const each of [...this.#found.calls, ...this.#found.makes]) this.#running(each.call, each.place);
    for (const each of this.#found.calls) {
      if (asking.isOver) break;
      if (SIGNS.has(each.method) || RUNS.has(each.method) || each.method === 'send_task') this.#send(each);
      else if (each.method === 'add_periodic_task') this.#periodic(each);
      else if (each.method === 'register_task') this.#registered(each);
    }
    for (const { call, place, info } of this.#found.makes) if (!asking.isOver && this.#canvasOf(call, place) === 'signature') this.#named(call, place, info, 'signature');
    this.#settings(SCHEDULES, (dict) => this.#schedule(dict));
    if (!asking.isOver) return;
    const [first] = functions;
    this.#row(first?.file ?? '', first?.fn ?? { line: 1, column: 1 }, `${first?.label ?? 'a module'}(…)`, 'The values of this service depend on each other in more ways than one reading goes through, so some of the tasks it sends may not be drawn.', TASK_HINT);
  }

  #row(file: string, { line }: Position, symbol: string, message: string, hint: string): void {
    this.options.builder.addUnresolved({ file, line, reason: 'channel-dynamic', message, hint, symbol: symbol.slice(0, 80) });
  }

  // Which functions are tasks.

  /** Whether an expression is an application of Celery. */
  #isApp(on: Expression, place: Place): boolean {
    const thing = this.values.of(on, place);
    if (thing.is === 'object') return this.modules.isBuiltOn(thing.info, (path) => APP.test(path));
    return this.#isAppThing(thing);
  }

  /** Whether it is one of several things, and an application one of them. */
  #mayBeApp(on: Expression, place: Place): boolean {
    const thing = this.values.of(on, place);
    return thing.is === 'unread' && thing.type === undefined && thing.among?.some((each) => APP.test(each)) === true;
  }

  #isAppThing(thing: Thing): boolean {
    if (thing.is === 'made') return APP.test(thing.path);
    if (thing.is === 'package') return thing.path === CURRENT_APP;
    return thing.is === 'unread' && thing.type !== undefined && APP.test(thing.type);
  }

  #around({ outer, owner, file }: FunctionInfo): Place {
    return outer !== undefined ? this.values.placeOf(outer) : owner !== undefined ? this.values.placeIn(owner) : this.values.moduleOf(file);
  }

  #declared(info: FunctionInfo): void {
    const place = this.#around(info);
    const { decorators } = info.fn;
    const at = decorators.findIndex((each) => this.#isTask(each.kind === 'call' ? each.callee : each, place));
    const decorator = decorators[at];
    if (decorator === undefined) {
      const may = decorators.find((each) => {
        const by = each.kind === 'call' ? each.callee : each;
        return by.kind === 'attribute' && by.name === 'task' && this.#mayBeApp(by.object, place);
      });
      if (may !== undefined) this.#row(info.file, may, info.label, `${info.label} is a task of one of several things, an application of Celery among them, and nothing here says which, so it is no way in here.`, APP_HINT);
      return;
    }
    const call = decorator.kind === 'call' ? decorator : undefined;
    const callee = call?.callee ?? decorator;
    const spelling = `@${written(callee)}`;
    const said: Name = call === undefined ? { is: 'none' } : this.#reading.nameAt(argumentAt(call, place, 99, 'name'), isOpenCall(call));
    if (said.is === 'unread' || said.is === 'setting') {
      this.#row(info.file, decorator, info.label, `The name ${info.label} is a task under was not read: ${said.is === 'unread' ? said.why : `it is ${said.variable}, which has no default in the code`}. Whoever sends it by its name does not lead to it.`, TASK_HINT);
      return;
    }
    if (said.is === 'none' && this.#isNamedElsewhere(callee, place)) {
      this.#row(info.file, decorator, info.label, `${info.label} is a task of an application that names its tasks its own way, by a gen_task_name of its class, so its name was not read.`, TASK_HINT);
      return;
    }
    // A decorator between the two gives Celery another function, which has the name of this one where it was made with care.
    const isChanged = said.is === 'none' && at < decorators.length - 1;
    const own = said.is === 'known' ? { name: said.name, isSure: said.variable === undefined } : this.#madeName(info);
    const confidence = own.isSure && !isChanged ? 'static' : 'heuristic';
    const key = makeTaskEntryKey(own.name);
    const queue = (call === undefined ? undefined : this.#queueIn(call, place)) ?? this.#routes.get(own.name);
    const app = callee.kind === 'attribute' ? this.#reading.keyOf(callee.object, place, this.values.of(callee.object, place)) : undefined;
    const one: Declared = { info, name: own.name, entry: makeEntryId(this.options.service, 'task', key), reference: makeEntryReference('task', key), confidence, spelling, queue, app };
    const beside = this.#declarations.get(key);
    if (beside === undefined) this.#declarations.set(key, [one]);
    else beside.push(one);
  }

  /**
   * Draws the tasks of one name. A name is all a message has of its task, so
   * two functions under one are one way in, and which of them runs is for the
   * application that takes the message: nothing about it is certain by the name.
   */
  #enter(all: readonly Declared[]): void {
    const [first, more] = all;
    if (first === undefined) return;
    const { builder, service } = this.options;
    const confidence = more === undefined ? first.confidence : 'heuristic';
    const queue = all.every((each) => each.queue === first.queue) ? first.queue : undefined;
    const { info, name, entry, reference, spelling } = first;
    builder.addNode({
      id: entry,
      type: 'entry',
      label: `task ${name}`,
      repo: service,
      file: info.file,
      line: info.fn.line,
      kind: 'task',
      meta: { task: name, adapter: ADAPTER, registration: spelling, ...(queue === undefined ? {} : { queue }), ...(confidence === 'static' ? {} : { nameConfidence: confidence }) },
    });
    for (const each of all) {
      builder.addEdge({ from: entry, to: this.calls.ensure(each.info), type: 'handles', confidence: more === undefined ? 'static' : 'heuristic', file: each.info.file, line: each.info.fn.line });
      const isApart = each.app !== undefined && all.every((beside) => beside === each || (beside.app !== undefined && beside.app !== each.app));
      const task: Task = { info: each.info, entry, reference, confidence, ...(more === undefined ? {} : { shared: isApart ? 'apart' : 'one' }) };
      this.#tasks.set(each.info.id, task);
      if (each === first) this.#byReference.set(reference, task);
    }
    if (more === undefined) return;
    this.#row(more.info.file, more.info.fn, more.info.label, `${all.map((each) => `${each.info.label} (${each.info.file}:${each.info.fn.line})`).join(' and ')} are all tasks under the name ${name}, so which of them a message with that name runs depends on the application that takes it, and whoever sends it by its name leads to each of them as a guess.`, 'Give each task a name of its own, name="orders.expire", also where they are of two applications.');
  }

  #isTask(callee: Expression, place: Place): boolean {
    if (callee.kind === 'attribute' && callee.name === 'task') return this.#isApp(callee.object, place);
    if (lastOf(callee) !== 'shared_task' && callee.kind !== 'name') return false;
    const thing = this.values.of(callee, place);
    return thing.is === 'package' && SHARED.test(thing.path);
  }

  /** Whether the application of a task has its own way to name one. */
  #isNamedElsewhere(callee: Expression, place: Place): boolean {
    const own = callee.kind === 'attribute' ? this.values.of(callee.object, place) : undefined;
    if (own !== undefined && own.is !== 'package') return own.is === 'object' && this.values.hasMethod(own, 'gen_task_name');
    // A shared task is one of every application there is.
    this.#isNamedOwn ??= this.values.functions.some(({ fn, owner }) => fn.name === 'gen_task_name' && owner !== undefined && this.modules.isBuiltOn(owner, (path) => APP.test(path)));
    return this.#isNamedOwn;
  }

  /** The name Celery makes: that of the module, as it is imported, and that of the function. */
  #madeName({ file, fn }: FunctionInfo): { readonly name: string; readonly isSure: boolean } {
    const parts = file.replace(/\.py$/, '').split('/');
    if (parts.at(-1) === '__init__') parts.pop();
    const path = (parts[0] === 'src' ? parts.slice(1) : parts).join('.');
    this.#modulesOf ??= this.#importedNames();
    const all = [...(this.#modulesOf.get(file) ?? [])];
    const [only, more] = all;
    const module = only !== undefined && more === undefined ? only : path;
    // Run by itself, `python tasks.py worker`, the module is `__main__`, and the application's own name is taken.
    this.#mains ??= new Set(this.#found.calls.flatMap(({ method, place, on }) => ((method === 'start' || method === 'worker_main') && this.#isApp(on, place) ? [place.file] : [])));
    return { name: `${module}.${fn.name}`, isSure: only !== undefined && more === undefined && !this.#mains.has(file) };
  }

  /** The names each module is imported by, in the code and in the lists of modules an application is told of. */
  #importedNames(): ReadonlyMap<string, ReadonlySet<string>> {
    const found = new Map<string, Set<string>>();
    const add = (path: string): void => {
      // As it is asked for from beside the packages, whoever imports it.
      const [at, more] = this.modules.locate(path, 'main');
      if (at === undefined || more !== undefined) return;
      const module = at.name === undefined ? path : path.slice(0, path.lastIndexOf('.'));
      if (module !== '') found.set(at.file, new Set([...(found.get(at.file) ?? []), module]));
    };
    for (const path of new Set(this.modules.survey.paths)) if (!path.startsWith('.')) add(path);
    for (const body of this.values.bodies.values()) {
      walk(body, (node) => {
        // `import app.jobs` binds no more than `app`.
        if (node.kind === 'import') for (const { name } of node.names) add(name);
        const lists: Expression[] = [];
        if (node.kind === 'call') for (const { name, value } of node.keywords) if (name === 'include' || name === 'imports') lists.push(value);
        if (node.kind === 'assignment' && node.value !== undefined && node.targets.some((each) => /^(include|imports|CELERY_IMPORTS)$/.test(lastOf(each)))) lists.push(node.value);
        for (const list of lists) if (list.kind === 'list' || list.kind === 'tuple') for (const each of list.items) if (each.kind === 'string') add(each.value);
      });
    }
    return found;
  }

  #queueIn(call: CallExpression, place: Place): string | undefined {
    const queue = argumentAt(call, place, 99, 'queue');
    const name = queue === undefined ? undefined : nameOf(queue, this.values);
    return name?.is === 'known' ? name.name : undefined;
  }

  #registered({ call, on, place }: Asking): void {
    if (this.#isApp(on, place)) this.#row(place.file, call, `${written(call.callee)}(…)`, `${written(call.callee)}(…) registers a task that is written as a class, which is not read, so it is no way in here.`, 'Write the task as a function under @app.task, where its name and what it does are read.');
  }

  // What is sent.

  #canvasOf(call: CallExpression, place: Place): string | undefined {
    const { callee } = call;
    if (callee.kind !== 'name' && callee.kind !== 'attribute') return undefined;
    const thing = this.values.of(callee, place);
    const name = thing.is === 'package' ? CANVAS.exec(thing.path)?.[1] : undefined;
    return name === 'subtask' ? 'signature' : name;
  }

  /** Notes the signatures a call sends: those of `chain(…).delay()`, `chord(…)(…)`, `task.apply_async(link=…)`. */
  #running(call: CallExpression, place: Place): void {
    const { callee, args, keywords } = call;
    if (callee.kind === 'call') {
      const isCanvas = this.#canvasOf(callee, place) !== undefined || (callee.callee.kind === 'attribute' && SIGNS.has(callee.callee.name));
      if (isCanvas) for (const each of [callee, ...args]) this.#mark(each, place, MAX_STEPS);
      return;
    }
    if (callee.kind !== 'attribute') {
      const thing = callee.kind === 'name' ? undefined : this.values.of(callee, place);
      if (thing === undefined && callee.kind === 'other') this.#mark(callee, place, MAX_STEPS);
      if (callee.kind === 'binary') this.#mark(callee, place, MAX_STEPS);
      return;
    }
    if (callee.name === 'replace') for (const each of args) this.#mark(each, place, MAX_STEPS);
    if (!RUNS.has(callee.name)) return;
    const before = this.#sent.size;
    this.#mark(callee.object, place, MAX_STEPS);
    // Each signature it sends is drawn, or a row, at its own place; `chain(*steps)` has none that is read.
    const isSigned = [...this.#sent].slice(before).some((each) => each.callee.kind === 'attribute' && SIGNS.has(each.callee.name));
    if (isSigned) this.options.builder.messageCalls.read(place.file, call.line, call.column);
    for (const { name, value } of keywords) if (name === 'link' || name === 'link_error' || name === 'chain' || name === 'chord') this.#mark(value, place, MAX_STEPS);
  }

  #mark(value: Expression, place: Place, left: number): void {
    if (left === 0) return;
    const next = (each: Expression, at = place): void => this.#mark(each, at, left - 1);
    if (value.kind === 'call') {
      const { callee } = value;
      if (this.#sent.has(value)) return;
      this.#sent.add(value);
      const canvas = this.#canvasOf(value, place);
      if (callee.kind === 'attribute' && !SIGNS.has(callee.name) && canvas === undefined) next(callee.object);
      if (callee.kind === 'call') next(callee);
      if ((canvas !== undefined && canvas !== 'signature') || callee.kind === 'call') for (const each of [...value.args, ...value.keywords.map((each) => each.value)]) next(each);
    } else if (value.kind === 'name') {
      // `expire.delay()`: the task itself, which is asked for once more where it is drawn.
      if (this.values.of(value, place).is === 'function') return;
      for (const each of this.values.waysTo(value, place)) if (each !== undefined && each !== 'handed') next(each.value, each.place);
    } else if (value.kind === 'binary' || value.kind === 'list' || value.kind === 'tuple' || value.kind === 'starred' || value.kind === 'await' || value.kind === 'other') {
      for (const each of childrenOf(value)) if (!isStatement(each)) next(each);
    }
  }

  /** The task a thing is, where it is a function of this service under one of Celery's decorators. */
  #taskOf(thing: Thing): Task | undefined {
    return thing.is === 'function' ? this.#tasks.get(thing.info.id) : undefined;
  }

  #send(asked: Asking): void {
    const { call, on, method, place, info } = asked;
    if (method === 'send_task' || (method === 'signature' && this.#isApp(on, place))) {
      const text = `${written(call.callee)}(…)`;
      if (this.#isApp(on, place)) this.#named(call, place, info, method);
      else if (this.#mayBeApp(on, place)) this.#row(place.file, call, text, `${text} is called on one of several things, an application of Celery among them, and nothing here says which, so the task it sends was not read.`, APP_HINT);
      return;
    }
    const { all, unmet, split } = this.#reading.each(info, place, (at) => {
      const thing = this.values.of(on, at);
      return { thing, isWhole: thing.is !== 'unread', asks: [thing.is === 'unread' ? thing.asked : undefined] };
    }, ({ thing }) => this.#taskOf(thing)?.reference ?? thing.is);
    if (all.some(({ value: { thing } }) => this.#taskOf(thing) !== undefined)) {
      const text = `${written(call.callee)}(…)`;
      if (unmet !== undefined) this.#row(place.file, call, text, notMet(unmet, text, 'send another task'), TASK_HINT);
      if (split !== undefined) this.#row(place.file, call, text, notSaid(split, text), TASK_HINT);
    }
    for (const { value: { thing }, by } of all) {
      const task = this.#taskOf(thing);
      const from = by === undefined ? info : by.place.info;
      const site = by === undefined ? { file: place.file, at: call } : { file: by.place.file, at: by.call };
      if (task !== undefined) this.#draw({ target: { task, name: { is: 'none' } }, from, ...site, text: `${written(call.callee)}(…)`, method, isGuess: by !== undefined || (SIGNS.has(method) && !this.#sent.has(call)), queue: this.#queueIn(call, place) });
      else if (RUNS.has(method) && thing.is === 'unread' && thing.type === undefined && !this.#isCanvas(on, place, MAX_STEPS)) {
        // `app.tasks["orders.expire"].delay()`: what it is taken from says where to look.
        const spelled = on.kind === 'subscript' ? `${written(on.object)}[…]` : written(on);
        this.#row(place.file, call, `${spelled}.${method}(…)`, `${spelled}.${method}(…) sends a task, and which it is was not read: ${thing.why ?? `what ${spelled} is was not found among the tasks of this service`}.`, TASK_HINT);
      }
    }
  }

  /** Whether what is sent is made of signatures, each of which is drawn itself. */
  #isCanvas(value: Expression, place: Place, left: number): boolean {
    if (left === 0) return false;
    if (value.kind === 'binary') return this.#isCanvas(value.left, place, left - 1) || this.#isCanvas(value.right, place, left - 1);
    if (value.kind === 'name') return this.values.waysTo(value, place).some((each) => each !== undefined && each !== 'handed' && this.#isCanvas(each.value, each.place, left - 1));
    if (value.kind !== 'call') return false;
    if (this.#canvasOf(value, place) !== undefined) return true;
    const { callee } = value;
    if (callee.kind === 'call') return this.#isCanvas(callee, place, left - 1);
    if (callee.kind !== 'attribute') return false;
    return (SIGNS.has(callee.name) && (this.#taskOf(this.values.of(callee.object, place)) !== undefined || this.#isApp(callee.object, place))) || this.#isCanvas(callee.object, place, left - 1);
  }

  /** `app.send_task("orders.expire")`, `signature("orders.expire")`: by the name alone, whoever has the task. */
  #named(call: CallExpression, place: Place, info: FunctionInfo | undefined, method: string): void {
    const text = `${written(call.callee)}(…)`;
    const { all, left, over, unmet, split } = this.#reading.each(info, place, (at) => {
      const located = argumentAt(call, at, 0, 'name', 'varies', 'task');
      const name = this.#nameOf(located, isOpenCall(call));
      return { name, isWhole: name.is !== 'unread', asks: [askedIn(name)] };
    }, ({ name }) => name);
    for (const { value: { name }, by } of all) {
      const from = by === undefined ? info : by.place.info;
      const site = by === undefined ? { file: place.file, at: call } : { file: by.place.file, at: by.call };
      this.#draw({ target: { name }, from, ...site, text, method, isGuess: by !== undefined || (method === 'signature' && !this.#sent.has(call)), queue: this.#queueIn(call, place) });
    }
    if (left > 0) this.#row(place.file, call, text, `${left === 1 ? 'One call' : `${left} calls`} of the function ${text} is in ${left === 1 ? 'does' : 'do'} not name the task in a form that is read.`, TASK_HINT);
    if (unmet !== undefined) this.#row(place.file, call, text, notMet(unmet, text, 'send another task'), TASK_HINT);
    if (split !== undefined) this.#row(place.file, call, text, notSaid(split, text), TASK_HINT);
    if (over > 0) this.#row(place.file, call, text, `Which task ${text} sends is said by those that call its function, and ${leftOut(over, 'that')}.`, TASK_HINT);
  }

  /** The name of a task, as text or as `expire.name`. */
  #nameOf(located: Located | undefined, isOpen = false): Name {
    if (located?.value.kind === 'attribute' && located.value.name === 'name') {
      const task = this.#taskOf(this.values.of(located.value.object, located.place));
      if (task !== undefined) return { is: 'known', name: task.reference.slice('task:'.length), via: 'const', ...(task.confidence === 'static' ? {} : { variable: '' }) };
    }
    return this.#reading.nameAt(located, isOpen);
  }

  #draw({ target: { task, name }, from, file, at, text, method, isGuess, queue }: { readonly target: Target; readonly from: FunctionInfo | undefined; readonly file: string; readonly at: Position; readonly text: string; readonly method: string; readonly isGuess: boolean; readonly queue: string | undefined }): void {
    const known = task?.reference.slice('task:'.length) ?? (name.is === 'known' ? name.name : undefined);
    if (from === undefined) {
      this.#row(file, at, text, `${text} sends ${known === undefined ? 'a task' : `the task ${known}`} as the module is imported, by no function, so it has nothing to be drawn from.`, 'Move it into a function, so that there is something to draw it from.');
      return;
    }
    const { builder, service } = this.options;
    const isSure = !isGuess && known !== undefined && (task !== undefined || (name.is === 'known' && name.variable === undefined));
    const confidence: Confidence = isSure ? 'static' : 'heuristic';
    const base = makeLeafId('producer', service, file, at.line, at.column);
    const had = this.#ids.get(base) ?? 0;
    this.#ids.set(base, had + 1);
    const id = had === 0 ? base : `${base}@${had + 1}`;
    const reference = task?.reference ?? (known === undefined ? undefined : makeEntryReference('task', makeTaskEntryKey(known)));
    builder.addNode({
      id,
      type: 'producer',
      label: `task ${known ?? '?'}`,
      repo: service,
      file,
      line: at.line,
      kind: 'task',
      meta: { kind: 'task', adapter: ADAPTER, method, starts: 'task', confidence, ...(queue === undefined ? {} : { queue }), ...(task !== undefined || reference === undefined ? {} : { [REACHES_META]: [reference] }) },
    });
    builder.addEdge({ from: this.calls.ensure(from), to: id, type: 'calls', confidence, file, line: at.line });
    if (task !== undefined) this.#leadTo(id, task, confidence, file, at.line);
    if (known === undefined) this.#row(file, at, text, `The task ${text} sends was not read: ${name.is === 'unread' ? name.why : name.is === 'setting' ? `it is ${name.variable}, which has no default in the code` : 'none is written'}.`, TASK_HINT);
  }

  /** A task of this service is where its sender leads, whatever another service calls one of its own. */
  #lead(from: string, { entry, reference, confidence }: Task, by: Confidence, file: string, line: number): void {
    this.options.builder.addEdge({ from, to: entry, type: 'calls', confidence: weaker(by, confidence), file, line, meta: { via: 'deployed-name', reference } });
  }

  /** The same for one that is sent by its function: past the way in where another has the same name, which would lead to both. */
  #leadTo(from: string, task: Task, by: Confidence, file: string, line: number): void {
    if (task.shared === undefined) this.#lead(from, task, by, file, line);
    else this.options.builder.addEdge({ from, to: this.calls.ensure(task.info), type: 'calls', confidence: task.shared === 'apart' ? by : 'heuristic', file, line });
  }

  // What is sent by the clock.

  /** Hands over each value the settings of an application are given under one of these names. */
  #settings(names: ReadonlySet<string>, take: (located: Located) => void): void {
    const isConfigured = this.#found.calls.some(({ method, on, place }) => method === 'config_from_object' && this.#isApp(on, place));
    const isConf = (on: Expression, place: Place): boolean => on.kind === 'attribute' && on.name === 'conf' && this.#isApp(on.object, place);
    const go = (body: Parameters<typeof walk>[0], place: Place): void =>
      walk(body, (node) => {
        if (node.kind === 'function' || node.kind === 'class') return false;
        if (node.kind !== 'assignment' || node.value === undefined) return true;
        for (const target of node.targets) {
          const isOwn = target.kind === 'attribute' && names.has(target.name) && isConf(target.object, place);
          const isModule = target.kind === 'name' && names.has(target.id) && place.info === undefined && isConfigured;
          if (isOwn || isModule) take({ value: node.value, place });
          // `app.conf.beat_schedule["expire"] = {…}` is a dict of one more.
          const [key] = target.kind === 'subscript' ? target.indexes : [];
          if (target.kind === 'subscript' && key !== undefined && target.object.kind === 'attribute' && names.has(target.object.name) && isConf(target.object.object, place)) {
            take({ value: { kind: 'dict', entries: [{ key, value: node.value }], line: node.line, column: node.column }, place });
          }
        }
        return true;
      });
    for (const [file, body] of this.values.bodies) go(body, this.values.moduleOf(file));
    for (const info of this.values.functions) go(info.fn.body, this.values.placeOf(info));
    for (const { call, on, method, place } of this.#found.calls) {
      if (method !== 'update' || !isConf(on, place)) continue;
      const [first] = call.args;
      const given = [...call.keywords.flatMap(({ name, value }) => (name === undefined ? [] : [{ name, value }])), ...(first?.kind === 'dict' ? first.entries.map(({ key, value }) => ({ name: key === undefined ? undefined : literalOf(key), value })) : [])];
      for (const { name, value } of given) if (typeof name === 'string' && names.has(name)) take({ value, place });
    }
  }

  #dictOf(located: Located): Extract<Thing, { is: 'dict' }> | undefined {
    const thing = this.values.of(located.value, located.place);
    return thing.is === 'dict' ? thing : undefined;
  }

  /** `{"orders.expire": {"queue": "slow"}}`. */
  #route(located: Located): void {
    const all = this.#dictOf(located);
    for (const { key, value } of all?.value.entries ?? []) {
      const name = key === undefined ? undefined : literalOf(key);
      const to = this.#dictOf({ value, place: all?.place ?? located.place });
      const queue = to?.value.entries.find((each) => each.key !== undefined && literalOf(each.key) === 'queue')?.value;
      const said = to === undefined || queue === undefined ? undefined : nameOf({ value: queue, place: to.place }, this.values);
      if (typeof name === 'string' && !name.includes('*') && said?.is === 'known') this.#routes.set(name, said.name);
    }
  }

  #schedule(located: Located): void {
    const all = this.#dictOf(located);
    const { file } = located.place;
    if (all === undefined) {
      this.#row(file, located.value, 'beat_schedule', 'The schedule of the tasks is not a dict that is written out, so what it sends was not read.', SCHEDULE_HINT);
      return;
    }
    for (const { key, value } of all.value.entries) {
      const said = key === undefined ? undefined : nameOf({ value: key, place: all.place }, this.values);
      const name = said?.is === 'known' ? said.name : undefined;
      const entry = this.#dictOf({ value, place: all.place });
      const inside = (each: string): Located | undefined => {
        const found = entry?.value.entries.find((one) => one.key !== undefined && literalOf(one.key) === each);
        return found === undefined || entry === undefined ? undefined : { value: found.value, place: entry.place };
      };
      const task = inside('task');
      if (name === undefined || task === undefined) {
        const message = task !== undefined && said?.is === 'unread' ? `The name of an entry of the schedule was not read: ${said.why}.` : `${name === undefined ? 'An entry of the schedule' : `What ${name} sends`} is not written out as a dict with the name of its task, so it was not read.`;
        this.#row(all.place.file, value, name ?? 'beat_schedule', message, SCHEDULE_HINT);
        continue;
      }
      this.#clock({ key: name, name: this.#nameOf(task), every: inside('schedule'), file: all.place.file, at: key ?? value, registration: 'beat_schedule' });
    }
  }

  /** `sender.add_periodic_task(30.0, expire.s(), name="expire")`. */
  #periodic({ call, on, place, info }: Asking): void {
    if (!this.#isApp(on, place) && !this.#isSender(on, place)) return;
    const signature = argumentAt(call, place, 1, 'sig')?.value;
    const said = this.#reading.nameAt(argumentAt(call, place, 4, 'name'));
    if (signature !== undefined) this.#mark(signature, place, MAX_STEPS);
    const of = signature?.kind === 'call' && signature.callee.kind === 'attribute' && SIGNS.has(signature.callee.name) ? this.#taskOf(this.values.of(signature.callee.object, place)) : undefined;
    const text = `${written(call.callee)}(…)`;
    const name: Name = signature?.kind === 'call' && of === undefined && (this.#canvasOf(signature, place) === 'signature' || (signature.callee.kind === 'attribute' && signature.callee.name === 'signature')) ? this.#nameOf(argumentAt(signature, place, 0, 'name')) : { is: 'unread', why: 'what it is handed is no signature of a task of this service' };
    if (of === undefined && name.is !== 'known') {
      this.#row(place.file, call, text, `${text} sends a task by the clock, and which was not read: ${name.is === 'unread' ? name.why : 'none is written'}.`, SCHEDULE_HINT);
      return;
    }
    const task = of?.reference.slice('task:'.length) ?? (name.is === 'known' ? name.name : '');
    this.#clock({ key: said.is === 'known' ? said.name : task, task: of, name, every: argumentAt(call, place, 0, 'schedule'), file: info?.file ?? place.file, at: call, registration: 'add_periodic_task' });
  }

  /** What a function that is run once the application is ready is handed first. */
  #isSender(on: Expression, { info }: Place): boolean {
    if (on.kind !== 'name' || info === undefined || info.fn.parameters[0]?.name !== on.id) return false;
    return info.fn.decorators.some((each) => {
      const path = written(each.kind === 'call' ? each.callee : each);
      const [, app] = /^(.+)\.on_after_(?:configure|finalize)\.connect$/.exec(path) ?? [];
      const callee = each.kind === 'call' ? each.callee : each;
      const root = callee.kind === 'attribute' && callee.object.kind === 'attribute' ? callee.object.object : undefined;
      return app !== undefined && root !== undefined && this.#isApp(root, this.#around(info));
    });
  }

  #clock({ key, task, name, every, file, at, registration }: { readonly key: string; readonly task?: Task | undefined; readonly name: Name; readonly every: Located | undefined; readonly file: string; readonly at: Position; readonly registration: string }): void {
    const { builder, service } = this.options;
    const own = task ?? (name.is === 'known' ? this.#byReference.get(makeEntryReference('task', makeTaskEntryKey(name.name))) : undefined);
    if (own === undefined && name.is !== 'known') {
      this.#row(file, at, key, `The task ${key} sends by the clock was not read: ${name.is === 'unread' ? name.why : 'none is written'}.`, SCHEDULE_HINT);
      return;
    }
    const id = makeEntryId(service, 'cron', key);
    const reaches = own !== undefined || name.is !== 'known' ? {} : { [REACHES_META]: [makeEntryReference('task', makeTaskEntryKey(name.name))] };
    builder.addNode({ id, type: 'entry', label: `cron ${key}`, repo: service, file, line: at.line, kind: 'cron', meta: { ...(every === undefined ? {} : this.#every(every)), adapter: ADAPTER, registration, ...reaches } });
    if (task !== undefined) this.#leadTo(id, task, 'static', file, at.line);
    else if (own !== undefined) this.#lead(id, own, 'static', file, at.line);
  }

  /** `crontab(minute=0, hour="*")`, seconds, or a `timedelta`; nothing for anything else. */
  #every(located: Located): { readonly schedule?: string; readonly intervalMs?: number } {
    const thing = this.values.of(located.value, located.place);
    const seconds = Number(this.#numberIn(located) ?? Number.NaN);
    if (Number.isFinite(seconds)) return { intervalMs: seconds * 1000 };
    if (thing.is !== 'made' || thing.call.args.length > 0 || isOpenCall(thing.call)) return {};
    const said = new Map(thing.call.keywords.map(({ name = '', value }) => [name, this.#numberIn({ value, place: thing.place })]));
    if ([...said.values()].includes(undefined)) return {};
    if (thing.path === 'datetime.timedelta') {
      const units: Readonly<Record<string, number>> = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 604_800_000 };
      const parts = [...said].map(([unit, count]) => (units[unit] ?? Number.NaN) * Number(count));
      const whole = parts.reduce((sum, each) => sum + each, 0);
      return Number.isFinite(whole) && whole > 0 ? { intervalMs: whole } : {};
    }
    if (thing.path !== 'celery.schedules.crontab') return {};
    const fields = ['minute', 'hour', 'day_of_month', 'month_of_year', 'day_of_week'];
    if ([...said.keys()].some((each) => !fields.includes(each))) return {};
    return { schedule: fields.map((each) => said.get(each) ?? '*').join(' ') };
  }

  #numberIn({ value, place }: Located): string | undefined {
    const read = literalOf(value);
    if (typeof read === 'number') return String(read);
    const name = nameOf({ value, place }, this.values);
    return name.is === 'known' && name.variable === undefined ? name.name : undefined;
  }
}
