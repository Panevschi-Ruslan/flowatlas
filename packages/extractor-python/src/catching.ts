/**
 * What may stop an exception on its way out of a function (P436): read off the
 * statements around it.
 */
import type { Meaning } from './meaning.js';
import { walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';

export type Often = 'always' | 'sometimes' | 'never';

/** One class an `except` names; with no meaning where it is one of Python's own. */
export interface Caught {
  readonly name: string;
  readonly meaning: Meaning | undefined;
}

export interface Handler {
  /** Absent where it takes everything: a bare `except`. */
  readonly types: readonly Caught[] | undefined;
  /** Whether it raises what it caught again. */
  readonly again: Often;
}

/** A `try`, or a `with`, around a line. */
export interface Catching {
  readonly handlers: Handler[];
  /** A `return` in its `finally`, which drops the exception. */
  readonly drops: Often;
}

type Way = 'again' | 'other' | 'out' | 'on';

/** Every way out of the body of a handler: the same exception, another one, an answer, or on to what is below. */
const waysOut = (body: readonly Statement[], name: string | undefined): ReadonlySet<Way> => {
  const ways = new Set<Way>();
  const branches = (all: readonly (readonly Statement[])[], mayPass: boolean): boolean => {
    let goesOn = mayPass;
    for (const each of all) {
      for (const way of waysOut(each, name)) {
        if (way === 'on') goesOn = true;
        else ways.add(way);
      }
    }
    return goesOn;
  };
  for (const statement of body) {
    let goesOn = true;
    switch (statement.kind) {
      case 'return':
        ways.add('out');
        goesOn = false;
        break;
      case 'other': {
        if (statement.what === 'RaiseStatement') {
          const [raised] = statement.children;
          ways.add(raised === undefined || (raised.kind === 'name' && raised.id === name) ? 'again' : 'other');
          goesOn = false;
        } else if (statement.what === 'BreakStatement' || statement.what === 'ContinueStatement') {
          ways.add('out');
          goesOn = false;
        }
        break;
      }
      case 'if':
        goesOn = branches([...statement.branches.map((each) => each.body), statement.orElse], false);
        break;
      case 'with':
        goesOn = branches([statement.body], false);
        break;
      case 'for':
      case 'while':
        goesOn = branches([statement.body, statement.orElse], true);
        break;
      case 'match':
        goesOn = branches(statement.cases.map((each) => each.body), true);
        break;
      case 'try': {
        const own = [...statement.body, ...statement.orElse];
        goesOn = branches([own], false);
        for (const handler of statement.handlers) {
          for (const way of waysOut(handler.body, handler.name)) {
            if (way === 'on') goesOn = true;
            // What a handler inside raises again is what it caught, and not this.
            else ways.add(way === 'again' ? 'other' : way);
          }
        }
        goesOn &&= branches([statement.finalBody], false);
        break;
      }
      default:
    }
    if (!goesOn) return ways;
  }
  return ways.add('on');
};

/** Whether a handler raises what it caught again. */
export const raisesAgain = (body: readonly Statement[], name: string | undefined): Often => {
  const ways = waysOut(body, name);
  if (!ways.has('again')) return 'never';
  return ways.size === 1 ? 'always' : 'sometimes';
};

/** How a run of some lines may end but by a `raise`: behind the last of them, or by leaving the function or the loop around them. */
type End = 'on' | 'return' | 'break';

interface Asks {
  /** Whether what is behind a `with` may run though its body did not. */
  readonly swallows: (statement: Extract<Statement, { kind: 'with' }>) => boolean;
  /** Whether a call never comes back. */
  readonly raises: (call: CallExpression) => boolean;
}

const endsOf = (body: readonly Statement[], asks: Asks): ReadonlySet<End> => {
  const ends = new Set<End>();
  const all = (inner: readonly Statement[]): ReadonlySet<End> => endsOf(inner, asks);
  /** Adds how these end, and says whether they may go on behind. */
  const add = (inner: readonly Statement[]): boolean => {
    const own = all(inner);
    for (const each of own) if (each !== 'on') ends.add(each);
    return own.has('on');
  };
  for (const statement of body) {
    let goesOn = true;
    switch (statement.kind) {
      case 'return':
        ends.add('return');
        goesOn = false;
        break;
      case 'other':
        if (statement.what === 'BreakStatement' || statement.what === 'ContinueStatement') ends.add('break');
        goesOn = !['RaiseStatement', 'BreakStatement', 'ContinueStatement'].includes(statement.what);
        break;
      case 'if':
        goesOn = [...statement.branches.map((each) => add(each.body)), add(statement.orElse)].includes(true);
        break;
      case 'with':
        goesOn = add(statement.body) || asks.swallows(statement);
        break;
      case 'expression':
        goesOn = statement.value.kind !== 'call' || !asks.raises(statement.value);
        break;
      case 'for':
      case 'while': {
        const inner = all(statement.body);
        if (inner.has('return')) ends.add('return');
        const isEndless = statement.kind === 'while' && ((statement.test.kind === 'constant' && statement.test.text === 'True') || (statement.test.kind === 'number' && statement.test.text === '1'));
        goesOn = [!isEndless && add(statement.orElse), hasBreak(statement.body)].includes(true);
        break;
      }
      case 'match': {
        const ways = statement.cases.map((each) => add(each.body));
        const last = statement.cases.at(-1);
        const isWhole = last !== undefined && last.guard === undefined && takesAll(last.pattern);
        goesOn = !isWhole || ways.includes(true);
        break;
      }
      case 'try': {
        const own = add(statement.body) && (statement.orElse.length === 0 || add(statement.orElse));
        const handled = statement.handlers.map((each) => add(each.body)).includes(true);
        goesOn = (statement.finalBody.length === 0 || add(statement.finalBody)) && (own || handled);
        break;
      }
      default:
    }
    if (!goesOn) return ends;
  }
  return ends.add('on');
};

/** `case _:` and `case other:`. */
const takesAll = (pattern: Expression): boolean => pattern.kind === 'other' && pattern.what === 'CapturePattern';

const hasBreak = (body: readonly Statement[]): boolean => {
  let has = false;
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    has ||= node.kind === 'other' && node.what === 'BreakStatement';
    return node.kind !== 'for' && node.kind !== 'while';
  });
  return has;
};

/** Whether these may run to their end: a function that does gives `None`. With `isReturnToo` a `return` counts as well, and only a `raise` does not. */
export const mayEnd = (body: readonly Statement[], { isReturnToo = false, swallows = () => false, raises = () => false }: { readonly isReturnToo?: boolean } & Partial<Asks> = {}): boolean => {
  const ends = endsOf(body, { swallows, raises });
  return ends.has('on') || (isReturnToo && ends.size > 0);
};

/** Whether a `finally` ends the function, which drops what was raised. */
export const dropsIn = (body: readonly Statement[]): Often => {
  if (body.at(-1)?.kind === 'return') return 'always';
  let returns = false;
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    returns ||= node.kind === 'return';
    return true;
  });
  return returns ? 'sometimes' : 'never';
};
