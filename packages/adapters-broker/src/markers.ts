import {
  makeChannelId,
  makeLeafId,
  makeSymbolId,
  methodsOfClass,
  namesGivenTo,
  type RecordedMarker,
  type SubscriptionPattern,
  startLineOf,
  SUBSCRIBED_PATTERN_META,
} from '@flowatlas/core';
import type { PassContext } from '@flowatlas/extract-scopes';
import type { ClassDeclaration } from 'ts-morph';
import type { BrokerSpec } from './adapters/index.js';
import { guessedSpelling, readSubscribed } from './subscribed.js';

const WALKED = new Set(['controller', 'injectable', 'guard', 'interceptor', 'pipe', 'middleware', 'plain']);

/** Key for a method and channel pair, using a separator neither can contain. */
export const pairKey = (methodId: string, channel: string): string => `${methodId} :: ${channel}`;

/** A consumer the readers drew for one handler on one transport (R194). */
export interface TransportConsumer {
  readonly id: string;
  readonly adapter: string;
}

/** A channel of a bus that lives in one process the readers drew, and what an end on it carries (P408). */
export interface InProcessTarget {
  readonly channelId: string;
  /** The description of the bus, carried by every end on the channel as `meta.adapter`. */
  readonly adapter: string;
  /** What else an end on the channel carries in its meta: which emitter it goes through, where that is one class's own (R203). */
  readonly meta?: Readonly<Record<string, unknown>>;
}

/**
 * What the readers drew that an annotation lands on (R202), handed over by
 * the pass that drew it.
 */
export interface MarkerTargets {
  /** The consumers a handler is drawn as on each transport it listens on, by the handler's method id (R194). */
  readonly perTransport?: ReadonlyMap<string, readonly TransportConsumer[]>;
  /** The in-process channel a name an annotation in this class writes is, where the readers drew one (P408). */
  readonly inProcess?: (name: string, owner: ClassDeclaration) => InProcessTarget | undefined;
}

/**
 * Every channel one method's annotations name, by whether it publishes or reads.
 *
 * Gathered for the method rather than for each annotation, because a stack of
 * six `@Emits` and one `@Emits` of six are the same claim written two ways, and
 * the graph should not be able to tell them apart. Arguments that name nothing
 * are left here: `doctor` is where an annotation is held to account, and
 * reporting them twice would put the same mistake in two sections.
 */
const channelsOn = (markers: readonly RecordedMarker[]): { emits: string[]; consumes: string[] } => {
  const emits: string[] = [];
  const consumes: string[] = [];
  for (const marker of markers) {
    if (marker.name !== 'Emits' && marker.name !== 'Consumes') continue;
    const into = marker.name === 'Emits' ? emits : consumes;
    for (const name of namesGivenTo(marker).names) {
      if (!into.includes(name)) into.push(name);
    }
  }
  return { emits, consumes };
};

/** The names an annotation writes, each with the channel it lands on, grouped by the bus an end on them is of. */
interface Landing {
  readonly adapter: string;
  readonly meta: Readonly<Record<string, unknown>>;
  /** The in-process bus's own channels, already drawn; absent for the channels annotations share by name. */
  readonly inProcess: boolean;
  readonly names: Array<{ name: string; channelId?: string }>;
}

/**
 * Channels named by annotation rather than found in the code.
 *
 * An annotation exists for the places analysis is blind: a channel read from
 * settings, or a bus with no library to recognise. Where the code already says
 * the same thing the annotation adds nothing, and no second edge is drawn, so a
 * chain is never counted twice.
 *
 * It lands where the readers say the name is (R202): a name of an event the
 * service emits or listens to in one process is that bus's channel, the
 * service's own (or the class's own emitter's), never the channel every
 * service shares by name; and a handler the readers drew on each transport
 * it listens on is joined on each of those consumers, no plain one beside
 * them.
 */
export const readBrokerMarkers = (
  ctx: PassContext,
  spec: BrokerSpec | undefined,
  alreadyStatic: ReadonlySet<string>,
  targets: MarkerTargets = {},
): void => {
  const channelKind = spec?.channelKind ?? 'channel';
  const adapter = spec?.name ?? 'marker';

  for (const indexed of ctx.classes.all()) {
    if (!WALKED.has(indexed.role)) continue;

    for (const method of methodsOfClass(indexed.declaration)) {
      const methodId = ctx.methodIdOf(method);
      if (methodId === undefined) continue;
      const node = ctx.builder.getNode(methodId);
      const markers = node?.meta?.['markers'] as RecordedMarker[] | undefined;
      if (markers === undefined || markers.length === 0) continue;

      const line = startLineOf(method);
      const file = indexed.file;

      const { emits, consumes } = channelsOn(markers);

      /** The channel node every annotation and every adapter naming it shares. */
      const channelNodeFor = (channelName: string, by: string): string => {
        const channelId = makeChannelId(channelName);
        const existing = ctx.builder.getNode(channelId);
        const adapters = new Set([
          ...((existing?.meta?.['adapters'] as string[] | undefined) ?? []),
          by,
        ]);
        const channel = ctx.builder.addNode({
          id: channelId,
          type: 'channel',
          label: channelName,
          repo: ctx.repo,
          file,
          line,
          meta: { channelKind, adapters: [...adapters] },
        });
        channel.meta = { ...channel.meta, adapters: [...adapters] };
        return channelId;
      };

      /**
       * The names grouped by where they land: the channels shared by name
       * first, as they always were, then each in-process bus's own.
       */
      const landings = (names: readonly string[]): Landing[] => {
        const shared: Landing = { adapter, meta: {}, inProcess: false, names: [] };
        const own = new Map<string, Landing>();
        for (const name of names) {
          const target = targets.inProcess?.(name, indexed.declaration);
          if (target === undefined) {
            shared.names.push({ name });
            continue;
          }
          const key = JSON.stringify([target.adapter, target.meta ?? {}]);
          const landing = own.get(key) ?? { adapter: target.adapter, meta: target.meta ?? {}, inProcess: true, names: [] };
          landing.names.push({ name, channelId: target.channelId });
          own.set(key, landing);
        }
        return [...(shared.names.length === 0 ? [] : [shared]), ...own.values()];
      };

      // The code already says this, so the annotation adds nothing for it.
      const published = emits.filter((name) => !alreadyStatic.has(pairKey(methodId, name)));
      const received = consumes.filter((name) => !alreadyStatic.has(pairKey(methodId, name)));

      // One publish site per bus, however many channels it was annotated with:
      // the id has always been the method's line, so a stack of annotations
      // shared a producer already, and a list must not read differently. A
      // name of an in-process bus is published by an end of that bus, so a
      // pattern of the bus selects it (R202); a second bus is a second column.
      landings(published).forEach((landing, index) => {
        const producerId = makeLeafId('producer', ctx.repo, file, line, index);
        ctx.builder.addNode({
          id: producerId,
          type: 'producer',
          label: `event ${landing.names.map((each) => each.name).join(', ')}`,
          repo: ctx.repo,
          file,
          line,
          kind: 'event',
          meta: { kind: 'event', adapter: landing.adapter, channelVia: 'marker', method: 'Emits', ...landing.meta },
        });
        ctx.builder.addEdge({
          from: methodId,
          to: producerId,
          type: 'calls',
          confidence: 'marker',
          file,
          line,
        });
        for (const { name, channelId } of landing.names) {
          ctx.builder.addEdge({
            from: producerId,
            to: channelId ?? channelNodeFor(name, adapter),
            type: 'emits',
            confidence: 'marker',
            file,
            line,
          });
        }
      });

      if (received.length === 0) continue;
      const symbolId = makeSymbolId(ctx.repo, file, indexed.name, method.getName());
      const plainId = `consumer:${symbolId}`;
      const drawnOnEach = targets.perTransport?.get(methodId) ?? [];
      const marked = landings(received);
      for (const landing of marked) {
        // A handler drawn on each transport it listens on is joined on each of
        // them (R194): it hears the channel whichever server delivers it.
        if (!landing.inProcess && drawnOnEach.length > 0) {
          for (const consumer of drawnOnEach) {
            for (const { name } of landing.names) {
              ctx.builder.addEdge({
                from: channelNodeFor(name, consumer.adapter),
                to: consumer.id,
                type: 'consumes',
                confidence: 'marker',
                file,
                line,
              });
            }
          }
          continue;
        }
        // The plain consumer, unless it is another bus's: an in-process name
        // on a handler a reader drew for another transport is a consumer of
        // its own, the bus's name after the handler's, as R194 names one.
        const existing = ctx.builder.getNode(plainId);
        const taken =
          landing.inProcess &&
          ((existing !== undefined && existing.meta?.['adapter'] !== landing.adapter) || drawnOnEach.length > 0 || marked.some((each) => each !== landing && !each.inProcess));
        const consumerId = taken ? `${plainId}@${landing.adapter}` : plainId;
        ctx.builder.addNode({
          id: consumerId,
          type: 'consumer',
          label: `${indexed.name}.${method.getName()}`,
          repo: ctx.repo,
          file,
          line,
          kind: 'event',
          meta: { kind: 'event', adapter: landing.adapter, decorator: 'Consumes', entryId: null, ...landing.meta },
        });
        ctx.ensureMethodNode(method);
        for (const { name, channelId } of landing.names) {
          const from = channelId ?? channelNodeFor(name, adapter);
          // A marker on a bus that subscribes by a pattern names one as a
          // subscription to it does (R222): `@Consumes('orders:*:paid')` takes
          // every order's channel, as the bus's own subscribe call would.
          const pattern = channelId === undefined ? markerPattern(spec, name) : undefined;
          if (pattern !== undefined) {
            const channel = ctx.builder.getNode(from);
            if (channel !== undefined && channel.meta?.[SUBSCRIBED_PATTERN_META] === undefined) channel.meta = { ...channel.meta, [SUBSCRIBED_PATTERN_META]: pattern };
          }
          ctx.builder.addEdge({
            from,
            to: consumerId,
            type: 'consumes',
            confidence: 'marker',
            file,
            line,
            ...(pattern === undefined ? {} : { meta: { [SUBSCRIBED_PATTERN_META]: pattern } }),
          });
        }
        ctx.builder.addEdge({
          from: consumerId,
          to: methodId,
          type: 'handles',
          confidence: 'marker',
          file,
          line,
        });
      }
    }
  }
};

/**
 * The pattern a `Consumes` marker names on a bus that subscribes by one
 * (R222): by the bus's spelling, or, on a bus of one's own that declares
 * none, a whole `*` segment taken as a one-segment wildcard, saying so.
 * Undefined where the name is a name.
 */
const markerPattern = (spec: BrokerSpec | undefined, name: string): SubscriptionPattern | undefined => {
  if (spec === undefined) return undefined;
  if (spec.subscriptionSpelling !== undefined) return readSubscribed(spec.subscriptionSpelling, name, spec.name).pattern;
  if (spec.guessesPatterns !== true) return undefined;
  const guess = guessedSpelling(name);
  return guess === undefined ? undefined : readSubscribed(guess.spelling, name, spec.name, { assumed: guess.assumed }).pattern;
};
