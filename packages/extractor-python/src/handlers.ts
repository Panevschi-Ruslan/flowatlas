/** The function a library is handed to call with what comes (P440). */
import type { FunctionInfo } from './meaning.js';
import { namesBoundIn } from './scope.js';
import type { Located, Place, Values } from './settings.js';
import type { Expression, FunctionStatement } from './syntax/index.js';

/** The function something is, `partial(f, …)` included; one written in place stands for the function around it. */
export const handlerOf = ({ value, place }: Located, values: Values): FunctionInfo | undefined => {
  if (value.kind === 'other' && value.what === 'LambdaExpression') return place.info;
  const found = values.of(value, place);
  if (found.is === 'function') return found.info;
  const [first] = found.is === 'made' && found.path === 'functools.partial' ? found.call.args : [];
  if (found.is !== 'made' || first === undefined) return nestedIn(value, place, values);
  const inner = values.of(first, found.place);
  return inner.is === 'function' ? inner.info : nestedIn(first, found.place, values);
};

const times = new WeakMap<FunctionStatement, ReadonlyMap<string, number>>();

/** How often a function gives each of its names something, counted once for all that ask. */
const timesIn = (fn: FunctionStatement): ReadonlyMap<string, number> => {
  const known = times.get(fn);
  if (known !== undefined) return known;
  const found = new Map<string, number>();
  for (const name of [...fn.parameters.map((each) => each.name), ...namesBoundIn(fn.body)]) found.set(name, (found.get(name) ?? 0) + 1);
  times.set(fn, found);
  return found;
};

/**
 * `def callback(…): …` in the function that hands it over, or in one around
 * that. Only where the name is given nothing else there, and no decorator may
 * put another function in its place.
 */
const nestedIn = (value: Expression, { info, shadowed }: Place, values: Values): FunctionInfo | undefined => {
  if (value.kind !== 'name' || shadowed?.has(value.id) === true) return undefined;
  for (let around = info; around !== undefined; around = around.outer) {
    const given = timesIn(around.fn).get(value.id);
    if (given === undefined) continue;
    const own = values.nestedIn(around).filter((each) => each.fn.name === value.id);
    const [only] = own;
    return given === 1 && only?.decorated === false ? only : undefined;
  }
  return undefined;
};
