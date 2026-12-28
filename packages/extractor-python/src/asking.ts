/**
 * How much work one question about a value may take (P439). A program can be
 * written so that what a name is depends on itself in more ways than anybody
 * can go through, and a plain tree of nodes already is. So each question has a
 * number of steps, and so has the whole service, by its size. One that runs
 * out has no answer at all: never the part that was worked out by then.
 *
 * What is worked out on the way is kept. What rests on something that is still
 * being worked out, further up, is kept for the question alone, since it may be
 * more once that is known.
 */

/** Steps one question may take. */
export const STEPS = 20_000;
/** Steps all the questions about a service may take, for each expression in it, and whatever its size. */
const STEPS_EACH = 5;
const STEPS_LEAST = 200_000;

/** Thrown where a question has no steps left. */
class Spent extends Error {}
const SPENT = new Spent();

interface Kept<T> {
  value: T;
  /** The place in line of what this rests on that was not known yet; none where it rests on nothing of the kind. */
  rests: number | undefined;
}

export type Keep<K, T> = Map<K, Kept<T>>;

/** Rests on how deep it was asked: nothing in line will ever say more. */
const NEVER = -1;

export class Asking {
  /** Steps taken by every question so far, and by the one that took most. */
  taken = 0;
  most = 0;
  /** Questions that ran out. */
  ranOut = 0;
  /** While what every answer rests on is still being found: nothing that rests on it is kept. */
  isDraft = false;
  /** Steps there are for all of them. */
  limit = STEPS_LEAST;
  #left = 0;
  #isAsking = false;
  /** How many answers are being worked out, each inside the one before. */
  #line = 0;
  /** The least of what was rested on since the last of them began. */
  #least = Number.POSITIVE_INFINITY;
  #brief: (() => void)[] = [];

  /** Makes room for a service with so many more expressions. */
  grow(expressions: number): void {
    this.limit += expressions * STEPS_EACH;
  }

  /** No question is answered any more. */
  get isOver(): boolean {
    return this.taken >= this.limit;
  }

  /** Asks one question; a question asked by another is part of it. `keep` notes that it has no answer, so that nobody asks it again. */
  ask<T>(read: () => T, otherwise: T, keep?: () => void): T {
    if (this.#isAsking) return read();
    const steps = Math.min(STEPS, this.limit - this.taken);
    if (steps <= 0) return otherwise;
    this.#isAsking = true;
    this.#left = steps;
    let isSpent = false;
    try {
      return read();
    } catch (error) {
      if (!(error instanceof Spent)) throw error;
      this.ranOut += 1;
      isSpent = true;
      return otherwise;
    } finally {
      const used = steps - Math.max(0, this.#left);
      this.taken += used;
      this.most = Math.max(this.most, used);
      for (const forget of this.#brief) forget();
      this.#brief = [];
      this.#line = 0;
      this.#least = Number.POSITIVE_INFINITY;
      this.#isAsking = false;
      if (isSpent) keep?.();
    }
  }

  spend(steps = 1): void {
    this.#left -= steps;
    if (this.#left < 0 && this.#isAsking) throw SPENT;
  }

  /** The place in line of what is being worked out. */
  get here(): number {
    return this.#line - 1;
  }

  /** Notes that an answer was left out for being asked by itself, at a place in line, or for its depth. */
  rest(on = NEVER): void {
    this.#least = Math.min(this.#least, on);
  }

  /** Works something out once. `again` is what it is for itself. */
  kept<K, T>(known: Keep<K, T>, key: K, read: () => T, again: T): T {
    const had = known.get(key);
    if (had !== undefined) {
      if (had.rests !== undefined) this.rest(had.rests);
      return had.value;
    }
    const at = this.#line;
    const own: Kept<T> = { value: again, rests: at };
    known.set(key, own);
    this.#brief.push(() => {
      if (own.rests !== undefined) known.delete(key);
    });
    this.#line += 1;
    const before = this.#least;
    this.#least = Number.POSITIVE_INFINITY;
    own.value = read();
    this.#line -= 1;
    // The question itself has the only answer it will ever get.
    own.rests = this.#least >= at || (at === 0 && !this.isDraft) ? undefined : this.#least;
    this.#least = Math.min(before, own.rests ?? Number.POSITIVE_INFINITY);
    return own.value;
  }
}

/** All the questions about a service: their steps, those of the longest, the most there may be, and how many ran out. */
export type Work = Pick<Asking, 'taken' | 'most' | 'limit' | 'ranOut'>;
