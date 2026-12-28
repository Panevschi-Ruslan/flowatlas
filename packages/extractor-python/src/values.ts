/**
 * Whether a value is missing for whoever brings no credential (P436): one that
 * is a credential, is part of one, or was looked up by one. Anything else is
 * there for everybody, as far as can be said.
 */
import { credentialOf, isFalse, isNone, isUser, takesCredential, type Nothing } from './credentials.js';
import type { FunctionInfo, Meaning } from './meaning.js';
import type { CallNote } from './notes.js';
import { importsOf, namesBoundIn, namesIn } from './scope.js';
import { lastOf } from './survey.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type FunctionStatement, type Statement } from './syntax/index.js';

/** How a function is run: called by another, or by the framework for a request; as a scheme told to refuse, or told not to. */
export type Way = 'called' | 'asked' | 'on' | 'off';

/** Something raised: `of` is its class, `builtIn` one of Python's own; neither where it may be any. `refuses` where it answers 401 or 403. */
export interface Thrown {
  readonly of?: Meaning;
  readonly builtIn?: string;
  readonly refuses: boolean;
  /** Said of a dependency another may be put in the place of. */
  readonly replaced?: true;
}

/** What is known of the service, for the parts of a shape that are not in the function itself. */
export interface Facts {
  /** The calls a call was noted as: more than one where a loop was gone through. */
  notesOf(call: Expression): readonly CallNote[];
  /** What a `raise` raises, and whether it is a 401 or a 403 whichever of them it is. */
  raised(what: Expression): readonly Thrown[];
  /** The function a thing runs, if nothing else may run in its place. */
  functionOf(callee: Meaning): FunctionInfo | undefined;
  schemeOf(on: Meaning): 'on' | 'off' | 'unread' | undefined;
  /** Whether a function is a method of a scheme and calls the one of the framework. */
  isOfScheme(note: CallNote, from: FunctionInfo): boolean;
  /** The path of a thing of another package. */
  pathOf(of: Meaning): string | undefined;
  /** Whether a function of another package is one known to look something up, or to tell something of what it is handed. */
  isKnown(of: Meaning): boolean;
  /** Whether a thing is data, which has nothing of its own to run. */
  isPlain(of: Meaning | undefined): boolean;
  catches(names: readonly { readonly name: string; readonly meaning: Meaning | undefined }[], thrown: Thrown): 'always' | 'sometimes' | 'never';
  mayDrop(manager: Meaning): boolean;
  isWrapped(info: FunctionInfo): boolean;
  follow(meaning: Meaning): Meaning;
  attributeOf(on: Meaning, name: string): Meaning | undefined;
}

/** One function, run one way, with these of its parameters handed a credential; `-token` where that is something else, and `=token` where it is `None` when there is none. */
export interface Run {
  readonly info: FunctionInfo;
  readonly way: Way;
  readonly handed: ReadonlySet<string>;
  /** For one that a decorator puts around a handler: the names the handler has in it. */
  readonly handler: ReadonlySet<string>;
  /** Whether what it gives back is asked, and not whether it refuses. */
  readonly asks?: Nothing;
  readonly carrying: Map<string, boolean>;
}

export const NONE: ReadonlySet<string> = new Set();

/** What is true of whoever nobody knows, or of a credential that is no good. */
const NEGATIVE = /anonym|guest|public|missing|invalid|expired|revoked|disabled|blocked|banned|deleted|absent|unknown|unauth|empty|none|(^|_)(no|not|un)_|isspace/i;
/** Calls known to give `None` where there is nothing, by the last of their names. */
const GIVES_NONE = /^(get|first|scalar|scalar_one_or_none|one_or_none|find_one|fetchone|fetchrow|fetchval|getattr|get_or_none)$/;
/** The same, of something else a test takes for false. The result of a query is there, whatever is in it. */
const GIVES_FALSE = /^(all|fetchall|exists|count|compare_digest|verify|verify_password|check_password|startswith|endswith|strip|lstrip|rstrip|lower|upper|removeprefix|bool|len|decode)$/;

/** Whether anything of these is among what runs in a body, in no function inside it. */
export const has = (body: readonly (Statement | Expression)[], test: (node: Statement | Expression) => boolean): boolean => {
  let does = false;
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class' || (node.kind === 'other' && node.what === 'LambdaExpression')) return false;
    does ||= test(node);
    return true;
  });
  return does;
};

/** Every value a name of a function is given; `part` where it is one of several in it, and `undefined` where that is no plain assignment. */
const givenIn = (fn: FunctionStatement): ReadonlyMap<string, readonly ({ readonly value: Expression; readonly part: boolean } | undefined)[]> => {
  const known = GIVEN.get(fn);
  if (known !== undefined) return known;
  const found = new Map<string, ({ readonly value: Expression; readonly part: boolean } | undefined)[]>();
  const add = (target: Expression | undefined, value: Expression | undefined, part = false): void => {
    if (target === undefined || value === undefined) return;
    for (const name of namesIn(target)) found.set(name, [...(found.get(name) ?? []), { value, part: part || target.kind !== 'name' }]);
  };
  walk(fn.body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'assignment') for (const each of node.targets) add(each, node.value);
    else if (node.kind === 'named') add(node.target, node.value);
    else if (node.kind === 'for') add(node.target, node.iterable, true);
    return true;
  });
  const times = new Map<string, number>();
  for (const name of namesBoundIn(fn.body)) times.set(name, (times.get(name) ?? 0) + 1);
  for (const [name, count] of times) while ((found.get(name)?.length ?? 0) < count) found.set(name, [...(found.get(name) ?? []), undefined]);
  GIVEN.set(fn, found);
  return found;
};
const GIVEN = new WeakMap<FunctionStatement, ReturnType<typeof givenIn>>();

const isText = (text: string): boolean => text !== '' && !NEGATIVE.test(text);

export class Values {
  constructor(
    private readonly facts: Facts,
    /** Whether what a function gives back is missing, or false, for whoever brings no credential. */
    private readonly isGiving: (info: FunctionInfo, way: Way, handed: ReadonlySet<string>, as: Nothing) => boolean,
  ) {}

  /** The parameters a call hands something that is missing without a credential. */
  handedTo(run: Run, info: FunctionInfo, { args, keywords }: CallExpression): ReadonlySet<string> {
    if (args.some(({ kind }) => kind === 'starred')) return NONE;
    const isMethod = info.owner !== undefined && !info.marks.includes('staticmethod');
    const parameters = info.fn.parameters.slice(isMethod ? 1 : 0).filter(({ kind }) => !kind.endsWith('rest'));
    const handed = parameters.flatMap((each, at) => {
      const value = keywords.find(({ name }) => name === each.name)?.value ?? (each.kind === 'keyword-only' ? undefined : args[at]);
      if (value === undefined) return [];
      return [this.isMissing(run, value) ? each.name : `-${each.name}`, ...(this.isMissing(run, value, 'none') ? [`=${each.name}`] : [])];
    });
    return new Set(handed);
  }

  /** Whether a test comes out this way for everyone who brings no credential. */
  fails(run: Run, test: Expression, holds: boolean): boolean {
    if (test.kind === 'other' && test.what === 'NotExpression' && test.children[0] !== undefined) return this.fails(run, test.children[0], !holds);
    if (test.kind === 'named') return this.fails(run, test.value, holds);
    if (test.kind !== 'binary') return !holds && this.isMissing(run, test);
    const { operator, left, right } = test;
    if (operator === 'and' || operator === 'or') {
      const both = [left, right].map((each) => this.fails(run, each, holds));
      return (operator === 'and') === holds ? both.every(Boolean) : both.some(Boolean);
    }
    const isNot = operator === 'is not' || operator === '!=' || operator === 'not in';
    if (!isNot && operator !== 'is' && operator !== '==' && operator !== 'in') return false;
    if (operator === 'in' || operator === 'not in') {
      if (credentialOf(run.info, right, left, (each) => this.#textOf(run, each)) === true) return holds === isNot;
      // `"id" in payload`, `key in KEYS`.
      return holds === isNot && ((this.isMissing(run, left) && right.kind !== 'string' && this.#isSomething(run, right)) || this.carries(run, right));
    }
    const other = isNone(left) ? right : isNone(right) ? left : undefined;
    if (other !== undefined) return holds !== isNot && this.isMissing(run, other, 'none');
    const [a, b] = [this.isMissing(run, left), this.isMissing(run, right)];
    return holds === isNot && a !== b && this.#isSomething(run, a ? right : left);
  }

  /** Whether a value is false, or `None` where that is asked, for whoever brings no credential. */
  isMissing(run: Run, value: Expression, as: Nothing = 'false'): boolean {
    const isEmpty = as === 'none' ? isNone : isFalse;
    const again = (each: Expression | undefined): boolean => isEmpty(each) || (each !== undefined && this.isMissing(run, each, as));
    switch (value.kind) {
      case 'name':
        return this.#isCarried(run, value.id, as);
      case 'binary':
        if (value.operator === 'or') return (isFalse(value.left) || this.isMissing(run, value.left)) && again(value.right);
        return as === 'none' ? value.operator === 'and' && again(value.left) : this.fails(run, value, false);
      case 'other':
        if (value.what === 'ConditionalExpression') return again(value.children[0]) && again(value.children[2]);
        return as === 'false' && value.what === 'NotExpression' && this.fails(run, value, false);
      case 'await':
        return value.value.kind === 'call' ? this.#isCallMissing(run, value.value, true, as) : this.isMissing(run, value.value, as);
      case 'call':
        return this.#isCallMissing(run, value, false, as);
      case 'named':
        return this.isMissing(run, value.value, as);
      case 'attribute':
        // The user of the framework is there in any case, and says whether anybody knows him.
        return !NEGATIVE.test(value.name) && !isUser(run.info, value) && this.carries(run, value);
      case 'subscript':
        return this.carries(run, value);
      default:
        return false;
    }
  }

  /** The function of the service a call runs; none where it makes an object, which is there whatever its `__init__` does. */
  #readOf(note: CallNote | undefined): FunctionInfo | undefined {
    return note === undefined || this.facts.follow(note.callee).kind === 'class' ? undefined : this.facts.functionOf(note.callee);
  }

  /** Whether a call gives nothing back: one that is known to where it finds nothing, or a function of the service that was read. */
  #isCallMissing(run: Run, call: CallExpression, awaited: boolean, as: Nothing): boolean {
    const [made] = this.facts.notesOf(call);
    const info = this.#readOf(made);
    if (info !== undefined) return info.fn.async === awaited && this.isGiving(info, 'called', this.handedTo(run, info, call), as);
    if (made !== undefined && (this.facts.isOfScheme(made, run.info) || this.facts.schemeOf(made.callee) !== undefined)) return awaited;
    const { callee, args } = call;
    const name = lastOf(callee);
    if (!GIVES_NONE.test(name) && !(as === 'false' && GIVES_FALSE.test(name) && (name !== 'all' || callee.kind === 'attribute'))) return false;
    // `token.get("sub", "nobody")`, `getattr(user, "id", 1)`; a third of `session.get(User, id)` is no value.
    const other = args[name === 'getattr' ? 2 : 1];
    const isLookup = other?.kind !== 'string' && made !== undefined && this.facts.isKnown(made.callee);
    if ((name === 'get' || name === 'getattr') && !isLookup && other !== undefined && !(as === 'none' ? isNone : isFalse)(other)) return false;
    if (name === 'compare_digest' && !args.every((each) => this.carries(run, each) || this.#isSomething(run, each))) return false;
    return this.carries(run, call);
  }

  /**
   * Whether a value comes from a credential: is one, is part of one, or was
   * looked up by one. `loosely` for what something is looked up by, which may
   * be made of one in any way: a hash is there whatever it is of.
   */
  carries(run: Run, value: Expression, loosely = false): boolean {
    switch (value.kind) {
      case 'name':
        return this.#isCarried(run, value.id, loosely ? 'loosely' : 'part');
      case 'attribute':
        return isUser(run.info, value) || this.carries(run, value.object, loosely);
      case 'subscript': {
        const [index] = value.indexes;
        const own = index === undefined ? undefined : credentialOf(run.info, value.object, index, (each) => this.#textOf(run, each));
        return own ?? this.carries(run, value.object, loosely);
      }
      case 'call':
        return this.#isFound(run, value, loosely);
      case 'binary':
        if (value.operator === 'or') return [value.left, value.right].every((each) => isFalse(each) || this.carries(run, each, loosely));
        return this.carries(run, value.left, loosely) || this.carries(run, value.right, loosely);
      case 'other': {
        if (value.what === 'LambdaExpression') return false;
        const [yes, , no] = value.children;
        if (value.what === 'ConditionalExpression') return [yes, no].every((each) => isFalse(each) || (each !== undefined && this.carries(run, each, loosely)));
        return value.children.some((each) => this.carries(run, each, loosely));
      }
      default:
        return childrenOf(value).some((each) => !isStatement(each) && this.carries(run, each, loosely));
    }
  }

  /** Whether what a call gives back was looked up by a credential. */
  #isFound(run: Run, call: CallExpression, loosely: boolean): boolean {
    const { callee, args, keywords } = call;
    const [first] = args;
    if (callee.kind === 'attribute' && callee.name === 'get' && first !== undefined) {
      const own = credentialOf(run.info, callee.object, first, (each) => this.#textOf(run, each));
      if (own !== undefined) return own && (args[1] === undefined || isFalse(args[1]));
    }
    const [note] = this.facts.notesOf(call);
    if (note !== undefined && (this.facts.isOfScheme(note, run.info) || this.facts.schemeOf(note.callee) !== undefined)) return true;
    const info = this.#readOf(note);
    // One of the service is read: it may give somebody back whoever asks, or look for a credential by itself.
    if (info !== undefined && this.isGiving(info, 'called', this.handedTo(run, info, call), 'false')) return true;
    const isOnOne = callee.kind === 'attribute' && this.carries(run, callee.object, loosely);
    const isHanded = [...args, ...keywords.map(({ value }) => value)].some((each) => this.carries(run, each, true));
    if (!isOnOne && !isHanded) return false;
    if (note === undefined) return true;
    if (info !== undefined) return loosely;
    const found = this.facts.follow(note.callee);
    return isOnOne || (loosely && this.facts.pathOf(note.callee) !== undefined) || found.kind === 'class' || this.facts.isKnown(note.callee) || this.facts.isPlain(note.on);
  }

  #isCarried(run: Run, name: string, how: Nothing | 'part' | 'loosely'): boolean {
    const { info, carrying } = run;
    const key = `${how} ${name}`;
    const known = carrying.get(key);
    if (known !== undefined) return known;
    // `token = token.strip()` is what it was.
    carrying.set(key, true);
    const parameter = info.fn.parameters.find((each) => each.name === name);
    const given = givenIn(info.fn).get(name) ?? [];
    const all = given.map((each) => {
      if (each === undefined) return false;
      if (how === 'none' ? isNone(each.value) : isFalse(each.value)) return undefined;
      return (how === 'none' || how === 'false') && !each.part ? this.isMissing(run, each.value, how) : this.carries(run, each.value, how === 'loosely');
    });
    const isOne = (parameter === undefined ? all.includes(true) : this.#isParameter(run, parameter, how === 'none' ? 'none' : 'false')) && !all.includes(false);
    carrying.set(key, isOne);
    return isOne;
  }

  #isParameter({ info, way, handed }: Run, parameter: FunctionStatement['parameters'][number], as: Nothing): boolean {
    if (handed.has(`${as === 'none' ? '=' : ''}${parameter.name}`)) return true;
    if (handed.has(parameter.name)) return false;
    if (handed.has(`-${parameter.name}`)) return false;
    const depends = way === 'called' ? [] : info.depends.filter((each) => info.dependsOf(parameter.name).includes(each));
    const [only] = depends;
    if (only === undefined) return takesCredential(parameter, as);
    if (only.on === undefined || depends.length > 1) return false;
    if (this.facts.schemeOf(only.on) !== undefined) return true;
    const of = this.facts.functionOf(only.on);
    return of !== undefined && this.isGiving(of, 'asked', NONE, as);
  }

  /** Whether what a credential is compared with is plainly there: a text, a list of texts, or a setting that must be one. */
  #isSomething(run: Run, value: Expression): boolean {
    if (value.kind === 'string') return isText(value.value);
    if (value.kind === 'list' || value.kind === 'tuple' || value.kind === 'set') return value.items.length > 0 && value.items.every((each) => this.#isSomething(run, each));
    // `token.encode()` against `KEY.encode()`.
    if (value.kind === 'call') return value.callee.kind === 'attribute' && value.callee.name === 'encode' && this.#isSomething(run, value.callee.object);
    const found = this.meaningOf(run, value);
    if (found.kind === 'text') return isText(found.text);
    if (found.kind === 'sequence') return found.items.length > 0 && found.items.every((each) => each.kind === 'text' && isText(each.text));
    if (value.kind !== 'attribute') return false;
    const on = this.meaningOf(run, value.object);
    const of = on.kind === 'instance' ? this.facts.follow(on.of) : on;
    // `API_KEY: str`, which a class of settings refuses to be made without.
    return of.kind === 'class' && of.info.statement.body.some((each) => each.kind === 'assignment' && each.value === undefined && each.annotation?.kind === 'name' && each.annotation.id === 'str' && each.targets.some((target) => lastOf(target) === value.name));
  }

  /** What a name of the module, or of a function around this one, stands for. */
  meaningOf(run: Run, expression: Expression): Meaning {
    const { info } = run;
    if (expression.kind === 'attribute') {
      const on = this.facts.follow(this.meaningOf(run, expression.object));
      return this.facts.follow(this.facts.attributeOf(on, expression.name) ?? { kind: 'unread' });
    }
    if (expression.kind !== 'name' || info.fn.parameters.some(({ name }) => name === expression.id)) return { kind: 'unread' };
    let path: string | undefined;
    walk(info.fn.body, (node) => {
      if (node.kind === 'import' || node.kind === 'from-import') path ??= importsOf(node).find(([name]) => name === expression.id)?.[1];
    });
    return this.facts.follow(path === undefined ? info.around(expression.id) : { kind: 'import', path, file: info.file });
  }

  /** The text of a name for a header: as written, or as the constant says. */
  #textOf(run: Run, expression: Expression): string {
    if (expression.kind === 'string') return expression.value;
    const by = expression.kind === 'name' ? run.info.fn.parameters.find(({ name }) => name === expression.id)?.default : undefined;
    if (by !== undefined && by.kind !== 'name') return this.#textOf(run, by);
    const found = this.meaningOf(run, expression);
    return found.kind === 'text' ? found.text : lastOf(expression);
  }
}
