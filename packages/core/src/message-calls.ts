import { createHash } from 'node:crypto';
import { Node } from 'ts-morph';
import { isLeftOut, maskedCall, valuesInCall } from './masked-call.js';
import type { GraphEdge } from './model/edges.js';
import type { GraphNode } from './model/nodes.js';

/**
 * Calls that publish or subscribe and that no reader drew an end for (R254).
 *
 * A service one of them is in may carry a message where no read end does, so
 * the linker is told of each: which end it may be, on which transport where its
 * library says, and where. A reader notes every such call as it stands; what a
 * description reads, or read before, is taken out again.
 */

/** Which end of a channel a call may be. */
export type MessageEnd = 'publish' | 'subscribe' | 'either';

export interface MessageCallAt {
  readonly file: string;
  readonly line: number;
  /** As written, shortened and with no value in it: `maskedCall`. */
  readonly call: string;
  /** Of the values left out, one of 256 marks: `open('stock')` and `open('prices')` read alike without. Absent where none was. */
  readonly valuesMark?: string;
}

/** Calls alike in a service, as its stats keep them: how many, and where the first of them are. */
export interface MessageCallsUnread {
  readonly end: MessageEnd;
  readonly package?: string;
  /** The transport of the ends it would have drawn, by the name of its description; `ANY_TRANSPORT` where the library is known to have several, and absent where nothing says what it is on. */
  readonly transport?: string;
  readonly calls: number;
  readonly at: readonly MessageCallAt[];
  /** Those past the ones named, each by `messageCallKey`: what a comparison tells them apart by. Absent where there are none, or too many. */
  readonly others?: readonly string[];
}

const digest = (text: string, length: number): string => createHash('sha1').update(text).digest('hex').slice(0, length);

/** A text by what it says, as `nameMark` has it: two marks of one password that differ would say twice as much. `"x"` and `'x'` are one, and `x` is another. */
const markOfValue = (value: string): string => {
  const [, , said] = /^("""|'''|["'`])([^]*)\1$/.exec(value) ?? [];
  return said === undefined ? nameMark(value) : `'${nameMark(said.replaceAll(/\\(["'`\\])/g, '$1'))}`;
};

/**
 * One for the whole call, made of the mark of each value and never of the
 * values: beside others that are known, a mark over all of them would narrow a
 * password down again with each call it is handed to. So it says of a value no
 * more than its own mark does, whatever stands beside it and however often.
 */
export const markOfValues = (values: readonly string[]): string | undefined =>
  values.length === 0 ? undefined : digest(values.map(markOfValue).join(' '), 2);

/**
 * The mark of the values a call was left without. It is worked out from the
 * text where a graph kept them, and not known where a graph has a text without
 * them and no mark.
 */
export const valuesMarkOf = ({ call, valuesMark }: Pick<MessageCallAt, 'call' | 'valuesMark'>): string | undefined => {
  if (valuesMark !== undefined) return valuesMark;
  const values = valuesInCall(call);
  return values.some(isLeftOut) ? undefined : markOfValues(values);
};

/** One call by its file and its text, since its line moves with every edit above it, and behind them the mark of its values where it is known. */
export const messageCallKey = (at: Pick<MessageCallAt, 'file' | 'call' | 'valuesMark'>): string => {
  const [text, mark] = [digest(`${at.file}\u0000${maskedCall(at.call)}`, 12), valuesMarkOf(at)];
  return mark === undefined ? text : `${text}:${mark}`;
};

/** A key without the mark, by which two calls are compared where that of one is not known. */
export const callKeyWithoutMark = (key: string): string => key.split(':', 1)[0] ?? key;

/**
 * A call into a package that is told what to carry over, and where: two
 * transports and the names, in text (R254). `transports` by the names of their
 * descriptions.
 */
export interface MessageBridge extends MessageCallAt {
  readonly package: string;
  readonly transports: readonly string[];
  /** Of each text that may be the name of a channel, `nameMark`: which of them are, only the graph of every service says. */
  readonly nameMarks: readonly string[];
}

/**
 * What is kept of a text that may name a channel and may be a password: one of
 * 256 marks. Enough to tell that it is not a channel, or most likely is, and too
 * little to find it by trying words: one in 256 of them has the mark.
 */
export const nameMark = (text: string): string => digest(text, 2);

/** What a channel is handed over under. A text under any other name, or under none, is not looked at. */
const NAMES_CHANNEL = /^(?:name|topic|channel|queue|subject|event|stream|pattern|route)s?$/i;

/** A text a call is handed, and the name it is handed under. */
export interface TextHanded {
  readonly under?: string | undefined;
  readonly text: string;
}

export type Bridged = Pick<MessageBridge, 'transports' | 'nameMarks'>;

/**
 * The transports a call names and the channels it names beside them; undefined
 * where it does not name two and one. `called` has what a transport is called in
 * text, by itself or as the scheme of an address, with the name of its description.
 */
export const bridgedBy = (handed: readonly TextHanded[], called: ReadonlyMap<string, string>): Bridged | undefined => {
  const transports = new Set<string>();
  const names = new Set<string>();
  for (const { under, text } of handed) {
    const word = text.toLowerCase().replace(/:\/\/.*$/s, '');
    const transport = called.get(word);
    if (transport !== undefined) transports.add(transport);
    else if (under !== undefined && NAMES_CHANNEL.test(under) && !text.includes('://')) names.add(nameMark(text));
  }
  return transports.size < 2 || names.size === 0 ? undefined : { transports: [...transports].sort(), nameMarks: [...names].sort() };
};

const PUBLISHES: ReadonlySet<string> = new Set([
  'publish',
  'spublish',
  'publishbatch',
  'emit',
  'produce',
  'sendmessage',
  'sendmessagebatch',
  'sendtoqueue',
  'sendandwait',
  'basicpublish',
  'putevents',
  'putrecord',
  'putrecords',
]);
const SUBSCRIBES: ReadonlySet<string> = new Set(['subscribe', 'psubscribe', 'consume', 'basicconsume']);
/** `send` is also how a server answers and how a mail leaves, so it counts only on what is called after what sends messages. */
const SENDER = /(?:producer|publisher|broker|queue|topic|bus|client)\w*$/i;

/** Which end a call may be by the names in it alone; `send` is not asked about where its package is known and is another. */
export const messageEndOf = (receiver: string, method: string, isPackageKnown = false): Exclude<MessageEnd, 'either'> | undefined => {
  const name = method.replaceAll('_', '').toLowerCase();
  if (PUBLISHES.has(name)) return 'publish';
  if (SUBSCRIBES.has(name)) return 'subscribe';
  return name === 'send' && !isPackageKnown && SENDER.test(receiver.replace(/\([^()]*\)$/, '').trim()) ? 'publish' : undefined;
};

const OBSERVES: ReadonlySet<string> = new Set(['next', 'error', 'complete', 'onData', 'onError', 'onComplete', 'onStarted', 'onStopped']);

const isFunction = (node: Node): boolean =>
  Node.isArrowFunction(node) || Node.isFunctionExpression(node) || ((Node.isIdentifier(node) || Node.isPropertyAccessExpression(node)) && node.getType().getCallSignatures().length > 0);

const isObserver = (node: Node): boolean =>
  Node.isObjectLiteralExpression(node) && node.getProperties().some((each) => (Node.isPropertyAssignment(each) || Node.isShorthandPropertyAssignment(each) || Node.isMethodDeclaration(each)) && OBSERVES.has(each.getName()));

/** A command object handed to `send`, named after what it asks for: only one that moves a message is a message. */
const COMMAND = /^\w+Command$/;
const MOVES = /^(?:Send|Publish|PutEvents|PutRecord|Receive|Subscribe)/;
const TAKES = /^(?:Receive|Subscribe)/;

const commandOf = (method: string, [first]: readonly Node[]): string | undefined => {
  if (method !== 'send' || !Node.isNewExpression(first)) return undefined;
  const made = first.getExpression().getText().split('.').at(-1) ?? '';
  return COMMAND.test(made) ? made : undefined;
};

/** The end a call is of, by the command it is handed where it is handed one: `send` takes a message with some of them. */
export const messageEndByCommand = (end: Exclude<MessageEnd, 'either'>, method: string, args: readonly Node[]): Exclude<MessageEnd, 'either'> =>
  TAKES.test(commandOf(method, args) ?? '') ? 'subscribe' : end;

/**
 * Whether what a call is handed says that it is no message. A subscription
 * names what it is to; one to a value that changes is handed what to do with
 * it, and a request is started by one with nothing at all.
 */
export const isNoMessage = (end: Exclude<MessageEnd, 'either'>, method: string, args: readonly Node[]): boolean => {
  const [first] = args;
  if (end === 'subscribe') return first === undefined || isFunction(first) || args.some(isObserver);
  const command = commandOf(method, args);
  return command !== undefined && !MOVES.test(command);
};

/** How many places of calls alike are kept; the rest are counted. */
const MOST_PLACES = 3;
const MOST_OTHERS = 500;
const MOST_TEXT = 80;

/** What is called, and the values in it that its reader left out of the text itself. */
interface CallSaid {
  readonly callee: string;
  readonly leftOut?: readonly string[];
}

/** Cut once it is masked: where it is cut would say how long the value was. The mark is of all its values, also of one behind the cut. */
const kept = ({ callee, leftOut = [] }: CallSaid): Pick<MessageCallAt, 'call' | 'valuesMark'> => {
  const written = callee.replaceAll(/\s+/g, ' ');
  const call = maskedCall(written);
  const valuesMark = markOfValues([...valuesInCall(written), ...leftOut]);
  return { call: call.length > MOST_TEXT ? `${call.slice(0, MOST_TEXT)}…` : call, ...(valuesMark === undefined ? {} : { valuesMark }) };
};

export interface MessageCallNoted extends Omit<MessageCallsUnread, 'calls' | 'at'>, CallSaid {
  readonly file: string;
  readonly line: number;
  /** Where on the line the call begins, as the id of an end drawn at it has it: one line may hold a call that is read and one that is not. */
  readonly column?: number;
  /** What is called, as written: `this.client.publish`. */
  readonly callee: string;
  /** What a description that reads it says it read, `describedCallKey`. */
  readonly key?: string;
}

const placeOf = (file: string | undefined, line: number | undefined): string => `${file ?? ''}\u0000${line ?? 0}`;
const siteOf = (file: string | undefined, line: number | string | undefined, column: number | string | undefined): string => `${file ?? ''}\u0000${line ?? 0}\u0000${column ?? ''}`;

/** Where the call is that a leaf is named by, `…:<line>:<column>`; the second of two drawn at one is `…@2`. */
const LEAF_SITE = /:(\d+):(\d+)(?:@\d+)?$/;

/** Of a library that may be on any transport. */
export const ANY_TRANSPORT = '*';

/** A call that names no transport, and is not all that is known of a library nobody reads. */
export const isOnUnknown = ({ end, transport }: Pick<MessageCallsUnread, 'end' | 'transport'>): boolean => end !== 'either' && (transport === undefined || transport === ANY_TRANSPORT);

/** One of those whose client nobody could follow, or that is of a package nobody knows: it may be on a transport its service names nowhere. */
export const isOfUnknown = (call: Pick<MessageCallsUnread, 'end' | 'transport'>): boolean => isOnUnknown(call) && call.transport === undefined;

export interface MessageCallStats {
  readonly messageCallsUnread?: readonly MessageCallsUnread[];
  readonly messageTransports?: readonly string[];
  readonly messageBridges?: readonly MessageBridge[];
}

/** The calls noted while one service is read. */
export class MessageCalls {
  readonly #noted = new Map<string, MessageCallNoted>();
  readonly #described = new Set<string>();
  readonly #read = new Set<string>();
  readonly #transports = new Set<string>();
  readonly #bridges = new Map<string, MessageBridge>();

  bridge({ column, callee, leftOut = [], ...at }: Omit<MessageBridge, 'call' | 'valuesMark'> & CallSaid & { readonly column: number }): void {
    this.#bridges.set(siteOf(at.file, at.line, column), { ...at, ...kept({ callee, leftOut }) });
  }

  note(call: MessageCallNoted): void {
    const key = `${siteOf(call.file, call.line, call.column)}\u0000${call.callee}`;
    if (!this.#noted.has(key)) this.#noted.set(key, call);
  }

  described(keys: Iterable<string>): void {
    for (const key of keys) this.#described.add(key);
  }

  /** The service imports or installs a library of this transport, by the name of its description; `ANY_TRANSPORT` for one that may be of any. */
  transport(name: string): void {
    this.#transports.add(name);
  }

  /** The call that begins there was read, whatever was drawn of it and wherever. */
  read(file: string, line: number, column: number): void {
    this.#read.add(siteOf(file, line, column));
  }

  /**
   * What is left once every pass has run. A publish is taken out by the end
   * drawn at it. A consumer is named by its handler and not by the call, so the
   * subscriptions of a line are taken out where it has as many consumers, and
   * where it has fewer nobody can say which of them is not read: all stay.
   */
  #left(nodes: Iterable<GraphNode>, edges: Iterable<GraphEdge>): MessageCallNoted[] {
    const read = new Set(this.#read);
    const consumers = new Map<string, Set<string>>();
    const consumed = (id: string, place: string): void => void consumers.set(place, (consumers.get(place) ?? new Set()).add(id));
    for (const { id, type, file, line } of nodes) {
      if (type === 'consumer') consumed(id, placeOf(file, line));
      const [, at, column] = (type === 'producer' ? LEAF_SITE.exec(id) : null) ?? [];
      if (at !== undefined) read.add(siteOf(file, at, column));
    }
    for (const { type, to, file, line } of edges) if (type === 'consumes') consumed(to, placeOf(file, line));
    const all = [...this.#noted.values()];
    const count = (keyOf: (call: MessageCallNoted) => string | undefined): ReadonlyMap<string, number> => {
      const counts = new Map<string, number>();
      for (const call of all) {
        const key = keyOf(call);
        if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return counts;
    };
    const keyed = count(({ key }) => key);
    const subscribing = count(({ end, file, line }) => (end === 'publish' ? undefined : placeOf(file, line)));
    return all.filter(({ end, file, line, column, key }) => {
      if (column !== undefined && read.has(siteOf(file, line, column))) return false;
      // Two calls spelled alike on one line have one key between them.
      if (key !== undefined && this.#described.has(key) && keyed.get(key) === 1) return false;
      const place = placeOf(file, line);
      return end === 'publish' || (consumers.get(place)?.size ?? 0) < (subscribing.get(place) ?? 0);
    });
  }

  /** What the stats of a service keep of them, and the transports a call may be on whose own is not known. */
  stats(nodes: Iterable<GraphNode>, edges: Iterable<GraphEdge>): MessageCallStats {
    const messageCallsUnread = this.unread(nodes, edges);
    const messageBridges = [...this.#bridges.values()].sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
    const bridges = messageBridges.length === 0 ? {} : { messageBridges };
    if (messageCallsUnread.length === 0) return bridges;
    const isOpen = messageCallsUnread.some(isOnUnknown);
    return { ...bridges, messageCallsUnread, ...(isOpen && this.#transports.size > 0 ? { messageTransports: [...this.#transports].sort() } : {}) };
  }

  /** A call whose transport is not known is one of those the service has a library or an end of: where it has none, it is no message. */
  unread(nodes: Iterable<GraphNode>, edges: Iterable<GraphEdge>): MessageCallsUnread[] {
    const all = [...nodes];
    const hasNone = this.#transports.size === 0 && !all.some(({ type, meta }) => (type === 'producer' || type === 'consumer') && typeof meta?.['adapter'] === 'string');
    const groups = new Map<string, { said: Omit<MessageCallsUnread, 'calls' | 'at'>; at: MessageCallAt[] }>();
    for (const { file, line, column: _column, callee, leftOut = [], key: _key, ...said } of this.#left(all, edges)) {
      if (hasNone && isOnUnknown(said)) continue;
      const alike = JSON.stringify([said.end, said.package, said.transport]);
      const group = groups.get(alike) ?? { said, at: [] };
      group.at.push({ file, line, ...kept({ callee, leftOut }) });
      groups.set(alike, group);
    }
    return [...groups]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, { said, at }]) => {
        const placed = at.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
        const others = placed.slice(MOST_PLACES);
        return {
          ...said,
          calls: placed.length,
          at: placed.slice(0, MOST_PLACES),
          ...(others.length === 0 || others.length > MOST_OTHERS ? {} : { others: others.map(messageCallKey).sort() }),
        };
      });
  }
}
