/**
 * Which `subscribe` of a consumer of Kafka holds (P440). Each takes the place
 * of what was before, in all of the clients: "topic subscriptions are not
 * incremental" (aiokafka, kafka-python), "this replaces a previous
 * subscription" (confluent-kafka). Those of Redis add to each other. An
 * `unsubscribe` takes back all of them, or those it names.
 */
import { isBefore, isWithin } from './definitions.js';
import { callIn } from './broker-reading.js';
import { childrenOf, isStatement, type CallExpression, type Expression, type Position, type Statement } from './syntax/index.js';

/** A place, and the body of the function or the module it is in. */
export interface PlacedIn {
  readonly at: Position;
  readonly body: readonly Statement[];
}

/** One time a consumer is told what to take: as it is made, or by a `subscribe`. */
export interface Subscribing extends PlacedIn {
  readonly at: CallExpression;
  readonly isMaker: boolean;
}

/** One statement of those that run one after the other, with every `try` it is in: only a reader in there knows that it ran. */
interface Step {
  readonly statement: Statement;
  readonly tries: readonly (readonly Statement[])[];
}

/** The statements of a body in the order they run, those of a `with` and of a `try` among them. */
const stepsOf = (body: readonly Statement[], tries: Step['tries'] = []): readonly Step[] =>
  body.flatMap((statement) => {
    const own: Step = { statement, tries };
    if (statement.kind === 'with') return [own, ...stepsOf(statement.body, tries)];
    return statement.kind === 'try' ? [own, ...stepsOf(statement.body, [...tries, statement.body])] : [own];
  });

/** The calls that are all of a statement, so that each is made whenever that runs. */
const callsOf = (statement: Statement): readonly CallExpression[] => {
  const values = statement.kind === 'expression' || statement.kind === 'assignment' ? [statement.value] : statement.kind === 'with' ? statement.items.map(({ value }) => value) : [];
  return values.flatMap((value) => (value === undefined ? [] : (callIn(value) ?? [])));
};

interface Line {
  readonly steps: readonly Step[];
  /** Which step each call is. */
  readonly at: ReadonlyMap<CallExpression, number>;
}

const lines = new WeakMap<readonly Statement[], Line>();

/** Worked out once for a body, since everything that reads a consumer in it asks. */
const lineOf = (body: readonly Statement[]): Line => {
  const known = lines.get(body);
  if (known !== undefined) return known;
  const steps = stepsOf(body);
  const line: Line = { steps, at: new Map(steps.flatMap(({ statement }, i) => callsOf(statement).map((call) => [call, i] as const))) };
  lines.set(body, line);
  return line;
};

/** Which step a call is for a reader, or for one somewhere else; nothing where it may not have run. */
const stepOf = (body: readonly Statement[], call: CallExpression, reader: Position | undefined): number | undefined => {
  const { steps, at } = lineOf(body);
  const step = at.get(call);
  const tries = step === undefined ? undefined : steps[step]?.tries;
  return tries?.every((each) => reader !== undefined && isWithin(each, reader)) === true ? step : undefined;
};

const hasCall = (value: Expression): boolean => value.kind === 'call' || childrenOf(value).some((each) => !isStatement(each) && hasCall(each));

/** Whether nothing runs from one step to another but these: no line in between calls anything. */
const isQuiet = (body: readonly Statement[], steps: ReadonlySet<number>): boolean => {
  const [from, to] = [Math.min(...steps), Math.max(...steps)];
  return lineOf(body)
    .steps.slice(from, to + 1)
    .every(({ statement }, i) => steps.has(from + i) || (statement.kind === 'assignment' && (statement.value === undefined || !hasCall(statement.value))));
};

/** The one that holds where the consumer is read, or wherever nothing says that; nothing where it may be one of several. */
export const lasting = (all: readonly Subscribing[], reader: PlacedIn | undefined): CallExpression | undefined => {
  const subscribes = all.filter(({ isMaker }) => !isMaker);
  const isHere = reader !== undefined && subscribes.some(({ body }) => body === reader.body);
  const own = isHere ? reader.body : subscribes[0]?.body;
  // Another function may run in between.
  if (own === undefined || subscribes.some(({ body }) => body !== own)) return undefined;
  if (isHere) {
    // What is further down is not there yet, and what is in a branch counts where a later line does not take its place.
    let last: CallExpression | undefined;
    for (const { at } of subscribes) {
      if (!isBefore(at, reader.at)) {
        if (stepOf(own, at, reader.at) === undefined) return undefined;
      } else if (last === undefined || isBefore(last, at)) last = at;
    }
    return last === undefined || stepOf(own, last, reader.at) === undefined ? undefined : last;
  }
  // Read somewhere else, at a time that is not known: only where nothing runs between the first and the last.
  const steps = new Map(all.map((each) => [each.body === own ? stepOf(own, each.at, undefined) : undefined, each]));
  const known = new Set([...steps.keys()].filter((step) => step !== undefined));
  if (known.size < steps.size || !isQuiet(own, known)) return undefined;
  const last = steps.get(Math.max(...known));
  return last === undefined || last.isMaker ? undefined : last.at;
};

/** Whether a consumer is told again after a line that took something back, and before it is read. */
export const isAfter = (subscribe: Subscribing, drop: PlacedIn, reader: PlacedIn | undefined): boolean => {
  const isHere = reader?.body === drop.body;
  if (subscribe.body !== drop.body || !isBefore(drop.at, subscribe.at) || (isHere && !isBefore(subscribe.at, reader.at))) return false;
  return stepOf(drop.body, subscribe.at, isHere ? reader.at : undefined) !== undefined;
};

/**
 * Whether what a consumer was told to take may have been taken back by the time
 * it is read: by a line between the two, or, for a reader elsewhere, one that
 * nothing comes before. One further down, as at the end of a loop, says that
 * it was taken until then.
 */
export const mayBeDropped = (subscribe: Subscribing, drop: PlacedIn & { readonly at: CallExpression }, reader: PlacedIn | undefined): boolean => {
  if (reader?.body === drop.body) return isBefore(drop.at, reader.at) && (subscribe.body !== drop.body || isBefore(subscribe.at, drop.at));
  if (subscribe.body !== drop.body || !isBefore(subscribe.at, drop.at)) return false;
  const [from, to] = [subscribe, drop].map(({ at }) => stepOf(drop.body, at, undefined));
  return from !== undefined && to !== undefined && isQuiet(drop.body, new Set([from, to]));
};
