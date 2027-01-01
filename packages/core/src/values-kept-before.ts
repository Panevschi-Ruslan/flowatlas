/**
 * What a graph and a baseline of an earlier version say, which kept the values
 * handed to a call in the code they quote (R264), beside what is said now.
 *
 * Which of them does is what a file says of itself, by `valuesLeftOut`, and
 * never what a text looks like: of two files that both leave the values out,
 * texts are the same where they are equal, and nothing here is asked.
 */
import { readHanded, type LeftOut, type QuotedAs } from './masked-call.js';
import { marksIn, markOf, partsOfRowText, withoutMarks } from './quoted-values.js';

export interface SaysOfValues {
  /** That a value handed to a call is out of the code that is quoted. An earlier version kept it, and says nothing. */
  valuesLeftOut?: true;
}

/** What a graph, a service of one and a service of a baseline say of the code they quote. */
export const VALUES_LEFT_OUT: Required<SaysOfValues> = { valuesLeftOut: true };

interface ServicesOfGraph {
  readonly services: ReadonlyArray<SaysOfValues & { readonly name: string }>;
}

/** Of which services the graph on the one side keeps the values that the one on the other leaves out. What is of no service may be of each. */
export const keptValuesBefore = (base: ServicesOfGraph, head: ServicesOfGraph): ((service: string | undefined) => boolean) => {
  const now = new Set(head.services.filter((service) => service.valuesLeftOut === true).map(({ name }) => name));
  const all = new Set(base.services.map(({ name }) => name));
  const old = new Set(base.services.filter((service) => service.valuesLeftOut !== true && now.has(service.name)).map(({ name }) => name));
  return (service) => old.size > 0 && (service === undefined || !all.has(service) || old.has(service));
};

/** How code is quoted in a row, and how it stands in a sentence or an id. */
export const AS_CODE: readonly QuotedAs[] = ['code', 'request', 'query'];
export const AS_PROSE: readonly QuotedAs[] = ['prose', 'prose that names'];

/** One text without its values and without the spaces that say nothing. */
interface SaidBefore {
  readonly text: string;
  /** What was left out and stood whole in it. */
  readonly left: readonly LeftOut[];
  /** How many `…` in it are of no value: a credential was left out by every version. */
  readonly others: number;
  /** Whether it ends within something it began, or in what joins it to more, so that there was more. */
  readonly isCut: boolean;
}

interface SaidNow {
  readonly said: string;
  readonly text: string;
  readonly marks: readonly string[];
}

const packed = (text: string): string => text.replace(/\s+/g, ' ').replace(/ ?([^\w$]) ?/g, '$1').trim();
const hiddenIn = (text: string): number => text.split('…').length - 1;

/** A text that says it was cut, as a key does where it was cut once more. */
const SAYS_CUT = /(?:…|\.\.\.)$/;

/** Code that ends in what joins it to more. */
const GOES_ON = /[.,+\-*%&|?:=<>]$/;

/** A text of an earlier version as it is, for one with no value in it, and by each way it may have been quoted. */
const readingsOf = (before: string, ways: readonly QuotedAs[]): SaidBefore[] => {
  const readings = ways.map((as): SaidBefore => {
    const isProse = AS_PROSE.includes(as);
    const [named, code] = isProse ? ['', before] : partsOfRowText(before);
    const kept = isProse ? code : code.replace(SAYS_CUT, '');
    const { masked, left, isOpen, isValueOpen } = readHanded(kept, as);
    // Of a value that was cut only its beginning is known.
    const text = packed(`${named}${isValueOpen ? masked.replace(/…['"`/]?$/, '…') : masked}`);
    // The half counts among those that may be marked today, and is in no `left`: what it was is not known.
    return { text, left: isValueOpen ? left.slice(0, -1) : left, others: hiddenIn(text) - left.length, isCut: !isProse && (isOpen || kept !== code || GOES_ON.test(text)) };
  });
  const whole = before.replace(SAYS_CUT, '');
  return [{ text: packed(whole), left: [], others: hiddenIn(whole), isCut: whole !== before || readings.some(({ isCut }) => isCut) }, ...readings];
};

const saidNow = (now: string): SaidNow => ({ said: now, text: packed(withoutMarks(now)), marks: marksIn(now) });

const isCutNow = ({ said, text }: SaidNow): boolean => text.endsWith('…') || readHanded(partsOfRowText(withoutMarks(said))[1]).isOpen;

/** Whether the values that stand whole in both are the same, as far as the one mark over those of today says. */
const haveSameValues = ({ left, others, isCut }: SaidBefore, { marks, text }: SaidNow): boolean => {
  const shown = hiddenIn(text) - others;
  if (marks.length > 1 || shown > left.length || (isCut && text.endsWith('…'))) return true;
  const mark = markOf(left.slice(0, shown));
  return marks[0] === (mark === undefined ? undefined : ` …#${mark}`);
};

const isEqual = (before: SaidBefore, now: SaidNow): boolean => before.text === now.text;

/** The one that was cut goes on in the other, on whichever side: a short value is longer by what stands for it. */
const goesOn = (before: SaidBefore, now: SaidNow): boolean =>
  before.isCut && (now.text.startsWith(before.text) || (before.text.startsWith(now.text) && isCutNow(now)));

/**
 * Whether a text of an earlier version says what one says now: they are equal
 * without their values, or that one was cut and this one goes on. A change
 * that can be seen is one.
 */
export const saidBefore = (before: string, now: string, ways: readonly QuotedAs[] = [...AS_CODE, ...AS_PROSE]): boolean => {
  if (before === now) return true;
  const said = saidNow(now);
  return readingsOf(before, ways).some((each) => (isEqual(each, said) || goesOn(each, said)) && haveSameValues(each, said));
};

/** The same of all that was kept. */
export const keptBefore = (before: unknown, now: unknown): boolean => {
  if (before === now) return true;
  if (typeof before === 'string' && typeof now === 'string') return saidBefore(before, now);
  if (before === null || now === null || typeof before !== 'object' || typeof now !== 'object' || Array.isArray(before) !== Array.isArray(now)) return false;
  const [had, has] = [before as Record<string, unknown>, now as Record<string, unknown>];
  const keys = Object.keys(had);
  return keys.length === Object.keys(has).length && keys.every((key) => Object.hasOwn(has, key) && keptBefore(had[key], has[key]));
};

/**
 * Each text of an earlier version with the one of today that says the same,
 * one for one: those that are equal first, and then those that were cut. In
 * the order of the earlier ones, with nothing where none does.
 */
export const pairedWithToday = (before: readonly string[], now: readonly string[], ways: readonly QuotedAs[]): ReadonlyArray<string | undefined> => {
  const today = now.map(saidNow).sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const pairs = before.map((): string | undefined => undefined);
  const taken = new Set<SaidNow>();
  const firstFrom = (text: string): number => {
    let [low, high] = [0, today.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((today[middle] as SaidNow).text < text) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const read = before.map((text) => readingsOf(text, ways));
  const sameAs = (each: SaidBefore, isSame: (each: SaidBefore, said: SaidNow) => boolean): SaidNow | undefined => {
    const from = firstFrom(each.text);
    // What begins with this text is from there on, and what this one begins with is right before.
    for (let at = Math.max(0, from - 1); at < today.length; at += 1) {
      const said = today[at] as SaidNow;
      if (at >= from && !said.text.startsWith(each.text)) return undefined;
      if (!taken.has(said) && isSame(each, said) && haveSameValues(each, said)) return said;
    }
    return undefined;
  };
  for (const isSame of [isEqual, goesOn]) {
    read.forEach((readings, index) => {
      for (const each of pairs[index] === undefined ? readings : []) {
        const said = sameAs(each, isSame);
        if (said === undefined) continue;
        taken.add(said);
        pairs[index] = said.said;
        return;
      }
    });
  }
  return pairs;
};

/** A text of a row an earlier version wrote, to be shown: the values are out of it, and nothing says which they were. */
export const shownWithoutValues = (text: string, as: QuotedAs = 'code'): string => {
  const [before, code] = partsOfRowText(text);
  return `${before}${readHanded(code, as).masked}`;
};
