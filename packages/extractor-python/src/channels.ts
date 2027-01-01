/**
 * Draws what a service publishes and consumes (P440), in the nodes and edges
 * the TypeScript reader has for the same transport: a producer that emits to a
 * channel, a consumer the channel leads to, and the way in an event is.
 *
 * A name says nothing of its transport in the id of a channel, for either
 * reader; what the transport is, is kept beside it.
 */
import { AWAITING_META, makeChannelId, makeEntryId, makeLeafId, markTakesUnread, SUBSCRIBED_PATTERN_META, type GraphBuilder, type SubscriptionPattern } from '@flowatlas/core';
import { MESSAGE, TRANSPORTS, type Known } from './brokers.js';
import type { Calls } from './calls.js';
import type { Name } from './channel-names.js';
import type { FunctionInfo } from './meaning.js';
import type { Position } from './syntax/index.js';

export interface ChannelWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
}

export interface Published {
  readonly from: FunctionInfo;
  readonly at: Position;
  /** As a row spells it. */
  readonly text: string;
  readonly method: string;
  readonly known: Known;
  readonly name: Name;
  /** Of RabbitMQ: the exchange, `null` where one is written and not read. */
  readonly exchange?: string | null;
  readonly payload: string | undefined;
  readonly isHeuristic: boolean;
}

/** One channel a consumer takes from. */
export interface Subscribed {
  readonly channel: string;
  readonly pattern?: SubscriptionPattern;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Whether it is a way in under its name; what only a binding routes to a queue is none beside the queue. */
  readonly isEntry: boolean;
  readonly isHeuristic: boolean;
  /** The setting it is the default of. */
  readonly variable?: string;
}

export interface Consumed {
  readonly handler: FunctionInfo | undefined;
  readonly file: string;
  readonly at: Position;
  readonly text: string;
  readonly spelling: string;
  readonly known: Known;
  readonly to: readonly Subscribed[];
  readonly type: string | undefined;
  readonly meta?: Readonly<Record<string, unknown>>;
  /** Whether it takes something besides, by a name that was not read. */
  readonly takesMore?: boolean;
}

export const NAME_HINT =
  'Write the name of the channel as text, as a constant, or as one setting with a default, where the library is handed it. A channel whose name is not read joins no other service.';
const SETTING_HINT = 'Give the setting a default in the code, or set it where the service is deployed: a name that is only in the environment joins nothing until it is read there.';
const DEFAULT_HINT = 'Nothing to change where the default is what runs. Where the environment sets another name, look for the channel by that one.';
const PAYLOAD_HINT = 'Send the message as model.model_dump_json().encode(), or as json.dumps(model.model_dump()), so that what is on the channel can be compared with what reads it.';
const HANDLER_HINT = 'Loop over the consumer, or ask it for messages, in a function this service calls with it, or hand the library a function by its name. A channel whose reader is not known leads nowhere.';

export class Channels {
  readonly #ids = new Map<string, number>();
  readonly #seen = new Set<string>();
  readonly #unread: { readonly own: string; readonly adapter: string }[] = [];

  constructor(
    private readonly calls: Calls,
    readonly options: ChannelWriting,
  ) {}

  row(reason: string, file: string, { line }: Position, symbol: string, message: string, hint: string, more: { readonly level?: 'info'; readonly sites?: number; readonly meta?: Record<string, unknown> } = {}): void {
    this.options.builder.addUnresolved({ file, line, reason, message, hint, symbol: symbol.slice(0, 80), ...more });
  }

  /** A row for a name that is not all said by the code; nothing for one that is. */
  rowOfName(name: Name, file: string, at: Position, text: string, what: 'publishes to' | 'consumes'): void {
    if (name.is === 'known') {
      if (name.variable !== undefined) this.row('channel-from-environment', file, at, text, `${text} ${what} ${name.name}, which is the default of ${name.variable}: the environment may say another.`, DEFAULT_HINT, { level: 'info', meta: { variable: name.variable } });
    } else if (name.is === 'setting') this.row('channel-from-environment', file, at, text, `${text} ${what} the channel ${name.variable} names, which has no default in the code.`, SETTING_HINT, { meta: { variable: name.variable } });
    else this.row('channel-dynamic', file, at, text, `The channel ${text} ${what} was not read: ${name.is === 'none' ? 'none is written' : name.why}.`, NAME_HINT);
  }

  publish({ from, at, text, method, known, name, exchange, payload, isHeuristic }: Published): void {
    const { builder, service } = this.options;
    const { adapter, channelKind } = TRANSPORTS[known.transport];
    const { file } = from;
    const label = `${MESSAGE} ${name.is === 'known' ? name.name : '?'}`;
    const base = makeLeafId('producer', service, file, at.line, at.column);
    // One call of a function that publishes twice is two of them.
    if (this.#seen.has(`${base} ${label}`)) return;
    this.#seen.add(`${base} ${label}`);
    const had = this.#ids.get(base) ?? 0;
    this.#ids.set(base, had + 1);
    const id = had === 0 ? base : `${base}@${had + 1}`;
    const isSure = !isHeuristic && name.is === 'known' && name.variable === undefined;
    const confidence = isSure ? 'static' : 'heuristic';
    builder.addNode({
      id,
      type: 'producer',
      label,
      repo: service,
      file,
      line: at.line,
      kind: MESSAGE,
      meta: {
        kind: MESSAGE,
        adapter,
        client: known.client,
        channelVia: name.is === 'known' ? name.via : 'unresolved',
        method,
        ...(exchange === undefined ? {} : { exchange }),
        ...(name.is === 'setting' ? { [AWAITING_META]: [{ parts: [{ environment: name.variable }], ...(payload === undefined ? {} : { payload }) }], channelKind, confidence } : {}),
      },
    });
    builder.addEdge({ from: this.calls.ensure(from), to: id, type: 'calls', confidence, file, line: at.line });
    this.rowOfName(name, file, at, text, 'publishes to');
    if (name.is !== 'known') return;
    this.#channel(name.name, known, file, at.line);
    builder.addEdge({
      from: id,
      to: makeChannelId(name.name),
      type: 'emits',
      confidence,
      file,
      line: at.line,
      ...(name.variable === undefined ? {} : { meta: { because: [`it is the default of ${name.variable}`] } }),
      ...(payload === undefined ? {} : { params: [payload] }),
    });
    if (payload === undefined) this.row('payload-type-unknown', file, at, text, `What ${text} sends to ${name.name} was not read as a model of this service, so it is compared with nothing.`, PAYLOAD_HINT);
  }

  /** Says that a function takes something by a name that was not read, wherever it takes one that was. */
  takesUnread(handler: FunctionInfo | undefined, known: Known): void {
    if (handler !== undefined) this.#unread.push({ own: `consumer:${handler.id}`, adapter: TRANSPORTS[known.transport].adapter });
  }

  /** Once all are drawn. */
  write(): void {
    const { builder } = this.options;
    const idOf = ({ own, adapter }: { readonly own: string; readonly adapter: string }): string => (builder.getNode(own)?.meta?.['adapter'] === adapter ? own : `${own}@${adapter}`);
    markTakesUnread(builder, new Set(this.#unread.map(idOf)));
  }

  consume({ handler, file, at, text, spelling, known, to, type, meta = {}, takesMore = false }: Consumed): void {
    const { builder, service } = this.options;
    const { adapter } = TRANSPORTS[known.transport];
    builder.messageCalls.read(file, at.line, at.column);
    const own = handler === undefined ? `consumer:${service}#${file}:${at.line}:${at.column}` : `consumer:${handler.id}`;
    if (takesMore) this.#unread.push({ own, adapter });
    // One function that hears two transports is a consumer of each.
    const had = builder.getNode(own)?.meta?.['adapter'];
    const id = had === undefined || had === adapter ? own : `${own}@${adapter}`;
    const target = handler === undefined ? undefined : this.calls.ensure(handler);
    const site = { file, line: at.line };
    const about = type === undefined ? {} : { meta: { body: type } };
    const entries = target === undefined ? [] : [...new Set(to.filter(({ isEntry }) => isEntry).map(({ channel }) => channel))].map((name) => {
      const entry = makeEntryId(service, 'event', name);
      builder.addNode({ id: entry, type: 'entry', label: `event ${name}`, repo: service, ...site, kind: 'event', meta: { pattern: name, adapter } });
      builder.addEdge({ from: entry, to: target, type: 'handles', confidence: 'static', ...site, ...about });
      return entry;
    });
    builder.addNode({
      id,
      type: 'consumer',
      label: handler?.label ?? text,
      repo: service,
      ...site,
      kind: MESSAGE,
      meta: { kind: MESSAGE, adapter, client: known.client, decorator: spelling, entryId: entries[0] ?? null, ...meta },
    });
    if (target !== undefined) builder.addEdge({ from: id, to: target, type: 'handles', confidence: 'static', ...site, ...about });
    for (const { channel, pattern, meta: more, isHeuristic, variable } of to) {
      this.#channel(channel, known, file, at.line, pattern);
      const said = { ...more, ...(pattern === undefined ? {} : { [SUBSCRIBED_PATTERN_META]: pattern }), ...(variable === undefined ? {} : { because: [`it is the default of ${variable}`] }) };
      builder.addEdge({ from: makeChannelId(channel), to: id, type: 'consumes', confidence: isHeuristic || variable !== undefined ? 'heuristic' : 'static', ...site, ...(Object.keys(said).length === 0 ? {} : { meta: said }) });
    }
    if (handler === undefined) {
      const all = to.map(({ channel }) => channel);
      this.row('consumer-handler-unresolved', file, at, text, `${text} consumes ${all.slice(0, 5).join(', ')}${all.length > 5 ? ` and ${all.length - 5} more` : ''}, and what reads the messages was not found.`, HANDLER_HINT);
    }
  }

  #channel(name: string, { transport }: Known, file: string, line: number, pattern?: SubscriptionPattern): void {
    const { builder, service } = this.options;
    const { adapter, channelKind } = TRANSPORTS[transport];
    const node = builder.addNode({ id: makeChannelId(name), type: 'channel', label: name, repo: service, file, line, meta: { channelKind, adapters: [adapter] } });
    const adapters = new Set([...((node.meta?.['adapters'] as readonly string[] | undefined) ?? []), adapter]);
    node.meta = { ...node.meta, adapters: [...adapters], ...(pattern === undefined ? {} : { [SUBSCRIBED_PATTERN_META]: pattern }) };
  }
}
