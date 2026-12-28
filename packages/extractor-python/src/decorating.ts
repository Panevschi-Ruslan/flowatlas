/**
 * What a decorator, or a value, puts into the body of a class (P438): one of
 * Pydantic's hooks, however many functions of the service it is made through, or
 * nothing with a say in a field.
 *
 * Nothing is ignored for its name alone. A thing of a package that has nothing
 * to do with models has no say only where all it was handed, and all it is asked
 * of, is known to hold no hook. A name that was given a value twice, or in any
 * way but a plain assignment, is not known. Whatever is not known is not read,
 * and whoever asks says so.
 */
import { literalOf, pathOf, type Annotations } from './annotations.js';
import { isYield } from './conditions.js';
import type { ClassInfo, Reads } from './meaning.js';
import { isApartFromModels } from './packages.js';
import { namesBoundIn } from './scope.js';
import { childrenOf, walk, type CallExpression, type Expression, type FunctionStatement, type Statement } from './syntax/index.js';

/** Notes an expression that is a hook when it stands above a method; false where it is none. */
export type NoteHook = (decorator: Expression, reads: Reads) => boolean;

/** Where an expression is written. */
export interface Inside {
  readonly reads: Reads;
  /** What the names of the class or the functions around it are; absent in a module. */
  readonly locals?: Locals;
}

interface Locals {
  readonly isClass: boolean;
  /** Parameters that were handed nothing with a hook in it: a decorator gives the method back as it is. */
  readonly handed: ReadonlySet<string>;
  /** Names by what they are given, where that is a value written out. */
  readonly bound: ReadonlyMap<string, readonly Expression[]>;
  readonly functions: ReadonlyMap<string, FunctionStatement>;
  readonly all: ReadonlySet<string>;
}

/** What is asked of each thing a function gives back. */
type Ask = (value: Expression, inside: Inside, steps: number) => boolean;

const listed = (text: string): ReadonlySet<string> => new Set(text.split(' '));

/** What gives an object of its own, whatever it is handed. */
const MAKERS = listed('pydantic:PrivateAttr pydantic:Field pydantic:ConfigDict pydantic:TypeAdapter sqlmodel:Field sqlmodel:Relationship builtins:property');
/** What has no say by itself, beside the packages. */
const HARMLESS = listed('pydantic:BaseModel pydantic:validate_call pydantic:validate_arguments pydantic_settings:BaseSettings sqlmodel:SQLModel');
/** The same of Python's own that need no import: a name nobody gave anything is none of these. */
const BUILT_IN = listed(
  'property classmethod staticmethod object type super dict list set frozenset tuple str bytes bytearray int float bool complex len range min max sum abs round sorted reversed enumerate zip iter next any all print repr open isinstance hash id ' +
    '__name__ __file__ Exception BaseException ArithmeticError AssertionError AttributeError BlockingIOError BrokenPipeError ConnectionAbortedError ConnectionError ConnectionRefusedError ConnectionResetError ' +
    'EOFError FileExistsError FileNotFoundError IOError ImportError IndexError InterruptedError KeyError LookupError MemoryError ModuleNotFoundError NotImplementedError OSError OverflowError PermissionError ' +
    'RecursionError ReferenceError RuntimeError StopAsyncIteration StopIteration SystemError TimeoutError TypeError UnicodeDecodeError UnicodeEncodeError UnicodeError ValueError ZeroDivisionError',
);
/** The methods a class that is handed on may have: nobody but Python asks for these, and none gives a function back. */
const QUIET_METHODS = listed('__init__ __str__ __repr__');
/** What runs what it is handed, or finds a thing by its text. */
const RUNS = listed('functools:partial functools:partialmethod functools:reduce');
const FINDS = listed('gc importlib inspect operator pickle sys');
/** What is given more later: what one by a name has in it is not known. */
const HOLDS = listed('builtins collections contextvars ctypes queue shelve types weakref');
/** `@total.setter`, of a property of the class, and `@total.expression`, of one of SQLAlchemy. */
const OF_PROPERTY = listed('setter getter deleter expression comparator update_expression');

const MAX_STEPS = 8;

export class Decorating {
  constructor(private readonly annotations: Annotations) {}

  /** The body of a class; what else its names are, its reads know. */
  bodyOf({ statement: { body }, reads }: ClassInfo): Inside {
    return { reads, locals: { isClass: true, handed: new Set(), ...writtenIn(body), all: new Set() } };
  }

  /** Whether it is known what a function becomes under a decorator; a hook on the way is noted. */
  decorates(decorator: Expression, inside: Inside, note: NoteHook, steps = MAX_STEPS): boolean {
    if (steps === 0) return false;
    if (!isLocal(decorator, inside) && note(boundIn(decorator, inside.locals), inside.reads)) return true;
    if (decorator.kind === 'attribute' && OF_PROPERTY.has(decorator.name) && decorator.object.kind === 'name' && inside.locals?.isClass === true) return inside.locals.functions.has(decorator.object.id);
    const call = decorator.kind === 'call' ? decorator : undefined;
    const ask: Ask = (each, at, left) => (call === undefined ? this.gives(each, at, note, left) : this.decorates(each, at, note, left));
    const made = this.#returns(call?.callee ?? decorator, call, inside, steps, ask);
    if (made !== undefined) return made;
    if (this.#isApart(decorator, inside, steps)) return true;
    if (call !== undefined || isLocal(decorator, inside)) return false;
    const info = this.annotations.classOf(decorator, inside.reads);
    if (info !== undefined) return this.#isPlain(info, steps);
    // `strip = field_validator("tags", mode="before")`, and `@strip`.
    const given = this.annotations.valueOf(decorator, inside.reads);
    return given !== undefined && this.decorates(given.value, { reads: given.reads }, note, steps - 1);
  }

  /** Whether it is known what a value is in the body of a class; a hook on the way is noted. */
  gives(value: Expression, inside: Inside, note: NoteHook, steps = MAX_STEPS): boolean {
    if (steps === 0) return false;
    if (value.kind === 'call') return this.#called(value, inside, note, steps);
    if (value.kind === 'binary') return childrenOf(value).every((each) => this.gives(each as Expression, inside, note, steps - 1));
    // Nobody looks for a hook in a list, or behind a function.
    if (value.kind === 'list' || value.kind === 'tuple' || value.kind === 'set' || value.kind === 'dict' || isLambda(value)) return true;
    const found = this.#functionOf(value, inside);
    if (found !== undefined) return found.fn.decorators.every((each) => this.decorates(each, found.inside, note, steps - 1));
    if (this.#isFree(value, inside, steps)) return true;
    if (isLocal(value, inside)) return false;
    const given = this.annotations.valueOf(value, inside.reads);
    return given === undefined ? this.annotations.classOf(value, inside.reads) !== undefined : this.gives(given.value, { reads: given.reads }, note, steps - 1);
  }

  /** Whether nothing in a value is a hook, or gives one. */
  isFree(value: Expression, inside: Inside): boolean {
    return this.#isFree(value, inside, MAX_STEPS);
  }

  #called(call: CallExpression, inside: Inside, note: NoteHook, steps: number): boolean {
    const { callee } = call;
    const ask: Ask = (each, at, left) => this.gives(each, at, note, left);
    if (callee.kind === 'call') {
      // What it is put on is a function, or holds no hook that is not noted.
      const isKnown = (each: Expression): boolean => (each.kind === 'call' || isLambda(each) || this.#functionOf(each, inside) !== undefined ? ask(each, inside, steps - 1) : this.#isFree(each, inside, steps - 1));
      return this.decorates(callee, inside, note, steps - 1) && valuesOf(call).every(isKnown);
    }
    if (!isLocal(callee, inside)) {
      // `root_validator(check)` is handed the function at once, `validator("name")(check)` after what it is of.
      if (note(boundIn({ ...call, args: [] }, inside.locals), inside.reads)) return true;
      const name = this.annotations.named(callee, inside.reads)?.name ?? '';
      if (MAKERS.has(name)) return true;
      if (name === 'builtins:classmethod' || name === 'builtins:staticmethod') return call.args.every((each) => ask(each, inside, steps - 1));
      // An object of the service is no hook, though what it does where it is handed on is not known.
      const info = this.annotations.classOf(callee, inside.reads);
      if (info !== undefined) return this.#isPlain(info, steps) && this.#areFree(call, inside, steps);
    }
    return this.#returns(callee, call, inside, steps, ask) ?? this.#isFree(call, inside, steps);
  }

  #isFree(value: Expression, inside: Inside, steps: number): boolean {
    if (steps === 0 || value.kind === 'await' || value.kind === 'named') return false;
    if (value.kind !== 'name' && value.kind !== 'attribute' && value.kind !== 'call') return childrenOf(value).every((each) => this.#isFree(each as Expression, inside, steps - 1));
    if (value.kind === 'name' && (inside.locals?.handed.has(value.id) === true || inside.locals?.bound.has(value.id) === true)) return true;
    // A function that is handed to another may be called by it, so what it gives is asked either way.
    const [callee, call] = value.kind === 'call' ? [value.callee, value] : [value, undefined];
    const made = this.#returns(callee, call, inside, steps, (each, at, left) => this.#isFree(each, at, left));
    if (made !== undefined) return made;
    if (this.#isApart(value, inside, steps)) return true;
    if (call !== undefined || isLocal(value, inside)) return false;
    const info = this.annotations.classOf(value, inside.reads);
    if (info !== undefined) return this.#isBare(info, steps);
    if (value.kind === 'attribute') return this.#isPlainField(value.object, value.name, inside);
    const given = this.annotations.valueOf(value, inside.reads);
    return given !== undefined && !this.#isHolder(given.value, given.reads) && this.#isFree(given.value, { reads: given.reads }, steps - 1);
  }

  #areFree(call: CallExpression, inside: Inside, steps: number): boolean {
    return valuesOf(call).every((each) => this.#isFree(each, inside, steps - 1));
  }

  /** Whether a thing is of a package that has nothing to do with models, and was handed no hook: `tracer.start_as_current_span("go")`. */
  #isApart(value: Expression, inside: Inside, steps: number): boolean {
    if (steps === 0 || isLocal(value, inside)) return false;
    if (value.kind === 'call') return this.#isApart(value.callee, inside, steps - 1) && this.#areFree(value, inside, steps);
    if (value.kind !== 'name' && value.kind !== 'attribute') return value.kind === 'string';
    // What `hooks.strip` is called says nothing of what `hooks` was handed where it was made.
    const made = this.annotations.valueOf(rootOf(value), inside.reads);
    const name = made === undefined || made.value.kind === 'name' || made.value.kind === 'attribute' ? this.annotations.named(value, inside.reads)?.name : undefined;
    if (name !== undefined) {
      const [from = '', own = ''] = name.split(':');
      const [top = ''] = (from === 'module' ? own : from).split('.');
      return from === 'builtins' ? BUILT_IN.has(own) : HARMLESS.has(name) || (!RUNS.has(name) && !FINDS.has(top) && isApartFromModels(top));
    }
    if (value.kind === 'attribute') return this.#isApart(value.object, inside, steps - 1);
    return made?.value.kind === 'call' && !this.#isHolder(made.value, made.reads) && this.#isApart(made.value, { reads: made.reads }, steps - 1);
  }

  #isHolder(value: Expression, reads: Reads): boolean {
    if (value.kind !== 'call') return value.kind === 'list' || value.kind === 'dict' || value.kind === 'set';
    return HOLDS.has(this.annotations.named(value.callee, reads)?.name.split(/[.:]/)[0] ?? '');
  }

  /** Whether calling a class of the service gives an object of it, and nothing else. */
  #isPlain({ statement: { decorators, bases, keywords, body }, reads }: ClassInfo, steps: number): boolean {
    if (steps === 0 || keywords.length > 0 || namesBoundIn(body).includes('__new__')) return false;
    return [...decorators, ...bases.map((each) => (each.kind === 'subscript' ? each.object : each))].every((each) => {
      const info = this.annotations.classOf(each, reads);
      return info === undefined ? this.#isApart(each, { reads }, steps) : this.#isPlain(info, steps - 1);
    });
  }

  /** Whether a class of the service that is handed on has nothing in it that is a hook or gives one: an exception, as a rule. */
  #isBare(info: ClassInfo, steps: number): boolean {
    const { statement, reads } = info;
    const isQuiet = (each: Statement): boolean => {
      if (each.kind === 'function') return QUIET_METHODS.has(each.name);
      if (each.kind === 'assignment') return each.value === undefined || this.#isFree(each.value, { reads }, steps - 1);
      return each.kind === 'expression' || (each.kind === 'other' && each.what === 'PassStatement');
    };
    return this.#isPlain(info, steps) && statement.body.every(isQuiet) && statement.bases.every((each) => {
      const base = this.annotations.classOf(each, reads);
      return base === undefined || this.#isBare(base, steps - 1);
    });
  }

  /** `settings.tries`, of `settings = Settings()`, where the class says it is a number, a text or a switch. */
  #isPlainField(on: Expression, name: string, inside: Inside): boolean {
    const made = this.annotations.valueOf(on, inside.reads);
    const info = made?.value.kind === 'call' ? this.annotations.classOf(made.value.callee, made.reads) : undefined;
    const field = info?.statement.body.find((each) => each.kind === 'assignment' && each.targets[0]?.kind === 'name' && each.targets[0].id === name);
    return info !== undefined && field?.kind === 'assignment' && field.annotation !== undefined && this.annotations.read(field.annotation, info.reads).is === 'scalar';
  }

  /** What is asked, of all a function of the service gives back where it is called or put above a method; `undefined` where it is no such function. */
  #returns(callee: Expression, call: CallExpression | undefined, inside: Inside, steps: number, ask: Ask): boolean | undefined {
    const found = this.#functionOf(callee, inside);
    if (found === undefined) return undefined;
    const { fn } = found;
    if (fn.async || !fn.decorators.every((each) => this.#isApart(each, found.inside, steps - 1))) return false;
    const returned: Expression[] = [];
    let isGenerator = false;
    walk(fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class' || (node.kind === 'other' && node.what === 'LambdaExpression')) return false;
      isGenerator ||= node.kind === 'other' && isYield(node);
      if (node.kind === 'return' && node.value !== undefined) returned.push(node.value);
      return true;
    });
    const isHanded =
      (call === undefined || valuesOf(call).every((each) => this.#functionOf(each, inside) !== undefined || this.#isFree(each, inside, steps - 1))) &&
      fn.parameters.every((each) => each.default === undefined || this.#isFree(each.default, found.inside, steps - 1));
    const at = enteredBy(fn, found.inside, isHanded, call === undefined ? [] : handedTo(fn, call, inside.locals));
    return !isGenerator && returned.every((each) => ask(each, at, steps - 1));
  }

  #functionOf(value: Expression, inside: Inside): { readonly fn: FunctionStatement; readonly inside: Inside } | undefined {
    const own = value.kind === 'name' ? inside.locals?.functions.get(value.id) : undefined;
    // A method does not see the names of its class.
    if (own !== undefined) return { fn: own, inside: inside.locals?.isClass === true ? { reads: inside.reads } : inside };
    if ((value.kind !== 'name' && value.kind !== 'attribute') || isLocal(value, inside)) return undefined;
    const found = this.annotations.modules.follow(inside.reads.of(value));
    return found.kind === 'function' ? { fn: found.info.fn, inside: { reads: found.info.reads } } : undefined;
  }
}

/** The inside of a function that is called, or put above a method. */
const enteredBy = (fn: FunctionStatement, { reads, locals }: Inside, isHanded: boolean, bound: Bound): Inside => {
  const own = writtenIn(fn.body);
  const given = new Set(namesBoundIn(fn.body));
  const names = fn.parameters.map(({ name }) => name);
  const all = new Set([...names, ...given]);
  const kept = <T>(outer: Iterable<readonly [string, T]> = []): (readonly [string, T])[] => [...outer].filter(([name]) => !all.has(name));
  return {
    reads,
    locals: {
      isClass: false,
      handed: new Set([...[...(locals?.handed ?? [])].filter((name) => !all.has(name)), ...names.filter((name) => isHanded && !given.has(name))]),
      bound: new Map([...kept(locals?.bound), ...bound.filter(([name]) => !given.has(name)), ...own.bound]),
      functions: new Map([...kept(locals?.functions), ...own.functions]),
      all: new Set([...(locals?.all ?? []), ...all]),
    },
  };
};

type Bound = readonly (readonly [string, readonly Expression[]])[];

/** The functions a body has, and the names it gives a value written out, where nothing else gives them another. */
const writtenIn = (body: readonly Statement[]): Pick<Locals, 'bound' | 'functions'> => {
  const names = namesBoundIn(body);
  const isAll = (name: string, times: number): boolean => names.filter((each) => each === name).length === times;
  const functions = body.filter((each) => each.kind === 'function');
  const bound = body.flatMap((each): Bound => {
    const [target] = each.kind === 'assignment' ? each.targets : [];
    return each.kind === 'assignment' && target?.kind === 'name' && each.value !== undefined && isAll(target.id, 1) && isWritten(each.value) ? [[target.id, [each.value]]] : [];
  });
  // A property and its setter have one name.
  const isOnly = ({ name }: FunctionStatement): boolean => isAll(name, functions.filter((each) => each.name === name).length) && (isAll(name, 1) || functions.some((each) => each.name === name && each.decorators.length > 0));
  return { bound: new Map(bound), functions: new Map(functions.filter(isOnly).map((each) => [each.name, each])) };
};

const valuesOf = ({ args, keywords }: CallExpression): readonly Expression[] => [...args, ...keywords.map(({ value }) => value)];

const isLambda = (value: Expression): boolean => value.kind === 'other' && value.what === 'LambdaExpression';

/** `hooks`, of `hooks.get("strip").of`. */
const rootOf = (value: Expression): Expression => (value.kind === 'attribute' ? rootOf(value.object) : value.kind === 'call' ? rootOf(value.callee) : value);

const isLocal = (value: Expression, { locals }: Inside): boolean => {
  const root = rootOf(value);
  return root.kind === 'name' && locals?.all.has(root.id) === true;
};

const isWritten = (value: Expression): boolean => literalOf(value) !== undefined;

/** The parameters that were handed a value written out, by themselves or by what they are without one. */
const handedTo = (fn: FunctionStatement, call: CallExpression, from: Locals | undefined): Bound => {
  const { args, keywords } = boundIn(call, from) as CallExpression;
  if (args.some((each) => each.kind === 'starred') || keywords.some((each) => each.name === undefined)) return [];
  const placed = fn.parameters.filter(({ kind, name }) => (kind === 'positional' || kind === 'positional-only') && name !== 'self' && name !== 'cls');
  return fn.parameters.flatMap((parameter): Bound => {
    if (parameter.kind === 'rest') {
      const rest = args.slice(placed.length);
      return rest.every(isWritten) ? [[parameter.name, rest]] : [];
    }
    const at = placed.indexOf(parameter);
    const value = (at === -1 ? undefined : args[at]) ?? keywords.find(({ name }) => name === parameter.name)?.value ?? parameter.default;
    if (value === undefined) return [];
    if (isWritten(value)) return [[parameter.name, [value]]];
    // `trimmed(["a", "b"])`, for `field_validator(*names)`.
    return (value.kind === 'list' || value.kind === 'tuple') && value.items.every(isWritten) ? [[parameter.name, value.items]] : [];
  });
};

/** A call with what its function was handed in the place of its parameters. */
const boundIn = (value: Expression, locals: Locals | undefined): Expression => {
  const isBound = (each: Expression): boolean => locals?.bound.has((each.kind === 'starred' ? pathOf(each.value) : pathOf(each)) ?? '') === true;
  // The one that is written stays itself, by which whoever notes it knows it.
  if (value.kind !== 'call' || locals === undefined || !valuesOf(value).some(isBound)) return value;
  const one = (each: Expression): Expression => {
    const values = each.kind === 'name' ? locals.bound.get(each.id) : undefined;
    return values?.length === 1 && values[0] !== undefined ? values[0] : each;
  };
  return {
    ...value,
    args: value.args.flatMap((each) => (each.kind === 'starred' && each.value.kind === 'name' ? (locals.bound.get(each.value.id) ?? [each]) : [one(each)])),
    keywords: value.keywords.map((each) => ({ ...each, value: one(each.value) })),
  };
};
