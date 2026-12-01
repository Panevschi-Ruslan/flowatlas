/**
 * What a service says of the exchanges and the queue bindings of a broker
 * that routes through exchanges, kept for the linker to read across services
 * (R201).
 *
 * A reader reads a binding of a queue to an exchange, and the type an
 * exchange is declared with, inside one repository (P411, P417). Both are
 * facts about the broker, not about the repository: one service declares the
 * exchange and binds the queue, another consumes the queue. So the reader
 * keeps what it read on the repository's own node, in the neutral shape
 * stated here, and the linker - the one step that sees every service - joins
 * a consumer of a queue in one service to the bindings of the queue read in
 * another, and reads a binding on an exchange its own service declares
 * nowhere by the type another service declares it with. The same broker is
 * assumed, as the linker assumes it for every channel's name.
 *
 * How a binding's key is read by its exchange's route is the reader's rule
 * (P411); the linker reads it the same way from the values kept here: the
 * route each declared type has, and the transport's spelling of a key's words.
 */

/** On a service's `repo:` node: the {@link ExchangeFacts} its reader read. */
export const EXCHANGE_FACTS_META = 'exchangeFacts';

/**
 * On a consumer of a queue read by its name (R201): the queue's name, which a
 * binding read in another service is matched by.
 */
export const CONSUMED_QUEUE_META = 'queue';

/**
 * On a consumer bound on an exchange its own service declares nowhere (R201):
 * the {@link UndeclaredBinding}s, each read by its reader as a guess. On each
 * `consumes` edge drawn from such a guess: the exchange's name, so that the
 * linker can take the guess back once another service says the type.
 */
export const EXCHANGE_UNDECLARED_META = 'exchangeUndeclared';

/**
 * On a `consumes` edge a guess on an undeclared exchange drew and another
 * reading drew too (R208): the meta that other reading drew it with. Taking
 * the guess back takes back only what the guess added - the edge stays, with
 * this meta - rather than the edge another reading needs.
 */
export const EXCHANGE_UNDECLARED_BESIDE_META = 'exchangeUndeclaredBeside';

/** What a binding's key is read as on an exchange of one type: a pattern, a name, nothing (every publish), a name the headers decide. */
export type ExchangeRouteOf = 'pattern' | 'exact' | 'every' | 'headers';

/** One exchange a service declares, and what is read of its type. */
export interface DeclaredExchange {
  /** The transport's description, as producers and consumers carry it under `meta.adapter`. */
  readonly adapter: string;
  readonly exchange: string;
  /** The type, where every declaration read in the service agrees on one. */
  readonly type?: string;
  /** What the type does with a key; absent where the type is one this does not read. */
  readonly route?: ExchangeRouteOf;
  /** Why the type is not read, where it is not. */
  readonly why?: string;
}

/** One binding of a queue read by its name. */
export interface RecordedQueueBinding {
  readonly adapter: string;
  readonly queue: string;
  /** The exchange; null where it is written and not read. */
  readonly exchange: string | null;
  /** The exchange as written, for a row. */
  readonly exchangeText: string;
  /** The key; null where it is written and not read. */
  readonly key: string | null;
  /** The key as written, for a row. */
  readonly keyText: string;
  readonly file: string;
  readonly line: number;
}

/** How a transport spells a binding's key as a pattern: words split by a delimiter, one word and several standing for any. */
export interface KeySpelling {
  readonly adapter: string;
  /** The kind of channel the transport draws. */
  readonly channelKind: string;
  readonly delimiter: string;
  readonly one: string;
  readonly many?: string;
  readonly manyAt: 'anywhere' | 'end';
  readonly manyMayBeEmpty: boolean;
  readonly hiddenFirst?: string;
}

/** Everything a service's reader keeps of its exchanges and queue bindings. */
export interface ExchangeFacts {
  readonly exchanges?: readonly DeclaredExchange[];
  readonly bindings?: readonly RecordedQueueBinding[];
  readonly spellings?: readonly KeySpelling[];
}

/**
 * One binding on an exchange its service declares nowhere: the key, and the
 * queue where the binding is a queue's. A key written and not read is null
 * (R208): it joins nothing unless another service declares the exchange
 * fanout, which routes every publish whatever the key.
 */
export interface UndeclaredBinding {
  readonly exchange: string;
  readonly key: string | null;
  readonly queue?: string;
  /** A key not read, as written, for a row (R208). */
  readonly keyText?: string;
  /** Where a binding whose key is not read is written, `file:line`: the reader's row about it carries the same `at` (R208). */
  readonly at?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The facts a `repo:` node carries, where it carries any in this shape. */
export const exchangeFactsOf = (meta: Record<string, unknown> | undefined): ExchangeFacts | undefined => {
  const facts = meta?.[EXCHANGE_FACTS_META];
  return isObject(facts) ? (facts as ExchangeFacts) : undefined;
};

/** The guessed bindings a consumer carries, where it carries any. */
export const undeclaredBindingsOf = (meta: Record<string, unknown> | undefined): UndeclaredBinding[] => {
  const list = meta?.[EXCHANGE_UNDECLARED_META];
  if (!Array.isArray(list)) return [];
  return list.filter(
    (each): each is UndeclaredBinding => isObject(each) && typeof each['exchange'] === 'string' && (typeof each['key'] === 'string' || each['key'] === null),
  );
};
