/**
 * What the methods of a class do to an attribute of their own object (P439):
 * what they set it to, and whether the maker of the object always does.
 */
import type { FunctionInfo } from './meaning.js';
import { walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';

const isSuper = (call: Expression): boolean => call.kind === 'call' && call.callee.kind === 'name' && call.callee.id === 'super';

/** Every `super().__init__(…)` in the maker of a class. */
export const supersIn = ({ fn }: FunctionInfo): readonly CallExpression[] => {
  const found: CallExpression[] = [];
  walk(fn.body, (node) => {
    if (node.kind === 'call' && node.callee.kind === 'attribute' && node.callee.name === '__init__' && isSuper(node.callee.object)) found.push(node);
  });
  return found;
};

/** Whether a maker runs that of a class by its name: `Remote.__init__(self, url)`. */
export const isMadeByName = ({ fn }: FunctionInfo): boolean => {
  let is = false;
  walk(fn.body, (node) => {
    is ||= node.kind === 'call' && node.callee.kind === 'attribute' && node.callee.name === '__init__' && !isSuper(node.callee.object);
  });
  return is;
};

/** The parts of what is given something: `a.b, c = …` gives two. */
const targetsOf = (target: Expression): readonly Expression[] => {
  if (target.kind === 'tuple' || target.kind === 'list') return target.items.flatMap(targetsOf);
  return [target.kind === 'starred' ? target.value : target];
};

const givenIn = (node: Statement | Expression): readonly Expression[] => {
  if (node.kind === 'assignment') return node.value === undefined ? [] : node.targets;
  if (node.kind === 'augmented' || node.kind === 'for') return [node.target];
  if (node.kind === 'with') return node.items.flatMap(({ target }) => (target === undefined ? [] : [target]));
  return [];
};

const isOwn = (node: Expression, self: string | undefined): node is Extract<Expression, { kind: 'attribute' }> => node.kind === 'attribute' && node.object.kind === 'name' && node.object.id === self;

/** What a method gives each attribute of its own object; `undefined` for a value that no expression of the method says. */
export const setsIn = ({ fn, marks }: FunctionInfo): ReadonlyMap<string, readonly (Expression | undefined)[]> => {
  const sets = new Map<string, (Expression | undefined)[]>();
  const self = fn.parameters[0]?.name;
  if (self === undefined || marks.includes('staticmethod')) return sets;
  const add = (target: Expression, value: Expression | undefined): void => {
    if (isOwn(target, self)) sets.set(target.name, [...(sets.get(target.name) ?? []), value]);
    if (target.kind !== 'tuple' && target.kind !== 'list') return;
    const items = value?.kind === 'tuple' || value?.kind === 'list' ? value.items : [];
    const isPaired = items.length === target.items.length && ![...items, ...target.items].some(({ kind }) => kind === 'starred');
    for (const [i, each] of target.items.entries()) add(each.kind === 'starred' ? each.value : each, isPaired ? items[i] : undefined);
  };
  walk(fn.body, (node) => {
    // What a function inside gives it counts as set from outside.
    if (node.kind === 'function' || node.kind === 'class') return false;
    for (const each of givenIn(node)) add(each, node.kind === 'assignment' ? node.value : undefined);
    return true;
  });
  return sets;
};

/** The lines of a maker on which an attribute may be read: by its name, by a method of the object, or by what is handed the object. */
export const asksIn = ({ fn }: FunctionInfo, name: string): readonly number[] => {
  const self = fn.parameters[0]?.name;
  const lines: number[] = [];
  const known = new Set<Expression>();
  walk(fn.body, (node) => {
    for (const each of givenIn(node)) for (const target of targetsOf(each)) if (isOwn(target, self)) known.add(target).add(target.object);
    if (node.kind === 'call' && isSuper(node)) for (const each of node.args) known.add(each);
    if (node.kind === 'call' && isOwn(node.callee, self)) lines.push(node.line);
    if (node.kind === 'attribute' && isOwn(node, self)) {
      known.add(node.object);
      if (node.name === name && !known.has(node)) lines.push(node.line);
    }
    if (node.kind === 'name' && node.id === self && !known.has(node)) lines.push(node.line);
  });
  return lines;
};

/** Whether a body may come to its end (`end`), or go back (`back`), with nothing done that counts. */
const waysPast = (body: readonly Statement[], isDone: (statement: Statement) => boolean): { readonly end: boolean; readonly back: boolean } => {
  let isBack = false;
  /** Whether what follows is reached without it. */
  const passes = (all: readonly Statement[]): boolean => {
    for (const each of all) if (!goesOn(each)) return false;
    return true;
  };
  const goesOn = (each: Statement): boolean => {
    switch (each.kind) {
      case 'expression':
      case 'assignment':
        return !isDone(each);
      case 'return':
        isBack = true;
        return false;
      case 'if':
        return [...each.branches.map((branch) => branch.body), each.orElse].map(passes).includes(true);
      case 'try': {
        const ends = [[...each.body, ...each.orElse], ...each.handlers.map((handler) => handler.body)].map(passes).includes(true);
        return passes(each.finalBody) && ends;
      }
      // It may go through nothing, stop halfway, or swallow what went wrong.
      case 'for':
      case 'while':
        passes([...each.body, ...each.orElse]);
        return true;
      case 'with':
        passes(each.body);
        return true;
      case 'match':
        for (const one of each.cases) passes(one.body);
        return true;
      default:
        return !(each.kind === 'other' && each.what === 'RaiseStatement');
    }
  };
  const end = passes(body);
  return { end, back: isBack };
};

/** How a maker sets an attribute: whether it may leave it as it was, and which calls of `super().__init__(…)` it sets it after, whatever happens. */
export const makingOf = (info: FunctionInfo, name: string, supers: ReadonlyMap<Expression, { readonly maySkip: boolean; readonly isAsked: boolean }>): { readonly maySkip: boolean; readonly over: ReadonlySet<Expression> } => {
  const { body, parameters } = info.fn;
  const self = parameters[0]?.name;
  const isSet = (each: Statement): boolean => each.kind === 'assignment' && each.value !== undefined && each.targets.flatMap(targetsOf).some((target) => isOwn(target, self) && target.name === name);
  const isDone = (each: Statement): boolean => isSet(each) || (each.kind === 'expression' && supers.get(each.value)?.maySkip === false);
  const asks = asksIn(info, name);
  const { end: isPassed, back } = waysPast(body, isDone);
  const done = body.find((each) => !waysPast([each], isDone).end);
  const isEarly = done !== undefined && (asks.some((line) => line <= done.endLine && !isLater(line, done, isSet)) || [...supers].some(([call, { isAsked }]) => isAsked && call.line < done.line));
  // The last statement that sets it on every way through, where nothing went back before it.
  const last = body.findLastIndex((each) => {
    const past = waysPast([each], isSet);
    return !past.end && !past.back && each.kind !== 'other';
  });
  const end = body[last];
  const isReached = end !== undefined && !goesBack(body.slice(0, last));
  const over = [...supers].flatMap(([call, { isAsked }]) => (isReached && call.line < end.line && !isAsked && !asks.some((line) => line > call.line && line < end.line) ? [call] : []));
  return { maySkip: isPassed || back || isEarly, over: new Set(over) };
};

/** `self.url = self.clean(url)`: what is set on the line itself says all there is of it. */
const isLater = (line: number, done: Statement, isSet: (each: Statement) => boolean): boolean => isSet(done) && line >= done.line;

const goesBack = (body: readonly Statement[]): boolean => {
  let isBack = false;
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'return') isBack = true;
    return true;
  });
  return isBack;
};

/** Whether a method of these is called on anything but the object itself: `super().connect()`, `Remote.connect(self)`. */
export const isCalledAbove = (methods: readonly FunctionInfo[], name: string): boolean =>
  methods.some(({ fn }) => {
    let isCalled = false;
    walk(fn.body, (node) => {
      if (node.kind === 'attribute' && node.name === name && !isOwn(node, fn.parameters[0]?.name)) isCalled = true;
    });
    return isCalled;
  });

