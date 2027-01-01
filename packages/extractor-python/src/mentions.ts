/**
 * Where a service names its classes, and as what (R250, R252). Whether an
 * object of a class can exist is asked of these: one may be made in sight, and
 * as well loaded, handed over as a class, kept in a container or only said to
 * be there. A class that nothing names but those built on it is made by nobody.
 */
import { lastOf } from './survey.js';
import { childrenOf, isStatement, type Expression, type Statement } from './syntax/index.js';

/**
 * `made` where it is called, `held` where the class itself is a value, which
 * somebody else may call with anything; `run` where a method is called on it,
 * `asked` where only something of it is, or whether a thing is one of it, and
 * `said` in an annotation.
 */
export type How = 'made' | 'held' | 'run' | 'asked' | 'said';

type Note = (expression: Extract<Expression, { kind: 'name' | 'attribute' }>, how: How) => void;

const ASKS: ReadonlySet<string> = new Set(['isinstance', 'issubclass']);
/** Make one with what they work out themselves, or only say what a thing is. */
const SAYS: ReadonlySet<string> = new Set(['Depends', 'Security', 'cast', 'TypeVar', 'NewType']);

const inExpression = (expression: Expression, how: How, note: Note): void => {
  switch (expression.kind) {
    case 'name':
      note(expression, how);
      return;
    case 'attribute':
      note(expression, how);
      inExpression(expression.object, how === 'made' ? 'run' : 'asked', note);
      return;
    case 'subscript':
      // `Repository[Order]`, called or not, is the class.
      inExpression(expression.object, how, note);
      for (const each of expression.indexes) inExpression(each, 'said', note);
      return;
    case 'string': {
      if (how !== 'said' || expression.bytes || !/^[\w\s.,|[\]"']+$/.test(expression.value)) return;
      // `"Order | None"`: the names are all that is asked for, and there are too many such texts to parse each.
      const { line, column } = expression;
      for (const [path] of expression.value.matchAll(/[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g)) {
        const [front = '', ...rest] = path.split('.');
        inExpression(rest.reduce<Expression>((object, name) => ({ kind: 'attribute', object, name, line, column }), { kind: 'name', id: front, line, column }), how, note);
      }
      return;
    }
    case 'call': {
      const last = lastOf(expression.callee);
      if (last === 'super') return;
      inExpression(expression.callee, 'made', note);
      const handed = SAYS.has(last) ? 'said' : 'held';
      expression.args.forEach((each, i) => inExpression(each, ASKS.has(last) && i > 0 ? 'asked' : handed, note));
      for (const { value } of expression.keywords) inExpression(value, handed, note);
      return;
    }
    default: {
      const inner = how === 'said' || how === 'asked' ? how : 'held';
      for (const each of childrenOf(expression)) if (!isStatement(each)) inExpression(each, inner, note);
    }
  }
};

/** Every name in a body that may be one of a class, but for those in the functions and classes in it. */
export const mentionsIn = (body: readonly Statement[], note: Note): void => {
  for (const each of body) {
    if (each.kind === 'function' || each.kind === 'class') continue;
    if (each.kind === 'assignment') {
      if (each.annotation !== undefined) inExpression(each.annotation, 'said', note);
      if (each.value !== undefined) inExpression(each.value, 'held', note);
      for (const target of each.targets) if (target.kind !== 'name') inExpression(target, 'asked', note);
      continue;
    }
    if (each.kind === 'try') {
      for (const { type } of each.handlers) if (type !== undefined) inExpression(type, 'asked', note);
      for (const inner of [each.body, ...each.handlers.map((handler) => handler.body), each.orElse, each.finalBody]) mentionsIn(inner, note);
      continue;
    }
    for (const child of childrenOf(each)) {
      if (isStatement(child)) mentionsIn([child], note);
      else inExpression(child, 'held', note);
    }
  }
};

/** The same in what stands around the body of a function: its parameters, what it gives back, and its decorators. */
export const mentionsAround = ({ parameters, returns, decorators }: Extract<Statement, { kind: 'function' }>, note: Note): void => {
  for (const { annotation, default: value } of parameters) {
    if (annotation !== undefined) inExpression(annotation, 'said', note);
    if (value !== undefined) inExpression(value, 'held', note);
  }
  if (returns !== undefined) inExpression(returns, 'said', note);
  for (const each of decorators) inExpression(each, 'held', note);
};

/** Decorators that leave a class to who names it. */
const CALM = /^(?:dataclass|define|frozen|mutable|attrs|attributes|s|final|total_ordering|runtime_checkable|unique|deprecated|mapped|mapped_as_dataclass|as_declarative|override)$/;

/** Whether what a class is decorated with, or built on, may keep it and make one: `@register`. */
export const isKept = ({ decorators }: Extract<Statement, { kind: 'class' }>): boolean => decorators.some((each) => !CALM.test(lastOf(each.kind === 'call' ? each.callee : each)));
