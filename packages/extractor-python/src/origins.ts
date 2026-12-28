/**
 * The expression a value of a function was written as (P439), through the
 * names it was given on the way: those of the function, and of the caller,
 * where one is known.
 */
import { definitionsAt } from './definitions.js';
import { namesIn } from './scope.js';
import type { Located, Place, Values } from './settings.js';
import type { Expression } from './syntax/index.js';

/** A name a value was given on the way, and the function that did. */
export interface Step {
  readonly place: Place;
  readonly name: string;
}

/** A value, and every name it was given on the way, under each of which it may have been changed since. */
export interface Origin extends Located {
  readonly steps: readonly Step[];
}

const MAX_STEPS = 6;

export class Origins {
  readonly #known = new WeakMap<Place, Map<Expression, Origin>>();

  constructor(private readonly values: Values) {}

  /** What a name was given, where one line did, and no function written inside may have given it something else. */
  of({ value, place }: Located, left = MAX_STEPS): Origin {
    if (left < MAX_STEPS) return this.#read({ value, place }, left);
    const known = this.#known.get(place) ?? new Map<Expression, Origin>();
    this.#known.set(place, known);
    const had = known.get(value) ?? this.#read({ value, place }, left);
    known.set(value, had);
    return had;
  }

  #read({ value, place }: Located, left: number): Origin {
    const at = { value, place, steps: [] };
    if (left === 0) return at;
    const further = (next: Located, ...names: readonly string[]): Origin => {
      const found = this.of(next, left - 1);
      return names.length === 0 ? found : { ...found, steps: [...names.map((name) => ({ place, name })), ...found.steps] };
    };
    if (value.kind === 'await') return further({ value: value.value, place });
    if (value.kind === 'named') return further({ value: value.value, place }, ...namesIn(value.target));
    if (value.kind !== 'name' || place.info === undefined || place.shadowed?.has(value.id) === true || this.values.isRebound(value.id, place.info)) return at;
    const { fn } = place.info;
    const reaching = definitionsAt(fn.body, value.id, value);
    const [only] = reaching;
    if (only === undefined || reaching.length > 1) return at;
    if (only.how === 'value') return further({ value: only.value, place }, value.id);
    if (only.how !== 'before' || place.given === undefined) return at;
    const own = place.info.owner !== undefined && !place.info.marks.includes('staticmethod') ? fn.parameters.slice(1) : fn.parameters;
    const index = own.findIndex((each) => each.name === value.id);
    const handed = place.given.named.get(value.id) ?? (index === -1 || own[index]?.kind.startsWith('positional') !== true ? undefined : place.given.placed[index]);
    return handed === undefined ? at : further(handed, value.id);
  }
}
