import {
  AWAITING_META,
  DISCRIMINATOR_META,
  MESSAGE_TYPE_UNREAD_META,
  MESSAGE_TYPES_META,
  GRANTABLE_META,
  type GrantableAddress,
  GUESSED_META,
  RECORDED_META,
  WHERE_DECLARED_META,
  declaredParameterType,
  findMethod,
  inlineFunction,
  namedFunction,
  originOfValue,
  placeOf,
  resolveReceiver,
  decoratorArgs,
  definePass,
  evaluateExpression,
  FANOUT_VIA,
  findDecorators,
  forEachCall,
  type Forwarded,
  forwardedFrom,
  forwardNoWorse,
  getDecorator,
  isEntryKind,
  isServiceSource,
  makeChannelId,
  narrowUnionByLiteral,
  makeEntryId,
  makeLeafId,
  makeSymbolId,
  markTakesUnread,
  resolveTypeOrigin,
  type AddressPart,
  type AwaitedAddress,
  type CallPattern,
  type ClassMethod,
  classHeldAs,
  type NamedFunction,
  type EntryKind,
  type ExtractorPass,
  type GraphNode,
  type LocatorContext,
  type LocatorSite,
  type NameLocator,
  type TypeRef,
  lineAndColumnAt,
  conditionsHold,
  describedCallKey,
  locatedExpressions,
  locatedSlots,
  precedenceOf,
  precedenceRows,
  withdrawDescribedCalls,
  delegateOf,
  EVERY_CHANNEL_META,
  BUS_INSTANCE_UNREAD_META,
  DECORATED_VIA_META,
  BUS_INSTANCES_META,
  isWrittenFunction,
  methodNamedOn,
  SUBSCRIPTIONS_META,
  SUBSCRIBED_PATTERN_META,
  subscriptionsOf,
  CHOSEN_ON_META,
  IN_PROCESS_CHANNEL_META,
  type ChosenOn,
  makeInProcessChannelId,
  TOKEN_NAME_META,
  PUBLISHED_PATTERN_META,
  type SubscriptionPattern,
  CONSUMED_QUEUE_META,
  EXCHANGE_FACTS_META,
  EXCHANGE_UNDECLARED_BESIDE_META,
  EXCHANGE_UNDECLARED_MARKS_META,
  EXCHANGE_UNDECLARED_META,
  type DeclaredExchange,
  type GraphEdge,
  type GuessMark,
  type ExchangeFacts,
  type KeySpelling,
  type RecordedExchangeBinding,
  type RecordedQueueBinding,
  type UndeclaredBinding,
} from '@flowatlas/core';
import { busReader, listAt, nameOfList, patternOfName, readBusSettings, sameNode, tokenListener, type BusOwnership, type BusSettings } from './in-process.js';
// The context and the body walk, from the package neither extractor owns. This
// import is the whole of R46's answer at this end: a channel reader is not part
// of any extractor, so it names none, and the Angular reader that borrows its
// name resolution no longer inherits the Nest one through it.
import { repoSourceFiles, scopesOf, type Holder, type PassContext, type Scope } from '@flowatlas/extract-scopes';
import type {
  ArrowFunction,
  CallExpression,
  ClassDeclaration,
  ClassExpression,
  ClassStaticBlockDeclaration,
  ConstructorDeclaration,
  FunctionExpression,
  GetAccessorDeclaration,
  MethodDeclaration,
  NewExpression,
  Node as TsNode,
  ParameterDeclaration,
  PropertyDeclaration,
  SetAccessorDeclaration,
  SourceFile,
} from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import { brokerAdapters, createCustomBrokerAdapter, isSharedByTransports, type BrokerSpec, type ConsumerPattern, type SubscriberPattern } from './adapters/index.js';
import type { ExchangeRouting } from './adapters/types.js';
import { createStarterAdapter } from './adapters/starters.js';
import {
  declaredAs,
  hasAcknowledgement,
  functionEvidence,
  handedBackBy,
  methodMatches,
  moduleFunctionEvidence,
  receiverEvidence,
  receiverIsFrom,
  replyAt,
  targetOfHandler,
  type ReceiverEvidence,
} from './call-site.js';
import { addressOf, appliesAt, collapsed, messageValue, readAddress, readWritten, withoutEmptyElements, type AddressedElement } from './address.js';
import { forwardedPublish, heldAtSite, heldValues, MOST_STEPS, readOffCatch, readOffPackageError, waits, type Held } from './forwarded.js';
import { constructsFrom, dispatchRecord, functionBehind, handedAlong, handlerInRecord, namesHandedTo, type Bound, type HandlerTarget } from './constructed.js';
import { payloadParameter, typeAtPath } from './payload.js';
import { composedName, computedNameOf, heldParts, unreadIn, type ComputedName } from './computed-name.js';
import { ownDecoratorUses, useArgumentAt, type OwnDecoratorUse } from './own-decorators.js';
import { foldedNames, isResolved, listedNames, nameForKind, resolveChannelName, shapeChannelNames, withoutEmptyNames, type ChannelResolution, type ChannelVia, type ResolvedChannel } from './channel-name.js';
import { endpointShapingAt, isUnreadable, unreadableEndpointRow, type EndpointShaping } from './endpoint.js';
import { pairKey, readBrokerMarkers, type TransportConsumer } from './markers.js';
import { quoteOf, rowAbout, type RowSite } from './row-site.js';
import { isStartPattern, startReader } from './starts.js';
import { readMessageType } from './message-type.js';
import { clientTransport, handlerTransport, narrowedTo, optionBoolean, optionString, readNestTransports, type NestTransports, type TransportDecision } from './nest-transports.js';
import { guessedSpelling, readSubscribed, regexSubscribed, type PatternsAt, type Subscribed } from './subscribed.js';
import { compiledRegex, readRegex, readWrittenTopics, type WrittenTopics } from './regex-subscription.js';
import { readTopicChoice, type TopicChoice, type TopicHandlerFunction } from './topic-choice.js';
import { runnerOf, type OwnFunctionOf, type RunnerReading } from './runner.js';
import { HandedBackReads } from './handed-back.js';
import { isBrowserDrawn } from './browser-drawn.js';
import { noteUnreadMessages } from './unread-messages.js';
import { statedOrigin } from './stated-origin.js';
import { bindingOn, bindingUnread, keyAddress, readExchangeTypes, serverBinding, type Binding, type ExchangeTypes } from './exchanges.js';
import { bindingsOf, queueOf, queueSaid, readExchangeBindings, readQueueBindings, type QueueBinding, type QueueRead } from './queue-bindings.js';

const lineColOf = (node: TsNode): { line: number; column: number } =>
  lineAndColumnAt(node.getSourceFile(), node.getStart());

/**
 * A publish drawn at a caller of the function it is written in (P268): the
 * call that decides which member of a record the address is read from, the
 * body that call is written in, and the address read with the caller's value.
 */
interface CallerReading {
  readonly site: CallExpression;
  readonly holder: Holder;
  readonly elements: readonly AddressedElement[];
}

/**
 * Why a publish to a name chosen from a table is a guess (P416): which of the
 * names it reaches is decided when the code runs.
 */
const choiceSaid = (resolution: ResolvedChannel): string | undefined => {
  const { chosen } = resolution;
  if (chosen === undefined) return undefined;
  const others = resolution.names.filter((name) => name !== chosen.fallback);
  return (
    `the name is chosen from ${chosen.lookup} when the code runs: one of ${others.join(', ')}` +
    (chosen.fallback === undefined ? '' : `, or ${chosen.fallback} where the table holds no entry for the key`)
  );
};

/** What a call is made on: the receiver of a method, or the function itself. */
const receiverOf = (call: CallExpression): TsNode => {
  const callee = call.getExpression();
  return Node.isPropertyAccessExpression(callee) ? callee.getExpression() : callee;
};

/**
 * The channel a site is addressed to, read through the locators of its pattern.
 *
 * Every locator is tried and the first that yields a readable name wins; when
 * none does, the first that pointed at anything is what the row reports, because
 * a reader acting on the row needs the expression that was actually looked at
 * rather than the whole call. A description that reached nothing at all has
 * nothing to show but the call, which is the last fallback.
 *
 * The fold rather than the walk is what lives here: the walk is the core's and is
 * shared with the side of the graph that reads stored collections, while what
 * counts as a name differs — a channel that cannot be read is a refusal with a
 * reason attached, and a table is simply absent. A locator that walks a list
 * reaches a channel per element, and a handler registered with one is a
 * handler of all of them.
 */
const channelAt = (
  site: LocatorSite,
  pattern: { readonly channel?: readonly NameLocator[]; readonly channelArg: number },
  context: LocatorContext,
  config: Parameters<typeof resolveChannelName>[1],
  fallback: string,
): ChannelResolution =>
  collapsed(readAddress(site, addressOf(pattern), undefined, context, config, fallback));

/** The channel the decorator of a handler names; of a list, also where not every name in it was read (R254). */
const decoratedChannelAt = (site: LocatorSite, channel: readonly NameLocator[], config: Parameters<typeof resolveChannelName>[1], fallback: string): ChannelResolution => {
  const read = channelAt(site, { channel, channelArg: -1 }, {}, config, fallback);
  if (isResolved(read)) return read;
  const lists = channel.flatMap((locator) => locatedSlots(site, locator, {})).flatMap((slot) => (slot?.reached === true ? [slot.expression] : []));
  return lists.map((list) => listedNames(list, config)).find((each) => each !== undefined) ?? read;
};

/** Whether an argument hands over a function: written in place, or a value of a type that can be called. */
const handsFunction = (argument: TsNode): boolean =>
  Node.isArrowFunction(argument) || Node.isFunctionExpression(argument) || argument.getType().getCallSignatures().length > 0;

/**
 * What a function handed to a subscription is told, on a transport one of
 * whose clients tells it only how the subscription went (R207): `completion`
 * on a receiver from one of the description's packages, `listener` on one from
 * another package; where the receiver's package is not read, `completion` for
 * a function whose first parameter has one of the description's names, and
 * `unknown` for any other.
 */
export const completionOf = (
  handed: TsNode,
  receiver: TsNode,
  completion: NonNullable<SubscriberPattern['completion']>,
): 'completion' | 'listener' | 'unknown' => {
  const pkg = resolveTypeOrigin(receiver)?.package ?? statedOrigin(receiver)?.package ?? undefined;
  if (pkg != null) return completion.packages.includes(pkg) ? 'completion' : 'listener';
  let written: TsNode = handed;
  while (Node.isParenthesizedExpression(written) || Node.isAsExpression(written)) written = written.getExpression();
  const first =
    Node.isArrowFunction(written) || Node.isFunctionExpression(written)
      ? written.getParameters()[0]?.getName()
      : written.getType().getCallSignatures()[0]?.getParameters()[0]?.getName();
  return first !== undefined && completion.parameters.includes(first) ? 'completion' : 'unknown';
};

/**
 * The channels a call names one argument each (R200), from `from` up to the
 * first function, which is the handler: `subscribe('a', 'b')`,
 * `psubscribe('a*', 'b*')`, `subscribe(...NAMES)` where the list is one the
 * code states. Every name read is drawn; each argument not read is said, its
 * names never guessed. `undefined` for a call naming one channel, read as any
 * call is.
 */
const restChannelsAt = (
  call: CallExpression,
  from: number,
  context: LocatorContext,
  config: Parameters<typeof resolveChannelName>[1],
): { resolution: ChannelResolution; unread: ChannelResolution[]; handler: TsNode | undefined } | undefined => {
  const args = call.getArguments();
  const end = args.findIndex((argument, index) => index > from && handsFunction(argument));
  const named = args.slice(from, end < 0 ? args.length : end);
  if (named.length <= 1 && !named.some((argument) => Node.isSpreadElement(argument))) return undefined;
  const read = named.map((argument, offset): ChannelResolution => {
    if (!Node.isSpreadElement(argument)) return channelAt(call, { channelArg: from + offset }, context, config, quoteOf(argument));
    const spread = resolveChannelName(argument.getExpression(), config);
    return isResolved(spread) ? spread : { ...spread, why: spread.why ?? `The names are spread from ${quoteOf(argument.getExpression())}, a list the code does not state.` };
  });
  const resolved = read.filter(isResolved);
  const unread = read.filter((each) => !isResolved(each));
  const [first] = resolved;
  const handler = end < 0 ? undefined : args[end];
  if (first === undefined) return { resolution: unread[0] as ChannelResolution, unread: unread.slice(1), handler };
  const beside = resolved.flatMap((each) => each.beside ?? []);
  return { resolution: { name: first.name, names: [...new Set(resolved.flatMap((each) => each.names))], via: first.via }, unread: [...unread, ...beside], handler };
};

/**
 * A publish read where a caller decided it (P267): the call the broker's
 * client is called with stays the call the shape is read from, and these are
 * the values read at the caller instead of at it.
 */
interface ForwardedReading {
  /** The call the publish is drawn at. */
  readonly site: CallExpression;
  readonly elements: AddressedElement[];
  readonly jobName: string | null | undefined;
  /** Every job the call's entries name, where they name several (P271). */
  readonly jobNames?: readonly string[];
  /**
   * Why a job followed out to here is not read, or not all of it (P304): a
   * name read off an error a package throws, say. A row says so.
   */
  readonly jobUnread?: { readonly text: string; readonly why: string };
  /** What the message is written as there, where it was followed out to it. */
  readonly payload: TsNode | undefined;
  /** A call on the way may run another implementation instead. */
  readonly undecided: boolean;
  /** The functions it was handed out of, innermost first. */
  readonly through: readonly string[];
  /** The calls it was followed out through, innermost first (R209: the instance of a class's own emitter they name). */
  readonly hops: readonly CallExpression[];
  /** The class the broker's call is written in. */
  readonly writtenIn: ClassDeclaration | undefined;
}

/** Whether a description names a unit of work at all. */
const namesJobs = (pattern: CallPattern): boolean => pattern.name !== undefined || pattern.nameArg !== undefined;

/**
 * Where a publish names its units of work: the locators first, then the plain
 * argument. One place for most calls; one per entry for a call that sends a
 * list of jobs, each naming its own (P271). Only places a locator reached.
 */
const jobNamesAt = (call: CallExpression, pattern: CallPattern, context: LocatorContext): TsNode[] => {
  if (pattern.name !== undefined) {
    for (const locator of pattern.name) {
      const reached = locatedSlots(call, locator, context).flatMap((slot) => (slot !== undefined && slot.reached ? [slot.expression] : []));
      if (reached.length > 0) return reached;
    }
    return [];
  }
  const argument = pattern.nameArg === undefined ? undefined : call.getArguments()[pattern.nameArg];
  return argument === undefined ? [] : [argument];
};

/** A unit of work's name as the code writes it, or `null` where it is not written. */
const jobNameOf = (expression: TsNode): string | null => {
  const value = evaluateExpression(expression);
  return value.resolved && typeof value.value === 'string' ? value.value : null;
};

/**
 * The job a call names, and every job where its entries name several (P271):
 * `null` for a name not written where it is read.
 */
const jobsNamed = (expressions: readonly TsNode[]): { jobName: string | null; jobNames?: string[] } => {
  const names = expressions.map(jobNameOf);
  const distinct = [...new Set(names)];
  if (distinct.length === 1) return { jobName: distinct[0] ?? null };
  if (distinct.length > 1 && distinct.every((name): name is string => name !== null)) return { jobName: null, jobNames: distinct.sort() };
  return { jobName: null };
};

/**
 * Folds the jobs a second reading of one publish names into the first's
 * (P298): every name either reads, `jobName` the one where there is one.
 */
const mergeJobs = (meta: Record<string, unknown>, jobName: string | null, jobNames: readonly string[] | undefined): void => {
  const named = (name: unknown, names: unknown): string[] => [
    ...(typeof name === 'string' ? [name] : []),
    ...(Array.isArray(names) ? names.filter((each): each is string => typeof each === 'string') : []),
  ];
  const before = named(meta['jobName'], meta['jobNames']);
  const all = [...new Set([...before, ...named(jobName, jobNames)])].sort();
  if (all.length === before.length) return;
  if (all.length === 1) {
    meta['jobName'] = all[0];
    return;
  }
  meta['jobName'] = null;
  meta['jobNames'] = all;
};

/** Whether a value followed out is several values, not one written with several branches (P286). */
const severalOf = (held: Held): boolean =>
  held.kind === 'several' ||
  (held.kind === 'written' && (held.choices?.length ?? 0) > 1 && !Node.isConditionalExpression(held.expression));

/** The job a value followed out names, or each it may name (P286). */
const jobsHeld = (held: Held | undefined): { jobName: string | null; jobNames?: string[]; jobUnread?: { text: string; why: string } } => {
  // Why it, or some of it, is not read, where it was read off an error a
  // package throws: said in a row, where it would otherwise be left out (P304).
  const why = held?.kind === 'unread' ? held.why : held?.kind === 'written' ? held.partial : undefined;
  const unread = held === undefined || why === undefined || !readOffPackageError(why) ? {} : { jobUnread: { text: quoteOf(held.expression), why } };
  return held?.kind !== 'written' ? { jobName: null, ...unread } : { ...jobsNamed(held.choices ?? [held.expression]), ...unread };
};

/**
 * The jobs a call names where one of them is read off what a `catch` is
 * handed at the broker's call itself (P316): `queue.add(error.jobName)`,
 * walked into the catch as a value followed out to a caller is (P304) -
 * each value its try block throws in the repository, and a row where an
 * error a package throws may be the one caught. `undefined` where none is.
 */
/** The jobs a call names, and why one of them is not read where that is so. */
type CaughtJobs = { jobName: string | null; jobNames?: string[]; jobUnread?: { text: string; why: string } };

const caughtJobs = (
  expressions: readonly TsNode[],
  call: CallExpression,
): CaughtJobs | undefined => {
  if (!expressions.some(readOffCatch)) return undefined;
  const read = expressions.map((expression): CaughtJobs => (readOffCatch(expression) ? jobsHeld(heldValues(expression, [], call)) : jobsNamed([expression])));
  const [one] = read;
  if (one !== undefined && read.length === 1) return one;
  const names = new Set<string>();
  let open = false;
  for (const each of read) {
    if (each.jobNames !== undefined) for (const name of each.jobNames) names.add(name);
    else if (each.jobName !== null) names.add(each.jobName);
    else open = true;
  }
  const jobUnread = read.find((each) => each.jobUnread !== undefined)?.jobUnread;
  const named = [...names].sort();
  const [only] = named;
  const jobs: CaughtJobs = open || only === undefined ? { jobName: null } : named.length === 1 ? { jobName: only } : { jobName: null, jobNames: named };
  return { ...jobs, ...(jobUnread === undefined ? {} : { jobUnread }) };
};

/**
 * What each element of a publish's address waits on, where one of them waits
 * on somebody further out (P267, P286): the place each locator reached for
 * it, followed past what the walk bound and the path it did not take. An
 * element read where the call is written is `undefined`, and stays as it
 * was read. Absent where nothing waits.
 */
const addressesWaiting = (
  call: CallExpression,
  locators: readonly NameLocator[],
  elements: readonly AddressedElement[],
  context: LocatorContext,
): (Held | undefined)[] | undefined => {
  if (elements.length === 0 || elements.every((element) => isResolved(element.resolution))) return undefined;
  const located = locators.map((locator) => locatedSlots(call, locator, context));
  const held = elements.map((element, index): Held | undefined => {
    if (isResolved(element.resolution)) return undefined;
    for (const slots of located) {
      const slot = slots.length === elements.length ? slots[index] : slots.length === 1 && elements.length === 1 ? slots[0] : undefined;
      if (slot === undefined) continue;
      const value = heldValues(slot.expression, slot.reached ? [] : (slot.rest ?? []), call, slot.bound);
      if (waits(value)) return value;
    }
    return undefined;
  });
  return held.some((value) => value !== undefined) ? held : undefined;
};

/** Where a publish's message is written, as its description says. */
const messageAt = (call: CallExpression, pattern: CallPattern, context: LocatorContext): TsNode | undefined => {
  if (pattern.payload !== undefined) {
    const slot = pattern.payload
      .flatMap((locator) => locatedSlots(call, locator, context))
      .find((each) => each !== undefined && each.reached);
    return slot === undefined ? undefined : messageValue(slot.expression);
  }
  return pattern.payloadArg === undefined ? undefined : call.getArguments()[pattern.payloadArg];
};

/**
 * What to do about a channel named by an environment variable.
 *
 * The variable is the one thing the code says, and the value is set by whatever
 * deploys it, so the row names the variable and where its value is: no channel
 * is drawn, because the variable's name is not the channel's.
 */
const environmentHint = (variable: string): string =>
  `The channel is the value of the environment variable ${variable}, which is set where this code is deployed and not in it. ` +
  `Where the code runs in a function whose deployment is read, the linker completes the channel from the value that function is deployed with, and this row goes; ` +
  `it stays when nothing deployed is known to run this code.`;

/** A handler as written: a method of a class, or a function of the repository's own in any spelling. */
type HandlerNode = ClassMethod | NamedFunction['declaration'];

/** The function a handler's parameters and answer are read off. */
const functionLikeOf = (handler: HandlerNode) => {
  if (Node.isMethodDeclaration(handler) || Node.isFunctionDeclaration(handler) || Node.isArrowFunction(handler) || Node.isFunctionExpression(handler)) {
    return handler;
  }
  // A getter or a setter, a class's constructor, or the top of a script, is no handler anything registers.
  if (Node.isGetAccessorDeclaration(handler) || Node.isSetAccessorDeclaration(handler) || Node.isConstructorDeclaration(handler) || Node.isSourceFile(handler)) return undefined;
  // A static block, read as a function of its own (R207), takes nothing.
  if (Node.isClassStaticBlockDeclaration(handler)) return undefined;
  const written = handler.getInitializer();
  return written !== undefined && (Node.isArrowFunction(written) || Node.isFunctionExpression(written)) ? written : undefined;
};

/** The function written in place a handler is, where it is one: an arrow, a function, a method of an object. */
const choosingFunction = (handler: TsNode): TopicHandlerFunction | undefined => {
  let at = handler;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at)) at = at.getExpression();
  return Node.isArrowFunction(at) || Node.isFunctionExpression(at) || Node.isMethodDeclaration(at) ? at : undefined;
};

/** Every adapter that applies: the detected ones plus any described in configuration. */
export const brokerSpecsFor = (ctx: PassContext): BrokerSpec[] => {
  const detected = new Set(ctx.adapters.broker.map((adapter) => adapter.name));
  const specs = brokerAdapters.filter((spec) => detected.has(spec.name));
  const { starters } = ctx.config.adapters;
  return [
    ...specs,
    ...ctx.config.adapters.broker.custom.map(createCustomBrokerAdapter),
    ...(starters.length === 0 ? [] : [createStarterAdapter(starters)]),
  ];
};

/** How many callers a row names before it counts the rest. */
const CALLERS_NAMED = 3;

/** An emitter one class makes for itself and keeps (R203). */
type OwnBus = Extract<BusOwnership, { owner: string }>;

/**
 * The descriptions that apply, with each one a read transport claims (P410):
 * a microservice or client registered with `Transport.NATS` is the NATS
 * description's to read, whether or not the manifest names its package.
 */
const withRegisteredTransports = (specs: BrokerSpec[], transports: NestTransports | undefined): BrokerSpec[] => {
  if (transports === undefined) return specs;
  const read = new Set([...transports.servers, ...transports.clients].flatMap((reading) => (reading.transport === undefined ? [] : [reading.transport])));
  const names = new Set(specs.map((spec) => spec.name));
  // The default's description too wherever the shapes are read at all (R185):
  // a handler on no transport read is TCP's, the manifest naming the
  // framework's transport layer or not (a workspace may hoist it).
  const fallback = specs.some((spec) => spec.registeredTransport?.otherwise === true);
  const claimed = brokerAdapters.filter(
    (spec) =>
      !names.has(spec.name) &&
      ((spec.registeredTransport?.names ?? []).some((name) => read.has(name)) || (!fallback && spec.registeredTransport?.otherwise === true)),
  );
  return claimed.length === 0 ? specs : [...specs, ...claimed];
};

/**
 * What a row says of an address a parameter decides that is still read
 * where it is written (P268): which parameter, and the callers that leave it
 * unread - each with what it hands - or that may run another function.
 */
const decidedByHint = (
  parameter: ParameterDeclaration,
  forwarded: Forwarded,
  drawn: ReadonlySet<TsNode>,
): string => {
  const left = forwarded.calls.filter((hop) => !drawn.has(hop.site));
  const named = left
    .slice(0, CALLERS_NAMED)
    .map((hop) => `${hop.site.getSourceFile().getBaseName()}:${hop.site.getStartLineNumber()} hands ${quoteOf(hop.argument)}`);
  const more = left.length > CALLERS_NAMED ? ` and ${left.length - CALLERS_NAMED} more` : '';
  const why = [
    ...(named.length === 0 ? [] : [`${named.join(', ')}${more}`]),
    ...(forwarded.undecided ? ['a call that may run another function hands it'] : []),
    ...(forwarded.calls.length === 0 && !forwarded.undecided ? ['nothing calls the function'] : []),
  ].join('; ');
  return `What this sends to is chosen by the parameter ${parameter.getName()}, which each caller decides; it is read where a caller writes it, and here ${why}.`;
};

/**
 * Publishing, receiving, and the channels in between.
 *
 * A channel node carries no repository prefix, which is the whole point of it:
 * a producer in one service and a handler in another have to land on the same
 * node for the two to be joined later. A channel whose name cannot be read
 * therefore produces no node at all, only a producer and a row saying which
 * annotation would fix it, because a guessed name would join two services that
 * never speak.
 */
export const extractBrokers = (ctx: PassContext): void => {
  noteUnreadMessages(ctx);
  const detectedSpecs = brokerSpecsFor(ctx);
  // The transports the framework's clients and servers are registered with,
  // read once, where a description reads the shapes they share (P410).
  const transports = detectedSpecs.some((spec) => spec.registeredTransport !== undefined) ? readNestTransports(repoSourceFiles(ctx)) : undefined;
  const specs = withRegisteredTransports(detectedSpecs, transports);
  // Nothing to read with, and no deployed function whose undescribed helper
  // calls are worth naming.
  if (specs.length === 0 && !ctx.entries.some((entry) => ctx.builder.getNode(entry.node.id)?.kind === 'invoke')) return;

  /** Method and channel pairs the code itself already states. */
  const alreadyStatic = new Set<string>();
  /** The consumers a name of what they take was not read of. */
  const takingUnread = new Set<string>();
  /** Calls read, or not, on receivers a client handed back with its package not installed (R206). */
  const handedBack = new HandedBackReads((node) => ctx.fileOf(node));

  /** The brokers the configuration describes (`adapters.broker.custom`), by name. */
  const describedInConfig = new Set(ctx.config.adapters.broker.custom.map((each) => each.name));
  /** Each described broker whose calls a reader built in for an in-process bus reads already, with how many and the first (R203). */
  const redundant = new Map<string, { by: string; calls: number; file: string; line: number }>();
  /**
   * The descriptions a call or a handler is read by, a broker described in
   * the configuration left out where the reader built in for an in-process
   * bus reads it too (R203): read once, by that reader, its channels the
   * service's own - a description written for the emitter before it was read
   * built in (P408) would draw them again on channels of no service. Each
   * one left out is counted, for the row saying the description can go.
   */
  const inProcessFirst = <T extends { spec: BrokerSpec }>(chosen: readonly T[], file: string, line: number): readonly T[] => {
    const builtIn = chosen.find((each) => each.spec.inProcess !== undefined && !describedInConfig.has(each.spec.name));
    if (builtIn === undefined) return chosen;
    for (const left of chosen) {
      if (!describedInConfig.has(left.spec.name)) continue;
      const known = redundant.get(left.spec.name);
      if (known === undefined) redundant.set(left.spec.name, { by: builtIn.spec.name, calls: 1, file, line });
      else known.calls += 1;
    }
    return chosen.filter((each) => !describedInConfig.has(each.spec.name));
  };
  /** One row for each described broker the in-process reader made redundant here (R203). */
  const reportRedundant = (): void => {
    for (const [name, { by, calls, file, line }] of redundant) {
      ctx.report({
        file,
        line,
        reason: 'description-redundant',
        level: 'info',
        message: `the broker ${name} described in adapters.broker.custom matches ${calls} ${calls === 1 ? 'call or handler' : 'calls and handlers'} that ${by}, read built in, reads already (the first here); each is read once, by ${by}`,
        hint: `Remove ${name} from adapters.broker.custom, or narrow it to the calls nothing else reads: ${by} reads these with no configuration, each service's events its own.`,
        symbol: name,
        meta: { description: name, by },
      });
    }
  };
  /** The consumers a handler on several transports is drawn as, one each, by its method (R194), for the annotations on it (R202). */
  const drawnPerTransport = new Map<string, TransportConsumer[]>();
  /**
   * The key a subscription by a pattern wrote, where its channel is drawn
   * under another name - a pattern bound on an exchange of a known type
   * (P411) - so an annotation spelling the key says what the code already
   * says (R202). A fan-out wrote no key it reads.
   */
  const writtenKey = (pattern: SubscriptionPattern | undefined): string | undefined =>
    pattern === undefined || pattern.kind === 'regex' || pattern.via === FANOUT_VIA ? undefined : pattern.text;

  // -------------------------------------------------------------------------
  // The transport a shared client or handler shape is on (P410). A shape every
  // transport of the framework writes the same - `client.emit`,
  // `@EventPattern` - is read by the description that claims the transport
  // its client or server is registered with - TCP's where none is written
  // (R185); where none claims it, or it is not read, by the description that
  // reads it `otherwise`: TCP's, the framework's default.

  /** Each claimed transport, by the description claiming it. */
  const claimedBy = new Map<string, BrokerSpec>();
  for (const spec of specs) for (const name of spec.registeredTransport?.names ?? []) claimedBy.set(name, spec);
  /** The descriptions that read the shared shapes where no claimed transport is read. */
  const otherwise = specs.filter((spec) => spec.registeredTransport?.otherwise === true).map((spec) => spec.name);
  /** A description that reads the shared shapes only on its own transport is in play, so a fallback is worth a row. */
  const onlyOwn = specs.some((spec) => spec.registeredTransport?.otherwise === false);

  /** The descriptions reading the shared shapes where no description claims a transport read. */
  const otherwiseSpecs = specs.filter((spec) => spec.registeredTransport?.otherwise === true);

  /**
   * The descriptions a handler on several transports, every one of them
   * read, is drawn by (R194): each transport's own, a transport no
   * description claims the default's. The handler listens on every server
   * the application connects, so a publish on any of them reaches it.
   */
  const drawnOnEach = (decision: TransportDecision): BrokerSpec[] => {
    const found = new Map<string, BrokerSpec>();
    for (const transport of decision.transports) {
      for (const spec of claimedBy.has(transport) ? [claimedBy.get(transport) as BrokerSpec] : otherwiseSpecs) found.set(spec.name, spec);
    }
    return [...found.values()];
  };

  /**
   * The descriptions a decision gives the shared shapes to, or none where they
   * stay with `otherwise`; a row where that is worth saying. A handler
   * (`several`) on several transports read is drawn on each (R194), and where
   * some are not read, on the read ones, the row naming the rest; a client is
   * registered with one transport, and several is a guess the row says.
   */
  const ownersOf = (
    decision: TransportDecision,
    at: { file: string; line: number; symbol: string },
    subject: string,
    several: boolean,
  ): BrokerSpec[] => {
    const owners = new Set(decision.transports.map((transport) => claimedBy.get(transport)?.name ?? ''));
    const [only] = owners;
    const unread = decision.unread.length > 0;
    if (owners.size === 1 && only !== undefined && only !== '' && !unread) return [claimedBy.get(decision.transports[0] as string) as BrokerSpec];
    const claimed = [...owners].some((owner) => owner !== '');
    // Read whole, and claimed by none: a transport no description owns yet,
    // read under the default's description with nothing to say.
    if (!claimed && !unread && decision.transports.length > 0) return [];
    // Nothing read at all is the framework's default, said only where a
    // description reading its own transport alone is in play; a transport
    // written and not read is always said (R185): the default is a guess there.
    if (!onlyOwn && !claimed && !unread) return [];
    // A handler on several transports, every one read: drawn on each, nothing to say (R194).
    if (several && !unread && owners.size > 1) return drawnOnEach(decision);
    // Some read and some not: drawn on the read ones, the rest said (R194).
    const partly = several && unread && claimed;
    const said =
      owners.size > 1 || (unread && decision.transports.length > 0)
        ? `is on several transports (${[...decision.transports, ...decision.unread.map((text) => `${text}, not read`)].join(', ')})`
        : unread
          ? `is on the transport ${decision.unread.join(' or ')}, which is not read (${decision.why})`
          : `is on no transport this reads (${decision.why})`;
    const drawn = partly ? drawnOnEach(decision) : [];
    ctx.report({
      file: at.file,
      line: at.line,
      reason: 'nest-transport-unread',
      level: 'info',
      message: partly
        ? `${subject} ${said}; it is drawn on ${decision.transports.join(' and ')}, and nothing is drawn for the transport not read.`
        : `${subject} ${said}; it is read under ${otherwise.join(' and ')}, the transport the framework takes where none is written.`,
      hint: 'Register the client, or create the microservice, with a transport written as Transport.<NAME> in place or in a constant, so its messages are drawn on the transport that carries them.',
      symbol: at.symbol,
    });
    return drawn;
  };

  /** Whether a description reads a shape here, given the descriptions the transport there gives the shared shapes to. */
  const transportAllows = (spec: BrokerSpec, pattern: object, owners: () => readonly BrokerSpec[]): boolean => {
    if (transports === undefined || !isSharedByTransports(pattern)) return true;
    const claimed = owners();
    return claimed.length === 0 ? spec.registeredTransport?.otherwise === true : claimed.some((each) => each.name === spec.name);
  };

  /** Each publishing call's owner, decided once: a client is on one transport. */
  const callOwners = new Map<CallExpression, readonly BrokerSpec[]>();
  const ownerAtCall = (call: CallExpression, owner: ClassDeclaration | undefined, file: string, symbol: string): readonly BrokerSpec[] => {
    const known = callOwners.get(call);
    if (known !== undefined) return known;
    const receiver = receiverOf(call);
    const provider = owner !== undefined && Node.isPropertyAccessExpression(receiver) ? ctx.di.lookup(owner, receiver.getName())?.parameter : undefined;
    const decision = clientTransport(transports as NestTransports, receiver, owner, provider);
    const found = ownersOf(decision, { file, line: lineColOf(call).line, symbol }, `The client ${quoteOf(receiver, 40)}`, false);
    callOwners.set(call, found);
    return found;
  };

  /** Each decorated handler's owners - one per transport it is drawn on (R194) - and what its decorator and servers say, decided once. */
  const handlerOwners = new Map<MethodDeclaration, { owners: readonly BrokerSpec[]; decision: TransportDecision }>();
  const ownerAtHandler = (method: MethodDeclaration, decorator: string, file: string, symbol: string): { owners: readonly BrokerSpec[]; decision: TransportDecision } => {
    const known = handlerOwners.get(method);
    if (known !== undefined) return known;
    const entry = ctx.entries.find((each) => each.handlerMethod === method);
    const entryTransport = entry === undefined ? undefined : ctx.builder.getNode(entry.node.id)?.meta?.['transport'];
    const decision = handlerTransport(transports as NestTransports, method, decorator, entryTransport);
    const found = { owners: ownersOf(decision, { file, line: lineColOf(method).line, symbol }, `The handler ${symbol}`, true), decision };
    handlerOwners.set(method, found);
    return found;
  };

  /**
   * What a handler's decision says to one description drawing it: where it is
   * drawn on several transports, the options of the servers of that
   * description's own transports alone (R194) - a queue group of the NATS
   * server is not the RMQ server's queue.
   */
  const decisionFor = (method: MethodDeclaration, spec: BrokerSpec): TransportDecision | undefined => {
    const found = handlerOwners.get(method);
    if (found === undefined) return undefined;
    if (found.owners.length < 2) return found.decision;
    const names = found.decision.transports.filter((transport) => (claimedBy.get(transport) ?? otherwiseSpecs.find((each) => each.name === spec.name))?.name === spec.name);
    return narrowedTo(found.decision, names);
  };

  /** Whether a handler is drawn on several transports, each consumer then its transport's own (R194). */
  const onSeveral = (method: MethodDeclaration): boolean => (handlerOwners.get(method)?.owners.length ?? 0) > 1;

  /** The group a description's option names in the options read beside a handler: its extras first, then its server's. */
  const groupIn = (spec: BrokerSpec, decision: TransportDecision): string | undefined => {
    const option = spec.registeredTransport?.groupOption;
    if (option === undefined) return undefined;
    for (const options of decision.options) {
      const group = optionString(options, option);
      if (group !== undefined) return group;
    }
    return undefined;
  };

  /**
   * One subscription's channels as its transport spells them (P410): each
   * name the filter it is drawn on, its pattern where a segment is a
   * wildcard, and the group a shared subscription names.
   */
  const subscribedNames = (
    spec: BrokerSpec,
    names: readonly string[],
    at?: PatternsAt,
    binding?: Binding,
  ): Subscribed[] => {
    // A transport binding on exchanges reads a key by its exchange's type;
    // the binding not read, a pattern only as a guess (P411).
    const read = binding ?? (spec.subscriptionSpelling?.exchange === undefined ? undefined : bindingUnread('the exchange the subscription is bound on is not read'));
    if (read === undefined) {
      return names.map((name) => {
        const guess = spec.subscriptionSpelling === undefined && spec.guessesPatterns === true && at?.off !== true ? guessedSpelling(name) : undefined;
        return guess === undefined
          ? readSubscribed(spec.subscriptionSpelling, name, spec.name, at)
          : readSubscribed(guess.spelling, name, spec.name, { ...at, assumed: at?.assumed ?? guess.assumed });
      });
    }
    if (read.route === 'every') {
      const every = fanoutOf(spec, read.exchange);
      return every === undefined ? names.map((name) => ({ name })) : [every];
    }
    if (read.route !== 'pattern') return names.map((name) => readSubscribed(spec.subscriptionSpelling, name, spec.name, { off: true }));
    return names.map((name) => {
      const subscribed = readSubscribed(spec.subscriptionSpelling, name, spec.name, read.bound);
      // A pattern on an exchange of a known type is that exchange's, and no
      // name: drawn apart from the channel a publish to a key spelled the same
      // lands on - `order.*` written whole - so that publish is one a
      // pattern selects. A guess keeps the key's own channel: the exchange may
      // compare it whole.
      const { exchange, assumed } = read.bound;
      return subscribed.pattern === undefined || exchange === undefined || assumed !== undefined ? subscribed : { ...subscribed, name: boundName(subscribed.name, exchange) };
    });
  };

  /**
   * A binding on a fanout exchange (P411): every publish to the exchange
   * reaches it, whatever its key, drawn once as the pattern selecting every
   * name of the exchange, joined `via: fanout`.
   */
  const fanoutOf = (spec: BrokerSpec, exchange: string): Subscribed | undefined => {
    const syntax = spec.subscriptionSpelling?.pattern;
    if (syntax?.kind !== 'segments') return undefined;
    const every = syntax.many ?? syntax.one;
    return {
      name: boundName(every, exchange),
      pattern: {
        kind: 'segments',
        text: every,
        delimiter: syntax.delimiter,
        one: syntax.one,
        many: every,
        manyAt: 'anywhere',
        manyMayBeEmpty: true,
        scope: { adapter: spec.name, exchange },
        via: FANOUT_VIA,
      },
    };
  };

  /**
   * How a framework handler's names are read on a transport whose server has
   * an option turning patterns on (P409, Redis's `wildcards`): from its extras
   * or its server's options; taken as on, saying so, where the options are not
   * read; off where they say nothing. Undefined where the transport has no
   * such option, and its handlers are read as any subscription is.
   */
  const handlerPatterns = (spec: BrokerSpec, decision: TransportDecision | undefined): PatternsAt | undefined => {
    const option = spec.subscriptionSpelling?.handlersOption;
    if (option === undefined) return undefined;
    if (decision === undefined) return { off: true };
    for (const options of decision.options) {
      const value = optionBoolean(options, option);
      if (value === true) return {};
      if (value === false) return { off: true };
      if (value === 'unread') return { assumed: `the server's ${option} option is not read (${quoteOf(options)}); taken as on` };
    }
    const [hidden] = decision.unreadOptions;
    return hidden === undefined ? { off: true } : { assumed: `the server's options are not read (${hidden}), so neither is ${option}; taken as on` };
  };

  /** A subscription by a pattern with a part not read: kept as a name, joined only to the same spelling (P409). */
  const reportUnreadPattern = (subscribed: readonly Subscribed[], written: TsNode | undefined, file: string, line: number, symbol: string, adapter: string): void => {
    if (!subscribed.some((each) => each.unread === true)) return;
    const text = written === undefined ? (subscribed.find((each) => each.unread === true)?.name ?? '') : quoteOf(written);
    ctx.report({
      file,
      line,
      reason: 'pattern-unreadable',
      message: `${symbol} subscribes by the pattern ${text}, and a part of it is not read`,
      hint: 'A part of the pattern is worked out when the code runs, so which channels it selects is not known; it is kept as a channel of that spelling. Write the pattern as a literal or a const.',
      symbol,
      adapter,
    });
  };

  /** A subscription by a regular expression built from something not read (P412): joined to nothing, said once each. */
  const reportUnreadRegexes = (unread: readonly string[], file: string, line: number, symbol: string, adapter: string): void => {
    for (const text of unread) {
      ctx.report({
        file,
        line,
        reason: 'pattern-unreadable',
        message: `${symbol} subscribes by the regular expression ${text}, which is not read`,
        hint: 'The regular expression is built from a value worked out when the code runs, so which topics it selects is not known; nothing is drawn for it. Write it as a literal, a const holding one, or new RegExp with arguments the code states.',
        symbol,
        adapter,
      });
    }
  };

  /** The channel a binding on an exchange is drawn on where it is no name a publish writes: `order.* (exchange orders)`. */
  const boundName = (key: string, exchange: string): string => `${key} (exchange ${exchange})`;

  /** The exchanges each description that binds on them finds declared in this repository, read once (P411). */
  const exchangeTypes = new Map<ExchangeRouting, ExchangeTypes>();
  const exchangeTypesOf = (spec: BrokerSpec, routing: ExchangeRouting): ExchangeTypes => {
    const known = exchangeTypes.get(routing);
    if (known !== undefined) return known;
    const read = readExchangeTypes(repoSourceFiles(ctx), routing, transports?.servers ?? [], spec.subscriptionSpelling?.handlersOption);
    exchangeTypes.set(routing, read);
    return read;
  };

  /** The bindings of queues to exchanges each description that reads them finds in this repository, read once (P417). */
  const queueBindings = new Map<ExchangeRouting, QueueBinding[]>();
  const queueBindingsOf = (routing: ExchangeRouting): QueueBinding[] => {
    const known = queueBindings.get(routing);
    if (known !== undefined) return known;
    const read = readQueueBindings(repoSourceFiles(ctx), routing);
    queueBindings.set(routing, read);
    return read;
  };
  /** The bindings joined to a consumer of their queue; the rest whose queue is not read are said at the end (P417). */
  const joinedBindings = new Set<CallExpression>();
  /** The descriptions a binding was read as a guess for, on an exchange this repository declares nowhere (R201). */
  const undeclaredSpecs = new Set<BrokerSpec>();
  /**
   * Per `consumes` edge drawn below: each guess that drew it, by its exchange,
   * with what it drew it with (R212), and what every other reading drew it
   * with (R208).
   */
  const drawnBy = new Map<string, { guesses: Map<string, Record<string, unknown>>; beside?: Record<string, unknown> }>();
  /**
   * Draws a consumer's `consumes` edge, keeping apart what a guess on an
   * exchange declared nowhere here drew it with and what any other reading
   * did (R208): where both drew one edge, it carries the other readings' meta
   * under `EXCHANGE_UNDECLARED_BESIDE_META`, so that the linker, taking the
   * guess back, keeps the edge as they drew it. Where guesses on two
   * exchanges drew it, each keeps its own mark under
   * `EXCHANGE_UNDECLARED_MARKS_META` (R212), so that taking one back leaves
   * the other's.
   */
  const addConsumes = (edge: GraphEdge, guess: string | undefined): void => {
    const stored = ctx.builder.addEdge(edge);
    const key = `${edge.from} ${edge.to}`;
    const known = drawnBy.get(key) ?? { guesses: new Map<string, Record<string, unknown>>() };
    const own = edge.meta ?? {};
    if (guess === undefined) known.beside = { ...own, ...known.beside };
    else if (!known.guesses.has(guess)) known.guesses.set(guess, own);
    drawnBy.set(key, known);
    if (known.guesses.size === 0) return;
    stored.meta = {
      ...stored.meta,
      ...(known.beside === undefined ? {} : { [EXCHANGE_UNDECLARED_BESIDE_META]: known.beside }),
      ...(known.guesses.size < 2
        ? {}
        : { [EXCHANGE_UNDECLARED_MARKS_META]: [...known.guesses].map(([exchange, meta]): GuessMark => ({ exchange, meta })) }),
    };
  };

  /**
   * What this repository says of its exchanges and queue bindings, kept on its
   * own node for the linker to read across services (R201): every exchange it
   * declares with what is read of its type, every binding of a queue read by
   * its name, and how its transport spells a key's words. Nothing where it
   * declares and binds nothing and guessed no binding's exchange.
   */
  const recordExchangeFacts = (): void => {
    const exchanges: DeclaredExchange[] = [];
    const bindings: RecordedQueueBinding[] = [];
    const spellings: KeySpelling[] = [];
    const between: RecordedExchangeBinding[] = [];
    for (const spec of specs) {
      const routing = spec.subscriptionSpelling?.exchange;
      const syntax = spec.subscriptionSpelling?.pattern;
      if (routing === undefined) continue;
      for (const [exchange, declared] of [...exchangeTypesOf(spec, routing)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const route = declared.type === undefined ? undefined : routing.types[declared.type];
        exchanges.push({
          adapter: spec.name,
          exchange,
          ...(declared.type === undefined ? {} : { type: declared.type }),
          ...(route === undefined ? {} : { route }),
          ...(declared.why === undefined ? {} : { why: declared.why }),
        });
      }
      for (const binding of routing.bindings === undefined ? [] : queueBindingsOf(routing)) {
        if (binding.queue === undefined || !('name' in binding.queue)) continue;
        bindings.push({
          adapter: spec.name,
          queue: binding.queue.name,
          exchange: binding.exchange ?? null,
          exchangeText: binding.exchangeText,
          key: binding.key ?? null,
          keyText: binding.keyText,
          file: ctx.fileOf(binding.call),
          line: lineColOf(binding.call).line,
        });
      }
      between.push(...readExchangeBindings(repoSourceFiles(ctx), routing).map((each) => ({ adapter: spec.name, ...each })));
      if (syntax?.kind === 'segments') {
        spellings.push({
          adapter: spec.name,
          channelKind: spec.channelKind,
          delimiter: syntax.delimiter,
          one: syntax.one,
          ...(syntax.many === undefined ? {} : { many: syntax.many }),
          manyAt: syntax.manyAt,
          manyMayBeEmpty: syntax.manyMayBeEmpty,
          ...(syntax.hiddenFirst === undefined ? {} : { hiddenFirst: syntax.hiddenFirst }),
        });
      }
    }
    if (exchanges.length === 0 && bindings.length === 0 && between.length === 0 && undeclaredSpecs.size === 0) return;
    const facts: ExchangeFacts = {
      ...(exchanges.length === 0 ? {} : { exchanges }),
      ...(bindings.length === 0 ? {} : { bindings }),
      ...(spellings.length === 0 ? {} : { spellings }),
      ...(between.length === 0 ? {} : { between }),
    };
    ctx.builder.addNode({ id: `repo:${ctx.repo}`, type: 'repo', label: ctx.repo, repo: ctx.repo, meta: { [EXCHANGE_FACTS_META]: facts } });
  };

  /** Where a binding is written, for a row. */
  const bindingPlace = (binding: QueueBinding): string => `${ctx.fileOf(binding.call)}:${lineColOf(binding.call).line}`;

  /**
   * What a consumer of a queue takes through the queue's bindings (P417):
   * each binding read by its exchange's type, as a decorator's binding is - a
   * pattern scoped to a topic exchange, a name on a direct one, every publish
   * to a fanout one. A binding whose exchange is not read keeps its key as a
   * name, a pattern only as a guess; one whose key is not read is joined to
   * nothing. Each says so in a row.
   */
  const boundSubscribed = (
    spec: BrokerSpec,
    routing: ExchangeRouting,
    queue: QueueRead | undefined,
    queueText: string,
    at: { file: string; line: number; symbol: string; consumer: string },
  ): {
    subscribed: Array<{ subscribed: Subscribed; exchange?: string; key?: string; undeclared?: string }>;
    exchanges: string[];
    undeclared: UndeclaredBinding[];
    exchangeUnread: boolean;
    /** A binding whose key is not read, on no exchange another service may declare: what comes by it is not known. */
    keyUnread: boolean;
  } => {
    const subscribed: Array<{ subscribed: Subscribed; exchange?: string; key?: string; undeclared?: string }> = [];
    const exchanges = new Set<string>();
    // The bindings on an exchange this repository declares nowhere (R201), and whether one's exchange is not read.
    const undeclared: UndeclaredBinding[] = [];
    let exchangeUnread = false;
    let keyUnread = false;
    const said = queueSaid(queue, queueText);
    const unread = (binding: QueueBinding, what: string, meta?: Record<string, unknown>): void =>
      ctx.report({
        file: at.file,
        line: at.line,
        reason: 'queue-binding-unread',
        level: 'info',
        message: `${at.symbol} consumes the queue ${said}, which ${bindingPlace(binding)} binds ${what}`,
        hint: "Write the binding's exchange and key as literals or consts, so what the binding routes to the queue is read by the exchange's type.",
        symbol: at.symbol,
        adapter: spec.name,
        // A row another service may answer stays one of its own, not folded with the rest, so the linker can find it (R208).
        ...(meta === undefined ? {} : { meta, sites: 1 }),
      });
    for (const binding of bindingsOf(queueBindingsOf(routing), queue)) {
      joinedBindings.add(binding.call);
      if (binding.exchange === undefined) {
        exchangeUnread = true;
        keyUnread ||= binding.key === undefined;
        unread(
          binding,
          binding.key === undefined
            ? `on the exchange ${binding.exchangeText} by the key ${binding.keyText}, neither of which is read: it is joined to nothing`
            : `on the exchange ${binding.exchangeText}, which is not read: its key is joined as a name, and as a pattern only as a guess`,
        );
        if (binding.key === undefined) continue;
        const guessed = bindingUnread(`the exchange the queue ${said} is bound on (${binding.exchangeText}) is not read`);
        for (const each of subscribedNames(spec, [keyAddress(binding.key, undefined) ?? []].flat(), undefined, guessed)) subscribed.push({ subscribed: each, key: binding.key });
        continue;
      }
      const read = bindingOn(binding.exchange, exchangeTypesOf(spec, routing), routing);
      if (read.route !== 'every' && binding.key === undefined) {
        // On an exchange this repository declares nowhere the key may not
        // matter: another service may declare the exchange fanout (R208).
        const guessOn = read.route === 'pattern' ? read.undeclared : undefined;
        // The linker says it of such an exchange, once every service is read.
        keyUnread ||= guessOn === undefined;
        const place = bindingPlace(binding);
        if (guessOn !== undefined) {
          undeclaredSpecs.add(spec);
          undeclared.push({ exchange: guessOn, key: null, keyText: binding.keyText, at: place, ...(queue !== undefined && 'name' in queue ? { queue: queue.name } : {}) });
        }
        unread(
          binding,
          `on the exchange ${binding.exchange} by the key ${binding.keyText}, which is not read: it is joined to nothing`,
          guessOn === undefined ? undefined : { [EXCHANGE_UNDECLARED_META]: guessOn, at: place, consumer: at.consumer },
        );
        continue;
      }
      exchanges.add(binding.exchange);
      if (read.route === 'headers') {
        ctx.report({
          file: at.file,
          line: at.line,
          reason: 'exchange-by-headers',
          level: 'info',
          message: `${at.symbol} consumes the queue ${said}, bound on the exchange ${binding.exchange}, which routes by the message's headers: it is joined by its key as written.`,
          hint: "Which messages reach the handler is decided by the headers a publish sets and the binding's arguments, not by the key; check them where the join matters.",
          symbol: at.symbol,
        });
      }
      const names = read.route === 'every' || binding.key === undefined ? [] : [keyAddress(binding.key, binding.exchange) ?? []].flat();
      const guessOn = read.route === 'pattern' ? read.undeclared : undefined;
      if (guessOn !== undefined && binding.key !== undefined) {
        undeclaredSpecs.add(spec);
        undeclared.push({ exchange: guessOn, key: binding.key, ...(queue !== undefined && 'name' in queue ? { queue: queue.name } : {}) });
      }
      for (const each of subscribedNames(spec, names, undefined, read)) {
        subscribed.push({
          subscribed: each,
          exchange: binding.exchange,
          ...(binding.key === undefined || read.route === 'every' ? {} : { key: binding.key }),
          ...(guessOn === undefined ? {} : { undeclared: guessOn }),
        });
      }
    }
    return { subscribed, exchanges: [...exchanges].sort(), undeclared, exchangeUnread, keyUnread };
  };

  /**
   * The bindings no consumer was joined to whose queue is not read (P417): a
   * name held in a variable no consumer in the same function or class reads.
   * A binding of a queue read by its name and consumed nowhere here needs no
   * row: its consumer may be in another service.
   */
  const reportLoneBindings = (): void => {
    for (const spec of specs) {
      const routing = spec.subscriptionSpelling?.exchange;
      if (routing?.bindings !== undefined) queueBindingsOf(routing);
    }
    for (const bindings of queueBindings.values()) {
      for (const binding of bindings) {
        if (joinedBindings.has(binding.call) || (binding.queue !== undefined && 'name' in binding.queue)) continue;
        const file = ctx.fileOf(binding.call);
        const symbol = quoteOf(binding.call);
        ctx.report({
          file,
          line: lineColOf(binding.call).line,
          reason: 'queue-binding-unread',
          level: 'info',
          message: `A binding of the queue ${queueSaid(binding.queue, binding.queueText)} to the exchange ${binding.exchange ?? binding.exchangeText} is joined to no consumer: the queue's name is not read, and no consumer in the same function or class reads the same variable`,
          hint: "Name the queue with a literal or a const, or bind it in the function or class that consumes it, so the binding's consumer is known.",
          symbol,
        });
      }
    }
  };

  /**
   * How a decorated handler's binding reads its key (P411): by the type of
   * the exchange its decorator names, or - for a handler of the framework's
   * transport - by whether its server turns patterns on (`at`, P409) and the
   * exchange type its options name.
   */
  const bindingAt = (spec: BrokerSpec, routing: ExchangeRouting, pattern: ConsumerPattern, method: MethodDeclaration, at: PatternsAt | undefined): Binding => {
    if (pattern.exchange !== undefined) {
      const site = getDecorator(method, pattern.decorator);
      const read = site === undefined ? undefined : channelAt(site, { channel: pattern.exchange, channelArg: -1 }, {}, ctx.config, quoteOf(site));
      const [exchange] = read !== undefined && isResolved(read) ? read.names : [];
      if (read === undefined || !isResolved(read) || read.names.length !== 1 || exchange === undefined) {
        // Written and not read, the consumer says `exchange: null` (R201).
        const written = site !== undefined && read !== undefined && !isResolved(read) && locatedExpressions(site, pattern.exchange).length > 0;
        return bindingUnread('the exchange the binding is on is not read, or not written', written);
      }
      return bindingOn(exchange, exchangeTypesOf(spec, routing), routing);
    }
    if (isSharedByTransports(pattern) && at !== undefined && routing.server !== undefined) {
      return serverBinding(at, decisionFor(method, spec)?.options ?? [], routing.server, routing);
    }
    return bindingUnread('the exchange the binding is on is not read');
  };

  /** A channel drawn for a pattern says so, as the edge onto its consumer does. */
  const markPattern = (channel: GraphNode, pattern: SubscriptionPattern | undefined): void => {
    if (pattern !== undefined && channel.meta?.[SUBSCRIBED_PATTERN_META] === undefined) channel.meta = { ...channel.meta, [SUBSCRIBED_PATTERN_META]: pattern };
  };

  /**
   * The classes of this repository a publish or a write was read through
   * (P299): the class the broker's call is written in and each class it
   * extends, by file and name. A data layer the data reader found nothing
   * read through - a repository whose store is a broker's, a table written
   * through a client of the SDK - was read here, and its row goes.
   */
  const readThrough = new Set<string>();
  const noteReadThrough = (call: CallExpression): void => {
    let current: ClassDeclaration | undefined = call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    for (let depth = 0; current !== undefined && depth < 8; depth += 1) {
      const name = current.getName();
      if (name !== undefined) readThrough.add(`${ctx.fileOf(current)}#${name}`);
      current = current.getBaseClass();
    }
  };

  /**
   * The channel a name lands on. A bus that lives in one process keeps its
   * channels to the service (P408): the id carries the service, the node the
   * name and the service apart, and a symbol's channel says no pattern
   * selects it.
   */
  const channelNodeOf = (name: string, spec: BrokerSpec, file: string, line: number, via?: ChannelVia, ownBus?: OwnBus): GraphNode => {
    const inProcess = spec.inProcess !== undefined;
    const id = inProcess ? makeInProcessChannelId(name, ctx.repo, ownBus?.owner, ownBus?.instance) : makeChannelId(name);
    const existing = ctx.builder.getNode(id);
    const adapters = new Set([
      ...((existing?.meta?.['adapters'] as string[] | undefined) ?? []),
      spec.name,
    ]);
    const own = {
      ...(inProcess
        ? {
            [IN_PROCESS_CHANNEL_META]: {
              service: ctx.repo,
              name,
              ...(ownBus === undefined ? {} : { owner: ownBus.owner }),
              ...(ownBus?.instance === undefined ? {} : { instance: ownBus.instance }),
            },
          }
        : {}),
      ...(inProcess && via === 'symbol' ? { [TOKEN_NAME_META]: 'a symbol, which the bus compares by identity: one segment to a pattern, equal to no literal' } : {}),
    };
    const node = ctx.builder.addNode({
      id,
      type: 'channel',
      label: name,
      repo: ctx.repo,
      file,
      line,
      meta: { channelKind: spec.channelKind, adapters: [...adapters], ...own },
    });
    node.meta = { ...node.meta, adapters: [...adapters], ...own };
    return node;
  };

  /**
   * Which emitter a call on each in-process bus goes through (R203): the
   * service's, or one a class makes for itself and keeps.
   */
  const busReaders = new Map<BrokerSpec, ReturnType<typeof busReader>>();
  const busReaderOf = (spec: BrokerSpec): ReturnType<typeof busReader> | undefined => {
    if (spec.inProcess === undefined) return undefined;
    const known = busReaders.get(spec);
    if (known !== undefined) return known;
    const made = busReader(spec.inProcess, (node) => ctx.fileOf(node));
    busReaders.set(spec, made);
    return made;
  };
  /** The rows already said of an emitter whose sharing is not read, one each. */
  const busesSaid = new Set<string>();
  /**
   * The class's own emitter a call on this receiver goes through (R203), or
   * `undefined` for the service's bus; where which one is not read, the
   * service's, said in a row once.
   */
  const ownBusAt = (spec: BrokerSpec, receiver: TsNode, file: string, line: number, symbol: string): OwnBus | undefined => {
    const found: BusOwnership | undefined = busReaderOf(spec)?.ofReceiver(receiver);
    if (found === undefined) return undefined;
    if ('owner' in found) return found;
    if (found.unread !== undefined && !busesSaid.has(found.unread)) {
      busesSaid.add(found.unread);
      ctx.report({
        file,
        line,
        reason: 'bus-instance-unread',
        message: `${symbol}: ${found.unread}`,
        hint: "An emitter a class makes and keeps is that class's own, its events joined inside it alone; this one may be shared, so its events are read as the service's bus, joined to every listener of the name in the service. Keep the emitter in the class, or inject the service's.",
        symbol,
        adapter: spec.name,
      });
    }
    return undefined;
  };

  /**
   * The emitter a call read at its callers goes through (R209): where it is a
   * class's own, the instance the calls it was followed out through name,
   * where they tell one apart, or why not; else as it was.
   */
  const onInstance = (spec: BrokerSpec, own: OwnBus | undefined, hops: readonly CallExpression[] | undefined): OwnBus | undefined => {
    if (own === undefined || hops === undefined) return own;
    const found = busReaderOf(spec)?.instanceAt(own, hops);
    return found === undefined ? own : { ...own, ...found };
  };
  /**
   * The emitters a call goes through, each its own (R211): as `onInstance`
   * reads it; where that leaves it the class's, the instances the method it
   * is written in - or the one the outermost call it was followed out
   * through is written in - is called on from outside the class, where each
   * is told apart. Otherwise the one: the class's, saying why where a call
   * from outside is on an instance not told apart (R214).
   */
  const onInstances = (spec: BrokerSpec, own: OwnBus | undefined, hops: readonly CallExpression[] | undefined, at: TsNode): ReadonlyArray<OwnBus | undefined> => {
    const one = onInstance(spec, own, hops);
    if (one === undefined || one.instance !== undefined || one.instanceUnread !== undefined) return [one];
    const from = hops === undefined || hops.length === 0 ? at : (hops[hops.length - 1] as CallExpression);
    const found = busReaderOf(spec)?.instancesThrough(one, from);
    if (found === undefined) return [one];
    return 'instanceUnread' in found ? [{ ...one, instanceUnread: found.instanceUnread }] : found.instances.map((instance) => ({ ...one, instance }));
  };
  /** The meta an edge read through an instance not told apart carries (R209). */
  const instanceMeta = (own: OwnBus | undefined): Record<string, string> =>
    own?.instanceUnread === undefined ? {} : { [BUS_INSTANCE_UNREAD_META]: own.instanceUnread };

  /**
   * The settings of each bus that lives in one process, read once per service
   * (P408) - leaving out the emitters classes make for themselves - and once
   * per class's own emitter, off its own construction (R203).
   */
  const busSettings = new Map<string, BusSettings>();
  const settingsOf = (spec: BrokerSpec, own?: OwnBus): BusSettings | undefined => {
    if (spec.inProcess === undefined) return undefined;
    const key = `${spec.name}\u0000${own?.owner ?? ''}`;
    const known = busSettings.get(key);
    if (known !== undefined) return known;
    const reader = busReaderOf(spec);
    const read = readBusSettings(repoSourceFiles(ctx), spec.inProcess, (node) => ctx.fileOf(node), (maker) =>
      own === undefined ? reader?.ownerOfMaker(maker) === undefined : own.makers.some((each) => sameNode(each, maker)),
    );
    busSettings.set(key, read);
    return read;
  };

  /**
   * The meta an edge to a channel carries where the name is a pattern on its
   * bus (P408) - `key` the subscribing or the publishing side - with the same
   * pattern marked on the channel; `undefined` for a plain name.
   */
  const patternMeta = (
    channel: GraphNode,
    spec: BrokerSpec,
    name: string,
    via: ChannelVia | undefined,
    key: typeof SUBSCRIBED_PATTERN_META | typeof PUBLISHED_PATTERN_META,
    own?: OwnBus,
  ): Record<string, SubscriptionPattern> | undefined => {
    const settings = settingsOf(spec, own);
    if (spec.inProcess === undefined || settings === undefined || via === undefined) return undefined;
    const pattern = patternOfName(name, via, spec.inProcess, settings, {
      adapter: spec.name,
      service: ctx.repo,
      ...(own === undefined ? {} : { bus: own.owner }),
      ...(own?.instance === undefined ? {} : { instance: own.instance }),
    });
    if (pattern === undefined) return undefined;
    if (channel.meta?.[key] === undefined) channel.meta = { ...channel.meta, [key]: pattern };
    return { [key]: pattern };
  };

  /**
   * The one name a list handed as an in-process event's name stands for
   * (P408 D1), as a resolution: the list's segments joined, or its text, by
   * the bus's settings; a refusal saying why where neither is sure.
   * `undefined` where the argument is no list, or the bus reads none.
   */
  const listedName = (spec: BrokerSpec, argument: TsNode | undefined, own?: OwnBus): ChannelResolution | undefined => {
    const bus = spec.inProcess;
    const settings = settingsOf(spec, own);
    if (bus?.listName === undefined || settings === undefined || argument === undefined) return undefined;
    const read = listAt(argument);
    if (read === undefined) return undefined;
    const text = quoteOf(argument);
    const named = 'unread' in read ? read : nameOfList(read.list, bus, settings);
    if ('name' in named) return { name: named.name, names: [named.name], via: 'const' };
    return { unresolved: 'channel-dynamic', text, why: `${named.unread.charAt(0).toUpperCase()}${named.unread.slice(1)}.` };
  };

  /**
   * Whether a listener on an in-process event is drawn on its channel (P408
   * D1): one on a symbol, which the bus with wildcards on never registers, is
   * not - a row says so - and one whose bus's wildcards are not read is, with
   * the doubt to say on its edge.
   */
  const listenerDrawn = (spec: BrokerSpec, name: string, via: ChannelVia | undefined, file: string, line: number, symbol: string, own?: OwnBus): { doubt?: string } | undefined => {
    const settings = settingsOf(spec, own);
    if (spec.inProcess === undefined || settings === undefined || via !== 'symbol') return {};
    const verdict = tokenListener(spec.inProcess, settings, name);
    if ('never' in verdict) {
      ctx.report({
        file,
        line,
        reason: 'pattern-unreadable',
        message: `${symbol} listens on ${name}, which is never registered: ${verdict.never}`,
        hint: `${verdict.never.charAt(0).toUpperCase()}${verdict.never.slice(1)}. It is joined to nothing, and hears nothing when the code runs. Listen on a name written as text, or turn the emitter's wildcards off.`,
        symbol,
        adapter: spec.name,
      });
      return undefined;
    }
    return verdict.doubt === undefined ? {} : { doubt: verdict.doubt };
  };

  const reportChannel = (
    resolution: ChannelResolution,
    file: string,
    line: number,
    site: RowSite,
    decidedBy?: string,
  ): void => {
    if (isResolved(resolution)) return;
    const { lookup } = resolution;
    ctx.report({
      file,
      line,
      reason: resolution.unresolved,
      hint:
        resolution.variable !== undefined
          ? `${environmentHint(resolution.variable)}${resolution.why === undefined ? '' : ` ${resolution.why}`}`
          : decidedBy !== undefined
            ? `${decidedBy} Hand it a name the code states, or annotate ${site.named} with the channels it may use.`
            : lookup !== undefined
            ? `${resolution.text} is looked up in ${lookup.collection} by ${lookup.key}, a key worked out when the code runs, in a collection the code fills when it runs, so which channel it is is written nowhere. ` +
              `Send to an address the code or the deployment states, or annotate ${site.named} with the channels it may use.`
            : resolution.why !== undefined
            ? `${resolution.why} Annotate ${site.named} with the channel it uses.`
            : `The channel name cannot be read here. Annotate ${site.named} with the channel it uses.`,
      ...rowAbout(site, resolution.text),
      ...(resolution.variable === undefined && resolution.settings === undefined
        ? {}
        : {
            meta: {
              ...(resolution.variable === undefined ? {} : { variable: resolution.variable }),
              ...(resolution.settings === undefined ? {} : { settings: resolution.settings }),
            },
          }),
    });
  };

  /**
   * Whether the entry reader has already refused this handler's decorator.
   *
   * A pattern decorator's argument is read once, by the framework's entry
   * reader, and a consumer reuses that reading as its channel name (D1). Where
   * the entry reader could not read it, it has written a row at the handler
   * saying so, and the consumer, having read the same argument of the same
   * decorator, has nothing to add but a second row at one site for one thing to
   * fix. Worse than redundant for `@EventPattern()` with nothing in it: there
   * is no channel at all, and the channel row's advice - annotate with
   * `@Consumes` - would claim one for a handler the framework delivers nothing
   * to (R148). A decorator no entry reader knows - `@RabbitSubscribe`,
   * `@Process` - wrote no such row, so its consumer still reports its own.
   */
  const entryReaderRefused = (file: string, line: number, symbol: string): boolean =>
    ctx.builder.unresolved.some(
      (row) =>
        row.reason === 'decorator-arg-dynamic' &&
        row.file === file &&
        row.line === line &&
        row.symbol === symbol,
    );

  /**
   * The endpoint the channels sit under is stated, and it cannot be read.
   *
   * Reported once per call site rather than once per class, because a call site
   * is where a reader can do something about it, and because the row has to say
   * which publish or which handler lost its channel.
   */
  const reportEndpoint = (
    shaping: EndpointShaping,
    spec: BrokerSpec,
    file: string,
    line: number,
    site: RowSite,
  ): void => {
    if (isUnreadable(shaping)) ctx.report(unreadableEndpointRow(shaping, spec, file, line, site));
  };

  /**
   * What the locators may ask about a call beyond the call itself.
   *
   * Two answers the reader already has and a locator cannot work out: the class
   * the receiver was declared as, and the constructor parameter that provided it.
   * A publish written outside a class has no injection to read, which is why the
   * second is absent there rather than guessed at.
   */
  const contextOf = (receiver: TsNode, owner: ClassDeclaration | undefined): LocatorContext => {
    const declaration = resolveTypeOrigin(receiver)?.declaration;
    const provider =
      owner !== undefined && Node.isPropertyAccessExpression(receiver)
        ? ctx.di.lookup(owner, receiver.getName())?.parameter
        : undefined;
    return {
      ...(declaration === undefined ? {} : { typeDeclaration: declaration }),
      ...(provider === undefined ? {} : { providerDeclaration: provider }),
    };
  };

  /**
   * The name a publish's one-part address is built as, where it is built of
   * parts and is not read in full where it is written (R221): a template, a
   * `+` of text, or what a helper of the repository's own answers with.
   */
  const computedOf = (call: CallExpression, pattern: CallPattern, elements: readonly AddressedElement[]): ComputedName | undefined => {
    const [element, ...more] = elements;
    if (element === undefined || more.length > 0 || unreadIn(element.resolution) === 0) return undefined;
    const parts = addressOf(pattern);
    const [part, ...others] = parts;
    if (part === undefined || others.length > 0 || 'literal' in part) return undefined;
    const locator = part.at.find((each) => each.kind === 'argument');
    const written = locator?.kind === 'argument' ? call.getArguments()[locator.index] : undefined;
    return written === undefined ? undefined : computedNameOf(written);
  };

  /**
   * A computed name read where it is written, where that reads more of it
   * than the plain reading did (R221). Only a name a helper answers, or one
   * waiting on a caller: a template kept in a `const` whose holes nothing
   * hands in reads as it always did.
   */
  const composedAt = (site: TsNode, built: ComputedName, plain: ChannelResolution): ChannelResolution | undefined => {
    const holes = heldParts(built, site);
    if (built.through.length === 0 && !holes.some((each) => waits(each))) return undefined;
    const composed = composedName(built, holes, ctx.config);
    return unreadIn(composed) < unreadIn(plain) ? composed : undefined;
  };

  /**
   * A name a caller writes for a helper's parameter (P267, R199), read as
   * written there and, where it is one part a helper of the repository
   * answers, through that helper (R221).
   */
  const writtenAt = (expression: TsNode, parts: readonly AddressPart[]): AddressedElement => {
    const element = readWritten(expression, parts, ctx.config);
    const [part, ...others] = parts;
    if (part === undefined || others.length > 0 || 'literal' in part || unreadIn(element.resolution) === 0) return element;
    const built = computedNameOf(expression);
    const composed = built === undefined ? undefined : composedAt(expression, built, element.resolution);
    return composed === undefined ? element : { ...element, resolution: composed };
  };

  /** A subscription's name read through the helpers that answer it, where that reads more of it (R221). */
  const throughHelpers = (call: CallExpression, written: TsNode | undefined, plain: ChannelResolution): ChannelResolution => {
    if (written === undefined || unreadIn(plain) === 0) return plain;
    const built = computedNameOf(written);
    return (built === undefined ? undefined : composedAt(call, built, plain)) ?? plain;
  };

  /**
   * The callers a publish's queue is decided at, each read, where the queue is
   * a parameter of the function the broker's call is written in or a field its
   * instance was built with (P267).
   *
   * Only a one-part address that could not be read where it is written: a
   * queue read here is drawn here, as it always was. The job and the message
   * are followed out along the same calls, so each reading is one caller's.
   * Absent where there is nothing to follow.
   */
  const forwardedOut = (
    call: CallExpression,
    pattern: CallPattern,
    spec: BrokerSpec,
    elements: readonly AddressedElement[],
    context: LocatorContext,
  ): { readings: ForwardedReading[]; here: boolean } | undefined => {
    // The job is followed out with the queue where one place names it (P271).
    const namedAt = jobNamesAt(call, pattern, context);
    const [first] = namedAt;
    const named = first !== undefined && namedAt.every((each) => each.getText() === first.getText()) ? first : undefined;
    const carried = messageAt(call, pattern, context);
    const job = named === undefined ? undefined : heldAtSite(named, call);
    const message = carried === undefined ? undefined : heldAtSite(carried, call);
    // The one part of the address not written as a literal: a queue, or the table of `dynamodb/<table>` (P289).
    const parts = addressOf(pattern);
    const open = parts.filter((each) => !('literal' in each));
    const [part] = open;
    const addresses = part === undefined || open.length !== 1 || 'literal' in part ? undefined : addressesWaiting(call, part.at, elements, context);
    // A name built of parts some of which the callers decide (R221).
    const built = addresses === undefined ? computedOf(call, pattern, elements) : undefined;
    const holes = built === undefined ? undefined : heldParts(built, call);
    if (built !== undefined && holes !== undefined && holes.some((each) => waits(each))) {
      const here = composedName(built, holes, ctx.config);
      const count = holes.length;
      const walked = forwardedPublish([...holes, job, message], ctx.di, count, count);
      const readings = walked.sites.map((site): ForwardedReading => {
        const [decided, handed] = site.values.slice(count);
        return {
          site: site.site,
          elements: [{ resolution: nameForKind(composedName(built, site.values.slice(0, count), ctx.config), spec.channelKind) }],
          ...(!namesJobs(pattern)
            ? { jobName: undefined }
            : named === undefined && namedAt.length > 0
              ? jobsNamed(namedAt)
              : jobsHeld(decided)),
          payload: handed === undefined || handed.kind === 'unread' || severalOf(handed) ? undefined : messageValue(handed.expression),
          undecided: site.undecided,
          through: site.through,
          hops: site.hops,
          writtenIn: undefined,
        };
      });
      // A name none of which is read where it is written is drawn at each
      // caller that reads some of it - one that reads none says nothing the
      // one row here does not. A name read in part where it is written moves
      // only on a bus inside one process, and only where every caller reads
      // all of it: there the service's own listeners name the events, while
      // across services `shop:${…}:events` is one channel, joined to the
      // other end written the same way, which a caller's `shop:main:events`
      // would no longer meet.
      const read = readings.map((reading) => unreadIn(reading.elements[0]?.resolution ?? here));
      const kept = Number.isFinite(unreadIn(here))
        ? spec.inProcess !== undefined && read.length > 0 && read.every((unread) => unread === 0)
          ? readings
          : []
        : readings.filter((_, index) => Number.isFinite(read[index]));
      return { readings: kept, here: walked.here || kept.length < readings.length };
    }
    if (addresses === undefined) {
      // The queue read here and the job decided further out (P271): drawn
      // where each caller names the job, on the queue read here.
      if (job === undefined || !waits(job) || elements.length === 0 || !elements.every((element) => isResolved(element.resolution))) return undefined;
      const walked = forwardedPublish([job, message], ctx.di);
      const readings = walked.sites.map((site): ForwardedReading => {
        const [decided, handed] = site.values;
        return {
          site: site.site,
          elements: [...elements],
          ...jobsHeld(decided),
          payload: handed === undefined || handed.kind === 'unread' || severalOf(handed) ? undefined : messageValue(handed.expression),
          undecided: site.undecided,
          through: site.through,
          hops: site.hops,
          writtenIn: undefined,
        };
      });
      return { readings, here: walked.here };
    }
    const count = addresses.length;
    const walked = forwardedPublish([...addresses, job, message], ctx.di, count + 1, count);
    const readings = walked.sites.map((site): ForwardedReading => {
      const queues = site.values.slice(0, count);
      const [job, message] = site.values.slice(count);
      const read = queues.flatMap((queue, index): AddressedElement[] => {
        // An element read where the call is written stays as it was read there.
        if (queue === undefined) return elements[index] === undefined ? [] : [elements[index] as AddressedElement];
        const dynamic = (why: string): AddressedElement => ({
          resolution: { unresolved: 'channel-dynamic', text: quoteOf(queue.expression ?? site.site), why },
        });
        if (queue.kind === 'written' && part !== undefined) {
          const read = (queue.choices ?? [queue.expression]).map((each) => writtenAt(each, parts));
          // The elements of a list read where they are written, and a row for those that are not (P290).
          return queue.partial === undefined ? read : [...read, dynamic(queue.partial)];
        }
        return [
          dynamic(
            queue.kind === 'unread'
              ? queue.why
              : site.stopped === 'budget'
                ? `The queue is handed in from further out than the ${MOST_STEPS} calls the walk out from one publish reads.`
                : `The queue is ${quoteOf(queue.expression)}, handed in by nothing a call names: a function no call names by itself, such as a callback, or an instance this cannot follow to where it is made.`,
          ),
        ];
      });
      return {
        site: site.site,
        elements: read.map((element) => ({ ...element, resolution: nameForKind(element.resolution, spec.channelKind) })),
        ...(!namesJobs(pattern)
          ? { jobName: undefined }
          : named === undefined && namedAt.length > 0
            ? jobsNamed(namedAt)
            : jobsHeld(job)),
        payload: message === undefined || message.kind === 'unread' || severalOf(message) ? undefined : messageValue(message.expression),
        undecided: site.undecided,
        through: site.through,
        hops: site.hops,
        writtenIn: undefined,
      };
    });
    return { readings, here: walked.here };
  };

  /**
   * Records one publish, wherever it is written.
   *
   * `holder` is the body the call sits in: a method, a module-level function, a
   * member of an object of functions, or a handler written in the registration.
   * The reader used to walk class methods only, so a publish from a module-level
   * function yielded no producer and no channel — and a Next.js route handler is
   * an exported function and never a method, so a handler that published an
   * event produced nothing at all (R54).
   */
  const emitProducer = (
    call: CallExpression,
    pattern: CallPattern,
    spec: BrokerSpec,
    holder: Holder,
    owner: ClassDeclaration | undefined,
    evidence: ReceiverEvidence,
    caller?: CallerReading,
    from?: ForwardedReading,
  ): boolean => {
    const { id: methodId, file } = caller?.holder ?? holder;
    const args = call.getArguments();
    const { line, column } = lineColOf(caller?.site ?? from?.site ?? call);
    const callee = call.getExpression();
    const receiver = Node.isPropertyAccessExpression(callee) ? callee.getExpression() : callee;
    // The class the broker's call is written in, which says what its own
    // receiver is; `owner` is the one the publish is drawn in.
    const writtenIn = from === undefined ? owner : from.writtenIn;
    const context = contextOf(receiver, writtenIn);
    const fallback =
      // A receiver that is the channel and names nothing readable is best shown
      // as the receiver: `queue.add(job)` says nothing, and `queue` is the thing
      // a reader has to go and look at.
      pattern.channel !== undefined && pattern.address === undefined
        ? quoteOf(receiver)
        : quoteOf(call);

    // One element per address the call is sent to: one for an ordinary publish,
    // one per entry for a call that sends a list of them.
    // A record read where a queue is named is no queue (R181).
    // A list handed as an in-process event's name is one name (P408 D1).
    const nameArgument = caller === undefined && from === undefined && pattern.channel === undefined ? args[pattern.channelArg] : undefined;
    // The emitter it goes through, where that is a class's own (R203).
    // Read at a caller, the instance that caller names (R209); written in a
    // method called from outside the class, the instances it is called on (R211).
    const ownBus = spec.inProcess === undefined ? undefined : ownBusAt(spec, receiver, file, line, ctx.builder.getNode(methodId)?.label ?? methodId);
    const owns = caller === undefined ? onInstances(spec, ownBus, from?.hops, call) : [onInstance(spec, ownBus, from?.hops)];
    const own = owns[0];
    const listed = listedName(spec, nameArgument, own);
    const read = (
      listed !== undefined
        ? [{ resolution: listed, written: nameArgument!.getText() }]
        : (caller?.elements ?? from?.elements ?? readAddress(call, addressOf(pattern), pattern.payload, context, ctx.config, fallback))
    ).map((element) => ({ ...element, resolution: nameForKind(element.resolution, spec.channelKind) }));
    // A name built of parts, read through the helpers that answer it with what
    // the call hands them, where that reads more of it (R221).
    const built = caller === undefined && from === undefined && listed === undefined ? computedOf(call, pattern, read) : undefined;
    // Only a name a helper answers, or one waiting on a caller: a template
    // kept in a `const` whose holes nothing hands in reads as it always did.
    const composed = built === undefined || read[0] === undefined ? undefined : composedAt(call, built, read[0].resolution);
    const elements = composed !== undefined && read[0] !== undefined ? [{ ...read[0], resolution: nameForKind(composed, spec.channelKind) }] : read;

    // A queue its callers decide is drawn where each of them decides it, and
    // here only where nothing calls this or the walk out stopped short (P267).
    if (from === undefined && caller === undefined) {
      const forwarded = forwardedOut(call, pattern, spec, elements, context);
      if (forwarded !== undefined) {
        for (const reading of forwarded.readings) {
          const scope = holderOrTop(reading.site);
          if (scope === undefined) continue;
          emitProducer(call, pattern, spec, scope, scope.owner, evidence, undefined, { ...reading, writtenIn: owner });
        }
        if (!forwarded.here) return true;
      }
    }

    // An address read from a record a parameter chooses, or that is one, is
    // decided by each caller of the function the call is written in (P268):
    // drawn there, read with the parameter bound to what that caller hands
    // it, wherever every caller reads it in full.
    const [selector, ...others] = new Set(elements.flatMap((element) => (element.selector === undefined ? [] : [element.selector])));
    /** What the row says where the callers leave the address unread. */
    let decidedBy: string | undefined;
    if (caller === undefined && from === undefined && selector !== undefined && others.length === 0) {
      // A caller that reads no more than the call does decides nothing anyone
      // can name: the call keeps its own producer and its row, as it does
      // for a caller that may run another function (R158).
      const here: { holder: Holder; elements: readonly AddressedElement[] } = { holder, elements };
      const sureness = (reading: typeof here): number =>
        reading === here ? 0 : reading.elements.every((element) => isResolved(element.resolution)) ? 1 : -1;
      const forwarded = forwardedFrom(selector);
      const forwarding = forwardNoWorse<{ holder: Holder; elements: readonly AddressedElement[] }>(forwarded, {
        here,
        at: (hop) => {
          const owned = holderOrTop(hop.site);
          if (owned === undefined) return undefined;
          const bound = new Map<TsNode, TsNode>([[selector, hop.argument]]);
          return {
            holder: owned,
            elements: readAddress(call, addressOf(pattern), pattern.payload, { ...context, bound }, ctx.config, fallback),
          };
        },
        sureness,
      });
      for (const { site, reading } of forwarding.callers) {
        if (!Node.isCallExpression(site)) continue;
        emitProducer(call, pattern, spec, holder, owner, evidence, { site, holder: reading.holder, elements: reading.elements });
      }
      if (!forwarding.here) return true;
      decidedBy = decidedByHint(selector, forwarded, new Set(forwarding.callers.map((each) => each.site)));
    }

    // Values the description keeps as written beside the address: the key a
    // write to a bucket names, which a notification of the bucket filters on
    // (P52). A value written and not read is recorded as no values, which a
    // reader further on says; a field not written at all is left out, so the
    // two stay apart: a delete naming a version nobody can read still names one
    // (P56). Not read for a publish drawn at a caller: they are written where
    // the broker's call is, about values that caller does not decide.
    const recordedRead = Object.entries(from === undefined ? (pattern.recorded ?? {}) : {}).flatMap(([name, at]) => {
      const elements = readAddress(call, [{ at }], undefined, context, ctx.config, '');
      const read = collapsed(elements);
      if (isResolved(read)) return [[name, [...read.names]] as const];
      return elements.some((element) => element.written !== undefined) ? [[name, [] as string[]] as const] : [];
    });
    const recorded = recordedRead.length === 0 ? undefined : Object.fromEntries(recordedRead);

    const jobNameArgs = jobNamesAt(call, pattern, context);
    const jobs: { jobName: string | null | undefined; jobNames?: string[]; jobUnread?: { text: string; why: string } } =
      from !== undefined
        ? { jobName: from.jobName, ...(from.jobNames === undefined ? {} : { jobNames: [...from.jobNames] }), ...(from.jobUnread === undefined ? {} : { jobUnread: from.jobUnread }) }
        : jobNameArgs.length === 0
          ? { jobName: pattern.name === undefined ? undefined : null }
          : (caughtJobs(jobNameArgs, call) ?? jobsNamed(jobNameArgs));
    const { jobName } = jobs;

    const exchangeArg = from !== undefined || pattern.exchangeArg === undefined ? undefined : args[pattern.exchangeArg];
    const exchange =
      exchangeArg === undefined
        ? undefined
        : (() => {
            const value = evaluateExpression(exchangeArg);
            return value.resolved && typeof value.value === 'string' ? value.value : null;
          })();

    /**
     * What the call carries, read from an argument.
     *
     * What the channel carries is what the publishing method declares it takes.
     * The shape of one argument is only an instance of that, and is used only
     * when the declaration promises nothing.
     */
    const argumentPayload = (): string | undefined => {
      const payloadArg = pattern.payloadArg === undefined ? undefined : args[pattern.payloadArg];
      const declaredWide =
        pattern.payloadArg === undefined
          ? undefined
          : declaredParameterType(call, pattern.payloadArg, ctx.checker);
      // A bus declares every event it can carry; this call sends one of them.
      const declared =
        declaredWide !== undefined && payloadArg !== undefined
          ? narrowUnionByLiteral(declaredWide, payloadArg)
          : declaredWide;
      // Whichever of the two was read, the description says where in it the
      // message sits: the same value is a message on one transport and a record
      // carrying one on the next, and only the description knows which.
      const carried =
        declared !== undefined
          ? { type: declared, site: call as TsNode }
          : payloadArg === undefined
            ? undefined
            : { type: payloadArg.getType(), site: payloadArg };
      const carriedPayload =
        carried === undefined
          ? undefined
          : typeAtPath(carried.type, pattern.payloadPath ?? [], carried.site);
      return carried === undefined || carriedPayload === undefined
        ? undefined
        : ctx.types.collectType(carriedPayload, carried.site);
    };
    // A description that says where the message is written reads it per
    // element, as an expression; one that names an argument reads it once.
    // A publish drawn at a caller carries what that caller hands in, where the
    // message was followed out to it, and what the broker's call declares where
    // it was not.
    const forwardedPayload =
      from?.payload === undefined ? undefined : ctx.types.collectType(from.payload.getType(), from.payload);
    const shared =
      forwardedPayload ?? (pattern.payload === undefined ? argumentPayload() : undefined);
    const payloadOf = (element: AddressedElement): string | undefined =>
      forwardedPayload !== undefined || pattern.payload === undefined
        ? shared
        : element.payload === undefined
          ? undefined
          : ctx.types.collectType(element.payload.getType(), element.payload);
    /**
     * The values after the first a bus in one process hands its listeners
     * (R203), each one's type, as far as each is read: up to the first spread
     * or value whose type is not read. Empty for every other publish.
     */
    const restPayload = ((): string[] => {
      if (pattern.payloadRest !== true || pattern.payloadArg === undefined || from !== undefined || caller !== undefined) return [];
      const read: string[] = [];
      for (const value of args.slice(pattern.payloadArg + 1)) {
        if (Node.isSpreadElement(value)) break;
        const type = ctx.types.collectType(value.getType(), value);
        if (type === undefined) break;
        read.push(type);
      }
      return read;
    })();

    // The transport has the last word on the name the call wrote: an endpoint
    // the class declares is part of it, and a name the transport keeps for its
    // own signalling is not a channel at all.
    const shaping = endpointShapingAt(spec, writtenIn, receiver);
    const readable = !isUnreadable(shaping);
    /** Every channel reached, once, with the first element that reached it. */
    const reached = new Map<string, AddressedElement>();
    // An empty name beside others is one more place that was not read; an empty key is the exchange's where one is named.
    const addressed = keyAddress('', exchange) === undefined ? withoutEmptyElements(elements) : elements;
    if (readable) {
      for (const element of addressed) {
        if (!isResolved(element.resolution)) continue;
        for (const name of shapeChannelNames(element.resolution.names, shaping)) {
          // An empty key names the exchange it is published to, and nothing
          // where neither names anything (P411).
          const address = keyAddress(name, exchange);
          if (address !== undefined && !reached.has(address)) reached.set(address, element);
        }
      }
    }
    const names = [...reached.keys()];
    const unread = addressed.filter((element) => !isResolved(element.resolution));
    // The channels read out of each field, where the receiver may be the
    // static field of either of several classes (P332): none for a field
    // whose value is not read.
    const fields = addressed.flatMap((element): [string, string[]][] =>
      element.heldIn === undefined ? [] : [[element.heldIn, readable && isResolved(element.resolution) ? [...shapeChannelNames(element.resolution.names, shaping)] : []]],
    );
    // Every name this call wrote belongs to the transport rather than to the
    // application, so there is nothing here to draw and nothing to report: the
    // library signalling to itself is not a publish.
    if (unread.length === 0 && readable && names.length === 0) return true;

    // A call that hands over somewhere to send the answer is a request, not a
    // publish, and the graph should not call the two the same thing.
    const acknowledgedKind =
      spec.acknowledgedKind !== undefined && hasAcknowledgement(args) ? spec.acknowledgedKind : undefined;
    const kind = acknowledgedKind ?? pattern.kind ?? 'event';
    // A request has an answer, and the answer is a second shape crossing the
    // same boundary: recorded as the edge's `returns`, the field a call to a
    // route carries its expected answer in, so that one comparison reads both.
    // A publish expects nothing back and is given nothing here (R151).
    const reply = kind === 'rpc' ? replyAt(call, acknowledgedKind !== undefined) : undefined;
    const replyType =
      reply === undefined ? undefined : ctx.types.collectAnswer(ctx.types.unwrapAsync(reply), call);

    const producerId = makeLeafId('producer', ctx.repo, file, line, column);
    const channelName = names[0] ?? null;
    const firstRead = addressed.map((element) => element.resolution).find(isResolved);
    const channelVia = firstRead === undefined ? 'unresolved' : firstRead.via;
    // An address one environment variable away from being read, said in the
    // shape a reader of the deployment completes it in: the parts it has, the
    // variable standing in for each part it has not, and the message it carries
    // there, so the channel it turns out to be is compared like any other.
    const awaiting: AwaitedAddress[] = unread.flatMap((element) => {
      if (element.awaiting === undefined) return [];
      const payload = payloadOf(element);
      return [{ parts: element.awaiting, ...(payload === undefined ? {} : { payload }) }];
    });
    // An address not read, by what the part it could not read names: what a
    // grant of the function that runs it bounds, where it grants a few (P272).
    // One a value of the environment completes is the deployment's to say.
    const grantable: GrantableAddress[] =
      names.length > 0 || !readable
        ? []
        : unread.flatMap((element) => {
            if (element.grantable === undefined || element.awaiting !== undefined) return [];
            const payload = payloadOf(element);
            return [{ parts: element.grantable, ...(payload === undefined ? {} : { payload }) }];
          });
    // A receiver known only from what the source says it is constructed from
    // is what the author meant rather than what a compiler checked.
    // So is one drawn at a caller through a call that may run another
    // implementation of the method instead (R158).
    const confidence = evidence === 'checked' && from?.undecided !== true ? 'static' : 'heuristic';
    // The label names every channel the address reaches, which is how the
    // marker path already spells a producer of several (R38). `name` is the
    // representative pattern and stays the dedupe key, but showing it alone
    // printed `order:*:*` for a producer that knows the three names behind it —
    // the wildcard the fold exists to remove, still on the screen (R44).
    const reaches = names.length > 0 ? names.join(', ') : undefined;
    // A name chosen from a table of names when the code runs (P416): each
    // channel is one it may be, and the publish reaches one of them per run.
    const chosenFrom = [...reached.values()].flatMap((element) => (isResolved(element.resolution) && element.resolution.chosen !== undefined ? [element.resolution] : []));
    // The body is now known to hold a publish, which is the point at which it
    // earns a node: `ensure` is deferred precisely so that the thousands of
    // functions in a repository that publish nothing stay out of the graph.
    (caller?.holder ?? holder).ensure();
    noteReadThrough(call);
    // Two of a layer's calls drawn at one caller - its `add` and its
    // `addBulk`, each reached on its own way out - are one publish there,
    // naming every job either names (P298).
    // The type of message it sends, where its payload has one (P358): read
    // at the caller a publish was followed out to, as its message is.
    const typed = readMessageType(from !== undefined ? from.payload : messageAt(call, pattern, context));
    const prior = ctx.builder.getNode(producerId);
    if (prior?.type === 'producer' && prior.meta !== undefined && jobName !== undefined) mergeJobs(prior.meta, jobName, jobs.jobNames);
    ctx.builder.addNode({
      id: producerId,
      type: 'producer',
      label: `${kind} ${reaches ?? '?'}`,
      repo: ctx.repo,
      file,
      line,
      kind,
      meta: {
        kind,
        adapter: spec.name,
        channelVia,
        method: pattern.method,
        ...(own === undefined ? {} : { bus: own.owner }),
        ...(chosenFrom.length === 0 ? {} : { [CHOSEN_ON_META]: 'lookup' satisfies ChosenOn }),
        ...(jobName === undefined ? {} : { jobName }),
        ...(jobs.jobNames === undefined ? {} : { jobNames: jobs.jobNames }),
        ...(exchange === undefined ? {} : { exchange }),
        ...(recorded === undefined ? {} : { [RECORDED_META]: recorded }),
        ...(pattern.guessed === undefined ? {} : { [GUESSED_META]: pattern.guessed }),
        // The kind of channel it will be, for whoever completes the address:
        // only the transport knows it, and the deployment does not say.
        // How far the call can be trusted once the address is complete, which
        // its edge cannot say while there is no channel to put it on.
        ...(awaiting.length === 0 ? {} : { [AWAITING_META]: awaiting, channelKind: spec.channelKind, confidence }),
        ...(grantable.length === 0 ? {} : { [GRANTABLE_META]: grantable, channelKind: spec.channelKind, confidence }),
        // A write only some deployment makes a publish: kept or dropped by the linker.
        ...(pattern.whereDeclared === true ? { [WHERE_DECLARED_META]: true } : {}),
        // How a loop around it is read (P89): a batch, or a send with none.
        ...(pattern.batch === true ? { batch: true } : {}),
        ...(pattern.perItem === true ? { perItem: true } : {}),
        // Which class's field each channel was read out of (P332).
        ...(fields.length === 0 ? {} : { heldIn: Object.fromEntries(fields) }),
        // The functions of the repository's own it was handed out of (P267).
        ...(from === undefined ? {} : { through: [...from.through] }),
        // Which rule of the project's patterns drew it, when one did (P121).
        ...(pattern.describedBy === undefined ? {} : { describedBy: pattern.describedBy }),
        ...(typed === undefined
          ? {}
          : 'types' in typed
            ? { [MESSAGE_TYPES_META]: [...typed.types], [DISCRIMINATOR_META]: typed.field }
            : { [MESSAGE_TYPE_UNREAD_META]: typed.why, [DISCRIMINATOR_META]: typed.field }),
      },
    });
    ctx.builder.addEdge({
      from: methodId,
      to: producerId,
      type: 'calls',
      confidence: channelName === null ? 'heuristic' : confidence,
      file,
      line,
    });

    // The row sits on the producer, which a walk through the body passes, and
    // names the body by the label the graph gives it: asking the node rather
    // than spelling `Class.method` again is what lets a function be named as a
    // function rather than as a method of nothing.
    const site: RowSite = { named: ctx.builder.getNode(methodId)?.label ?? methodId, node: producerId };
    if (typed !== undefined && 'why' in typed) {
      ctx.report({
        file,
        line,
        reason: 'message-type-unread',
        level: 'info',
        hint: `${typed.why} So this publish is drawn onto its channel and onto no type of message on it.`,
        ...rowAbout(site, typed.field),
      });
    }
    if (!readable) {
      if (channelName === null) reportEndpoint(shaping, spec, file, line, site);
    } else {
      // One row per thing to fix: two entries refused for the same reason at
      // the same expression are one row.
      const reported = new Set<string>();
      for (const element of unread) {
        const key = JSON.stringify(element.resolution);
        if (reported.has(key)) continue;
        reported.add(key);
        reportChannel(element.resolution, file, line, site, decidedBy);
      }
    }
    // A job followed out to here and not read, or not all of it (P304).
    // A job read off a caught error at the broker's call itself, the same (P316).
    if (jobs.jobUnread !== undefined && namesJobs(pattern)) {
      ctx.report({
        file,
        line,
        reason: 'channel-dynamic',
        hint: `The job's name: ${jobs.jobUnread.why} Annotate ${site.named} with the job it adds.`,
        ...rowAbout(site, jobs.jobUnread.text),
      });
    }
    if (channelName === null) return true;

    // One edge per channel the address reaches. `alreadyStatic` records each of
    // them, so an `@Emits` naming any is recognised as saying what the code
    // already said rather than adding a second edge (R42).
    let carriesAny = false;
    for (const [name, element] of reached) {
      const via = isResolved(element.resolution) ? element.resolution.via : undefined;
      alreadyStatic.add(pairKey(methodId, name));
      const payloadType = payloadOf(element);
      carriesAny ||= payloadType !== undefined;
      const choice = isResolved(element.resolution) ? choiceSaid(element.resolution) : undefined;
      const because = [...(pattern.guessed === undefined ? [] : [pattern.guessed]), ...(choice === undefined ? [] : [choice])];
      // Each emitter it goes through: one, or each instance it is called on (R211).
      for (const each of owns) {
        const channel = channelNodeOf(name, spec, file, line, via, each);
        // A publish sent to a pattern, on a bus that hands it to every listener the pattern selects (P408).
        const published = patternMeta(channel, spec, name, via, PUBLISHED_PATTERN_META, each);
        const edgeMeta = { ...(because.length === 0 ? {} : { because }), ...published, ...instanceMeta(each) };
        ctx.builder.addEdge({
          from: producerId,
          to: channel.id,
          type: 'emits',
          confidence: because.length === 0 ? confidence : 'heuristic',
          file,
          line,
          ...(Object.keys(edgeMeta).length === 0 ? {} : { meta: edgeMeta }),
          ...(payloadType === undefined ? {} : { params: [payloadType, ...restPayload] }),
          ...(replyType === undefined ? {} : { returns: replyType }),
        });
      }
    }
    // A call described as carrying nothing - an empty `payload` - has nothing to report.
    if (!carriesAny && pattern.payload?.length !== 0) {
      ctx.report({
        file,
        line,
        reason: 'payload-type-unknown',
        hint:
          pattern.payload === undefined
            ? 'The call carries no payload argument, so nothing describes what travels on this channel.'
            : 'The message is not written out where the description says it is, so nothing describes what travels on this channel.',
        symbol: channelName,
      });
    }
    return true;
  };

  /**
   * The argument of the decorator written on a handler that its pattern's
   * decorator is handed as it is, where a decorator of the repository's own
   * applies it (R221): what a list or a symbol is read from.
   */
  const wrappedArgument = (pattern: ConsumerPattern, wrapped: readonly OwnDecoratorUse[]): TsNode | undefined => {
    const [first, ...more] = wrapped;
    const locator = pattern.channel.find((each) => each.kind === 'argument');
    if (first === undefined || more.length > 0 || locator === undefined || locator.kind !== 'argument') return undefined;
    const at = useArgumentAt(first, locator.index);
    return at === undefined ? undefined : first.use.getArguments()[at];
  };

  /**
   * The channel a handler receives from where a decorator of the repository's
   * own applies its pattern's decorator (R221). Where every place the pattern
   * reads is an argument the use hands on as it is, it is read at the use,
   * each locator moved to that argument; a name the decorator builds out of
   * what it is handed (`` `${entity}.${action}` ``) is read with its parameters
   * bound to the use's arguments; anything else is read where the known
   * decorator is called. Several calls of it are each a channel.
   */
  const wrappedChannel = (pattern: ConsumerPattern, wrapped: readonly OwnDecoratorUse[]): ChannelResolution => {
    const readings = wrapped.map((application): ChannelResolution => {
      const moved = pattern.channel.map((locator) => {
        if (!('index' in locator) || typeof locator.index !== 'number') return undefined;
        const at = useArgumentAt(application, locator.index);
        return at === undefined ? undefined : ({ ...locator, index: at } as NameLocator);
      });
      if (moved.length > 0 && moved.every((each) => each !== undefined)) {
        return decoratedChannelAt(application.use, moved as NameLocator[], ctx.config, quoteOf(application.use));
      }
      const locator = pattern.channel.find((each) => each.kind === 'argument');
      const argument = locator?.kind === 'argument' ? application.applied.getArguments()[locator.index] : undefined;
      const computed = argument === undefined ? undefined : computedNameOf(argument, application.bound);
      if (computed !== undefined) return composedName(computed, heldParts(computed, application.use), ctx.config);
      return decoratedChannelAt(application.applied, pattern.channel, ctx.config, quoteOf(application.applied));
    });
    return foldedNames(readings) ?? { unresolved: 'channel-dynamic', text: pattern.decorator };
  };

  /**
   * The channel a decorated handler receives from.
   *
   * One decorator and one list of locators, whichever shape the transport uses.
   * The three branches this replaced — an argument, a key of an argument's object,
   * a decorator on the class — were three ways of saying where a name is written,
   * which is the one thing a locator says; and having them as branches meant a
   * transport whose handlers are marked `@OnJob({ name: … })` was describable on
   * the publishing side and not here.
   */
  const consumerChannel = (
    pattern: ConsumerPattern,
    method: MethodDeclaration,
    owner: ClassDeclaration,
    channelKind: string,
    wrapped: readonly OwnDecoratorUse[] = [],
  ): { resolution: ChannelResolution; jobName?: string | null } => {
    if (wrapped.length > 0) return { resolution: nameForKind(wrappedChannel(pattern, wrapped), channelKind) };
    const site =
      pattern.classDecorator === undefined
        ? getDecorator(method, pattern.decorator)
        : getDecorator(owner, pattern.classDecorator);
    const nameDecorator =
      pattern.nameArgIndex === undefined ? undefined : getDecorator(method, pattern.decorator);
    const [nameArg] = nameDecorator === undefined ? [] : decoratorArgs(nameDecorator);
    const jobName =
      nameArg?.resolved === true && typeof nameArg.value === 'string' ? { jobName: nameArg.value } : {};
    if (site === undefined) {
      return { resolution: { unresolved: 'channel-dynamic', text: pattern.decorator }, ...jobName };
    }
    return {
      resolution: nameForKind(
        decoratedChannelAt(
          site,
          pattern.channel,
          ctx.config,
          // What a reader has to go and look at is the decorator that was supposed
          // to name the channel, not the method under it.
          quoteOf(site),
        ),
        channelKind,
      ),
      ...jobName,
    };
  };

  /**
   * The message a decorated handler is given, as the description locates it.
   *
   * Nothing at all where the description says nothing and the parameters say
   * nothing either, which is the honest answer and the one the comparison
   * already knows how to hold: a handler whose message cannot be found is
   * unchecked, not wrong.
   */
  const receivedPayload = (
    pattern: ConsumerPattern,
    method: MethodDeclaration,
  ): string | undefined => {
    const parameter = payloadParameter(method.getParameters(), pattern);
    if (parameter === undefined) return undefined;
    const carried = typeAtPath(parameter.getType(), pattern.payloadPath ?? [], parameter);
    return carried === undefined ? undefined : ctx.types.collectType(carried, parameter);
  };

  const emitConsumer = (
    method: MethodDeclaration,
    owner: ClassDeclaration,
    pattern: ConsumerPattern,
    spec: BrokerSpec,
    file: string,
    className: string,
    group?: string,
    patternsAt?: PatternsAt,
    wrapped: readonly OwnDecoratorUse[] = [],
  ): void => {
    const methodId = ctx.methodIdOf(method);
    if (methodId === undefined) return;
    const { line } = lineColOf(method);
    const read = consumerChannel(pattern, method, owner, spec.channelKind, wrapped);
    const { jobName } = read;
    // The decorator of the repository's own the handler is marked with, where one applies the pattern's (R221).
    // Several of them on one handler are each named.
    const wrappers = [...new Set(wrapped.map((each) => each.through[0]))];
    const wrapper = wrappers.length === 0 ? undefined : wrappers.length === 1 ? wrappers[0] : wrappers;
    const viaMeta = wrapper === undefined ? {} : { [DECORATED_VIA_META]: wrapper };
    // What the decorator is handed, as written on the handler.
    const writtenArgument = wrapped.length > 0 ? wrappedArgument(pattern, wrapped) : getDecorator(method, pattern.decorator)?.getArguments()[0];
    // A list handed as an in-process event's name is one name (P408 D1).
    const listed = pattern.classDecorator === undefined ? listedName(spec, writtenArgument) : undefined;
    const shaping = endpointShapingAt(spec, owner);
    // How the binding reads its key, where the transport binds on exchanges (P411).
    const routing = spec.subscriptionSpelling?.exchange;
    const binding = routing === undefined ? undefined : bindingAt(spec, routing, pattern, method, patternsAt);
    const mayBeEmpty = binding?.route === 'every' || keyAddress('', binding?.exchange) !== undefined;
    const resolution = mayBeEmpty ? (listed ?? read.resolution) : withoutEmptyNames(listed ?? read.resolution);
    const shaped = isResolved(resolution) && !isUnreadable(shaping)
      ? shapeChannelNames(resolution.names, shaping)
      : [];
    // An empty key names the exchange itself, as a publish's does.
    const names = binding === undefined ? shaped : shaped.flatMap((name) => keyAddress(name, binding.exchange) ?? []);
    // A fanout binding reads no key: it takes every publish to its exchange.
    const every = binding?.route === 'every';
    // A handler for one of the transport's own signals handles nothing the
    // application named, so there is no consumer of anything to record.
    if (isResolved(resolution) && !isUnreadable(shaping) && names.length === 0 && !every) return;
    // A handler drawn on several transports is one consumer on each, its
    // transport's name after its own (R194): one id would merge them into
    // one node, the first transport's adapter and group standing for all.
    const perTransport = isSharedByTransports(pattern) && onSeveral(method);
    const consumerId = `consumer:${makeSymbolId(ctx.repo, file, className, method.getName())}${perTransport ? `@${spec.name}` : ''}`;
    // An annotation on the handler lands on each of these (R202).
    if (perTransport) drawnPerTransport.set(methodId, [...(drawnPerTransport.get(methodId) ?? []).filter((each) => each.id !== consumerId), { id: consumerId, adapter: spec.name }]);

    // The framework's own transports already produced an entry for this
    // handler; pointing at it keeps the two views of the same handler joined.
    // Where no entry reader knows the decorator - a worker's `@Process`, a
    // described bus's `@OnJob` - the way in is drawn here instead, in the same
    // shape and from the same helper the subscription side uses, so that both
    // spellings of one address land on one entry with an edge each.
    //
    // This is what R126 declined and what R133 made safe. Drawn as it stood
    // then, the entry turned `no-type-on-receiver` into `receiver requires
    // orderId; sender does not send it` on `fixtures/object-channels`: a queue
    // hands its handler the library's envelope while the publishing call may
    // have been described as taking the message itself, and nothing said which
    // of the two either end named. Now the description says where in each of
    // them the message sits, so the envelope is read as an envelope and the
    // message as the message.
    const known = ctx.entries.find((entry) => entry.handlerMethod === method)?.node.id ?? null;
    const entryId =
      known ??
      (names.length === 0
        ? null
        : entryOfHandler(names, pattern.kind, method, methodId, spec, file, line, receivedPayload(pattern, method)));
    const returns = ctx.types.collectSignature(method).returns;
    // Each name as the transport spells a subscription (P410), patterns on
    // where the handler's server turns them on (P409), by its exchange's type (P411).
    const written = pattern.classDecorator === undefined ? writtenArgument : undefined;
    const subscribed = subscribedNames(spec, names, patternsAt, binding);
    const shared = group ?? subscribed.find((each) => each.group !== undefined)?.group;
    // On an exchange this repository declares nowhere, its keys are read as a
    // guess, which another service declaring the exchange may settle (R201).
    const undeclared = binding?.route === 'pattern' && !every ? binding.undeclared : undefined;
    if (undeclared !== undefined) undeclaredSpecs.add(spec);

    ctx.builder.addNode({
      id: consumerId,
      type: 'consumer',
      label: `${className}.${method.getName()}`,
      repo: ctx.repo,
      file,
      line,
      kind: pattern.kind,
      meta: {
        kind: pattern.kind,
        adapter: spec.name,
        decorator: pattern.decorator,
        ...viaMeta,
        entryId,
        ...(jobName === undefined ? {} : { jobName }),
        ...(shared === undefined ? {} : { group: shared }),
        // An exchange written and not read is said as null (R201).
        ...(binding?.exchange !== undefined
          ? { exchange: binding.exchange }
          : binding?.route === 'pattern' && binding.exchangeUnread === true
            ? { exchange: null }
            : {}),
        ...(undeclared === undefined ? {} : { [EXCHANGE_UNDECLARED_META]: names.map((key): UndeclaredBinding => ({ exchange: undeclared, key })) }),
        ...(pattern.describedBy === undefined ? {} : { describedBy: pattern.describedBy }),
      },
    });
    ctx.ensureMethodNode(method);
    ctx.builder.addEdge({
      from: consumerId,
      to: methodId,
      type: 'handles',
      confidence: 'static',
      file,
      line,
      returns,
    });

    if (binding?.route === 'headers') {
      ctx.report({
        file,
        line,
        reason: 'exchange-by-headers',
        level: 'info',
        message: `${className}.${method.getName()} is bound on the exchange ${binding.exchange}, which routes by the message's headers: it is joined by its key as written.`,
        hint: "Which messages reach the handler is decided by the headers a publish sets and the binding's arguments, not by the key; check them where the join matters.",
        symbol: `${className}.${method.getName()}`,
      });
    }
    const beside = isResolved(resolution) ? (resolution.beside ?? []) : [];
    if (beside.length > 0 || (names.length === 0 && !every)) takingUnread.add(consumerId);
    for (const each of beside) if (!entryReaderRefused(file, line, `${className}.${method.getName()}`)) reportChannel(each, file, line, { named: `${className}.${method.getName()}` });
    if (names.length === 0 && !every) {
      const symbol = `${className}.${method.getName()}`;
      if (isUnreadable(shaping)) reportEndpoint(shaping, spec, file, line, { named: symbol });
      else if (!entryReaderRefused(file, line, symbol)) reportChannel(resolution, file, line, { named: symbol });
      return;
    }
    // One edge per channel the address reaches: a hole holding a closed set of
    // values is several channels, not one wildcard (R42). Each is recorded in
    // `alreadyStatic` for the same reason a publish is: a `@Consumes` naming any
    // of them says what the code already says, and has to read that way at both
    // ends of the channel rather than only at the publishing one (R45).
    const via = isResolved(resolution) ? resolution.via : undefined;
    reportUnreadPattern(subscribed, written, file, line, `${className}.${method.getName()}`, spec.name);
    for (const { name, pattern: subscribedBy } of subscribed) {
      // A listener the in-process bus never registers is drawn on no channel (P408 D1).
      const drawn = listenerDrawn(spec, name, via, file, line, `${className}.${method.getName()}`);
      if (drawn === undefined) continue;
      const channel = channelNodeOf(name, spec, file, line, via);
      markPattern(channel, subscribedBy);
      alreadyStatic.add(pairKey(methodId, name));
      // A pattern drawn under its exchange is still the key the code wrote (R202).
      const writtenAs = writtenKey(subscribedBy);
      if (writtenAs !== undefined && writtenAs !== name) alreadyStatic.add(pairKey(methodId, writtenAs));
      // A handler listening by a pattern, on a bus that reads its names as patterns (P408).
      const inProcessPattern = patternMeta(channel, spec, name, via, SUBSCRIBED_PATTERN_META);
      const own = subscribedBy !== undefined ? { [SUBSCRIBED_PATTERN_META]: subscribedBy } : inProcessPattern;
      const marked = undeclared === undefined ? own : { ...own, [EXCHANGE_UNDECLARED_META]: undeclared };
      const meta = wrapper === undefined ? marked : { ...marked, ...viaMeta };
      addConsumes(
        {
          from: channel.id,
          to: consumerId,
          type: 'consumes',
          confidence: drawn.doubt === undefined ? 'static' : 'heuristic',
          file,
          line,
          ...(meta === undefined && drawn.doubt === undefined ? {} : { meta: { ...meta, ...(drawn.doubt === undefined ? {} : { because: [drawn.doubt] }) } }),
        },
        undeclared,
      );
    }
  };

  /**
   * What a handler declares it is given, however the handler is written.
   *
   * A method states it directly; a field holding an arrow states it on the
   * arrow, which is how a handler keeps its `this` (R29) and is the shape the
   * chain from a subscription most often ends on. Anything else declares
   * nothing here, and says so by answering nothing rather than by answering an
   * empty signature.
   */
  const signatureOf = (
    handler: HandlerNode,
  ): { params: TypeRef[]; returns: TypeRef } | undefined => {
    const fn = functionLikeOf(handler);
    return fn === undefined ? undefined : ctx.types.collectSignature(fn);
  };

  /**
   * The way in a handler has, so that what it receives can be read.
   *
   * A handler declared by a decorator the framework's own entry reader knows
   * already has one: that reader makes an `entry` node for the pattern and
   * draws `handles` from it to the method, and everything downstream that asks
   * what a receiver is given asks that edge. A handler registered by a **call**
   * had none, so the question had nothing to answer with and every boundary
   * through it came back `no-type-on-receiver` - the row for a shape that
   * cannot be read at all, given for a shape written plainly in the source. The
   * parameter of the function handed to the call is the shape; what was missing
   * was a place to put it.
   *
   * A handler marked with a decorator **no** entry reader knows - a worker's
   * `@Process`, a described bus's `@OnJob` - was in exactly the same position,
   * and gets its way in from here too. The gap was never call versus decorator;
   * it was whether any reader knew the spelling (R133).
   *
   * So the same two facts are drawn here, in the same shape the entry side
   * uses: `entry:<service>:<kind>:<address>` and one `handles` edge carrying
   * the handler's signature. It is written here rather than in an entry reader
   * because only this pass knows a subscription happened, and the signature is
   * the target method's - the rule the types pass already applies to every
   * other `handles` edge - rather than a second judgement about what a receiver
   * receives. A subscription whose handler could not be followed lands on the
   * method that registered it, which declares no payload, so the row keeps
   * meaning what it says.
   *
   * The two spellings may reach the same node, and should: the id is the address
   * and the service, so a repository that declares one handler on `orders:created`
   * and registers another by a call has one way in with two `handles` edges out
   * of it, which is what the graph already says about a queue with two handlers.
   *
   * The kind is the transport's own word where the model has that word for a
   * way in, and `event` otherwise: a redis `message` and a socket `event` are
   * the same one-way arrival, and only the core says which kinds exist.
   */
  const entryOfHandler = (
    names: readonly string[],
    kind: string,
    handlerMethod: HandlerNode,
    handlerId: string,
    spec: BrokerSpec,
    file: string,
    line: number,
    body?: string,
  ): string | null => {
    const entryKind: EntryKind = isEntryKind(kind) ? kind : 'event';
    const signature = signatureOf(handlerMethod);
    let first: string | null = null;
    for (const name of names) {
      const id = makeEntryId(ctx.repo, entryKind, name);
      ctx.builder.addNode({
        id,
        type: 'entry',
        label: `${entryKind} ${name}`,
        repo: ctx.repo,
        file,
        line,
        kind: entryKind,
        meta: { pattern: name, adapter: spec.name },
      });
      ctx.builder.addEdge({
        from: id,
        to: handlerId,
        type: 'handles',
        confidence: 'static',
        file,
        line,
        ...(signature === undefined ? {} : signature),
        // Where the handler's parameters are not the message itself, the
        // message is named here: the same key a route's body is named with, so
        // that everything downstream asking what a receiver is given keeps
        // asking one question (R133).
        ...(body === undefined ? {} : { meta: { body } }),
      });
      first ??= id;
    }
    return first;
  };

  /**
   * The branches of a choice on the topic a subscription's handler makes
   * (P412), each drawn as a consumer of the topics it chooses: the method a
   * branch runs consumes those topics alone, beside the subscription's own
   * consumer, which stands for the whole of what it subscribes to. A topic
   * the subscription neither names nor selects by a regular expression -
   * the expression run once, over the topic the code writes - is drawn on
   * nothing, said in a row, as is a branch not read.
   */
  const drawTopicChoice = (
    choice: TopicChoice,
    at: {
      readonly names: readonly string[];
      readonly byRegex: readonly Subscribed[];
      readonly spec: BrokerSpec;
      readonly kind: string;
      readonly through: string;
      readonly stated: boolean;
      readonly file: string;
      readonly symbol: string;
    },
  ): void => {
    const { names, spec, file, symbol } = at;
    const tests = at.byRegex.flatMap((each) => (each.pattern?.kind === 'regex' ? [compiledRegex(each.pattern.source, each.pattern.flags)] : []));
    const subscribes = (topic: string): boolean => names.includes(topic) || tests.some((test) => test !== undefined && test.test(topic));
    const unread = (line: number, message: string): void => {
      ctx.report({
        file,
        line,
        reason: 'topic-choice-unread',
        level: 'info',
        message,
        hint: "Each branch of a choice on the topic is drawn on the topics it chooses, where the case is a topic the code states, the subscription takes it, and the branch calls a method of the class or a function of the repository's own.",
        symbol,
        adapter: spec.name,
      });
    };
    for (const each of choice.unread) unread(each.line, `${symbol} chooses on the topic, and ${each.text} is not read: ${each.why}`);
    for (const branch of choice.branches) {
      const chosen = branch.topics.filter(subscribes);
      for (const topic of branch.topics.filter((each) => !subscribes(each))) {
        unread(branch.line, `${symbol} chooses the topic ${topic}, which the subscription neither names nor selects`);
      }
      if (chosen.length === 0) continue;
      // A method of the class, its consumer named for the class as always; a
      // function of the repository's own, named for itself (R200).
      const handler = branch.handler;
      const drawn = drawnHandler(handler);
      const ownerName = handler.kind === 'method' ? handler.method.getFirstAncestorByKind(SyntaxKind.ClassDeclaration)?.getName() : undefined;
      if (drawn === undefined || (handler.kind === 'method' && ownerName === undefined)) continue;
      const handlerId = drawn.id;
      const consumerId =
        handler.kind === 'method' ? `consumer:${makeSymbolId(ctx.repo, drawn.file, ownerName as string, handler.method.getName())}` : `consumer:${handlerId}`;
      drawn.ensure();
      const entryId = entryOfHandler(chosen, at.kind, drawn.node, handlerId, spec, file, branch.line);
      ctx.builder.addNode({
        id: consumerId,
        type: 'consumer',
        label: handler.kind === 'method' ? `${ownerName as string}.${handler.method.getName()}` : drawn.label,
        repo: ctx.repo,
        file,
        line: branch.line,
        kind: at.kind,
        meta: { kind: at.kind, adapter: spec.name, decorator: at.through, entryId, [CHOSEN_ON_META]: 'topic' satisfies ChosenOn },
      });
      ctx.builder.addEdge({ from: consumerId, to: handlerId, type: 'handles', confidence: 'static', file, line: branch.line });
      for (const topic of chosen) {
        const channel = channelNodeOf(topic, spec, file, branch.line);
        alreadyStatic.add(pairKey(handlerId, topic));
        ctx.builder.addEdge({
          from: channel.id,
          to: consumerId,
          type: 'consumes',
          confidence: at.stated ? 'heuristic' : 'static',
          file,
          line: branch.line,
        });
      }
    }
  };

  /** Where subscriptions are read (R191), and what stands for a handler that cannot be followed. */
  interface Receiving {
    readonly calls: readonly CallExpression[];
    readonly file: string;
    /** The class the calls are written in, absent outside every class. */
    readonly owner?: ClassDeclaration;
    /** A class no index holds the calls are written in, its members read as functions (R207). */
    readonly made?: Made;
    /** The method or function that subscribes, or the top of the module. */
    readonly holder: HandlerTarget;
    /** The holder as rows name it: `Class.method`, `run`, `main.ts:top`. */
    readonly name: string;
    /** The calls are a module's own statements, outside every function. */
    readonly top: boolean;
  }

  // A worker made by a construction is read on its own, below (P271).
  const subscribing = specs.flatMap((spec) =>
    (spec.subscriberPatterns ?? []).filter((pattern) => pattern.constructs === undefined).map((pattern) => ({ spec, pattern })),
  );
  /**
   * How a subscription's receiver is the one a pattern names. A library's
   * pattern asks the checker alone, as it always has; a description the
   * project wrote - which names a type and no package - is also matched on
   * what the source states the receiver is, the way a described publish is,
   * so a bus from a package nobody installed is read at both ends (P121).
   * So is a library's pattern whose receiver is the channel itself - a
   * queue's `process` - as the publish on the same receiver is (P271), and
   * one on a value a client of the package handed back with the package not
   * installed, `conn.createChannel()`'s `consume` (R206), and one whose
   * declaration writes its class, `private socket: Socket | null` with the
   * package not installed (R210). A receiver stated only by a `new X` in
   * place stays the checker's.
   */
  const subscribedOn = (receiver: TsNode, pattern: SubscriberPattern): ReceiverEvidence | undefined =>
    pattern.receiverPackages === undefined || pattern.channel !== undefined
      ? receiverEvidence(receiver, pattern)
      : receiverIsFrom(receiver, pattern)
        ? 'checked'
        : (handedBackBy(receiver) !== undefined || declaredAs(receiver) !== undefined) && receiverEvidence(receiver, pattern) === 'stated'
          ? 'stated'
          : undefined;
  /** Every subscription a description matched and the reading below took up, for the row on the rest (R191). */
  const subscriptionsRead = new Set<CallExpression>();

  /**
   * Where a runner found outside the body that subscribes is written, as
   * that body is (R200): the method or function holding it, which a handler
   * written in place there is read in and stands for.
   */
  const receivingAt = (at: CallExpression, site: Receiving): Receiving => {
    const scope = holderAt(at);
    if (scope === undefined) return site;
    const { owner, method } = scope;
    if (owner !== undefined && method !== undefined) {
      return { ...site, owner, holder: { kind: 'method', method }, name: `${ctx.classes.get(owner)?.name ?? owner.getName() ?? '?'}.${method.getName()}`, top: false };
    }
    if (scope.fn === undefined) return site;
    const { owner: _subscribing, ...outside } = site;
    return { ...outside, ...(owner === undefined ? {} : { owner }), holder: { kind: 'function', fn: scope.fn }, name: scope.fn.name, top: false };
  };

  /**
   * A subscription whose handler a runner hands over, where no runner is
   * taken (R200): none on the receiver is read - it may be called where the
   * receiver is handed to another module - or several are, and which one runs
   * is not the code's to say. The body that subscribes stands for the handler.
   */
  const reportRunner = (reading: RunnerReading, subscribe: CallExpression, method: string, file: string, line: number, symbol: string): void => {
    const callee = subscribe.getExpression();
    const receiver = quoteOf(Node.isPropertyAccessExpression(callee) ? callee.getExpression() : callee, 40);
    const several = reading !== undefined && 'several' in reading ? reading.several : undefined;
    const unread = reading !== undefined && 'unread' in reading ? reading.unread : undefined;
    const stopped = reading !== undefined && 'stopped' in reading ? reading.stopped : undefined;
    const places = (calls: readonly CallExpression[]): string => calls.map((each) => `${ctx.fileOf(each)}:${lineColOf(each).line}`).join(', ');
    const annotate = `annotate the method that handles it with @Consumes('<channel>')`;
    ctx.report({
      file,
      line,
      reason: 'consumer-handler-unresolved',
      message:
        several !== undefined
          ? `${symbol} subscribes on ${receiver}, and ${several.length} calls of ${method} on it hand over a handler (${places(several)}); none is taken, so the chain stops at ${symbol}.`
          : unread !== undefined
            ? `${symbol} subscribes on ${receiver}, and the options ${receiver}.${method} is handed (${places(unread)}) are not written in place, so the chain stops at ${symbol}.`
            : stopped !== undefined
              ? `${symbol} subscribes on ${receiver}, and no ${method}(…) handing over a handler is read in the ${stopped.functions} functions of the repository's own it was followed through before the walk stopped at ${stopped.calls} calls read (it reads at most ${MOST_STEPS}), so the chain stops at ${symbol}.`
              : `${symbol} subscribes on ${receiver}, and no ${receiver}.${method}(…) handing over a handler is read, so the chain stops at ${symbol}.`,
      hint:
        several !== undefined
          ? `Hand the handler over in one ${method}, or ${annotate}.`
          : unread !== undefined
            ? `Write the options object in the call, or ${annotate}.`
            : `Call ${method} on the same field or variable in the same class or module, or ${annotate}.`,
      symbol,
    });
  };

  /**
   * Subscriptions made by calls (P121, R191): in a method of an indexed
   * class, as always; in a function of the repository's own in any spelling;
   * or in the statements at a module's top, which no function holds.
   */
  const emitSubscribers = (site: Receiving): void => {
    const { calls, file, owner, holder, name: symbolName } = site;
    const className = owner === undefined ? undefined : (ctx.classes.get(owner)?.name ?? owner.getName() ?? '?');

    // Which descriptions each call is read by, settled before any is drawn
    // (P121): every written one that matches, as before; a pattern only where
    // nothing written does, and only where it is the one pattern that does.
    // Asked first and drawn in the order below, so the channels keep the
    // places they were first seen at.
    const readBy = new Map<CallExpression, ReadonlySet<SubscriberPattern>>();
    /** Subscriptions whose receiver is known only from what the source states it is. */
    const stated = new Set<CallExpression>();
    for (const call of calls) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      // A browser's socket the browser half of this directory drew (R220).
      if (isBrowserDrawn(ctx.meta, call)) {
        subscriptionsRead.add(call);
        continue;
      }
      const evidence = new Map<SubscriberPattern, ReceiverEvidence>();
      const matches = subscribing.filter(({ pattern }) => {
        if (!methodMatches(callee.getName(), pattern.method) || !conditionsHold(call, pattern.where)) return false;
        const found = subscribedOn(callee.getExpression(), pattern);
        if (found !== undefined) evidence.set(pattern, found);
        return found !== undefined;
      });
      if (matches.some(({ pattern }) => evidence.get(pattern) === 'stated')) {
        stated.add(call);
        handedBack.read(call, callee.getExpression(), true);
      }
      if (matches.length === 0) {
        handedBack.unread(call, subscribing.map(({ pattern }) => pattern));
        continue;
      }
      const choice = precedenceOf(matches, (match) => match.pattern.describedBy);
      const at = { file, line: lineColOf(call).line, symbol: `${symbolName} -> ${quoteOf(callee)}` };
      for (const row of precedenceRows(choice, at, choice.chosen[0]?.spec.name)) ctx.report(row);
      readBy.set(call, new Set(inProcessFirst(choice.chosen, at.file, at.line).map((match) => match.pattern)));
      subscriptionsRead.add(call);
    }

    for (const spec of specs) {
      for (const pattern of spec.subscriberPatterns ?? []) {
        // A subscription read at a caller of the helper it is written in
        // (R199) is read again, after the rest, with what that caller hands in.
        const readings: Array<{ readonly call: CallExpression; readonly along?: Along }> = calls.map((call) => ({ call }));
        for (const { call, along } of readings) {
          if (readBy.get(call)?.has(pattern) !== true) continue;
          const callee = call.getExpression();
          if (!Node.isPropertyAccessExpression(callee)) continue;
          const spelling = callee.getName();
          // Read at a caller (R199), the handler is followed in the body it is
          // handed in and the consumer drawn there; the channel is drawn where
          // the caller hands it in. Else both are the subscription's own.
          const place = along?.handed === true ? along.from : site;
          const { file, owner, name: symbolName } = place;
          const className = owner === undefined ? undefined : (ctx.classes.get(owner)?.name ?? owner.getName() ?? '?');

          const args = call.getArguments();
          // The channel's receiver is the subscription's, wherever it is drawn.
          const context = contextOf(callee.getExpression(), site.owner);
          // A transport that subscribes by regular expressions reads each
          // element itself: a regular expression is a pattern, a string a
          // name (P412).
          // Read at a caller, what that caller hands in (R207).
          const byRegexes = spec.subscriptionSpelling?.pattern.kind === 'regex';
          const topics =
            along !== undefined
              ? along.topics
              : byRegexes
              ? readWrittenTopics(
                  call,
                  pattern.channel ?? (pattern.channelArg < 0 ? [] : [{ kind: 'argument', index: pattern.channelArg }]),
                  context,
                  ctx.config,
                  quoteOf(call),
                )
              : undefined;
          // A list handed as an in-process event's name is one name (P408 D1).
          // The emitter it listens on, where that is a class's own (R203): the
          // receiver is the subscription's, wherever it is drawn.
          // Read at a caller, the instance that caller names (R209).
          // Written in a method called from outside the class, each instance it is called on (R211).
          const ownBuses = spec.inProcess === undefined ? [undefined] : onInstances(spec, ownBusAt(spec, callee.getExpression(), site.file, lineColOf(call).line, site.name), along?.hops, call);
          const ownBus = ownBuses[0];
          const listed =
            along === undefined && pattern.channel === undefined && pattern.channelArg >= 0 ? listedName(spec, args[pattern.channelArg], ownBus) : undefined;
          // Each name or pattern an argument of its own (R200).
          const rest =
            along === undefined && pattern.restChannels === true && listed === undefined && topics === undefined
              ? restChannelsAt(call, pattern.channelArg, context, ctx.config)
              : undefined;
          const resolution = withoutEmptyNames(
            nameForKind(
              along?.resolution ??
                listed ??
                topics?.resolution ??
                rest?.resolution ??
                // A name a helper answers is read through it, as a publish's is (R221).
                throughHelpers(call, pattern.channel === undefined && pattern.channelArg >= 0 ? args[pattern.channelArg] : undefined, channelAt(call, pattern, context, ctx.config, quoteOf(call))),
              spec.channelKind,
            ),
          );
          const line = place === site ? lineColOf(call).line : (along?.at.line ?? lineColOf(call).line);
          /** Where the channel is drawn: the call that hands the helper its channel, read at a caller (R199). */
          const edgeAt = along?.at ?? { file, line };
          const beside = isResolved(resolution) ? (resolution.beside ?? []) : [];
          for (const each of rest?.unread ?? []) reportChannel(each, file, line, { named: symbolName });
          for (const each of beside) reportChannel(each, edgeAt.file, edgeAt.line, { named: symbolName });
          // Read as a subscription, so the row saying its receiver could not
          // be followed goes (P121), as a described publish's does.
          if (along === undefined) described.add(describedCallKey(file, line, call));
          // Read here, or at each caller that hands it its channel, where one it does not read has a row.
          const written = lineColOf(call);
          ctx.builder.messageCalls.read(ctx.fileOf(call), written.line, written.column);
          const shaping = endpointShapingAt(spec, site.owner, callee.getExpression());
          // A queue fed by the bindings read beside it (P417): its name, the
          // one a declaration answers where it is not read in place, or the
          // variable holding it, which a binding in the same scope names too.
          const queueRouting = along === undefined && pattern.bindsQueue === true && pattern.channelArg >= 0 ? spec.subscriptionSpelling?.exchange : undefined;
          const queue = queueRouting === undefined ? undefined : queueOf(args[pattern.channelArg], queueRouting);
          const readNames = isResolved(resolution) ? resolution.names : queue !== undefined && 'name' in queue ? [queue.name] : undefined;
          const names = readNames !== undefined && !isUnreadable(shaping)
            ? shapeChannelNames(readNames, shaping)
            : [];
          // The transport's own signals — a socket saying it connected — are
          // registered with the same call as an application event. Listening
          // for one is not consuming anything the application named.
          if (isResolved(resolution) && !isUnreadable(shaping) && names.length === 0) continue;
          const byRegex = (topics?.regexes ?? []).map((regex) => regexSubscribed(regex.source, regex.flags, spec.name));

          // The handler is either this call's own argument or one registered
          // separately on the same receiver.
          // Counted from the end where negative: the handler is last where the
          // arguments before it are optional (P271).
          let handler = along !== undefined ? along.handler : rest !== undefined ? rest.handler : pattern.handlerArg === undefined ? undefined : args.at(pattern.handlerArg);
          // A handler and a group named in an options object (P410).
          const optionsArg = pattern.options === undefined ? undefined : args[pattern.options.arg];
          const options = optionsArg !== undefined && Node.isObjectLiteralExpression(optionsArg) ? optionsArg : undefined;
          if (along === undefined && handler === undefined && options !== undefined && pattern.options?.handler !== undefined) {
            const property = options.getProperty(pattern.options.handler);
            handler =
              property === undefined
                ? undefined
                : Node.isPropertyAssignment(property)
                  ? property.getInitializer()
                  : Node.isShorthandPropertyAssignment(property)
                    ? property.getNameNode()
                    : undefined;
          }
          const optionGroup = options === undefined || pattern.options?.group === undefined ? undefined : optionString(options, pattern.options.group);
          // A verb that takes a name reads it as one on a transport of patterns (P409).
          const writtenName = along === undefined && pattern.channel === undefined && pattern.channelArg >= 0 ? args[pattern.channelArg] : undefined;
          // A name is a name on any transport, a queue's on exchanges too
          // (R200): never read as a key a binding would route by.
          const subscribed =
            pattern.byName === true ? names.map((name) => readSubscribed(spec.subscriptionSpelling, name, spec.name, { off: true })) : subscribedNames(spec, names);
          const group = optionGroup ?? subscribed.find((each) => each.group !== undefined)?.group;
          // The one job it takes, where the call names one (P271).
          const named = pattern.nameArg === undefined || args.length < 2 ? undefined : args[pattern.nameArg];
          const jobRead = named === undefined ? undefined : evaluateExpression(named);
          const jobName = jobRead?.resolved === true && typeof jobRead.value === 'string' ? jobRead.value : undefined;
          // A function the call hands over that is told how the subscription
          // went rather than each message (R207): the messages arrive at the
          // listener, as for a call that hands over none. Where that cannot be
          // told, the body that subscribes stands for the handler, with a row.
          let completionUntold = false;
          const handedInCall = rest !== undefined ? rest.handler : pattern.handlerArg === undefined ? undefined : args.at(pattern.handlerArg);
          if (along === undefined && handler !== undefined && handler === handedInCall && pattern.completion !== undefined) {
            const told = completionOf(handler, callee.getExpression(), pattern.completion);
            if (told !== 'listener') handler = undefined;
            if (told === 'unknown') {
              completionUntold = true;
              ctx.report({
                file,
                line,
                reason: 'consumer-handler-unresolved',
                message: `${symbolName} hands ${quoteOf(callee)} a function, and the client is not read, so whether it is told each message or only how the subscription went is not known; the chain stops at ${symbolName}.`,
                hint: `Type the client, or name the function's first parameter err where it is told the outcome, or annotate the method that handles the messages with @Consumes('<channel>').`,
                symbol: symbolName,
              });
            }
          }
          if (along === undefined && handler === undefined && !completionUntold && pattern.listenerMethod !== undefined) {
            const receiverText = callee.getExpression().getText();
            for (const other of calls) {
              const otherCallee = other.getExpression();
              if (!Node.isPropertyAccessExpression(otherCallee)) continue;
              if (otherCallee.getName() !== pattern.listenerMethod) continue;
              // Two subscriptions in one method each have their own listener.
              if (otherCallee.getExpression().getText() !== receiverText) continue;
              const [eventArg, handlerArg] = other.getArguments();
              const event = eventArg === undefined ? undefined : evaluateExpression(eventArg);
              if (event?.resolved !== true || event.value !== pattern.listenerEvent) continue;
              handler = handlerArg;
              break;
            }
          }
          // Handed over by a later call on the same receiver, in its options
          // (P412): in this body, or wherever the receiver is the same one -
          // another method of the class, another function of the module
          // (R200). The handler is then read where that call is written. Read
          // at a caller (R199), the handler and where it is read come with it.
          let runnerProperty = along?.runnerProperty;
          let handlerSite: Receiving = along?.from ?? site;
          if (along === undefined && handler === undefined && pattern.runner !== undefined) {
            const reading = runnerOf(call, calls, pattern.runner, ownFunctionOf);
            if (reading !== undefined && 'found' in reading) {
              handler = reading.found.handler;
              runnerProperty = reading.found.property;
              if (!calls.includes(reading.found.call)) handlerSite = receivingAt(reading.found.call, site);
            } else {
              reportRunner(reading, call, pattern.runner.method, file, line, symbolName);
            }
          }
          // A channel or a handler the function around it is handed (R199):
          // read at each call that decides it, as a publish's is (P267), and
          // here only where nothing calls the function or the walk stopped short.
          if (along === undefined) {
            const callers = alongCallers(call, pattern, context, resolution, handler, runnerProperty, site, handlerSite, byRegexes);
            if (callers !== undefined) {
              readings.push(...callers.alongs.map((each) => ({ call, along: each })));
              if (!callers.here) continue;
            }
          }
          const topicPath = runnerProperty === undefined ? undefined : pattern.runner?.topicAt?.[runnerProperty];

          // A handler handed every topic of the subscription that chooses on
          // the topic itself: each branch is drawn on the topics it chooses
          // (P412), a branch running a method of the class or a function of
          // the repository's own (R200). In a class, the method that holds
          // the handler stands for it; outside one, the handler is the
          // function it is read as anyway (R191).
          const inPlace = runnerProperty === undefined || handler === undefined ? undefined : choosingFunction(handler);
          const inPlaceChoice = inPlace === undefined ? undefined : readTopicChoice(inPlace, handlerSite.owner, topicPath);
          const followed = handler === undefined || (inPlaceChoice !== undefined && handlerSite.owner !== undefined) ? undefined : followHandler(handler, handlerSite);
          const target = followed ?? handlerSite.holder;
          const targetFunction =
            runnerProperty === undefined || followed === undefined ? undefined : functionLikeOf(followed.kind === 'method' ? followed.method : followed.fn.declaration);
          const choice =
            inPlaceChoice ??
            (targetFunction === undefined || followed === undefined
              ? undefined
              : readTopicChoice(
                  targetFunction as TopicHandlerFunction,
                  followed.kind === 'method' ? followed.method.getFirstAncestorByKind(SyntaxKind.ClassDeclaration) : undefined,
                  topicPath,
                ));
          if (handler !== undefined && followed === undefined && inPlaceChoice === undefined) {
            ctx.report({
              file,
              line,
              reason: 'consumer-handler-unresolved',
              hint:
                handlerSite.owner !== undefined
                  ? 'The listener does more than delegate, so the chain stops at the method that registered it.'
                  : handlerSite.top
                    ? 'The handler is no function this reads, so the chain stops at the top of the module that registered it.'
                    : 'The handler is no function this reads, so the chain stops at the function that registered it.',
              symbol: handlerSite.name,
            });
          }

          const drawn = drawnHandler(target);
          if (drawn === undefined) continue;
          const handlerId = drawn.id;
          const handlerMethod = drawn.node;
          // A method's consumer is named for the class that subscribes, as it
          // always was; a function's for the function itself (R191).
          const consumerId =
            target.kind === 'method' && className !== undefined
              ? `consumer:${makeSymbolId(ctx.repo, file, className, target.method.getName())}`
              : `consumer:${handlerId}`;

          drawn.ensure();
          // What the queue's bindings route to it (P417), beside its own name.
          const bound =
            queueRouting === undefined
              ? undefined
              : boundSubscribed(spec, queueRouting, queue, args[pattern.channelArg] === undefined ? '' : quoteOf(args[pattern.channelArg] as TsNode), {
                  file,
                  line,
                  symbol: symbolName,
                  consumer: consumerId,
                });
          const boundNames = (bound?.subscribed ?? []).map((each) => each.subscribed.name);
          // Drawn before the consumer, because the consumer records which entry
          // it answers and a `null` there is exactly what this used to say.
          const entryId = entryOfHandler(
            [...names, ...byRegex.map((each) => each.name), ...(names.length === 0 ? [...new Set(boundNames)] : [])],
            pattern.kind,
            handlerMethod,
            handlerId,
            spec,
            file,
            line,
          );

          ctx.builder.addNode({
            id: consumerId,
            type: 'consumer',
            label: drawn.label,
            repo: ctx.repo,
            file,
            line,
            kind: pattern.kind,
            // The spelling written at the call site, not the first the
            // description happens to list: what a reader opening the file sees.
            meta: {
              kind: pattern.kind,
              adapter: spec.name,
              decorator: spelling,
              entryId,
              ...(ownBus === undefined ? {} : { bus: ownBus.owner }),
              ...(jobName === undefined ? {} : { jobName }),
              ...(group === undefined ? {} : { group }),
              // The exchanges its queue is bound on (P417): one, as a decorator's binding names it, or each;
              // null where no binding's exchange is read and one is written and not read (R201).
              ...(bound === undefined || bound.exchanges.length === 0
                ? bound?.exchangeUnread === true
                  ? { exchange: null }
                  : {}
                : bound.exchanges.length === 1
                  ? { exchange: bound.exchanges[0] }
                  : { exchanges: bound.exchanges }),
              // The queue by its name, which a binding read in another service is matched by (R201).
              ...(queueRouting !== undefined && queue !== undefined && 'name' in queue ? { [CONSUMED_QUEUE_META]: queue.name } : {}),
              ...(bound === undefined || bound.undeclared.length === 0 ? {} : { [EXCHANGE_UNDECLARED_META]: bound.undeclared }),
              ...(pattern.describedBy === undefined ? {} : { describedBy: pattern.describedBy }),
            },
          });
          // A queue the broker names is fed by its bindings alone: no name of it is missing.
          const isNamedByBroker = queue !== undefined && 'holder' in queue && queue.chosenByBroker === true && (bound?.subscribed ?? []).length > 0;
          // Regular expressions beside a name that was not read are drawn without it, so its row is said here.
          const isNameLost = names.length === 0 && byRegex.length > 0 && topics?.onlyRegexes === false && !isResolved(resolution);
          if (isNameLost) reportChannel(resolution, edgeAt.file, edgeAt.line, { named: symbolName });
          const isPartlyRead = isNameLost || beside.length > 0 || (rest?.unread ?? []).length > 0 || (topics?.unread ?? []).length > 0 || bound?.keyUnread === true;
          if (isPartlyRead || (names.length === 0 && byRegex.length === 0 && !isNamedByBroker)) takingUnread.add(consumerId);
          // A handler written in place that does more than delegate (P369):
          // the method that registered it stands for it in the graph, and the
          // function itself is read for the types it chooses, where it is written.
          if (handler !== undefined && followed === undefined && isWrittenFunction(handler)) {
            recordSubscriptionAt(consumerId, handler, `${quoteOf(callee.getExpression(), 40)}.${spelling}`);
          }
          ctx.builder.addEdge({
            from: consumerId,
            to: handlerId,
            type: 'handles',
            confidence: 'static',
            file,
            line,
          });

          reportUnreadRegexes(topics?.unread ?? [], edgeAt.file, edgeAt.line, symbolName, spec.name);
          const boundTo = bound?.subscribed ?? [];
          if (names.length === 0 && byRegex.length === 0) {
            const symbol = symbolName;
            // Every element a regular expression not read: its row says so, and there is no name to refuse.
            if (topics?.onlyRegexes === true) continue;
            // Nothing sends to one the broker names by a name the code could write, so its name is no gap (P417).
            if (!isNamedByBroker) {
              if (isUnreadable(shaping)) reportEndpoint(shaping, spec, edgeAt.file, edgeAt.line, { named: symbol });
              else reportChannel(resolution, edgeAt.file, edgeAt.line, { named: symbol });
            }
            if (boundTo.length === 0) continue;
          }
          // Recorded against the handler, which is the method a `@Consumes`
          // would be written on — not against the method that registered the
          // subscription, which is usually `onModuleInit` and annotates nothing.
          const via = isResolved(resolution) ? resolution.via : undefined;
          reportUnreadPattern(subscribed, writtenName, edgeAt.file, edgeAt.line, symbolName, spec.name);
          const queueName = queue !== undefined && 'name' in queue ? queue.name : undefined;
          const drawnOn: Array<Subscribed & { binding?: { queue?: string; exchange?: string; key?: string }; undeclared?: string }> = [
            ...(names.length === 0 ? [] : subscribed),
            ...byRegex,
            // Each binding of the queue, said on its edge (P417).
            ...boundTo.map(({ subscribed: each, exchange, key, undeclared }) => ({
              ...each,
              binding: { ...(queueName === undefined ? {} : { queue: queueName }), ...(exchange === undefined ? {} : { exchange }), ...(key === undefined ? {} : { key }) },
              ...(undeclared === undefined ? {} : { undeclared }),
            })),
          ];
          for (const { name, pattern: subscribedBy, binding, undeclared } of drawnOn) {
            // On each emitter it goes through: one, or each instance it is called on (R211).
            for (const onBus of ownBuses) {
              // A listener the in-process bus never registers is drawn on no channel (P408 D1).
              const listened = listenerDrawn(spec, name, binding === undefined ? via : undefined, edgeAt.file, edgeAt.line, drawn.label, onBus);
              if (listened === undefined) continue;
              const channel = channelNodeOf(name, spec, edgeAt.file, edgeAt.line, binding === undefined ? via : undefined, onBus);
              markPattern(channel, subscribedBy);
              alreadyStatic.add(pairKey(handlerId, name));
              const writtenAs = writtenKey(subscribedBy);
              if (writtenAs !== undefined && writtenAs !== name) alreadyStatic.add(pairKey(handlerId, writtenAs));
              const inProcessPattern = binding === undefined ? patternMeta(channel, spec, name, via, SUBSCRIBED_PATTERN_META, onBus) : undefined;
              const own = subscribedBy !== undefined ? { [SUBSCRIBED_PATTERN_META]: subscribedBy } : inProcessPattern;
              const unreadInstance = instanceMeta(onBus);
              const plain = binding === undefined ? own : { ...own, binding, ...(undeclared === undefined ? {} : { [EXCHANGE_UNDECLARED_META]: undeclared }) };
              const meta = Object.keys(unreadInstance).length === 0 ? plain : { ...plain, ...unreadInstance };
              addConsumes(
                {
                  from: channel.id,
                  to: consumerId,
                  type: 'consumes',
                  // A receiver known only from what the source states is what the
                  // author meant rather than what a compiler checked; a caller
                  // that may run another implementation, a guess (R158).
                  confidence: stated.has(call) || listened.doubt !== undefined || along?.undecided === true ? 'heuristic' : 'static',
                  file: edgeAt.file,
                  line: edgeAt.line,
                  ...(meta === undefined && listened.doubt === undefined ? {} : { meta: { ...meta, ...(listened.doubt === undefined ? {} : { because: [listened.doubt] }) } }),
                },
                undeclared,
              );
            }
          }
          if (choice !== undefined) {
            drawTopicChoice(choice, {
              names,
              byRegex,
              spec,
              kind: pattern.kind,
              through: runnerProperty ?? spelling,
              stated: stated.has(call),
              file,
              symbol: drawn.label,
            });
          }
        }
      }
    }

    // A subscription to every channel of a bus at once (P369), in a class:
    // it is told by what it hands over, a method of the class or a function
    // that delegates to one.
    if (owner === undefined || className === undefined || holder.kind !== 'method') return;
    const method = holder.method;
    for (const call of calls) {
      if (readBy.has(call)) continue;
      const wide = busWideSubscription(call, owner);
      if (wide === undefined) continue;
      const { spec, spelling, handed, subscribe } = wide;
      // The method it hands every message to, where it only delegates; else the method that subscribes stands for it.
      const delegate = isWrittenFunction(handed) ? delegateOf(handed) : undefined;
      const target = isWrittenFunction(handed) ? (delegate === undefined ? undefined : referencedMethod(delegate, owner)) : referencedMethod(handed, owner);
      const handlerMethod = target ?? method;
      const handlerId = ctx.methodIdOf(handlerMethod);
      if (handlerId === undefined) continue;
      const consumerId = `consumer:${makeSymbolId(ctx.repo, file, className, handlerMethod.getName())}`;
      const { line } = lineColOf(call);
      // On a class's own emitter, every event of that emitter alone (R203).
      const callee = call.getExpression();
      const own = spec.inProcess === undefined || !Node.isPropertyAccessExpression(callee) ? undefined : ownBusAt(spec, callee.getExpression(), file, line, `${className}.${handlerMethod.getName()}`);
      // Registered in a method called only on instances told apart, those instances' channels alone (R211).
      const through = own === undefined ? undefined : busReaderOf(spec)?.instancesThrough(own, call);
      const instances = through !== undefined && 'instances' in through ? through.instances : undefined;
      // Called from outside on an instance not told apart: every instance's, and why (R214).
      const unreadInstance = through !== undefined && 'instanceUnread' in through ? through.instanceUnread : undefined;
      const known = ctx.builder.getNode(consumerId);
      ctx.ensureMethodNode(handlerMethod);
      ctx.builder.addNode({
        id: consumerId,
        type: 'consumer',
        label: `${className}.${handlerMethod.getName()}`,
        repo: ctx.repo,
        file,
        line,
        kind: 'event',
        meta: {
          kind: 'event',
          adapter: spec.name,
          decorator: spelling,
          entryId: null,
          [EVERY_CHANNEL_META]: spec.name,
          ...(own === undefined ? {} : { bus: own.owner }),
          ...(instances === undefined ? {} : { [BUS_INSTANCES_META]: instances }),
          ...(unreadInstance === undefined ? {} : { [BUS_INSTANCE_UNREAD_META]: unreadInstance }),
        },
      });
      const node = ctx.builder.getNode(consumerId);
      if (node !== undefined && node.meta?.[EVERY_CHANNEL_META] === undefined) node.meta = { ...node.meta, [EVERY_CHANNEL_META]: spec.name };
      // The same handler read before: on every instance where either is, else on the instances of both.
      const had = known?.meta?.[BUS_INSTANCES_META];
      if (node !== undefined && known !== undefined) {
        const { [BUS_INSTANCES_META]: _merged, ...rest } = node.meta ?? {};
        node.meta = instances === undefined || !Array.isArray(had) ? rest : { ...rest, [BUS_INSTANCES_META]: [...new Set([...(had as string[]), ...instances])].sort() };
      }
      // Read where it is written: the `subscribe` with the operators in front
      // of it, or the function handed to the call itself.
      if (subscribe !== undefined) recordSubscriptionAt(consumerId, subscribe, `${className}.${spelling}`);
      else if (isWrittenFunction(handed)) recordSubscriptionAt(consumerId, handed, `${className}.${spelling}`);
      ctx.builder.addEdge({ from: consumerId, to: handlerId, type: 'handles', confidence: 'static', file, line });
    }
  };

  /** Past the parentheses and casts around a function handed over. */
  const bareOf = (node: TsNode): TsNode => {
    let at = node;
    while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at)) at = at.getExpression();
    return at;
  };

  /** A method of the class handed over by reference: `this.onEvent`, `this.onEvent.bind(this)`. */
  const referencedMethod = (handed: TsNode, owner: ClassDeclaration): ClassMethod | undefined => {
    let at = bareOf(handed);
    if (Node.isCallExpression(at)) {
      const callee = at.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'bind') return undefined;
      at = callee.getExpression();
    }
    if (!Node.isPropertyAccessExpression(at) || !Node.isThisExpression(at.getExpression())) return undefined;
    return methodNamedOn(owner, at.getName());
  };

  /**
   * Records where a consumer's messages arrive (P362, P369): a `subscribe`
   * call, read with the operators in front of it, or a function written in
   * place. The message-type reading reads it there rather than in the method
   * that registered it.
   */
  const recordSubscriptionAt = (consumerId: string, at: TsNode, through: string): void => {
    const node = ctx.builder.getNode(consumerId);
    if (node === undefined) return;
    const start = bareOf(at);
    const place = lineColOf(start);
    const known = subscriptionsOf(node);
    if (known.some((each) => each.line === place.line && each.column === place.column)) return;
    node.meta = {
      ...node.meta,
      [SUBSCRIPTIONS_META]: [...known, { line: place.line, column: place.column, through }].sort((a, b) => a.line - b.line || a.column - b.column),
    };
  };

  /**
   * A call on a project's own bus that names no channel and hands over what
   * runs on every message (P369): `bus.all().subscribe(fn)`,
   * `bus.all().pipe(…).subscribe(fn)`, `bus.onAny(fn)`. The bus is a receiver
   * a description the project wrote names - its publishing or its subscribing
   * call - and the method is none of the ones the description reads. Every
   * argument is a function, so none of them is a channel.
   */
  const busWideSubscription = (
    call: CallExpression,
    owner: ClassDeclaration,
  ): { spec: BrokerSpec; spelling: string; handed: TsNode; subscribe?: CallExpression } | undefined => {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return undefined;
    const spelling = callee.getName();
    const receiver = callee.getExpression();
    // A library's own call that takes every channel, on the receiver its
    // subscriptions are made on: an emitter's `onAny(listener)` (P408).
    const library = specs.find(
      (each) =>
        each.everyChannelMethods?.includes(spelling) === true &&
        (each.subscriberPatterns ?? []).some((pattern) => receiverEvidence(receiver, pattern) !== undefined),
    );
    const spec = library ?? specs.find((each) => {
      const own = [...each.producerPatterns, ...(each.subscriberPatterns ?? [])].filter(
        (pattern) => pattern.receiverType !== undefined && (pattern as { receiverPackages?: unknown }).receiverPackages === undefined,
      );
      if (own.length === 0) return false;
      // One of the calls the description reads is not a subscription to everything.
      if (own.some((pattern) => methodMatches(spelling, pattern.method))) return false;
      return own.some((pattern) => receiverEvidence(receiver, pattern) !== undefined);
    });
    if (spec === undefined) return undefined;
    const args = call.getArguments();
    if (!args.every((arg) => isWrittenFunction(arg) || referencedMethod(arg, owner) !== undefined)) return undefined;
    if (args.length > 0) return { spec, spelling, handed: args[0] as TsNode };
    // The answer subscribed: directly, or through the operators of a `pipe`.
    let answer: TsNode = call;
    for (let step = 0; step < 8; step += 1) {
      const access = answer.getParent();
      if (access === undefined || !Node.isPropertyAccessExpression(access) || access.getExpression() !== answer) return undefined;
      const next = access.getParent();
      if (next === undefined || !Node.isCallExpression(next) || next.getExpression() !== access) return undefined;
      if (access.getName() === 'subscribe') {
        const [handed] = next.getArguments();
        return handed === undefined ? undefined : { spec, spelling, handed, subscribe: next };
      }
      if (access.getName() !== 'pipe' && access.getName() !== 'asObservable') return undefined;
      answer = next;
    }
    return undefined;
  };

  /**
   * How a publishing call is known to be one a pattern describes, if it is.
   *
   * The method and the receiver, as for every call, or the function's own name
   * for a helper written as a function; and for a pattern that names the
   * command it sends, that command, because the same method sends every other
   * kind too.
   */
  const evidenceFor = (pattern: CallPattern, call: CallExpression): ReceiverEvidence | undefined => {
    const callee = call.getExpression();
    const evidence =
      pattern.module !== undefined
        ? moduleFunctionEvidence(callee, pattern.module, pattern.method)
        : pattern.calledAs === 'function'
        ? functionEvidence(callee, pattern.method)
        : Node.isPropertyAccessExpression(callee) && methodMatches(callee.getName(), pattern.method)
          ? receiverEvidence(callee.getExpression(), pattern)
          : undefined;
    return evidence !== undefined && appliesAt(call, pattern) && conditionsHold(call, pattern.where) ? evidence : undefined;
  };

  /**
   * The calls a body holds itself (R191): not those written in a function
   * inside it that is a body of its own - a handler a route registers, an
   * object's member - which that body reads, so a subscription is read once.
   */
  const ownCalls = (scope: Scope): CallExpression[] => {
    const calls: CallExpression[] = [];
    forEachCall(
      scope.body,
      (call) => {
        if (holderAt(call) === scope) calls.push(call as unknown as CallExpression);
      },
      scope.leaveOut,
    );
    return calls;
  };

  /** Nothing bound: a handler is read where the subscription is written, not along its callers. */
  const NOTHING_BOUND: Bound = new Map();

  /**
   * The function of the repository's own a call runs (R207): a method of the
   * class by `this`, or a function by its name, through imports - what a
   * runner handed a consumer is looked for in.
   */
  const ownFunctionOf: OwnFunctionOf = (call) => {
    const owner = call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    const target = functionBehind(call.getExpression(), owner, NOTHING_BOUND);
    if (target === undefined) return undefined;
    const fn = functionLikeOf(target.kind === 'method' ? target.method : target.fn.declaration);
    const body = fn?.getBody();
    return fn === undefined || body === undefined ? undefined : { parameters: fn.getParameters(), body };
  };

  /**
   * The function a subscription's handler runs, where it can be named
   * (R191): a method of the class that only delegates (`(m) => this.on(m)`),
   * one handed over by reference (`this.on`, `this.on.bind(this)`), a function
   * of the module's own (`onMessage`), one a handler written in place only
   * hands the message on to, and a function written in the body around the
   * subscription under a name. Outside a class, a handler written in place
   * that does more is a function of its own, named for the body it is written
   * in and the call it is handed to; in a class the method that registered it
   * stands for it, as it always has. `undefined` where nothing is named.
   */
  const followHandler = (handler: TsNode, site: Receiving, depth = 0): HandlerTarget | undefined => {
    const { owner } = site;
    if (depth > 2) return undefined;
    if (owner !== undefined) {
      const method = targetOfHandler(handler, owner);
      if (method !== undefined) return { kind: 'method', method };
    }
    // A member of the class by `this` or by the class's name, a static one too, of any class (R207).
    const member = memberHandedTo(handler, site);
    if (member !== undefined) return member;
    const named = functionBehind(handler, owner, NOTHING_BOUND);
    if (named !== undefined) return named;
    const written = bareOf(handler);
    if (Node.isIdentifier(written)) {
      // A name given to a function written in the body around it.
      const declaration = written.getSymbol()?.getDeclarations()[0];
      const value = declaration !== undefined && Node.isVariableDeclaration(declaration) ? declaration.getInitializer() : undefined;
      return value !== undefined && (Node.isArrowFunction(bareOf(value)) || Node.isFunctionExpression(bareOf(value))) ? followHandler(value, site, depth + 1) : undefined;
    }
    // A function written in place, or a method of the options object it is handed in (`{ eachMessage(payload) { … } }`).
    const writtenInPlace = Node.isArrowFunction(written) || Node.isFunctionExpression(written) || (Node.isMethodDeclaration(written) && Node.isObjectLiteralExpression(written.getParent()));
    if (!writtenInPlace) return undefined;
    const delegated = delegatedFunction(written, owner);
    if (delegated !== undefined) return delegated;
    // In a class, the member that registered it stands for it, whether an index holds the class or not (R207).
    if (owner !== undefined || site.made !== undefined) return undefined;
    // Written at a module's top, it is the function the walk over the module named already.
    const placed = Node.isMethodDeclaration(written) ? undefined : bodies.get(written.getBody());
    if (placed?.fn !== undefined) return { kind: 'function', fn: placed.fn };
    return { kind: 'function', fn: inlineProcessor(written, site.holder.kind === 'function' && !site.top ? site.holder.fn.name : undefined) };
  };

  /**
   * The function of the module's own a handler written in place hands the
   * message on to, where that is all it does (R191): one statement, a call
   * of the function, awaited or not - `({ message }) => charge(parse(message))`.
   * A handler that does anything beside it is a step of its own.
   */
  const delegatedFunction = (written: ArrowFunction | FunctionExpression | MethodDeclaration, owner: ClassDeclaration | undefined): HandlerTarget | undefined => {
    const callee = soleCallee(written);
    if (callee === undefined || !Node.isIdentifier(callee)) return undefined;
    const target = functionBehind(callee, owner, NOTHING_BOUND);
    return target?.kind === 'function' ? target : undefined;
  };

  /** What a function written in place calls, where one call, awaited or not, is all it does. */
  const soleCallee = (written: ArrowFunction | FunctionExpression | MethodDeclaration): TsNode | undefined => {
    const body = written.getBody();
    if (body === undefined) return undefined;
    let only: TsNode | undefined = body;
    if (Node.isBlock(body)) {
      const statements = body.getStatements();
      const [statement] = statements;
      only = statements.length === 1 && (Node.isExpressionStatement(statement) || Node.isReturnStatement(statement)) ? statement.getExpression() : undefined;
    }
    while (only !== undefined && (Node.isAwaitExpression(only) || Node.isVoidExpression(only) || Node.isParenthesizedExpression(only) || Node.isAsExpression(only))) {
      only = only.getExpression();
    }
    return only === undefined || !Node.isCallExpression(only) ? undefined : bareOf(only.getExpression());
  };

  /** A subscription read at a caller of the helper it is written in (R199), with what that caller hands in. */
  interface Along {
    /** The call that hands the helper its values: the consumes edge and the rows about the channel are drawn there. */
    readonly at: { readonly file: string; readonly line: number };
    readonly resolution: ChannelResolution;
    /** What the caller hands in read element by element, where a regular expression is among it (P412, R207). */
    readonly topics?: WrittenTopics;
    readonly handler: TsNode | undefined;
    readonly runnerProperty: string | undefined;
    /** The body the handler is read in: the caller's where the caller hands it in, else where the helper reads it. */
    readonly from: Receiving;
    /** The caller hands the handler in, so the consumer is drawn at the caller. */
    readonly handed: boolean;
    /** A call on the way may run another implementation instead (R158). */
    readonly undecided: boolean;
    /** The calls followed out through, innermost first (R209: the instance of a class's own emitter they name). */
    readonly hops: readonly CallExpression[];
  }

  /** A body as the reading of its subscriptions takes it, without the calls it holds. */
  const receivingOf = (scope: Scope, calls: readonly CallExpression[] = []): Receiving | undefined => {
    const { owner, method, fn } = scope;
    if (owner !== undefined && method !== undefined) {
      const className = ctx.classes.get(owner)?.name ?? owner.getName() ?? '?';
      return { calls, file: scope.file, owner, holder: { kind: 'method', method }, name: `${className}.${method.getName()}`, top: false };
    }
    if (fn === undefined) return undefined;
    return { calls, file: scope.file, ...(owner === undefined ? {} : { owner }), holder: { kind: 'function', fn }, name: fn.name, top: Node.isSourceFile(scope.body) };
  };

  /**
   * The parameter a subscription hands its messages to, where the handler is
   * one (R199): the parameter itself (`callback: handler`, `{ eachMessage }`),
   * or a callback written in place that only hands the message on to it
   * (`(err, msg) => handler(msg)`). The name as written there, for the walk
   * out to the callers to start from.
   */
  const handedParameter = (handler: TsNode): TsNode | undefined => {
    const written = bareOf(handler);
    const callee = Node.isArrowFunction(written) || Node.isFunctionExpression(written) ? soleCallee(written) : written;
    if (callee === undefined || !Node.isIdentifier(callee)) return undefined;
    const parent = callee.getParent();
    const symbol = parent !== undefined && Node.isShorthandPropertyAssignment(parent) && parent.getNameNode() === callee ? parent.getValueSymbol() : callee.getSymbol();
    return symbol?.getDeclarations().some((each) => Node.isParameterDeclaration(each)) === true ? callee : undefined;
  };

  /** Each helper already said to be handed on as a value, so it is said once. */
  const handedOn = new Set<TsNode>();

  /**
   * A helper whose channel its callers hand in, handed on somewhere as a value
   * rather than called (R199) - kept in a record, handed to another function,
   * bound: a call through that value is not followed, so what it subscribes
   * to is a row at the first such place, never a guess.
   */
  const reportHandedOn = (site: Receiving): void => {
    const declaration = site.holder.kind === 'method' ? site.holder.method : site.holder.fn.declaration;
    if (!Node.isFunctionDeclaration(declaration) && !Node.isVariableDeclaration(declaration) && !Node.isMethodDeclaration(declaration) && !Node.isPropertyDeclaration(declaration)) return;
    if (handedOn.has(declaration)) return;
    handedOn.add(declaration);
    const name = declaration.getNameNode();
    for (const reference of declaration.findReferencesAsNodes()) {
      if (reference === name) continue;
      const parent = reference.getParent();
      if (parent === undefined) continue;
      const called = Node.isPropertyAccessExpression(parent) && parent.getNameNode() === reference ? parent : reference;
      const around = called.getParent();
      if (around !== undefined && Node.isCallExpression(around) && around.getExpression() === called) continue;
      if (
        Node.isImportSpecifier(parent) ||
        Node.isExportSpecifier(parent) ||
        Node.isImportClause(parent) ||
        Node.isNamespaceImport(parent) ||
        Node.isExportAssignment(parent) ||
        Node.isTypeQuery(parent)
      ) {
        continue;
      }
      if (reference.getSourceFile().isInNodeModules()) continue;
      ctx.report({
        file: ctx.fileOf(reference),
        line: lineColOf(reference).line,
        reason: 'channel-dynamic',
        message: `\`${site.name}\` subscribes to the channel its callers hand in, and it is handed on here as a value, so what a call through it subscribes to is not read.`,
        hint: 'Call the helper by its name where the channel is decided, or subscribe there.',
        symbol: site.name,
      });
      return;
    }
  };

  /**
   * The callers a subscription's channel or handler is decided at, each read,
   * where either is a parameter of the function the subscription is written
   * in (R199): what P267 does for a publish. The values are followed out
   * through the calls that hand them in, as far and as wide as a publish's
   * are, and each call that decides them is one reading: the channel it
   * hands in, read there, and the handler it hands in, followed in the body
   * that call is written in. A handler the helper holds itself stays the
   * helper's. `undefined` where nothing waits on a caller; `here` where the
   * subscription still answers for itself - nothing calls the helper, or the
   * walk stopped short.
   */
  const alongCallers = (
    call: CallExpression,
    pattern: SubscriberPattern,
    context: LocatorContext,
    resolution: ChannelResolution,
    handler: TsNode | undefined,
    runnerProperty: string | undefined,
    site: Receiving,
    handlerSite: Receiving,
    byRegexes: boolean,
  ): { alongs: Along[]; here: boolean } | undefined => {
    if (site.top) return undefined;
    const parts = addressOf(pattern);
    const elements = isResolved(resolution) ? [] : readAddress(call, parts, undefined, context, ctx.config, quoteOf(call));
    // The one part of the address not written as a literal, as a publish's is followed (P267).
    const open = parts.filter((each) => !('literal' in each));
    const [part] = open;
    const addresses =
      elements.length === 0 || part === undefined || open.length !== 1 || 'literal' in part ? undefined : addressesWaiting(call, part.at, elements, context);
    const handed = handler === undefined ? undefined : handedParameter(handler);
    const handlerHeld = handed === undefined ? undefined : heldAtSite(handed, call);
    const handlerWaits = handlerHeld !== undefined && waits(handlerHeld);
    if (addresses === undefined && !handlerWaits) return undefined;
    reportHandedOn(site);
    const count = addresses?.length ?? 0;
    const walked = forwardedPublish([...(addresses ?? []), handlerWaits ? handlerHeld : undefined], ctx.di, count + 1, count);
    const alongs = walked.sites.flatMap((each): Along[] => {
      const scope = holderOrTop(each.site);
      const from = scope === undefined ? undefined : receivingOf(scope);
      const file = ctx.fileOf(each.site);
      const { line } = lineColOf(each.site);
      if (from === undefined) {
        ctx.report({
          file,
          line,
          reason: 'subscription-unread',
          message: `\`${site.name}\` is called here to subscribe, in a body this reading does not hold, so no consumer is drawn for it.`,
          hint: "Call the helper in a method, a function, a constructor or the module's top.",
          symbol: site.name,
        });
        return [];
      }
      // A regular expression the caller hands in, on a transport that
      // subscribes by them, is read as one written in place is (P412, R207).
      const regexes: Array<{ source: string; flags: string }> = [];
      const regexesUnread: string[] = [];
      let names = 0;
      const read =
        addresses === undefined
          ? resolution
          : collapsed(
              each.values.slice(0, count).flatMap((queue, index): AddressedElement[] => {
                if (queue === undefined) {
                  names += 1;
                  return elements[index] === undefined ? [] : [elements[index] as AddressedElement];
                }
                const dynamic = (why: string): AddressedElement => ({
                  resolution: { unresolved: 'channel-dynamic', text: quoteOf(queue.expression), why },
                });
                if (queue.kind === 'written') {
                  const choices = (queue.choices ?? [queue.expression]).filter((choice) => {
                    const regex = byRegexes ? readRegex(choice) : undefined;
                    if (regex === undefined) return true;
                    if ('unread' in regex) regexesUnread.push(regex.unread);
                    else if (!regexes.some((known) => known.source === regex.source && known.flags === regex.flags)) regexes.push(regex);
                    return false;
                  });
                  names += choices.length;
                  const written = choices.map((choice) => writtenAt(choice, parts));
                  return queue.partial === undefined ? written : [...written, dynamic(queue.partial)];
                }
                names += 1;
                return [
                  dynamic(
                    queue.kind === 'unread'
                      ? queue.why
                      : each.stopped === 'budget'
                        ? `The channel is handed in from further out than the ${MOST_STEPS} calls the walk out from one subscription reads.`
                        : `The channel is ${quoteOf(queue.expression)}, handed in by nothing a call names: a function no call names by itself, such as a callback, or an instance this cannot follow to where it is made.`,
                  ),
                ];
              }),
            );
      const value = handlerWaits ? each.values[count] : undefined;
      const regexed = regexes.length > 0 || regexesUnread.length > 0;
      return [
        {
          at: { file, line },
          resolution: read,
          ...(regexed ? { topics: { resolution: read, regexes, unread: regexesUnread, onlyRegexes: names === 0 } } : {}),
          handler: handlerWaits ? value?.expression : handler,
          runnerProperty: handlerWaits ? undefined : runnerProperty,
          from: handlerWaits ? from : handlerSite,
          handed: handlerWaits,
          undecided: each.undecided,
          hops: each.hops,
        },
      ];
    });
    return { alongs, here: walked.here };
  };

  /**
   * Receiving, for a body that is a method of an indexed class.
   *
   * A handler registered by a decorator needs the class the method belongs
   * to, so that half stays class-shaped and is asked only of the methods. A
   * subscription made by a call is read in every body (R191): a method, a
   * class's field holding a function, a function of the module in any
   * spelling, as a publish is. It is read in the same pass as the
   * publish rather than in a walk of its own so that the two keep arriving in
   * the order they are written in: a channel node records the first place it
   * was seen, and splitting the walks moved that from the handler to the
   * publish for every channel both ends of a repository name.
   */
  const readReceiving = (scope: Scope): void => {
    const { owner, method } = scope;
    const receiving = receivingOf(scope, ownCalls(scope));
    if (receiving !== undefined) emitSubscribers(receiving);
    // A handler is registered by a decorator, and a decorator on a property
    // registers nothing in any of these frameworks: there is no handler here
    // to find.
    if (owner === undefined || method === undefined || !Node.isMethodDeclaration(method)) return;
    // There is deliberately no test here that the graph already holds this
    // method. Receiving was the last reader that asked, and it asked for the
    // same reason the other two did: before the emitters learned to create the
    // node a leaf hangs off, an edge to a method nobody had added went nowhere,
    // so the gate stood in for a node that did not exist yet. It no longer
    // stands in for anything — `emitConsumer` and `emitSubscribers` both call
    // `ensureMethodNode` before they draw — and what it did instead was hide a
    // decorated handler on a class no route and no call reaches, which is the
    // ordinary shape of a worker whose only way in is the channel itself.
    // Unreached is not unwritten: a handler is a fact about the source, and the
    // reader's job is to say what the source says (R60).
    const className = ctx.classes.get(owner)?.name ?? owner.getName() ?? '?';
    const file = scope.file;

    /**
     * The decorators of the repository's own on the handler that apply a
     * pattern's decorator (R221), read once per decorator name. Only a
     * pattern that reads all it needs off the method's own decorator: one
     * whose channel is above the class, whose job or exchange another
     * argument names, or that needs values written on it, is not followed.
     */
    const ownUses = new Map<string, readonly OwnDecoratorUse[]>();
    const usesOf = (pattern: ConsumerPattern): readonly OwnDecoratorUse[] => {
      if (pattern.classDecorator !== undefined || pattern.nameArgIndex !== undefined || pattern.where !== undefined || pattern.exchange !== undefined) return [];
      const known = ownUses.get(pattern.decorator);
      if (known !== undefined) return known;
      const found = ownDecoratorUses(method, pattern.decorator);
      ownUses.set(pattern.decorator, found);
      return found;
    };
    /** Whether a description marks this handler, its required values written on the decorator. */
    const marks = (pattern: ConsumerPattern): boolean => {
      if (pattern.classDecorator !== undefined && pattern.nameArgIndex === undefined) {
        // A worker class handles its queue through one named method.
        if (method.getName() !== 'process') return false;
        const decorator = getDecorator(owner, pattern.classDecorator);
        return decorator !== undefined && conditionsHold(decorator, pattern.where);
      }
      if (findDecorators(method, { names: [pattern.decorator] }).length === 0) return usesOf(pattern).length > 0;
      const decorator = pattern.where === undefined ? undefined : getDecorator(method, pattern.decorator);
      return pattern.where === undefined || (decorator !== undefined && conditionsHold(decorator, pattern.where));
    };
    const symbol = `${className}.${method.getName()}`;
    // A decorator every transport of the framework shares is read by the
    // description of the transport the handler's server is on (P410).
    const handlerOwner = (pattern: ConsumerPattern): readonly BrokerSpec[] => ownerAtHandler(method, pattern.decorator, file, symbol).owners;
    const matches = specs.flatMap((spec) =>
      spec.consumerPatterns.filter((pattern) => marks(pattern) && transportAllows(spec, pattern, () => handlerOwner(pattern))).map((pattern) => ({ spec, pattern })),
    );
    if (matches.length === 0) return;
    // A written description wins over a pattern, and two patterns on one
    // handler are ambiguous (P121); written ones are all read, as before.
    const choice = precedenceOf(matches, (match) => match.pattern.describedBy);
    const at = { file, line: lineColOf(method).line, symbol };
    for (const row of precedenceRows(choice, at, choice.chosen[0]?.spec.name)) ctx.report(row);
    for (const { spec, pattern } of inProcessFirst(choice.chosen, file, at.line)) {
      // The group its server or its extras name, where the transport has them.
      const decided = isSharedByTransports(pattern) && transports !== undefined ? decisionFor(method, spec) : undefined;
      const group = decided === undefined ? undefined : groupIn(spec, decided);
      emitConsumer(method, owner, pattern, spec, file, className, group, isSharedByTransports(pattern) ? handlerPatterns(spec, decided) : undefined, usesOf(pattern));
    }
  };

  // A publish is read wherever it is written: a method, a module-level
  // function, a member of an object of functions, a handler written in the
  // registration. The walk is the data-layer reader's walk too, taken from
  // `@flowatlas/extract-scopes` rather than copied here, because two copies of
  // the judgement "what counts as a body" diverge the first time one of them is
  // reconsidered (R54).
  const scopes = [...scopesOf(ctx)];
  const bodies = new Map<TsNode, Scope>(scopes.map((scope) => [scope.body, scope]));
  /** The body a call is written in, for a start whose name its caller decides. */
  const holderAt = (site: TsNode): Scope | undefined => {
    for (let at: TsNode | undefined = site; at !== undefined; at = at.getParent()) {
      const scope = bodies.get(at);
      if (scope !== undefined) return scope;
    }
    return undefined;
  };
  const starts = startReader(ctx, holderAt);

  /** What a handler found for a worker is, as the graph names it. */
  const drawnHandler = (target: HandlerTarget): { id: string; label: string; file: string; node: HandlerNode; ensure: () => void } | undefined => {
    if (target.kind === 'method') {
      const id = ctx.methodIdOf(target.method);
      if (id === undefined) return undefined;
      const owner = target.method.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      const className = owner === undefined ? '?' : (ctx.classes.get(owner)?.name ?? owner.getName() ?? '?');
      return {
        id,
        label: `${className}.${target.method.getName()}`,
        file: ctx.fileOf(target.method),
        node: target.method,
        ensure: () => {
          ctx.ensureMethodNode(target.method);
        },
      };
    }
    return {
      id: ctx.functionIdOf(target.fn),
      label: target.fn.name,
      file: ctx.fileOf(target.fn.declaration),
      node: target.fn.declaration,
      ensure: () => {
        ctx.ensureFunctionNode(target.fn);
      },
    };
  };

  /**
   * A processor written in place at a caller, as a function of its own
   * (P298): named for the member it is written in and the call it is handed
   * to - `MailWorker.constructor.init@21` - and given the calls its body makes
   * to the repository's own functions and methods, which no other walk gives
   * it. One function per arrow, however many workers run it.
   */
  const inlineProcessors = new Map<TsNode, NamedFunction>();
  /**
   * Where a processor is written, as its name: what `placeOf` says, and for
   * one handed to a construction the class it constructs too -
   * `MailWorker.constructor.Worker@12` for a `new Worker('mail', async (job) => ...)`
   * written in a constructor (P304), which `placeOf`, written for calls, does
   * not name.
   */
  const processorPlace = (written: ArrowFunction | FunctionExpression | MethodDeclaration): string => {
    // A method of an options object is named by itself: `eachMessage` (R191).
    if (Node.isMethodDeclaration(written)) return written.getName();
    const parent = written.getParent();
    if (!Node.isNewExpression(parent)) return placeOf(written);
    const constructed = parent.getExpression();
    const name = Node.isPropertyAccessExpression(constructed) ? constructed.getName() : constructed.getText();
    const place = placeOf(written);
    return place === '(module)' ? name : `${place}.${name}`;
  };
  const inlineProcessor = (written: ArrowFunction | FunctionExpression | MethodDeclaration, within?: string): NamedFunction => {
    const known = inlineProcessors.get(written);
    if (known !== undefined) return known;
    const owner = written.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    const member = written.getFirstAncestor(
      (node) => Node.isConstructorDeclaration(node) || Node.isMethodDeclaration(node) || Node.isPropertyDeclaration(node) || Node.isGetAccessorDeclaration(node) || Node.isSetAccessorDeclaration(node),
    );
    const memberName = member === undefined ? undefined : Node.isConstructorDeclaration(member) ? 'constructor' : (member as MethodDeclaration).getName();
    // Outside a class, the name it is kept under, which `placeOf` says; one
    // handed to a construction in a function under that function (P304).
    // A handler a subscription in a function hands over, under that function (R191).
    const writtenIn = owner === undefined && (within !== undefined || Node.isNewExpression(written.getParent())) ? (within ?? holderAt(written)?.fn?.name) : undefined;
    const where =
      owner !== undefined && memberName !== undefined
        ? `${ctx.classes.get(owner)?.name ?? owner.getName() ?? '?'}.${memberName}`
        : writtenIn !== undefined && !processorPlace(written).startsWith(`${writtenIn}.`)
          ? writtenIn
          : undefined;
    const fn = inlineFunction(written, where === undefined ? processorPlace(written) : `${where}.${processorPlace(written)}`);
    inlineProcessors.set(written, fn);
    const from = ctx.functionIdOf(fn);
    const file = ctx.fileOf(written);
    forEachCall(fn.body, (call) => {
      const callee = call.getExpression();
      let to: string | undefined;
      if (Node.isIdentifier(callee)) {
        const origin = originOfValue(callee);
        const named = origin.kind === 'local' ? namedFunction(origin.declaration) : undefined;
        if (named !== undefined) {
          ctx.ensureFunctionNode(named);
          to = ctx.functionIdOf(named);
        }
      } else if (Node.isPropertyAccessExpression(callee)) {
        const receiver = resolveReceiver(callee.getExpression(), owner, ctx.di);
        const found = receiver.kind === 'builtin' || receiver.classDecl === undefined ? undefined : findMethod(receiver.classDecl, callee.getName()).method;
        const id = found === undefined ? undefined : ctx.methodIdOf(found);
        if (found !== undefined && id !== undefined) {
          ctx.ensureMethodNode(found);
          to = id;
        }
      }
      if (to === undefined) return;
      ctx.ensureFunctionNode(fn);
      ctx.builder.addEdge({ from, to, type: 'calls', confidence: 'static', file, line: lineColOf(call).line });
    });
    return fn;
  };

  /**
   * A worker started by a construction (P271): `new Worker(name, processor)`,
   * read once per queue its name stands for - each element of a loop it is
   * made in, each caller of the function it is made in - with the handler
   * the processor runs for that queue: the member of the record it looks its
   * handler up in by the queue's name, or the processor itself.
   */
  const emitConstructed = (construction: NewExpression, spec: BrokerSpec, pattern: SubscriberPattern): void => {
    const args = construction.getArguments();
    const nameArg = args[pattern.channelArg];
    if (nameArg === undefined) return;
    const processor = pattern.handlerArg === undefined ? undefined : args.at(pattern.handlerArg);
    const owner = construction.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
    const around = holderAt(construction);
    const file = ctx.fileOf(construction);
    const { line } = lineColOf(construction);
    const spelling = `new ${pattern.constructs ?? pattern.channelArg}`;
    const symbolHere = `${ctx.builder.getNode(around?.id ?? '')?.label ?? file} -> ${spelling}`;
    const record = dispatchRecord(nameArg, processor);

    /**
     * A processor as a handler, where it can be named: the one written at the
     * construction, or one a caller hands in (P290), read in the class it is
     * written in. One that does more than delegate stands for the body it is
     * written in.
     */
    let unfollowed = false;
    let unfollowedElsewhere = false;
    const processorTarget = (written: TsNode | undefined, bound: Parameters<typeof functionBehind>[2]): HandlerTarget | undefined => {
      if (written === undefined) return undefined;
      const writtenIn = written === processor ? owner : written.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      const named = functionBehind(written, writtenIn, bound);
      if (named !== undefined) return named;
      if (Node.isArrowFunction(written) || Node.isFunctionExpression(written)) {
        const placed = bodies.get(written.getBody());
        if (placed?.fn !== undefined) return { kind: 'function', fn: placed.fn };
        const delegated = writtenIn === undefined ? undefined : targetOfHandler(written, writtenIn);
        if (delegated !== undefined) return { kind: 'method', method: delegated };
        // A processor that does more than hand the job on is a handler of its
        // own, as a route written in place is: one a caller writes in place
        // (P298), and one written at the construction itself (P304).
        return { kind: 'function', fn: inlineProcessor(written) };
      }
      // A processor that is no function written here: the body the worker is
      // made in, as the subscriptions do, or the one a caller writes it in.
      const body = written === processor ? around : holderAt(written);
      if (written === processor) unfollowed = true;
      else unfollowedElsewhere = true;
      if (body?.method !== undefined) return { kind: 'method', method: body.method };
      if (body?.fn !== undefined) return { kind: 'function', fn: body.fn };
      return undefined;
    };

    interface Group {
      readonly target: HandlerTarget;
      readonly names: Set<string>;
      undecided: boolean;
      readonly through: Set<string>;
    }
    const groups = new Map<string, Group>();
    const unread: { resolution: ChannelResolution; target: HandlerTarget | undefined }[] = [];
    for (const reading of namesHandedTo(nameArg, ctx.config)) {
      const resolution = withoutEmptyNames(nameForKind(reading.resolution, spec.channelKind));
      const names = isResolved(resolution) ? shapeChannelNames(resolution.names, { reserved: spec.reservedChannels ?? [] }) : [];
      const [only, ...more] = names;
      const looked = record !== undefined && only !== undefined && more.length === 0 ? handlerInRecord(record, only, owner) : undefined;
      // The processor this queue's worker runs: handed along the calls the
      // queue was, and by whoever builds the instance the queue is of (P290).
      const handed = looked !== undefined || processor === undefined ? undefined : handedAlong(processor, reading);
      const targets = looked !== undefined ? [looked] : (handed ?? [processor]).map((each) => processorTarget(each, reading.bound));
      if (!isResolved(resolution)) {
        unread.push({ resolution, target: targets[0] });
        continue;
      }
      for (const target of targets) {
        if (target === undefined) continue;
        const drawn = drawnHandler(target);
        if (drawn === undefined) continue;
        const group = groups.get(drawn.id) ?? { target, names: new Set<string>(), undecided: false, through: new Set<string>() };
        for (const name of names) group.names.add(name);
        group.undecided ||= reading.undecided;
        for (const each of reading.through) group.through.add(each);
        groups.set(drawn.id, group);
      }
    }
    if ((unfollowed || unfollowedElsewhere) && processor !== undefined) {
      ctx.report({
        file,
        line,
        reason: 'consumer-handler-unresolved',
        hint: unfollowed
          ? 'The processor is no function this reads, so the chain stops at the body the worker is made in.'
          : 'The processor a caller hands in is no function this reads, so the chain stops at the body that caller writes it in.',
        symbol: symbolHere,
      });
    }

    /** One consumer per handler, joined to every queue it takes. */
    const draw = (target: HandlerTarget, names: readonly string[], undecided: boolean, through: readonly string[]): string | undefined => {
      const drawn = drawnHandler(target);
      if (drawn === undefined) return undefined;
      drawn.ensure();
      const fnNode = functionLikeOf(drawn.node);
      const first = fnNode?.getParameters()[0];
      const carried = first === undefined ? undefined : typeAtPath(first.getType(), pattern.payloadPath ?? [], first);
      const body = carried === undefined || first === undefined ? undefined : ctx.types.collectType(carried, first);
      const entryId = names.length === 0 ? null : entryOfHandler(names, pattern.kind, drawn.node, drawn.id, spec, file, line, body);
      // One consumer per handler per worker: the same function run by two
      // workers is two subscriptions, each drawn where it is made.
      const consumerId = `consumer:${makeSymbolId(ctx.repo, drawn.file, drawn.label)}@${file}:${line}`;
      if (names.length === 0) takingUnread.add(consumerId);
      ctx.builder.addNode({
        id: consumerId,
        type: 'consumer',
        label: drawn.label,
        repo: ctx.repo,
        file,
        line,
        kind: pattern.kind,
        meta: {
          kind: pattern.kind,
          adapter: spec.name,
          decorator: spelling,
          entryId,
          ...(through.length === 0 ? {} : { through: [...through] }),
          ...(pattern.describedBy === undefined ? {} : { describedBy: pattern.describedBy }),
        },
      });
      ctx.builder.addEdge({ from: consumerId, to: drawn.id, type: 'handles', confidence: 'static', file, line });
      for (const name of names) {
        const channel = channelNodeOf(name, spec, file, line);
        alreadyStatic.add(pairKey(drawn.id, name));
        ctx.builder.addEdge({
          from: channel.id,
          to: consumerId,
          type: 'consumes',
          // Read through a call that may run another function instead (R158).
          confidence: undecided ? 'heuristic' : 'static',
          file,
          line,
        });
      }
      return drawn.label;
    };
    for (const group of groups.values()) draw(group.target, [...group.names].sort(), group.undecided, [...group.through]);
    const reported = new Set<string>();
    for (const { resolution, target } of unread) {
      const key = JSON.stringify(resolution);
      if (reported.has(key)) continue;
      reported.add(key);
      const label = target === undefined ? undefined : draw(target, [], false, []);
      reportChannel(resolution, file, line, { named: label ?? symbolHere });
    }
  };

  /** Whether a call is a subscription some description reads: its method, its conditions and its receiver. */
  const isSubscription = (call: CallExpression): boolean => {
    const callee = call.getExpression();
    if (!Node.isPropertyAccessExpression(callee)) return false;
    return subscribing.some(
      ({ pattern }) => methodMatches(callee.getName(), pattern.method) && conditionsHold(call, pattern.where) && subscribedOn(callee.getExpression(), pattern) !== undefined,
    );
  };

  /** Whether a node is a body of its own a module's top does not hold: a function or a class. */
  const holdsOwnBody = (node: TsNode): boolean =>
    Node.isFunctionDeclaration(node) ||
    Node.isFunctionExpression(node) ||
    Node.isArrowFunction(node) ||
    Node.isMethodDeclaration(node) ||
    Node.isConstructorDeclaration(node) ||
    Node.isGetAccessorDeclaration(node) ||
    Node.isSetAccessorDeclaration(node) ||
    Node.isClassDeclaration(node) ||
    Node.isClassExpression(node);

  /**
   * The calls a module's own statements make (R191, R198): those outside every
   * function and class, which no body the walk above names holds, in the
   * order they are written. Asked once per file.
   */
  const topCalls = new Map<SourceFile, CallExpression[]>();
  const topCallsOf = (source: SourceFile): CallExpression[] => {
    const known = topCalls.get(source);
    if (known !== undefined) return known;
    const top: CallExpression[] = [];
    const visit = (node: TsNode): void => {
      if (holdsOwnBody(node)) return;
      if (Node.isCallExpression(node)) top.push(node);
      node.forEachChild(visit);
    };
    for (const statement of source.getStatements()) visit(statement);
    topCalls.set(source, top);
    return top;
  };

  /** Whether a description reads a call as a publish or a start. */
  const isPublish = (call: CallExpression): boolean => producing.some(({ pattern }) => evidenceFor(pattern, call) !== undefined);

  /**
   * The top of a module as the body its own statements are (R198), the way a
   * plain script's top is a function of its own (P334): `<file>:top`, starting
   * where the first publish or subscription written there is, else where the
   * call that asks is. One per file, so what the top sends and what it
   * subscribes to hang off one node.
   */
  const tops = new Map<SourceFile, Scope & { fn: NamedFunction }>();
  const topOf = (source: SourceFile, asking: TsNode): Scope & { fn: NamedFunction } => {
    const known = tops.get(source);
    if (known !== undefined) return known;
    const first = topCallsOf(source).find((call) => isPublish(call) || isSubscription(call)) ?? asking;
    const fn: NamedFunction = { name: `${source.getBaseName()}:top`, declaration: source, body: source, line: lineColOf(first).line };
    const scope = {
      id: ctx.functionIdOf(fn),
      file: ctx.fileOf(source),
      body: source,
      fn,
      ensure: () => {
        ctx.ensureFunctionNode(fn);
      },
    };
    tops.set(source, scope);
    return scope;
  };

  /**
   * The body a call is written in, or the top of its module where it is one
   * of the module's own statements (R198): a helper's publish its caller
   * decides at a module's top is drawn there, as at a caller in a function.
   */
  const holderOrTop = (site: TsNode): Scope | undefined => {
    const held = holderAt(site);
    if (held !== undefined) return held;
    const source = site.getSourceFile();
    if (site.getFirstAncestor(holdsOwnBody) !== undefined || !isServiceSource(source.getFilePath(), ctx.repoDir)) return undefined;
    return topOf(source, site);
  };

  /** A class as it is written: a declaration, or an expression (R207). */
  type ClassLike = ClassDeclaration | ClassExpression;

  /**
   * A member of a class whose code no walk of the methods reads (R198, R207):
   * its constructor, a get or set accessor, a field's value, a static block;
   * and every member of a class no index holds - a class written as an
   * expression or declared inside a function - its methods too.
   */
  type MadeIn = ConstructorDeclaration | GetAccessorDeclaration | SetAccessorDeclaration | PropertyDeclaration | ClassStaticBlockDeclaration | MethodDeclaration;

  /** A class whose members are read as bodies, and the name they are named under. */
  interface Made {
    readonly cls: ClassLike;
    /** The class as the index holds it, a declaration at a module's top: its members are its own. */
    readonly indexed?: ClassDeclaration;
    readonly name: string;
  }

  /**
   * The class a member belongs to, as its members are named: one the index
   * holds, by its name; any other by core's {@link classHeldAs}, the naming
   * every reader shares (R217): the variable a class expression is bound to
   * and a declaration's own name (R207); a property of a `const` object
   * (`workers.Mailer`), the default export of its file (`default`), an
   * argument of a call (`register(arg 0)@62`) (R211); a CommonJS module's
   * export (R214); an element of a `const` or exported array (`workers[0]`,
   * `default[0]`) and what a function returns (`makeWorker()`) (R217).
   * `undefined` for a class nothing names, which stays a row.
   */
  const madeOf = (cls: ClassLike): Made | undefined => {
    if (Node.isClassDeclaration(cls) && cls.getFirstAncestor(holdsOwnBody) === undefined) {
      const indexed = ctx.classes.get(cls);
      if (indexed !== undefined) return { cls, indexed: cls, name: indexed.name };
      // `export default class { … }` in a file the index does not hold: the default export of its file (R211), as the index names it (R214).
      return cls.getName() === undefined && cls.isDefaultExport() ? { cls, name: 'default' } : undefined;
    }
    const name = classHeldAs(cls);
    return name === undefined ? undefined : { cls, name };
  };

  /** Whether a node is a member of a class this reading can hold as a body. */
  const isMadeInKind = (node: TsNode): node is MadeIn =>
    Node.isConstructorDeclaration(node) ||
    Node.isGetAccessorDeclaration(node) ||
    Node.isSetAccessorDeclaration(node) ||
    Node.isPropertyDeclaration(node) ||
    Node.isClassStaticBlockDeclaration(node) ||
    Node.isMethodDeclaration(node);

  /**
   * Whether a member is read as a body of its own here (R198, R207): one with
   * code - a constructor, an accessor, a field's value, a static block, static
   * or not, as a static member runs when the class is declared - and, of a
   * class no index holds, a method too. A method of an indexed class, and a
   * field holding a function there, is read by the walk of its methods.
   */
  const readsMember = (member: MadeIn, made: Made): boolean => {
    if (Node.isClassStaticBlockDeclaration(member)) return true;
    if (Node.isPropertyDeclaration(member)) {
      const value = member.getInitializer();
      if (value === undefined) return false;
      return made.indexed === undefined || !(Node.isArrowFunction(value) || Node.isFunctionExpression(value));
    }
    if (Node.isMethodDeclaration(member)) return made.indexed === undefined && member.getBody() !== undefined;
    return member.getBody() !== undefined;
  };

  /** The code a member holds: its body, a field's value, the body of a function a field holds. */
  const memberBody = (member: MadeIn): TsNode | undefined => {
    if (!Node.isPropertyDeclaration(member)) return member.getBody();
    const value = member.getInitializer();
    return value !== undefined && (Node.isArrowFunction(value) || Node.isFunctionExpression(value)) ? value.getBody() : value;
  };

  /**
   * A member as the function it is read as: `<Class>.constructor`,
   * `<Class>.<name>` for a getter, a method or a field, `<Class>.<name>=` for a
   * setter (P311's naming), `<Class>.static` for a static block (R207).
   */
  const madeInFunction = (made: Made, member: MadeIn, body: TsNode): NamedFunction => {
    const name = Node.isConstructorDeclaration(member)
      ? `${made.name}.constructor`
      : Node.isClassStaticBlockDeclaration(member)
        ? `${made.name}.static`
        : Node.isSetAccessorDeclaration(member)
          ? `${made.name}.${member.getName()}=`
          : `${made.name}.${member.getName()}`;
    const value = Node.isPropertyDeclaration(member) ? member.getInitializer() : undefined;
    // A field holding a function is that function; a field's value and a static block are held as the member itself.
    const declaration = value !== undefined && (Node.isArrowFunction(value) || Node.isFunctionExpression(value)) ? value : (member as unknown as NamedFunction['declaration']);
    return { name, declaration, body, line: lineColOf(member).line };
  };

  /**
   * The member of a class a call runs in, where no walk reads that member
   * (R198, R207): a constructor, an accessor, a field's value, a static block,
   * or any member of a class no index holds. A callback written there belongs
   * to it, as one in a method belongs to the method. `undefined` for anything
   * else: a method of an indexed class, a field holding a function there, a
   * member of a class nothing names.
   */
  const madeIn = (call: TsNode): { made: Made; member: MadeIn } | undefined => {
    for (let at = call.getParent(); at !== undefined; at = at.getParent()) {
      if (isMadeInKind(at)) {
        const cls = at.getParent();
        if (cls === undefined || !(Node.isClassDeclaration(cls) || Node.isClassExpression(cls))) return undefined;
        const made = madeOf(cls);
        return made === undefined || !readsMember(at, made) ? undefined : { made, member: at };
      }
      if (Node.isFunctionDeclaration(at) || Node.isClassDeclaration(at) || Node.isClassExpression(at) || Node.isSourceFile(at)) return undefined;
    }
    return undefined;
  };

  /** The members of a module's classes read as bodies of their own, in the order they are written (R198, R207). */
  const membersMadeIn = (source: SourceFile): Array<{ made: Made; member: MadeIn }> => {
    const out: Array<{ made: Made; member: MadeIn }> = [];
    source.forEachDescendant((node) => {
      if (!Node.isClassDeclaration(node) && !Node.isClassExpression(node)) return;
      const made = madeOf(node);
      if (made === undefined) return;
      for (const member of node.getMembers()) if (isMadeInKind(member) && readsMember(member, made)) out.push({ made, member });
    });
    return out;
  };

  /**
   * Where a member read as a body of its own subscribes, as the reading of a
   * method's subscriptions takes it (R198, R207). A field's value of an
   * indexed class is the field, `<Class>.<field>`, a member of the class as a
   * field holding a function is; every other member is a function of its
   * own, named by `madeInFunction`. Each stands for a handler it hands over
   * that cannot be followed.
   */
  const madeInReceiving = (made: Made, member: MadeIn): Receiving | undefined => {
    const body = memberBody(member);
    if (body === undefined) return undefined;
    const calls: CallExpression[] = [];
    forEachCall(body, (call) => calls.push(call as unknown as CallExpression));
    const file = ctx.fileOf(member);
    const { indexed } = made;
    if (indexed !== undefined && Node.isPropertyDeclaration(member)) {
      return { calls, file, owner: indexed, holder: { kind: 'method', method: member }, name: `${made.name}.${member.getName()}`, top: false };
    }
    const fn = madeInFunction(made, member, body);
    return { calls, file, ...(indexed === undefined ? { made } : { owner: indexed }), holder: { kind: 'function', fn }, name: fn.name, top: false };
  };

  /** The same member as a body what it sends is read in (R198, R207), drawn off it as off a method. */
  const madeInScope = (made: Made, member: MadeIn): Scope | undefined => {
    const site = madeInReceiving(made, member);
    const body = memberBody(member);
    if (site === undefined || body === undefined) return undefined;
    const { holder } = site;
    const owner = made.indexed;
    if (holder.kind === 'method') {
      const id = ctx.methodIdOf(holder.method);
      return id === undefined || owner === undefined
        ? undefined
        : {
            id,
            file: site.file,
            body,
            owner,
            method: holder.method,
            ensure: () => {
              ctx.ensureMethodNode(holder.method);
            },
          };
    }
    const { fn } = holder;
    return {
      id: ctx.functionIdOf(fn),
      file: site.file,
      body,
      ...(owner === undefined ? {} : { owner }),
      fn,
      ensure: () => {
        ctx.ensureFunctionNode(fn);
      },
    };
  };

  /**
   * A member of the class a subscription is written in that a handler names
   * (R207): `this.onEvent`, bound or not, `Class.onEvent` for a static one, or
   * a function written in place whose one call is one of them. A method of an
   * indexed class, or the function a member of a class no index holds is read
   * as.
   */
  const memberHandedTo = (handler: TsNode, site: Receiving): HandlerTarget | undefined => {
    const cls: ClassLike | undefined = site.owner ?? site.made?.cls;
    if (cls === undefined) return undefined;
    let at = bareOf(handler);
    if (Node.isArrowFunction(at) || Node.isFunctionExpression(at)) {
      const callee = soleCallee(at);
      if (callee === undefined) return undefined;
      at = callee;
    } else if (Node.isCallExpression(at)) {
      const callee = at.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'bind') return undefined;
      at = bareOf(callee.getExpression());
    }
    if (!Node.isPropertyAccessExpression(at)) return undefined;
    const receiver = bareOf(at.getExpression());
    const names = (declaration: TsNode): boolean => declaration === cls || (Node.isVariableDeclaration(declaration) && bareOf(declaration.getInitializer() ?? declaration) === cls);
    if (!Node.isThisExpression(receiver) && !(Node.isIdentifier(receiver) && (receiver.getSymbol()?.getDeclarations() ?? []).some(names))) return undefined;
    const name = at.getName();
    const member = cls.getMembers().find(
      (each): each is MethodDeclaration | PropertyDeclaration => (Node.isMethodDeclaration(each) || Node.isPropertyDeclaration(each)) && each.getName() === name,
    );
    if (member === undefined) return undefined;
    if (site.owner !== undefined) {
      const method = methodNamedOn(site.owner, member.getName());
      return method === undefined ? undefined : { kind: 'method', method };
    }
    const made = site.made as Made;
    const body = memberBody(member);
    if (body === undefined || (Node.isPropertyDeclaration(member) && !Node.isArrowFunction(member.getInitializer() ?? member) && !Node.isFunctionExpression(member.getInitializer() ?? member))) return undefined;
    return { kind: 'function', fn: madeInFunction(made, member, body) };
  };

  /**
   * Publishes and subscriptions written in a module's own statements (R191,
   * R198): `await producer.send(...)`, `nc.publish(subject, data)` or
   * `nc.subscribe(subject, { callback })` at the top of a worker, held by no
   * function. They hang off the module's top, `<file>:top`, as a plain
   * script's top is (P334): a publish is a producer of that top, read as any
   * other; a subscription's handler is followed as anywhere else, and one that
   * cannot be named is the top itself. Then a subscription made when a class
   * is made - in its constructor, an accessor or a field's value - is read as
   * one in a method is (R198), as is one in a static member and in any member
   * of a class written as an expression or inside a function (R207); every
   * subscription a description matches that no reading took up - a class
   * nothing names, a method of an object no walk names - is a row, never
   * silence.
   */
  const readModuleTops = (): void => {
    const methods = new Set(subscribing.flatMap(({ pattern }) => (typeof pattern.method === 'string' ? [pattern.method] : [...pattern.method])));
    for (const source of repoSourceFiles(ctx)) {
      const top = topCallsOf(source);
      if (producing.length > 0) {
        for (const call of top) if (isPublish(call)) readPublishAt(call, topOf(source, call));
        // What a class sends when it is made, or where a property of it is
        // read or written (R198); what a static member sends, and every member
        // of a class no index holds (R207).
        for (const { made, member } of membersMadeIn(source)) {
          const publishes: CallExpression[] = [];
          const body = memberBody(member);
          if (body === undefined) continue;
          forEachCall(body, (call) => {
            if (isPublish(call as unknown as CallExpression)) publishes.push(call as unknown as CallExpression);
          });
          const scope = publishes.length === 0 ? undefined : madeInScope(made, member);
          if (scope !== undefined) for (const call of publishes) readPublishAt(call, scope);
        }
      }
      if (subscribing.length === 0) continue;
      const named = (call: CallExpression): boolean => {
        const callee = call.getExpression();
        return Node.isPropertyAccessExpression(callee) && methods.has(callee.getName());
      };
      const [first] = top.filter((call) => named(call) && isSubscription(call));
      if (first !== undefined) {
        const { file, fn } = topOf(source, first);
        emitSubscribers({ calls: top, file, holder: { kind: 'function', fn }, name: fn.name, top: true });
      }
      const candidates: CallExpression[] = [];
      source.forEachDescendant((node) => {
        if (Node.isCallExpression(node) && named(node) && !top.includes(node)) candidates.push(node);
      });
      const unread = candidates.filter((call) => !subscriptionsRead.has(call) && isSubscription(call));
      // Each member no walk of the methods reads, read once for every subscription in it.
      const members = new Map<MadeIn, Made>();
      for (const call of unread) {
        const found = madeIn(call);
        if (found !== undefined) members.set(found.member, found.made);
      }
      for (const [member, made] of members) {
        const site = madeInReceiving(made, member);
        if (site !== undefined) emitSubscribers(site);
      }
      for (const call of unread) {
        if (subscriptionsRead.has(call)) continue;
        const unnamed = call.getFirstAncestor((node) => (Node.isClassExpression(node) || Node.isClassDeclaration(node)) && madeOf(node) === undefined);
        const place = unnamed !== undefined ? 'a class nothing names' : 'a body no walk names';
        ctx.report({
          file: ctx.fileOf(source),
          line: lineColOf(call).line,
          reason: 'subscription-unread',
          message: `\`${quoteOf(call.getExpression())}\` subscribes in ${place}, which this reading does not hold, so no consumer is drawn for it.`,
          hint:
            unnamed !== undefined
              ? "Name the class: bind it to a const, put it in a property of a const object or an element of a const array, export it (export default, export =, module.exports, exports.X), or return it as the one class a function returns; or subscribe in a method, a function, a constructor or the module's top, or annotate the method that handles it with @Consumes('<channel>')."
              : "Subscribe in a method, a function, a constructor or the module's top, or annotate the method that handles it with @Consumes('<channel>').",
          symbol: quoteOf(call.getExpression()),
        });
      }
    }
  };

  /** Every construction a description says starts a worker, wherever it is written. */
  const constructing = specs.flatMap((spec) =>
    (spec.subscriberPatterns ?? []).filter((pattern) => pattern.constructs !== undefined).map((pattern) => ({ spec, pattern })),
  );
  const readConstructions = (): void => {
    if (constructing.length === 0) return;
    for (const source of repoSourceFiles(ctx)) {
      for (const construction of source.getDescendantsOfKind(SyntaxKind.NewExpression)) {
        const match = constructing.find(({ pattern }) =>
          constructsFrom(construction, pattern.constructs as string, pattern.receiverPackages ?? []),
        );
        if (match !== undefined) emitConstructed(construction, match.spec, match.pattern);
      }
    }
  };
  /** The calls a description matched, as the calls reader names a call it could not follow. */
  const described = new Set<string>();
  /** Every description of a publish or a start, in the order they are tried. */
  const producing = specs.flatMap((spec) => spec.producerPatterns.map((pattern) => ({ spec, pattern })));

  /**
   * Reads one call of a body as a publish or a start, where a description
   * reads it so: a method, a function, or the top of a module (R198).
   */
  const readPublishAt = (expression: CallExpression, scope: Scope): void => {
    // A browser's socket the browser half of this directory drew (R220).
    if (isBrowserDrawn(ctx.meta, expression)) return;
    // The first description that matches is read, as it always was; a
    // compiled pattern only where nothing written matches, and only where
    // it is the one pattern that does (P121). Every match is asked for only
    // once one is found, so a call nothing describes costs what it did.
    const { line, column } = lineColOf(expression);
    const symbol = `${ctx.builder.getNode(scope.id)?.label ?? scope.id} -> ${quoteOf(expression.getExpression())}`;
    // A shape every transport of the framework shares is read by the
    // description of the transport the client is registered with (P410).
    const owner = (): readonly BrokerSpec[] => ownerAtCall(expression, scope.owner, scope.file, symbol);
    const reads = ({ spec, pattern }: { spec: BrokerSpec; pattern: CallPattern }): boolean =>
      evidenceFor(pattern, expression) !== undefined && transportAllows(spec, pattern, owner);
    const first = producing.findIndex(reads);
    if (first < 0) {
      handedBack.unread(expression, producing.map(({ pattern }) => pattern));
      starts.notice(expression, scope);
      return;
    }
    const matches = producing.slice(first).filter((match, index) => index === 0 || reads(match));
    const choice = precedenceOf(matches, (match) => match.pattern.describedBy);
    for (const row of precedenceRows(choice, { file: scope.file, line, symbol }, choice.chosen[0]?.spec.name)) ctx.report(row);
    const chosen = inProcessFirst(choice.chosen, scope.file, line)[0];
    if (chosen === undefined) return;
    const { spec, pattern } = chosen;
    const evidence = evidenceFor(pattern, expression) as NonNullable<ReturnType<typeof evidenceFor>>;
    if (evidence === 'stated') handedBack.read(expression, receiverOf(expression));
    described.add(describedCallKey(scope.file, line, expression));
    ctx.builder.messageCalls.read(scope.file, line, column);
    // A start is read through the same pattern and address, and names an
    // entry rather than a channel.
    if (isStartPattern(pattern)) starts.read(expression, pattern, spec, scope, contextOf(receiverOf(expression), scope.owner), evidence);
    else emitProducer(expression, pattern, spec, scope, scope.owner, evidence);
  };

  for (const scope of scopes) {
    forEachCall(scope.body, (call) => readPublishAt(call as unknown as CallExpression, scope), scope.leaveOut);

    readReceiving(scope);
  }

  // Publishes and subscriptions at a module's top, subscriptions made when a
  // class is made, and a row on every one still not read (R191, R198).
  readModuleTops();

  // A call whose receiver has no type is a place static reading cannot see,
  // until a description says what it is: then it is read, as a publish or a
  // start, and the row saying it could not be goes (R173).
  // Workers made by a construction, after every body, so a channel keeps the
  // place it was first seen at (P271).
  readConstructions();
  // A binding of a queue not read that no consumer read takes (P417).
  reportLoneBindings();
  // What was read, and not, on receivers a client handed back (R206).
  for (const row of handedBack.rows()) ctx.report(row);
  // The exchanges and bindings, for the linker to read across services (R201).
  recordExchangeFacts();

  withdrawDescribedCalls(ctx.builder, described);
  // A described broker the in-process reader made redundant (R203).
  reportRedundant();

  // A data layer something was read through here is not unread (P299).
  if (readThrough.size > 0) {
    ctx.builder.withdrawUnresolved(
      (row) => row.reason === 'db-layer-unread' && row.symbol !== undefined && readThrough.has(`${row.file}#${row.symbol}`),
    );
  }

  markTakesUnread(ctx.builder, takingUnread);

  // An annotation lands where the readers drew what it names (R202): a
  // handler's consumer on each transport, an in-process bus's own channel.
  const inProcessSpecs = specs.filter((spec) => spec.inProcess !== undefined);
  readBrokerMarkers(ctx, specs[0] ?? brokerAdapters[0], alreadyStatic, {
    perTransport: drawnPerTransport,
    inProcess: (name, cls) => {
      // The class's own emitter first (R203), then the service's bus.
      const owner = `${ctx.fileOf(cls)}:${cls.getName() ?? 'the class'}`;
      for (const bus of [owner, undefined]) {
        const id = makeInProcessChannelId(name, ctx.repo, bus);
        const drawn = ctx.builder.getNode(id);
        const adapters = (drawn?.meta?.['adapters'] as string[] | undefined) ?? [];
        const spec = inProcessSpecs.find((each) => adapters.includes(each.name));
        if (drawn !== undefined && spec !== undefined) return { channelId: id, adapter: spec.name, ...(bus === undefined ? {} : { meta: { bus } }) };
      }
      return undefined;
    },
  });
};

export const brokersPass: ExtractorPass<PassContext> = definePass('brokers', extractBrokers);
