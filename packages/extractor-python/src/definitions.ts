/**
 * What a name of a function was given before a line of it (P439): each value
 * that may still be the one, by the branches and loops on the way there.
 *
 * A loop is gone through twice, so what its body leaves is there when it
 * begins again. What follows a `return` or a `raise` is reached by nothing.
 */
import { capturesOf, importsIn, importsOf, namesBoundIn, namesIn } from './scope.js';
import { swallows } from './swallowing.js';
import { childrenOf, isStatement, walk, type Expression, type Position, type Statement } from './syntax/index.js';

export type Definition =
  /** `name = value`, `with value as name`; `name: annotation = value`. */
  | { readonly how: 'value'; readonly value: Expression; readonly annotation?: Expression }
  /** `first, name = value`. */
  | { readonly how: 'part'; readonly value: Expression; readonly at: number }
  /** `name += value`. */
  | { readonly how: 'added'; readonly value: Expression; readonly to: readonly Definition[] }
  /** `import path as name` in the function itself. */
  | { readonly how: 'imported'; readonly path: string }
  /** `from path import *` at a line where the name was something else before: which of the two, that module says. */
  | { readonly how: 'starred'; readonly path: string; readonly to: readonly Definition[] }
  /** What it was as the function began: a parameter, or nothing. */
  | { readonly how: 'before' }
  /** Something no expression says: an item of a loop, an exception, what a pattern captured; `by` is the function or the class it is, where it is one. */
  | { readonly how: 'lost'; readonly by?: Statement };

const LOST: Definition = { how: 'lost' };

/**
 * What a name may be at one point: one definition, or what any of several ways
 * there left. Each way is held as it is, and not written out, so that a
 * hundred `if`s in a row hold a hundred definitions and not five thousand
 * (P441).
 */
export type State = Definition | Either;

export interface Either {
  readonly how: 'either';
  readonly of: readonly State[];
  /** The first of its definitions, all of them where `isWhole`: most who ask want no more, and need not go through the rest. */
  readonly first: readonly Definition[];
  readonly isWhole: boolean;
}

/**
 * How many statements are gone through for the names of one function before
 * what a loop or a branch held is kept for the next line that asks. Until then
 * each line is followed on its own: states that two lines share are gone round
 * more often until they settle, and a question has only so many steps.
 */
const FOLLOWED_ANEW = 100_000;

/** From how many states a body is read anew, where they are too large to compare. */
const MANY_STARTS = 4;

/** How many of its definitions a state has at hand: several times what anybody still tells apart. */
const AT_HAND = 32;

/** Where nothing gets there. */
const NOWHERE: Either = { how: 'either', of: [], first: [], isWhole: true };

/** The first definitions of several states, in the order they are written in them. */
const firstOf = (states: readonly State[]): Pick<Either, 'first' | 'isWhole'> => {
  const found = new Set<Definition>();
  for (const each of states) {
    for (const own of each.how === 'either' ? each.first : [each]) {
      if (found.size === AT_HAND && !found.has(own)) return { first: [...found], isWhole: false };
      found.add(own);
    }
    // What this one has not at hand comes before what the next one has.
    if (each.how === 'either' && !each.isWhole) return { first: [...found], isWhole: false };
  }
  return { first: [...found], isWhole: true };
};

/** Each definition of a state once, in the order they are written in it, and no more than are asked for. */
const definitionsOf = (state: State, most = Number.POSITIVE_INFINITY): readonly Definition[] => {
  if (state.how !== 'either') return [state];
  if (state.isWhole || state.first.length >= most) return state.first.slice(0, most);
  const found = new Set<Definition>();
  const seen = new Set<State>();
  const left: State[] = [state];
  while (left.length > 0 && found.size < most) {
    const each = left.pop();
    if (each === undefined || seen.has(each)) continue;
    seen.add(each);
    if (each.how === 'either') left.push(...[...each.of].reverse());
    else found.add(each);
  }
  return [...found];
};

export const isBefore = (a: Position, b: Position): boolean => a.line < b.line || (a.line === b.line && a.column < b.column);

const startOf = (statement: Statement): Position => {
  const [first] = statement.kind === 'function' || statement.kind === 'class' ? statement.decorators : [];
  return first !== undefined && isBefore(first, statement) ? first : statement;
};

export const isWithin = (body: readonly Statement[], at: Position): boolean => {
  const [first, last] = [body[0], body.at(-1)];
  return first !== undefined && last !== undefined && !isBefore(at, startOf(first)) && at.line <= last.endLine;
};

const LEAVES: ReadonlySet<string> = new Set(['BreakStatement', 'ContinueStatement']);

/** A `break` or a `continue`, and each `finally` that runs on its way out, the inmost first. */
interface Leaving {
  readonly at: Statement;
  readonly isBreak: boolean;
  readonly passes: readonly (readonly Statement[])[];
}

const leaves = new WeakMap<readonly Statement[], readonly Leaving[]>();

/** Each `break` and `continue` of the loop with this body, and not those of a loop inside it. */
const leavesOf = (body: readonly Statement[]): readonly Leaving[] => {
  const known = leaves.get(body);
  if (known !== undefined) return known;
  const found: Leaving[] = [];
  const visit = (all: readonly Statement[], passes: readonly (readonly Statement[])[]): void =>
    walk(all, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'other' && isStatement(node) && LEAVES.has(node.what)) found.push({ at: node, isBreak: node.what === 'BreakStatement', passes });
      if (node.kind === 'try') {
        for (const each of [node.body, ...node.handlers.map(({ body: then }) => then), node.orElse]) visit(each, [node.finalBody, ...passes]);
        visit(node.finalBody, passes);
      }
      // What stands under its `else` is outside of it.
      if (node.kind === 'for' || node.kind === 'while') visit(node.orElse, passes);
      return node.kind !== 'for' && node.kind !== 'while' && node.kind !== 'try';
    });
  visit(body, []);
  leaves.set(body, found);
  return found;
};

const LOOSE: ReadonlySet<string> = new Set(['and', 'or']);

/** The names a function says are not its own. */
export const borrowedIn = (body: readonly Statement[]): ReadonlySet<string> => {
  const names = new Set<string>();
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'other' && node.what === 'ScopeStatement') for (const each of node.children) if (each.kind === 'name') names.add(each.id);
    return true;
  });
  return names;
};

const importOf = (statement: Statement, name: string): Definition | undefined => {
  const path = importsOf(statement).find(([bound]) => bound === name)?.[1];
  return path === undefined ? undefined : { how: 'imported', path };
};

/** The module an `import *` is of. */
const starOf = (statement: Statement): string | undefined => (statement.kind === 'from-import' && statement.star ? '.'.repeat(statement.level) + statement.module : undefined);

/** `if TYPE_CHECKING:`, whose body never runs. */
const isForTypes = (test: Expression): boolean => (test.kind === 'name' && test.id === 'TYPE_CHECKING') || (test.kind === 'attribute' && test.name === 'TYPE_CHECKING');

/** What following the names of a function took: statements gone through, each as often as it was, and states made where several ways meet. */
interface Work {
  gone: number;
  held: number;
}

class Following {
  /** Each definition once, so that two states of the same are the same. */
  readonly #made = new Map<Expression | Statement, Map<string, Definition>>();
  readonly #numbers = new Map<State, number>();
  /**
   * Where several ways meet inside a statement, by that and the numbers of
   * what they left, since each line in there asks. What a loop begins again
   * with is not what it leaves behind it, though both hold the same: who goes
   * round it to find what it leaves would go once more otherwise.
   */
  readonly #met = new Map<Statement | Expression, Map<string, State>>();
  /** What a body may leave from each state: one `try` inside another asks it twice, and would double the work each time. */
  readonly #any = new Map<readonly Statement[], Map<string, State>>();
  /**
   * What there is before each statement of a body, by what it began with, as
   * far as anybody asked. Each line of a long function that asks would go
   * through all of those above it otherwise, and make their states anew: a
   * thousand `if`s in a loop held a million.
   */
  readonly #before = new Map<readonly Statement[], Map<State, State[]>>();
  /** What each loop leaves, by what it began with, once that is kept as well. */
  readonly #rounds = new Map<Statement, Map<string, State>>();
  readonly #at = new Map<string, State>();
  /** What it is as the function begins. */
  readonly #start: Definition = { how: 'before' };

  constructor(
    private readonly whole: readonly Statement[],
    private readonly name: string,
    private readonly work: Work,
  ) {}

  get #isKeeping(): boolean {
    return this.work.gone > FOLLOWED_ANEW;
  }

  #numberOf(state: State): number {
    const number = this.#numbers.get(state) ?? this.#numbers.size;
    this.#numbers.set(state, number);
    return number;
  }

  #union(...states: readonly State[]): State {
    const of: State[] = [];
    for (const each of states) {
      // What is in one of them already adds nothing: a line that leaves a name alone.
      const isThere = of.some((had) => had === each || (had.how === 'either' && had.of.includes(each)));
      if (!isThere && (each.how !== 'either' || each.of.length > 0)) of.push(each);
    }
    const [only] = of;
    if (only === undefined) return NOWHERE;
    if (of.length === 1) return only;
    this.work.held += 1;
    return { how: 'either', of, ...firstOf(of) };
  }

  /** The same for each line inside a statement that asks. */
  #meeting(where: Statement | Expression, ...states: readonly State[]): State {
    if (!this.#isKeeping) return this.#union(...states);
    const known = this.#met.get(where) ?? new Map<string, State>();
    this.#met.set(where, known);
    const key = states.map((each) => this.#numberOf(each)).join();
    const had = known.get(key) ?? this.#union(...states);
    known.set(key, had);
    return had;
  }

  #once<T extends Definition>(value: Expression | Statement, key: string, definition: T): Definition {
    const known = this.#made.get(value) ?? new Map<string, Definition>();
    this.#made.set(value, known);
    const had = known.get(key) ?? definition;
    known.set(key, had);
    return had;
  }

  /** The same for two states of the same definitions, where they are few enough to have at hand. */
  #keyOf(state: State): string {
    if (state.how === 'either' && !state.isWhole) return `state ${this.#numberOf(state)}`;
    return definitionsOf(state)
      .map((each) => this.#numberOf(each))
      .sort((a, b) => a - b)
      .join();
  }

  /** `name += value`. What it is added to is one of too many where not all of that is at hand, whichever they are. */
  #added(value: Expression, from: State): Definition {
    const isWhole = from.how !== 'either' || from.isWhole;
    return this.#once(value, `added ${isWhole ? this.#keyOf(from) : 'to many'}`, { how: 'added', value, to: definitionsOf(from, AT_HAND) });
  }

  /**
   * `from path import *`. Who asks takes two imports of one path for one, so
   * what is not at hand is not left out in silence as it is above: it is one
   * more that nothing says.
   */
  #starred(statement: Statement, path: string, from: State): Definition {
    const isWhole = from.how !== 'either' || from.isWhole;
    return this.#once(statement, `starred ${isWhole ? this.#keyOf(from) : 'over many'}`, { how: 'starred', path, to: isWhole ? definitionsOf(from) : [...definitionsOf(from, AT_HAND), LOST] });
  }

  #kept(body: readonly Statement[], from: State, read: () => State): State {
    const own = this.#any.get(body) ?? new Map<string, State>();
    this.#any.set(body, own);
    const key = this.#keyOf(from);
    const [first] = own.values();
    // Two large states of the same are not known for that, and each `try` inside
    // another would double them: past a few, what it began with is added to what
    // was read the first time. That may be one too many, and never one too few.
    const isOneMore = first !== undefined && own.size >= MANY_STARTS && from.how === 'either' && !from.isWhole;
    const had = own.get(key) ?? (isOneMore ? this.#union(first, from) : read());
    own.set(key, had);
    return had;
  }

  /** The state at a place inside these statements, or after all of them where no place is asked for. */
  through(body: readonly Statement[], from: State, at?: Position): State {
    if (at === undefined) return this.#leftBefore(body, from, body.length);
    let [low, high] = [0, body.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      const statement = body[middle];
      if (statement === undefined || isBefore(at, startOf(statement))) high = middle;
      else low = middle + 1;
    }
    const here = body[low - 1];
    if (here === undefined || at.line > here.endLine) return this.#leftBefore(body, from, low);
    return this.#inside(here, this.#leftBefore(body, from, low - 1), at);
  }

  /** The state before one of these statements, or after all of them. */
  #leftBefore(body: readonly Statement[], from: State, count: number): State {
    if (count === 0) return from;
    const own = this.#before.get(body) ?? new Map<State, State[]>();
    const states = own.get(from) ?? [from];
    // Those of the whole function are kept from the start.
    if (this.#isKeeping || body === this.whole) {
      this.#before.set(body, own);
      own.set(from, states);
    }
    for (const statement of body.slice(states.length - 1, count)) {
      this.work.gone += 1;
      states.push(this.#after(statement, states.at(-1) ?? from));
    }
    return states[count] ?? NOWHERE;
  }

  /** The state at a place in the whole body of a function, one object for one place. */
  at(body: readonly Statement[], at: Position): State {
    const key = `${at.line}:${at.column}`;
    const had = this.#at.get(key) ?? this.through(body, this.#start, at);
    this.#at.set(key, had);
    return had;
  }

  /** The state once all of the body it is about ran. */
  last(): State {
    return this.through(this.whole, this.#start);
  }

  #given(target: Expression, value: Expression, state: State): State {
    if (target.kind === 'name') return target.id === this.name ? this.#once(value, 'value', { how: 'value', value }) : state;
    if (target.kind === 'tuple' || target.kind === 'list') {
      const at = target.items.findIndex((each) => each.kind === 'name' && each.id === this.name);
      if (at !== -1 && !target.items.slice(0, at).some((each) => each.kind === 'starred')) return this.#once(value, `part ${at}`, { how: 'part', value, at });
      return namesIn(target).includes(this.name) ? LOST : state;
    }
    return state;
  }

  /** `name := value` in what is evaluated here; one that may be passed over leaves what was there too. */
  #evaluated(expressions: readonly (Expression | undefined)[], from: State): State {
    let state = from;
    const go = (node: Expression, loose: boolean): void => {
      if (node.kind === 'named' && node.target.kind === 'name' && node.target.id === this.name) {
        const own = this.#once(node.value, 'value', { how: 'value', value: node.value });
        state = loose ? this.#meeting(node, state, own) : own;
      }
      const isLoose = loose || node.kind === 'other' || (node.kind === 'binary' && LOOSE.has(node.operator));
      for (const child of childrenOf(node)) if (!isStatement(child)) go(child, isLoose);
    };
    for (const each of expressions) if (each !== undefined) go(each, false);
    return state;
  }

  /**
   * What the name is as each `case` is looked at and as its lines begin, and
   * where none of them is taken. A name its pattern captures is not known, and
   * stays so for the cases after it where its `if` says no.
   */
  #casesOf({ subject, cases }: Extract<Statement, { kind: 'match' }>, from: State) {
    let left = this.#evaluated([subject], from);
    const ways = cases.map(({ pattern, guard, body }) => {
      const before = left;
      const start = this.#evaluated([guard], capturesOf(pattern).includes(this.name) ? LOST : before);
      if (guard !== undefined) left = this.#meeting(pattern, before, start);
      return { before, start, guard, body };
    });
    return { ways, left };
  }

  /** Every value the name is given anywhere in these statements, whatever the way there. */
  #anyOf(body: readonly Statement[], from: State): State {
    return this.#kept(body, from, () => {
      let state = from;
      const visit = (all: readonly Statement[], at: State): void => {
        let own = at;
        for (const each of all) {
          this.work.gone += 1;
          const before = own;
          own = this.#after(each, own);
          state = this.#union(state, own);
          if (each.kind === 'try') {
            // Its own bodies are asked of the same way when what it leaves is worked out.
            for (const inner of [each.body, ...each.handlers.map(({ body: then }) => then), each.orElse, each.finalBody]) if (inner.length > 0) state = this.#union(state, this.#anyOf(inner, own));
          } else if (each.kind === 'match') {
            for (const { start, body: then } of this.#casesOf(each, before).ways) {
              state = this.#union(state, start);
              visit(then, start);
            }
          } else if (each.kind === 'with') {
            const entered = this.#entered(each, before);
            state = this.#union(state, entered);
            visit(each.body, entered);
          } else if (each.kind === 'if') {
            let tested = before;
            for (const { test, body: then } of each.branches) {
              tested = this.#evaluated([test], tested);
              if (isForTypes(test)) continue;
              state = this.#union(state, tested);
              visit(then, tested);
            }
            visit(each.orElse, tested);
          } else if (each.kind === 'for' || each.kind === 'while') visit(childrenOf(each).filter(isStatement), own);
        }
      };
      visit(body, from);
      return state;
    });
  }

  /**
   * What the body of a loop leaves to go round again with, or behind it: at its
   * end, at each `continue`, and behind it at each `break` too, where that is
   * something else. The lines after one of those may give the name another
   * value, or have no way out.
   */
  #round(loop: Extract<Statement, { kind: 'for' | 'while' }>, from: State, goes: 'again' | 'on'): State {
    const known = this.#rounds.get(loop) ?? new Map<string, State>();
    this.#rounds.set(loop, known);
    const key = `${goes} ${this.#numberOf(from)}`;
    const kept = known.get(key);
    if (kept !== undefined) return kept;
    const began = definitionsOf(from, AT_HAND);
    const found = leavesOf(loop.body).reduce<State>((all, { at, isBreak, passes }) => {
      if (goes === 'again' && isBreak) return all;
      this.work.gone += 1;
      const left = passes.reduce<State>((state, body) => this.through(body, state), this.through(loop.body, from, at));
      const had = definitionsOf(all, AT_HAND);
      const isThere = (left.how !== 'either' || left.isWhole) && definitionsOf(left).every((own) => began.includes(own) || had.includes(own));
      return isThere ? all : this.#union(all, left);
    }, this.through(loop.body, from));
    if (this.#isKeeping) known.set(key, found);
    return found;
  }

  /** What the name is as a loop begins: what it goes through is worked out once, before that. */
  #begun(loop: Extract<Statement, { kind: 'for' | 'while' }>, from: State): State {
    return loop.kind === 'for' ? this.#evaluated([loop.iterable], from) : from;
  }

  /** Whether a loop gives the name something each time round: `for name in …`, `while name := …`. */
  #givesItself(loop: Extract<Statement, { kind: 'for' | 'while' }>): boolean {
    return loop.kind === 'for' ? namesIn(loop.target).includes(this.name) : this.#evaluated([loop.test], NOWHERE) !== NOWHERE;
  }

  #after(statement: Statement, from: State): State {
    switch (statement.kind) {
      case 'import':
      case 'from-import': {
        const imported = importOf(statement, this.name);
        if (imported !== undefined) return this.#once(statement, 'imported', imported);
        const star = starOf(statement);
        return star === undefined ? from : this.#starred(statement, star, from);
      }
      case 'function':
      case 'class':
        return statement.name === this.name ? this.#once(statement, 'by', { how: 'lost', by: statement }) : from;
      case 'assignment': {
        const { value, targets, annotation } = statement;
        if (value === undefined) return from;
        const [only] = targets;
        if (annotation !== undefined && only?.kind === 'name' && only.id === this.name) return this.#once(value, 'value', { how: 'value', value, annotation });
        return targets.reduce<State>((state, target) => this.#given(target, value, state), this.#evaluated([value], from));
      }
      case 'augmented':
        if (statement.target.kind !== 'name' || statement.target.id !== this.name) return from;
        return statement.operator === '+=' ? this.#added(statement.value, from) : LOST;
      case 'expression':
        return this.#evaluated([statement.value], from);
      case 'return':
        return NOWHERE;
      case 'if': {
        let state = from;
        const ends: State[] = [];
        for (const { test, body } of statement.branches) {
          state = this.#evaluated([test], state);
          if (!isForTypes(test)) ends.push(this.through(body, state));
        }
        return this.#union(...ends, this.through(statement.orElse, state));
      }
      case 'with': {
        const entered = this.#entered(statement, from);
        const left = this.through(statement.body, entered);
        // As behind a `try` whose handler goes on: any of its lines may have been the last that ran.
        return swallows(statement) ? this.#union(left, this.#anyOf(statement.body, entered)) : left;
      }
      case 'for':
      case 'while': {
        const start = this.#begun(statement, from);
        const left = this.#union(start, this.#givesItself(statement) ? LOST : this.#union(start, this.#round(statement, start, 'on')));
        return this.#union(left, this.through(statement.orElse, left));
      }
      case 'try': {
        const tried = this.through(statement.body, from);
        const thrown = this.#anyOf(statement.body, from);
        const handled = statement.handlers.map(({ name, body }) => this.through(body, name === this.name ? LOST : thrown));
        return this.through(statement.finalBody, this.#union(this.through(statement.orElse, tried), ...handled));
      }
      case 'match': {
        const { ways, left } = this.#casesOf(statement, from);
        return this.#union(left, ...ways.map(({ start, body }) => this.through(body, start)));
      }
      case 'other':
        if (statement.what === 'RaiseStatement') return NOWHERE;
        return statement.what === 'DeleteStatement' && statement.children.flatMap(namesIn).includes(this.name) ? LOST : from;
      default:
        return from;
    }
  }

  #entered({ items }: Extract<Statement, { kind: 'with' }>, from: State, at?: Position): State {
    let state = from;
    for (const { value, target } of items) {
      if (at !== undefined && isBefore(at, target ?? value)) return state;
      if (target !== undefined) state = this.#given(target, value, state);
    }
    return state;
  }

  #inside(statement: Statement, from: State, at: Position): State {
    const into = (body: readonly Statement[], state: State): State | undefined => (isWithin(body, at) ? this.through(body, state, at) : undefined);
    switch (statement.kind) {
      case 'if': {
        let state = from;
        for (const { test, body } of statement.branches) {
          if (isBefore(at, body[0] ?? test)) return state;
          state = this.#evaluated([test], state);
          const found = into(body, state);
          if (found !== undefined) return found;
        }
        return into(statement.orElse, state) ?? state;
      }
      case 'with':
        return into(statement.body, this.#entered(statement, from)) ?? this.#entered(statement, from, at);
      case 'for':
      case 'while': {
        const start = this.#begun(statement, from);
        const looped = this.#givesItself(statement) ? LOST : this.#meeting(statement, start, this.#round(statement, start, 'again'));
        return into(statement.body, looped) ?? into(statement.orElse, this.#meeting(statement, start, looped)) ?? (statement.kind === 'while' ? looped : this.#meeting(statement, from, start));
      }
      case 'try': {
        const thrown = this.#anyOf(statement.body, from);
        const tried = this.through(statement.body, from);
        const inBody = into(statement.body, from) ?? into(statement.orElse, tried);
        if (inBody !== undefined) return inBody;
        for (const { name, body } of statement.handlers) {
          const found = into(body, name === this.name ? LOST : thrown);
          if (found !== undefined) return found;
        }
        // It runs whichever of them ran, and however far that came; an `else` runs only where the body has an end.
        const more = tried === NOWHERE ? NOWHERE : this.#anyOf(statement.orElse, tried);
        const handled = statement.handlers.map(({ name, body }) => this.#anyOf(body, name === this.name ? LOST : thrown));
        return into(statement.finalBody, this.#meeting(statement, thrown, more, ...handled)) ?? thrown;
      }
      case 'match':
        for (const { before, start, guard, body } of this.#casesOf(statement, from).ways) {
          const found = into(body, start);
          if (found !== undefined) return found;
          // Its own `if` comes after what the pattern captures.
          if (body[0] !== undefined && isBefore(at, body[0])) return guard === undefined || isBefore(at, guard) ? before : start;
        }
        return from;
      default:
        return from;
    }
  }
}

/** What a name may be at a place in the body of a function, no more of it than are asked for. */
export const definitionsAt = (body: readonly Statement[], name: string, at: Position, most?: number): readonly Definition[] => definitionsOf(followingOf(body, name).at(body, at), most);

/** The same as the ways there left it, which are the same object for whoever asks at a place they all come by. */
export const stateAt = (body: readonly Statement[], name: string, at: Position): State => followingOf(body, name).at(body, at);

const followings = new WeakMap<readonly Statement[], { readonly work: Work; readonly byName: Map<string, Following> }>();

const followingsOf = (body: readonly Statement[]): { readonly work: Work; readonly byName: Map<string, Following> } => {
  const known = followings.get(body) ?? { work: { gone: 0, held: 0 }, byName: new Map<string, Following>() };
  followings.set(body, known);
  return known;
};

const followingOf = (body: readonly Statement[], name: string): Following => {
  const { work, byName } = followingsOf(body);
  const had = byName.get(name) ?? new Following(body, name, work);
  byName.set(name, had);
  return had;
};

/** What a name may be once all of a body ran, for what reads it later: the last of two, or either of two branches. */
export const definitionsAfter = (body: readonly Statement[], name: string): readonly Definition[] => definitionsOf(followingOf(body, name).last());

/** What following the names of a body took so far. */
export const workOn = (body: readonly Statement[]): Readonly<Work> => ({ ...followingsOf(body).work });

/**
 * What a name may be at a place or any time after it: what it is there, and
 * where it is given something further down, that as well. What the whole
 * statement the place is in gives it counts as further down, since a loop may
 * come by again.
 */
export const definitionsSince = (body: readonly Statement[], name: string, at: Position): readonly Definition[] => {
  const here = definitionsAt(body, name, at);
  const further = body.filter((each) => each.endLine >= at.line && (namesBoundIn([each]).includes(name) || importsIn([each]).some((one) => starOf(one) !== undefined)));
  if (further.length === 0) return here;
  // `import settings` is not what `from settings import *` may give the same name.
  const idOf = (each: Definition): Expression | Statement | string | undefined => ('value' in each ? each.value : 'path' in each ? `${each.how} ${each.path}` : each.how === 'lost' ? each.by : undefined);
  const known = new Set(here.map(idOf));
  return [...here, ...definitionsIn(further, name).filter((each) => idOf(each) === undefined || !known.has(idOf(each)))];
};

/** Whether two definitions found on two ways are the same line of the code. */
export const isSameDefinition = (one: Definition, other: Definition): boolean => {
  if (one === other) return true;
  if (one.how === 'imported' && other.how === 'imported') return one.path === other.path;
  if (one.how === 'lost' && other.how === 'lost') return one.by === other.by;
  if (one.how === 'part' && other.how === 'part') return one.value === other.value && one.at === other.at;
  if (one.how === 'added' && other.how === 'added') return one.value === other.value && one.to.length === other.to.length && one.to.every((each) => other.to.some((had) => isSameDefinition(each, had)));
  return one.how === 'value' && other.how === 'value' && one.value === other.value;
};

/** Whether a place is inside a function, which runs later than the line it is on; a decorator and a default are not. */
export const isInFunction = (body: readonly Statement[], at: Position): boolean =>
  body.some((each) => {
    if (isBefore(at, startOf(each)) || at.line > each.endLine) return false;
    const inner = each.kind === 'function' || each.kind === 'class' ? each.body : childrenOf(each).filter(isStatement);
    return each.kind === 'function' ? isWithin(inner, at) : isInFunction(inner, at);
  });

/**
 * What the innermost loop, or comprehension, around a name goes through, where
 * the name stands for one of it: `for each in ALL: each.go()`. Nothing where a
 * line in between gives the name something else.
 */
export const loopedOver = (body: readonly Statement[], use: Extract<Expression, { kind: 'name' }>): Expression | undefined => {
  let found: Expression | undefined;
  const bound = new Set<string>();
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (isStatement(node) && (isBefore(use, node) || use.line > node.endLine)) return false;
    const given = node.kind === 'for' && !(node.orElse[0] !== undefined && !isBefore(use, node.orElse[0])) ? [node.target, node.iterable] : node.kind === 'other' && node.what.includes('Comprehension') ? node.children.slice(1) : [];
    const [target, iterable] = given.filter((each): each is Expression => !isStatement(each));
    if (target === undefined || iterable === undefined) return true;
    let isInside = false;
    walk([node], (each) => {
      isInside ||= each === use;
      return !isInside;
    });
    if (!isInside) return true;
    if (target.kind === 'name' && target.id === use.id) found = iterable;
    else if (node.kind === 'other') for (const each of namesIn(target)) bound.add(each);
    return true;
  });
  // `[[each.go() for each in ALL] for ALL in more]`.
  if (found?.kind === 'name' && bound.has(found.id)) return undefined;
  return found !== undefined && definitionsAt(body, use.id, use).every(({ how }) => how !== 'value') ? found : undefined;
};

/** Everything a name is ever given in a body, for what reads it at a time no line says. */
export const definitionsIn = (body: readonly Statement[], name: string): readonly Definition[] => {
  const found: Definition[] = [];
  const add = (target: Expression, value: Expression | undefined): void => {
    if (target.kind === 'name' && target.id === name) found.push(value === undefined ? LOST : { how: 'value', value });
    else if (target.kind !== 'name' && namesIn(target).includes(name)) found.push(LOST);
  };
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') {
      if (node.name === name) found.push({ how: 'lost', by: node });
      return false;
    }
    const imported = node.kind === 'import' || node.kind === 'from-import' ? importOf(node, name) : undefined;
    const star = node.kind === 'from-import' && imported === undefined ? starOf(node) : undefined;
    if (imported !== undefined) found.push(imported);
    if (star !== undefined) found.push({ how: 'starred', path: star, to: [] });
    if (node.kind === 'assignment') for (const each of node.targets) if (node.value !== undefined) add(each, node.value);
    if (node.kind === 'named') add(node.target, node.value);
    if (node.kind === 'with') for (const { value, target } of node.items) if (target !== undefined) add(target, value);
    if (node.kind === 'augmented' || node.kind === 'for') add(node.target, undefined);
    if (node.kind === 'try' && node.handlers.some((each) => each.name === name)) found.push(LOST);
    if (node.kind === 'match' && node.cases.some(({ pattern }) => capturesOf(pattern).includes(name))) found.push(LOST);
    return true;
  });
  return found;
};
