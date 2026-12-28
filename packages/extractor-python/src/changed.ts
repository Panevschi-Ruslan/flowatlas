/**
 * What may have changed a value between where it is written and where it is
 * used (P439). A value is known only while nothing in between can change it:
 * once it is written to, handed on or given another name it is what that
 * leaves, and where that is not read either, it is not known.
 *
 * `Writes` holds what is set on a thing from outside it, `one.url = …`, and
 * `Handling` follows one name through its function: under its other names, and
 * into the functions of the service it is handed to.
 */
import { literalOf } from './annotations.js';
import type { Asking } from './asking.js';
import type { FunctionInfo } from './meaning.js';
import { namesIn } from './scope.js';
import type { Place, Thing } from './settings.js';
import { lastOf } from './survey.js';
import { isStatement, childrenOf, walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';

/** One place that sets an attribute of a thing, or takes it away; no value where no expression says what it is then. */
export interface Write {
  readonly on: Expression;
  readonly value: Expression | undefined;
  readonly place: Place;
  /** What says the name of the attribute, where that is no text. */
  readonly key?: Expression;
}

/** Put more in a dict or a list. */
const ADDS: ReadonlySet<string> = new Set(['update', 'setdefault']);
/** Take something out of one, or change it so that nothing is known of it. */
const TAKES: ReadonlySet<string> = new Set(['pop', 'popitem', 'clear', '__delitem__']);
const LISTED: ReadonlySet<string> = new Set(['append', 'extend', 'insert', 'remove', 'sort', 'reverse', 'add', 'discard', '__setitem__']);
/** Give back something that is still inside it. */
const GIVES: ReadonlySet<string> = new Set(['get', 'values', 'items']);
/** Give back something of their own, and leave it as it was. */
const LEAVES: ReadonlySet<string> = new Set(['keys', 'model_dump', 'model_dump_json', 'dict', 'json', 'index', 'count', '__contains__', '__len__']);
/** Give back something of their own that holds what was inside it. */
const COPIES: ReadonlySet<string> = new Set(['copy', 'model_copy', '__copy__']);

const CALM: ReadonlySet<string> = new Set('print len str repr isinstance type bool any all sum id hash format'.split(' ').map((each) => `builtins.${each}`));
/** The same, but what they give back holds what was inside what they were handed. */
const HOLDERS: ReadonlySet<string> = new Set([...'sorted reversed list dict tuple set frozenset enumerate zip iter'.split(' ').map((each) => `builtins.${each}`), 'copy.copy']);
/** The same, but what they give back is one thing out of it. */
const PICKERS: ReadonlySet<string> = new Set(['builtins.next', 'builtins.min', 'builtins.max']);
/** Every attribute of an object at once: `vars(one)`, `one.__dict__`. */
const objectOf = (all: Expression): Expression | undefined =>
  all.kind === 'attribute' && all.name === '__dict__' ? all.object : all.kind === 'call' && all.callee.kind === 'name' && all.callee.id === 'vars' ? all.args[0] : undefined;
/** Packages that only read what they are handed. */
const READERS: ReadonlySet<string> = new Set(['json', 'orjson', 'ujson', 'copy', 'logging', 'structlog', 'loguru', 'pprint', 'httpx', 'httpx2', 'requests', 'aiohttp']);
const LOGS: ReadonlySet<string> = new Set(['debug', 'info', 'warning', 'warn', 'error', 'exception', 'critical', 'log']);
const topOf = (path: string): string => path.split('.')[0] ?? '';

const itemsIn = (target: Expression): readonly Expression[] => (target.kind === 'tuple' || target.kind === 'list' ? target.items.flatMap(itemsIn) : target.kind === 'starred' ? itemsIn(target.value) : [target]);

export class Writes {
  readonly #attributes = new Map<string, Write[]>();
  /** What sets an attribute whose name is worked out as the program runs: any of them. */
  readonly any: Write[] = [];
  /** What an entry is set in, or taken from. */
  readonly entries: { readonly on: Expression; readonly place: Place }[] = [];

  /** Notes what one body sets, but for what a method sets on its own object. */
  note(body: readonly Statement[], place: Place): void {
    const { info } = place;
    const self = info?.owner === undefined || info.marks.includes('staticmethod') ? undefined : info.fn.parameters[0]?.name;
    const setAny = (on: Expression, name: Expression | undefined, value: Expression | undefined): void => {
      const said = name === undefined ? undefined : literalOf(name);
      if (typeof said === 'string') this.#add(said, { on, value, place });
      // What a class does with every attribute as it is set, by its name, changes nothing of its own.
      else if (info?.fn.name !== '__setattr__') this.any.push({ on, value: undefined, place, ...(name === undefined ? {} : { key: name }) });
    };
    const set = (target: Expression, value: Expression | undefined): void => {
      if (target.kind === 'subscript') {
        this.entries.push({ on: target.object, place });
        const whole = objectOf(target.object);
        if (whole !== undefined) setAny(whole, target.indexes[0], value);
      }
      if (target.kind === 'attribute' && target.name === '__dict__') setAny(target.object, undefined, undefined);
      if (target.kind === 'attribute' && !(target.object.kind === 'name' && target.object.id === self)) this.#add(target.name, { on: target.object, value, place });
    };
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'assignment' && node.value !== undefined) for (const target of node.targets) for (const each of itemsIn(target)) set(each, each === target ? node.value : undefined);
      if (node.kind === 'augmented') set(node.target, undefined);
      if (node.kind === 'for') for (const each of itemsIn(node.target)) set(each, undefined);
      if (node.kind === 'with') for (const { target, value } of node.items) if (target !== undefined) for (const each of itemsIn(target)) set(each, each === target ? value : undefined);
      if (node.kind === 'other' && node.what === 'DeleteStatement') for (const each of node.children) set(each, undefined);
      if (node.kind !== 'call') return true;
      const { callee, args } = node;
      const [on, name, value] = args;
      if (callee.kind === 'name' && (callee.id === 'setattr' || callee.id === 'delattr') && on !== undefined) setAny(on, name, value);
      if (callee.kind !== 'attribute') return true;
      // `object.__setattr__(one, "url", …)`, `one.__setattr__("url", …)`.
      if (callee.name === '__setattr__' && on !== undefined) {
        if (args.length > 2) setAny(on, name, value);
        else if (callee.object.kind !== 'call') setAny(callee.object, on, name);
      }
      if (!ADDS.has(callee.name) && !TAKES.has(callee.name)) return true;
      this.entries.push({ on: callee.object, place });
      const whole = objectOf(callee.object);
      if (whole === undefined) return true;
      if (callee.name !== 'update' || args.length > 1 || (on !== undefined && on.kind !== 'dict')) setAny(whole, undefined, undefined);
      else {
        for (const each of on?.kind === 'dict' ? on.entries : []) setAny(whole, each.key, each.value);
        for (const each of node.keywords) setAny(whole, each.name === undefined ? undefined : { kind: 'string', value: each.name, bytes: false, line: node.line, column: node.column }, each.value);
      }
      return true;
    });
  }

  #add(name: string, write: Write): void {
    const had = this.#attributes.get(name);
    if (had === undefined) this.#attributes.set(name, [write]);
    else had.push(write);
  }

  /** Every place that sets an attribute by its name. */
  all(): readonly Write[] {
    return [...this.#attributes.values()].flat();
  }

  /** Every place that sets an attribute called so, on whatever it is. */
  of(name: string): readonly Write[] {
    return this.#attributes.get(name) ?? [];
  }
}

/** What was done to a value under all the names it has. */
export interface Handled {
  /** Something may have been taken out of it, or nobody here reads what was done to it. */
  readonly isLost: boolean;
  /** Something nobody can name was put in it, or changed inside it. */
  readonly isOpen: boolean;
  /** Something nobody can name was put in it, by a name of its own. */
  readonly isLonger?: boolean;
  /** What was put in it, by name. */
  readonly added: ReadonlySet<string>;
}

/** What becomes of a value where an expression that has it stands. */
type Use =
  | { readonly is: 'read' }
  | { readonly is: 'stored' }
  | { readonly is: 'named'; readonly names: readonly string[] }
  | { readonly is: 'added'; readonly keys: readonly (string | undefined)[] }
  | { readonly is: 'taken' }
  /** Given back by the function. */
  | { readonly is: 'returned' }
  /** `then` is what becomes of what the call gives back, or of what `of` says of it. */
  | { readonly is: 'handed'; readonly call: CallExpression; readonly at: number | string; readonly then: Use; readonly of: Held };

const READ: Use = { is: 'read' };
const STORED: Use = { is: 'stored' };
const RETURNED: Use = { is: 'returned' };

/** What of the value it is: all of it, something inside it, or a dict or a list of its own that holds what is inside it. */
type Held = 'whole' | 'part' | 'copy';

/** What a function gives back of what it is handed. */
type Back = Set<Held>;

/** What `inner` says of something that is itself `outer` of a value: a copy of a part is a copy, a part of a copy is a part. */
const heldBy = (inner: Held, outer: Held): Held => (inner === 'whole' ? outer : inner);

/** The questions this asks of the values. */
export interface Asks {
  readonly asking: Asking;
  of(expression: Expression, place: Place): Thing;
  clientOf(thing: Thing): unknown;
}

/** The names one value is followed under. */
const MAX_STEPS = 40;
/** What is said of a value nobody could follow to the end. */
const LOST: Handled = { isLost: true, isOpen: true, added: new Set() };

export class Handling {
  constructor(private readonly values: Asks) {}

  /** What the function a place is in does to what it calls `name`. `but` are the calls the question is about. */
  of(place: Place, name: string, but: ReadonlySet<Expression>): Handled {
    const { info } = place;
    return this.values.asking.ask(() => {
      const added = new Set<string>();
      const found = { isLost: false, isOpen: false, isLonger: false };
      if (info !== undefined) this.#follow(place, info, name, 'whole', but, new Map(), found, added, new Set(), '');
      return { ...found, added };
    }, LOST);
  }

  #follow(place: Place, info: FunctionInfo, name: string, held: Held, but: ReadonlySet<Expression>, seen: Map<string, Back>, found: { isLost: boolean; isOpen: boolean; isLonger: boolean }, added: Set<string>, back: Back, root: string): void {
    const key = `${info.id} ${root} ${name} ${held}`;
    if (seen.has(key)) return;
    seen.set(key, back);
    if (seen.size > MAX_STEPS) {
      found.isLost = true;
      return;
    }

    /** What a use of the value, or of a part of it, does. */
    const used = (use: Use, inside: Held): void => {
      switch (use.is) {
        case 'stored':
        case 'taken':
          // What becomes of a part leaves the names of the whole as they are, and of a copy the whole of it.
          if (inside === 'part') found.isOpen = true;
          else if (inside === 'whole') found.isLost = true;
          return;
        case 'added':
          if (inside === 'copy') return;
          for (const each of use.keys) {
            if (inside === 'whole' && each !== undefined) added.add(each);
            else found.isOpen = true;
            found.isLonger ||= inside === 'whole' && each === undefined;
          }
          return;
        case 'returned':
          back.add(inside);
          return;
        case 'named':
          for (const each of use.names) if (each !== name || inside !== held) this.#follow(place, info, each, inside, but, seen, found, added, back, root);
          return;
        case 'handed': {
          const how = this.#calmOf(use.call, place);
          if (how === 'calm') return;
          if (how === 'holder' || how === 'picker') {
            if (use.then.is !== 'read') used(use.then, heldBy(use.of, how === 'holder' ? 'copy' : 'part'));
            return;
          }
          const parameter = how === undefined ? undefined : parameterOf(how, use.at);
          if (how === undefined || parameter === undefined) {
            used(STORED, inside);
            return;
          }
          const own: Held = parameter.isRest && inside === 'whole' ? 'part' : inside;
          const from = `${parameter.name} ${own}`;
          const known = seen.get(`${how.id} ${from} ${parameter.name} ${own}`);
          const given: Back = known ?? new Set();
          if (known === undefined) this.#follow({ file: how.file, reads: how.reads, info: how }, how, parameter.name, own, but, seen, found, added, given, from);
          // `def same(d): return d`: what is done to what it gives back is done to what it was handed.
          if (use.then.is !== 'read') for (const each of given) used(use.then, heldBy(use.of, each));
          return;
        }
        default:
      }
    };

    /** Goes through an expression whose value is used so, and finds the name in it. */
    const scan = (expression: Expression, use: Use, inside: Held): void => {
      this.values.asking.spend(1 / 8);
      if (but.has(expression)) {
        // The request itself, and what makes a model of its answer, leave what they are handed as it is.
        for (const child of childrenOf(expression)) if (!isStatement(child)) scan(child, READ, inside);
        return;
      }
      switch (expression.kind) {
        case 'name':
          if (expression.id === name) used(use, heldBy(inside, held));
          return;
        case 'subscript':
          scan(expression.object, use, heldBy(inside, 'part'));
          for (const each of expression.indexes) scan(each, READ, inside);
          return;
        case 'attribute':
          scan(expression.object, use, heldBy(inside, 'part'));
          return;
        case 'await':
          scan(expression.value, use, inside);
          return;
        case 'starred':
          scan(expression.value, READ, inside);
          return;
        case 'named':
          scan(expression.value, use, inside);
          scan(expression.value, { is: 'named', names: namesIn(expression.target) }, inside);
          return;
        case 'binary': {
          const { operator, left, right } = expression;
          const flows = operator === 'or' || operator === 'and' || operator === '|' || operator === '+' ? use : READ;
          // `value | more` is a dict of its own, with what was inside.
          const own = operator === '|' || operator === '+' ? 'copy' : inside;
          scan(left, flows, own);
          scan(right, flows, own);
          return;
        }
        case 'list':
        case 'tuple':
        case 'set':
        case 'dict': {
          const into = this.#into(use, place);
          for (const each of expression.kind === 'dict' ? expression.entries : expression.items.map((value) => ({ key: undefined, value, isItem: true }))) {
            if (each.key !== undefined) scan(each.key, READ, inside);
            // `{**value}` is a dict of its own, and `[*value]` a list.
            if (each.value.kind === 'starred') scan(each.value.value, use, 'copy');
            else if (each.key === undefined && !('isItem' in each)) scan(each.value, use, 'copy');
            // `{"sku": value["sku"]}` holds what was inside it, and is a dict of its own as well.
            else if (each.value.kind === 'subscript' && (use.is === 'named' || use.is === 'returned')) scan(each.value, use, 'copy');
            else scan(each.value, into, inside);
          }
          return;
        }
        case 'call':
          this.#call(expression, use, inside, scan);
          return;
        case 'other': {
          const [yes, test, no] = expression.children;
          if (expression.what === 'ConditionalExpression' && yes !== undefined && test !== undefined && no !== undefined) {
            scan(yes, use, inside);
            scan(test, READ, inside);
            scan(no, use, inside);
            return;
          }
          if (/Comprehension/.test(expression.what)) {
            // `[fix(each) for each in value.values()]`: the element, then each name and what it goes through.
            const [element, item, items, ...more] = expression.children;
            if (element !== undefined) scan(element, READ, inside);
            if (item !== undefined && items !== undefined) {
              scan(items, { is: 'named', names: namesIn(item) }, 'part');
              scan(items, use, 'copy');
            }
            for (const [i, each] of more.entries()) {
              scan(each, READ, inside);
              const before = i === 0 ? items : more[i - 1];
              if (before !== undefined && (before.kind === 'name' || before.kind === 'tuple')) scan(each, { is: 'named', names: namesIn(before) }, 'part');
            }
            return;
          }
          for (const each of expression.children) scan(each, READ, inside);
          return;
        }
        default:
          for (const child of childrenOf(expression)) if (!isStatement(child)) scan(child, READ, inside);
      }
    };

    /** What is given a value: `value["key"] = …`. */
    const target = (expression: Expression, isGone: boolean): void => {
      for (const each of itemsIn(expression)) {
        if (each.kind === 'subscript') {
          const [index] = each.indexes;
          const key = index === undefined ? undefined : literalOf(index);
          scan(each.object, isGone ? { is: 'taken' } : { is: 'added', keys: [typeof key === 'string' ? key : undefined] }, 'whole');
          for (const one of each.indexes) scan(one, READ, 'whole');
        } else if (each.kind === 'attribute') scan(each.object, { is: 'added', keys: [undefined] }, 'whole');
      }
    };

    const run = (body: readonly Statement[]): void => {
      for (const statement of body) {
        switch (statement.kind) {
          case 'assignment': {
            for (const each of statement.targets) target(each, false);
            if (statement.value === undefined) break;
            const all = statement.targets.flatMap(itemsIn);
            const names = all.flatMap((each) => (each.kind === 'name' ? [each.id] : []));
            scan(statement.value, all.length > names.length ? STORED : { is: 'named', names }, statement.targets.some((each) => each.kind === 'tuple' || each.kind === 'list') ? 'part' : 'whole');
            break;
          }
          case 'augmented':
            if (statement.target.kind === 'name') scan(statement.target, { is: 'added', keys: [undefined] }, 'whole');
            else target(statement.target, false);
            scan(statement.value, READ, 'whole');
            break;
          case 'for':
            scan(statement.iterable, { is: 'named', names: namesIn(statement.target) }, 'part');
            run(statement.body);
            run(statement.orElse);
            break;
          case 'with':
            for (const { value, target: as } of statement.items) scan(value, as === undefined ? READ : { is: 'named', names: namesIn(as) }, 'whole');
            run(statement.body);
            break;
          case 'return':
            if (statement.value !== undefined) scan(statement.value, RETURNED, 'whole');
            break;
          case 'other':
            if (statement.what === 'DeleteStatement') for (const each of statement.children) target(each, true);
            // Nothing of the function comes after a `raise`.
            else if (statement.what !== 'RaiseStatement') for (const each of statement.children) scan(each, statement.what.startsWith('Yield') ? STORED : READ, 'whole');
            break;
          default:
            // A function written inside may run at any time, and is gone through as if it had.
            for (const child of childrenOf(statement)) {
              if (isStatement(child)) run([child]);
              else scan(child, READ, 'whole');
            }
        }
      }
    };
    run(info.fn.body);
  }

  #call(call: CallExpression, use: Use, inside: Held, scan: (expression: Expression, use: Use, inside: Held) => void): void {
    const { callee, args, keywords } = call;
    if (callee.kind === 'attribute') {
      const { name, object } = callee;
      if (ADDS.has(name)) {
        const [first] = args;
        const more = keywords.map((each) => each.name);
        const keys = name === 'setdefault' ? [first === undefined ? undefined : literalOf(first)] : first === undefined ? more : first.kind === 'dict' ? [...first.entries.map(({ key }) => (key === undefined ? undefined : literalOf(key))), ...more] : [undefined];
        scan(object, { is: 'added', keys: keys.map((each) => (typeof each === 'string' ? each : undefined)) }, inside);
      } else if (TAKES.has(name)) scan(object, { is: 'taken' }, inside);
      else if (LISTED.has(name)) scan(object, { is: 'added', keys: [undefined] }, inside);
      else if (GIVES.has(name)) scan(object, use, heldBy(inside, 'part'));
      else if (COPIES.has(name)) scan(object, use, heldBy(inside, 'copy'));
      else if (LEAVES.has(name)) scan(object, READ, inside);
      // `value["name"].strip()` asks a part of it; a method of the value itself that is not known may do anything.
      else scan(object, object.kind === 'name' ? STORED : READ, inside);
    } else scan(callee, READ, inside);
    const back = { then: use, of: inside };
    args.forEach((each, at) => scan(each, { is: 'handed', call, at, ...back }, 'whole'));
    for (const { name, value } of keywords) scan(value, name === undefined ? READ : { is: 'handed', call, at: name, ...back }, 'whole');
  }

  /** What becomes of a value put in a list or a dict that is used so. */
  #into(use: Use, place: Place): Use {
    if (use.is === 'read') return READ;
    if (use.is !== 'handed') return STORED;
    const how = this.#calmOf(use.call, place);
    return how === 'calm' || ((how === 'holder' || how === 'picker') && use.then.is === 'read') ? READ : STORED;
  }

  /** `calm` where a call leaves what it is handed as it is, and gives back nothing of it; the function it runs, where that is one of the service. */
  #calmOf(call: CallExpression, place: Place): 'calm' | 'holder' | 'picker' | FunctionInfo | undefined {
    const { callee } = call;
    const thing = this.values.of(callee, place);
    if (thing.is === 'function') return thing.info;
    if (thing.is === 'package' && HOLDERS.has(thing.path)) return 'holder';
    if (thing.is === 'package' && PICKERS.has(thing.path)) return 'picker';
    if (thing.is === 'package') return CALM.has(thing.path) || READERS.has(topOf(thing.path)) || lastOf(callee) === 'jsonable_encoder' ? 'calm' : undefined;
    if (callee.kind !== 'attribute') return undefined;
    if (LOGS.has(callee.name)) return 'calm';
    const on = this.values.of(callee.object, place);
    return (on.is === 'made' && READERS.has(topOf(on.path))) || this.values.clientOf(on) !== undefined ? 'calm' : undefined;
  }
}

/** The parameter a call fills at a place or by a name; `isRest` where that is one entry of `**options`. */
const parameterOf = ({ fn, owner, marks }: FunctionInfo, at: number | string): { readonly name: string; readonly isRest: boolean } | undefined => {
  const own = owner !== undefined && !marks.includes('staticmethod') ? fn.parameters.slice(1) : fn.parameters;
  const found = typeof at === 'number' ? own.filter(({ kind }) => kind.startsWith('positional'))[at] : own.find(({ name, kind }) => name === at && !kind.endsWith('rest'));
  if (found !== undefined) return { name: found.name, isRest: false };
  const rest = own.find(({ kind }) => kind === (typeof at === 'number' ? 'rest' : 'keyword-rest'));
  return rest === undefined ? undefined : { name: rest.name, isRest: true };
};
