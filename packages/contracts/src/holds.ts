/**
 * Questions that are answered by asking others, which may lead back to
 * themselves: whether two types fit is a question of the types in them (R259).
 *
 * Each is taken to hold until it is read and does not, and then whatever asked
 * it is read again. A question only ever goes from yes to no, and never by
 * what comes later, so the answers are the same in whatever order they are
 * read. None is read inside another, so they may lead to each other as far as
 * they like. One that does not hold even where all it asks would is settled as
 * it is met, and nothing it leads to is asked.
 */

/**
 * Answers one question, asking `holds` of each it depends on. More of them
 * answered no may never make it a yes, and the same answers make the same
 * questions. `leave` says that a part of it was not looked at, so that a yes is
 * no proof.
 */
export type Asked = (holds: (key: string, asked: Asked) => boolean, leave: () => void) => boolean;

/** How one reading went: what it asks first, and how it goes on by the answer, to what it comes to. */
interface Reading {
  key?: string;
  asked?: Asked;
  yes?: Reading;
  no?: Reading;
  end?: { readonly isHeld: boolean; readonly isLeft: boolean };
}

/**
 * What was read of questions, for others that ask the same ones: only how a
 * reading goes, and no answer. Whoever takes one from here asks, counts and
 * gives up just as if it had read it, in a fraction of the time.
 */
export type Readings = Map<string, Reading>;

interface Question {
  readonly asked: Asked;
  readonly reading: Reading;
  isHeld: boolean;
  /** Whether what it was read with last left something out. */
  isLeft: boolean;
  /** Nothing it depends on can change any more. */
  isSettled: boolean;
  isWaiting: boolean;
  isMet: boolean;
  readonly askedBy: Set<Question>;
}

type Answer = (key: string, asked: Asked) => boolean;

/** A reading with these answers: gone over again where one went so before, and read where none did. */
const readWith = (asked: Asked, first: Reading, answer: Answer): { readonly isHeld: boolean; readonly isLeft: boolean } => {
  let at: Reading | undefined = first;
  while (at?.key !== undefined) at = answer(at.key, at.asked as Asked) ? at.yes : at.no;
  if (at?.end !== undefined) return at.end;
  let isLeft = false;
  let here = first;
  const isHeld = asked(
    (key, other) => {
      here.key = key;
      here.asked ??= other;
      const isYes = answer(key, other);
      here = isYes ? (here.yes ??= {}) : (here.no ??= {});
      return isYes;
    },
    () => (isLeft = true),
  );
  return (here.end = { isHeld, isLeft });
};

export class Holds {
  readonly #questions = new Map<string, Question>();
  #told = 0;
  readonly #most: number;
  readonly #longest: number;
  readonly #readings: Readings;
  /** Whether there were more than are asked: one that was not is taken to hold, and nobody knows. */
  isCut = false;
  /** Whether one that is taken to hold left something out. */
  isLeft = false;

  constructor(most: number, longest: number, readings: Readings = new Map()) {
    this.#most = most;
    this.#longest = longest;
    this.#readings = readings;
  }

  /**
   * The answer to a question, once everything it leads to is settled. One that
   * `isTold` is another way to say what it asks, and is counted with its like.
   */
  of(key: string, asked: Asked, isTold = false): boolean {
    const first = this.#questionOf(key, asked, isTold);
    if (first === undefined) return true;
    if (!first.isSettled) this.#settle(first);
    return first.isHeld;
  }

  #questionOf(key: string, asked: Asked, isTold = false): Question | undefined {
    const known = this.#questions.get(key);
    if (known !== undefined) return known;
    if ((isTold ? this.#told : this.#questions.size - this.#told) >= this.#most || key.length > this.#longest) {
      this.isCut = true;
      return undefined;
    }
    if (isTold) this.#told += 1;
    const reading = this.#readings.get(key) ?? {};
    this.#readings.set(key, reading);
    const { isHeld } = readWith(asked, reading, () => true);
    const question: Question = { asked, reading, isHeld, isLeft: false, isSettled: !isHeld, isWaiting: false, isMet: false, askedBy: new Set() };
    this.#questions.set(key, question);
    return question;
  }

  #settle(first: Question): void {
    const met: Question[] = [];
    const waiting: Question[] = [];
    const wait = (question: Question): void => {
      if (question.isWaiting || !question.isHeld) return;
      question.isWaiting = true;
      waiting.push(question);
    };
    const meet = (question: Question): void => {
      if (question.isMet) return;
      question.isMet = true;
      met.push(question);
      wait(question);
    };
    meet(first);
    for (let at = 0; at < waiting.length; at += 1) {
      const question = waiting[at] as Question;
      question.isWaiting = false;
      const { isHeld, isLeft } = readWith(question.asked, question.reading, (key, asked) => {
        const other = this.#questionOf(key, asked);
        if (other === undefined) return true;
        if (!other.isSettled) {
          other.askedBy.add(question);
          meet(other);
        }
        return other.isHeld;
      });
      Object.assign(question, { isHeld, isLeft });
      if (!isHeld) question.askedBy.forEach(wait);
    }
    for (const question of met) {
      question.isSettled = true;
      question.askedBy.clear();
      if (question.isHeld && question.isLeft) this.isLeft = true;
    }
  }
}
