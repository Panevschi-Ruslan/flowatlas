/**
 * What is true of all a type leads to, worked out once for each group of types
 * that lead to one another (R235).
 *
 * A walk from every type would grow with the square of a large package. Types
 * in a circle lead to the same ones, so a circle is one step, and whatever it
 * leads to is done before it.
 */

/**
 * `fold` gets the ids of one circle, which is mostly one id, and what it made
 * of each circle they lead to.
 */
export const foldReach = <T>(nextOf: (id: string) => readonly string[], fold: (circle: readonly string[], ledTo: ReadonlySet<T>) => T): ((id: string) => T) => {
  const done = new Map<string, T>();
  /** When each open id was met, and the earliest open one it leads back to. */
  const met = new Map<string, number>();
  const back = new Map<string, number>();
  const open: string[] = [];

  const close = (id: string): void => {
    const circle = open.splice(open.lastIndexOf(id));
    const ledTo = new Set<T>();
    for (const each of circle) for (const next of nextOf(each)) if (done.has(next)) ledTo.add(done.get(next) as T);
    const made = fold(circle, ledTo);
    for (const each of circle) done.set(each, made);
  };
  const lower = (id: string, to: number): void => {
    back.set(id, Math.min(back.get(id) as number, to));
  };

  return (from) => {
    const path: Array<{ id: string; next: Iterator<string> }> = [];
    const enter = (id: string): void => {
      met.set(id, met.size);
      back.set(id, met.get(id) as number);
      open.push(id);
      path.push({ id, next: nextOf(id)[Symbol.iterator]() });
    };
    if (!done.has(from)) enter(from);
    for (let at = path.at(-1); at !== undefined; at = path.at(-1)) {
      const { value: next, done: isLast } = at.next.next();
      if (isLast !== true) {
        if (!met.has(next)) enter(next);
        else if (!done.has(next)) lower(at.id, met.get(next) as number);
        continue;
      }
      path.pop();
      const low = back.get(at.id) as number;
      if (low === met.get(at.id)) close(at.id);
      else lower((path.at(-1) as { id: string }).id, low);
    }
    return done.get(from) as T;
  };
};
