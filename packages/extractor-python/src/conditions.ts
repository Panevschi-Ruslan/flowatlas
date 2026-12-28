/**
 * The shapes of a function that refuses for certain (P436).
 *
 * A closed list: a function is one only where nothing gets to a normal end of
 * it without having passed a test that turns away whoever brings no
 * credential, or a call of a function that is one itself. What passes such a
 * test is a value that would be missing without the credential. Anything not
 * known to be of these shapes lets somebody by, as far as can be said.
 */
import { isFalse, isNone, type Nothing } from './credentials.js';
import type { FunctionInfo, Meaning } from './meaning.js';
import { lastOf, isPythons } from './survey.js';
import { swallows } from './swallowing.js';
import { childrenOf, isStatement, type CallExpression, type Expression, type Statement } from './syntax/index.js';
import { has, NONE, Values, type Facts, type Run, type Thrown, type Way } from './values.js';

/** What comes of the rest of a function: whether anybody gets to an end of it with no test passed, and what it turns away with. */
interface Outcome {
  readonly leaks: boolean;
  readonly refusals: readonly Thrown[];
}

/** Where a statement goes on to, and where what is raised in it does. */
interface Path {
  readonly next: (passed: boolean) => Outcome;
  readonly raise: (thrown: Thrown) => Outcome;
  readonly caught?: { readonly name: string | undefined; readonly thrown: Thrown | undefined };
}

const LEAKS: Outcome = { leaks: true, refusals: [] };
const NOTHING: Outcome = { leaks: false, refusals: [] };
/** Functions further in than this are not looked into. */
const MAX_DEPTH = 40;

/** What a refusal of the framework is raised as. */
export const REFUSED: Thrown = { of: { kind: 'import', path: 'fastapi.exceptions.HTTPException', file: '' }, refuses: true };
/** What reading a token that is missing or wrong raises. */
const NO_TOKEN: Thrown = { of: { kind: 'import', path: 'jwt.exceptions.PyJWTError', file: '' }, refuses: false };
const DECODES: ReadonlySet<string> = new Set(['jwt.decode', 'jose.jwt.decode']);
const together = (...all: readonly Outcome[]): Outcome => ({ leaks: all.some(({ leaks }) => leaks), refusals: all.flatMap(({ refusals }) => refusals) });

/** Whether nobody gets by, and somebody is turned away. */
const turnsAway = ({ leaks, refusals }: Outcome): boolean => !leaks && refusals.length > 0;

const once = (what: (passed: boolean) => Outcome): ((passed: boolean) => Outcome) => {
  const known = new Map<boolean, Outcome>();
  return (passed) => {
    const had = known.get(passed) ?? what(passed);
    known.set(passed, had);
    return had;
  };
};

export const isYield = (node: Statement | Expression): boolean => node.kind === 'other' && node.what.startsWith('Yield');

export class Shapes {
  readonly #certain = new Map<string, readonly Thrown[]>();
  readonly #gives = new Map<string, boolean>();
  /** What was asked for while it was being looked into itself, by functions that call each other. */
  readonly #cut = new Set<string>();
  readonly #looking: string[] = [];
  #depth = 0;

  readonly #values: Values;

  constructor(private readonly facts: Facts) {
    this.#values = new Values(facts, (info, way, handed, as) => this.#isGiving(info, way, handed, as));
  }

  /** What a thing handed to `Depends` refuses with for certain; nothing where that is not certain. */
  ofDependency(on: Meaning): readonly Thrown[] {
    const scheme = this.facts.schemeOf(on);
    const info = this.facts.functionOf(on);
    if (scheme !== undefined && info === undefined) return scheme === 'on' ? [REFUSED] : [];
    return info === undefined ? [] : this.ofFunction(info, scheme === undefined || scheme === 'unread' ? 'asked' : scheme);
  }

  /** The same, of a function. */
  ofFunction(info: FunctionInfo, way: Way, handed: ReadonlySet<string> = NONE, handler: ReadonlySet<string> = NONE): readonly Thrown[] {
    const key = `${way} ${info.id} ${[...handed].sort().join()} ${[...handler].join()}`;
    const known = this.#certain.get(key);
    const at = this.#looking.indexOf(key);
    if (at !== -1) for (const each of this.#looking.slice(at)) this.#cut.add(each);
    if (known !== undefined) return known;
    if (this.#depth >= MAX_DEPTH) return [];
    this.#certain.set(key, []);
    this.#looking.push(key);
    const found = this.#within(() => this.#look({ info, way, handed, handler, carrying: new Map() }));
    this.#looking.pop();
    this.#certain.set(key, found);
    return found;
  }

  /** Looks into these, each before what calls it; once more into those that call each other, now that something is known of the others. */
  prepare(all: readonly { readonly info: FunctionInfo; readonly way: Way }[]): void {
    this.#cut.clear();
    for (const { info, way } of all) this.ofFunction(info, way);
    if (this.#cut.size === 0) return;
    for (const [key, found] of this.#certain) if (found.length === 0) this.#certain.delete(key);
    for (const { info, way } of all) this.ofFunction(info, way);
  }

  #within<T>(what: () => T): T {
    this.#depth += 1;
    try {
      return what();
    } finally {
      this.#depth -= 1;
    }
  }

  #look(run: Run): readonly Thrown[] {
    const { info, way } = run;
    if (this.facts.isWrapped(info)) return [];
    // What it depends on ran before it, whatever it does itself.
    if (way !== 'called') {
      for (const { on } of info.depends) {
        const found = on === undefined ? [] : this.ofDependency(on);
        if (found.length > 0) return found;
      }
    }
    if (!isExit(run) && has(info.fn.body, isYield)) return [];
    const { leaks, refusals } = this.#body(run);
    return leaks ? [] : refusals;
  }

  #body(run: Run): Outcome {
    return this.#run(run, run.info.fn.body, 0, {
      next: (passed) => (run.asks !== undefined ? { leaks: false, refusals: [REFUSED] } : { leaks: !passed, refusals: [] }),
      raise: (thrown) => ({ leaks: false, refusals: run.asks !== undefined ? [REFUSED] : thrown.refuses ? [thrown] : [] }),
    }, false);
  }

  /** Whether what a function gives back is missing, or false, for whoever brings no credential. */
  #isGiving(info: FunctionInfo, way: Way, handed: ReadonlySet<string>, as: Nothing): boolean {
    const key = `${as} ${way} ${info.id} ${[...handed].sort().join()}`;
    const known = this.#gives.get(key);
    if (known !== undefined) return known;
    if (this.#depth >= MAX_DEPTH) return false;
    this.#gives.set(key, false);
    const run: Run = { info, way, handed, handler: NONE, asks: as, carrying: new Map() };
    const does = !this.facts.isWrapped(info) && (way !== 'called' || !has(info.fn.body, isYield)) && this.#within(() => !this.#body(run).leaks);
    this.#gives.set(key, does);
    return does;
  }

  // One way through a function after the other.

  #run(run: Run, body: readonly Statement[], at: number, way: Path, passed: boolean): Outcome {
    // Whoever passed one test may leave by any door.
    if (passed) return NOTHING;
    const statement = body[at];
    if (statement === undefined) return way.next(false);
    const rest = once((now) => this.#run(run, body, at + 1, way, now));
    const inside: Path = { ...way, next: rest };
    /** Goes on past expressions, each of which is evaluated for certain. */
    const past = (all: readonly (Expression | undefined)[], then: (now: boolean) => Outcome): Outcome => {
      const written = all.filter((each) => each !== undefined);
      if (this.#hasExit(run, written)) return run.asks !== undefined ? this.#leave(run, written[0], false) : LEAKS;
      const refusals = written.flatMap((each) => this.#refusing(run, each, way));
      return refusals.length > 0 ? { leaks: false, refusals } : then(false);
    };
    switch (statement.kind) {
      case 'import':
      case 'from-import':
      case 'function':
      case 'class':
        return rest(false);
      case 'assignment':
      case 'augmented':
      case 'expression':
        return past([statement.value], rest);
      case 'return':
        return past([statement.value], () => this.#leave(run, statement.value, false));
      case 'if':
        return this.#branch(run, statement, 0, past, inside);
      case 'with': {
        const drops = swallows(statement) || statement.items.some(({ value }) => this.#mayDrop(run, value));
        return past(statement.items.map(({ value }) => value), () => (drops ? this.#loose(run, statement.body, rest) : this.#run(run, statement.body, 0, inside, false)));
      }
      case 'for':
      case 'while':
        return past([statement.kind === 'for' ? statement.iterable : statement.test], () => this.#loose(run, [...statement.body, ...statement.orElse], rest));
      case 'match':
        return past([statement.subject], () => together(rest(false), ...statement.cases.map((each) => this.#run(run, each.body, 0, inside, false))));
      case 'try':
        return this.#try(run, statement, way, rest);
      case 'other':
        if (isYield(statement) && isExit(run)) return this.#leave(run, statement.children[0], false);
        return statement.what === 'RaiseStatement' ? this.#raise(statement.children[0], way) : past(statement.children, rest);
      default:
        return LEAKS;
    }
  }

  /** What may not run, or not to its end: no test in it counts, and nobody may leave by it. */
  #loose(run: Run, body: readonly Statement[], rest: (passed: boolean) => Outcome): Outcome {
    return this.#hasExit(run, body) || has(body, ({ kind }) => kind === 'return') ? LEAKS : rest(false);
  }

  /** Whether the handler runs in it: by a `yield`, or as what a decorator is around. */
  #hasExit(run: Run, body: readonly (Statement | Expression)[]): boolean {
    return has(body, (node) => (isExit(run) && isYield(node)) || (run.handler.size > 0 && node.kind === 'name' && run.handler.has(node.id)));
  }

  #leave(run: Run, value: Expression | undefined, passed: boolean): Outcome {
    if (run.asks === undefined) return { leaks: !passed, refusals: [] };
    const given = value !== undefined && isYield(value) && value.kind === 'other' ? value.children[0] : value;
    if (given === undefined || (run.asks === 'none' ? isNone : isFalse)(given)) return { leaks: false, refusals: [REFUSED] };
    return { leaks: !this.#values.isMissing(run, given, run.asks), refusals: [] };
  }

  #branch(run: Run, statement: Extract<Statement, { kind: 'if' }>, at: number, past: (all: readonly Expression[], then: (now: boolean) => Outcome) => Outcome, inside: Path): Outcome {
    const branch = statement.branches[at];
    if (branch === undefined) return this.#run(run, statement.orElse, 0, inside, false);
    const { test, body } = branch;
    const within = (passed: boolean): Outcome => this.#run(run, body, 0, inside, passed);
    const beyond = (passed: boolean): Outcome => (passed ? NOTHING : this.#branch(run, statement, at + 1, past, inside));
    return past([test], () => {
      for (const [holds, failing, passing] of [[true, within, beyond], [false, beyond, within]] as const) {
        if (!this.#values.fails(run, test, holds)) continue;
        const turned = failing(false);
        return together(turned, passing(turnsAway(turned)));
      }
      return together(within(false), beyond(false));
    });
  }

  #raise(what: Expression | undefined, { raise, caught }: Path): Outcome {
    if (what === undefined || (what.kind === 'name' && caught !== undefined && what.id === caught.name)) return caught?.thrown === undefined ? NOTHING : raise(caught.thrown);
    const all = this.facts.raised(what).map(raise);
    return all.length > 0 && all.every(turnsAway) ? together(...all) : { leaks: all.some(({ leaks }) => leaks), refusals: [] };
  }

  #try(run: Run, { body, handlers, orElse, finalBody }: Extract<Statement, { kind: 'try' }>, way: Path, rest: (passed: boolean) => Outcome): Outcome {
    if (has(finalBody, ({ kind }) => kind === 'return')) return LEAKS;
    const next = once((passed) => (passed ? NOTHING : this.#run(run, finalBody, 0, { ...way, next: rest }, false)));
    const handle = (thrown: Thrown | undefined): Outcome => {
      const all: Outcome[] = [];
      for (const { type, name, body: handled } of handlers) {
        const catches = type === undefined ? 'always' : thrown === undefined ? 'sometimes' : this.facts.catches(this.#caughtBy(run, type), thrown);
        if (catches === 'never') continue;
        all.push(this.#run(run, handled, 0, { ...way, next, caught: { name, thrown } }, false));
        if (catches === 'always') return together(...all);
      }
      if (thrown === undefined) return together(...all);
      const out = way.raise(thrown);
      // What may come out either way is turned away only where both do that.
      return all.every(turnsAway) || all.length === 0 ? together(...all, out) : { leaks: all.some(({ leaks }) => leaks) || out.leaks, refusals: [] };
    };
    const tried = this.#run(run, body, 0, { ...way, next: once((passed) => (passed ? NOTHING : this.#run(run, orElse, 0, { ...way, next }, false))), raise: handle }, false);
    // Anything else in it may fail as well, at a time when nothing was passed yet; unless the handler ran by then.
    const [first] = body;
    const isBehind = first !== undefined && !isStatementWithBody(first) && isExit(run) && has([first], isYield);
    return isBehind ? tried : together(tried, handle(undefined));
  }

  #caughtBy(run: Run, type: Expression): readonly { readonly name: string; readonly meaning: Meaning | undefined }[] {
    if (type.kind === 'tuple') return type.items.flatMap((each) => this.#caughtBy(run, each));
    const meaning = this.#values.meaningOf(run, type);
    return [{ name: lastOf(type), meaning: meaning.kind === 'unread' && type.kind === 'name' && isPythons(type.id) ? undefined : meaning }];
  }

  #mayDrop(run: Run, value: Expression): boolean {
    if (value.kind === 'call' && value.callee.kind === 'name' && value.callee.id === 'open') return false;
    const [note] = value.kind === 'call' ? this.facts.notesOf(value) : [];
    const manager = note?.callee ?? this.#values.meaningOf(run, value);
    return this.facts.mayDrop(manager);
  }

  // Calls that refuse.

  /** What the calls of an expression turn a request away with, of those that are sure to be made. */
  #refusing(run: Run, expression: Expression, way: Path): readonly Thrown[] {
    for (const { call, awaited } of madeIn(expression)) {
      const found = this.#ofCall(run, call, awaited);
      if (found.length === 0) continue;
      const all = found.map(way.raise);
      if (all.every(turnsAway)) return all.flatMap(({ refusals }) => refusals);
    }
    return [];
  }

  #ofCall(run: Run, call: CallExpression, awaited: boolean): readonly Thrown[] {
    const notes = this.facts.notesOf(call);
    const [note] = notes;
    // `create_task(check(token))` runs beside this, and a loop gone through has several.
    if (note === undefined || notes.length > 1 || note.via !== undefined) return [];
    if (this.facts.isOfScheme(note, run.info)) return run.way === 'on' && awaited ? [REFUSED] : [];
    const scheme = this.facts.schemeOf(note.callee);
    const info = this.facts.functionOf(note.callee);
    if (info === undefined) {
      if (scheme !== undefined) return scheme === 'on' && awaited ? [REFUSED] : [];
      const path = this.facts.pathOf(note.callee);
      return path !== undefined && DECODES.has(path) && call.args[0] !== undefined && this.#values.carries(run, call.args[0]) ? [NO_TOKEN] : [];
    }
    // A coroutine nobody waits for never runs.
    if (info.fn.async !== awaited) return [];
    return this.ofFunction(info, scheme === undefined || scheme === 'unread' ? 'called' : scheme, this.#values.handedTo(run, info, call));
  }
}

/** Whether what a function yields is what the handler runs with. */
const isExit = ({ info, way }: Run): boolean => way !== 'called' || info.marks.includes('contextmanager') || info.marks.includes('asynccontextmanager');

const isStatementWithBody = ({ kind }: Statement): boolean => ['if', 'for', 'while', 'with', 'try', 'match'].includes(kind);

/** The calls of an expression that are made whenever it is evaluated, and whether each is waited for. */
const madeIn = (expression: Expression, awaited = false): readonly { readonly call: CallExpression; readonly awaited: boolean }[] => {
  switch (expression.kind) {
    case 'await':
      return madeIn(expression.value, true);
    case 'binary':
      if (expression.operator === 'and' || expression.operator === 'or') return madeIn(expression.left);
      break;
    case 'other':
      if (expression.what === 'ConditionalExpression') return expression.children[1] === undefined ? [] : madeIn(expression.children[1]);
      if (expression.what === 'LambdaExpression' || /Comprehension|Generator/.test(expression.what)) return [];
      break;
    default:
  }
  const inside = childrenOf(expression).flatMap((each) => (isStatement(each) ? [] : madeIn(each)));
  return expression.kind === 'call' ? [...inside, { call: expression, awaited }] : inside;
};
