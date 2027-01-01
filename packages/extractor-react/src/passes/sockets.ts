import { callSitesOf, classHeldAs, lineAndColumnAt, makeChannelId, makeLeafId, startLineOf, type Forwarder, type GraphNode, type NamedFunction } from '@flowatlas/core';
import {
  endpointShapingAt,
  endpointUnstatedAt,
  HandedBackReads,
  hasAcknowledgement,
  isResolved,
  isUnreadable,
  libraryEvidence,
  markBrowserDrawn,
  methodMatches,
  noteUnreadMessages,
  quoteOf,
  replyAt,
  resolveChannelName,
  rowAbout,
  shapeChannelNames,
  socketio,
  unreadableEndpointRow,
  withoutEmptyNames,
  type ChannelResolution,
  type EndpointShaping,
  type ReceiverEvidence,
  type RowSite,
} from '@flowatlas/adapters-broker';
import type {
  CallExpression,
  ClassDeclaration,
  ClassExpression,
  ClassStaticBlockDeclaration,
  ConstructorDeclaration,
  GetAccessorDeclaration,
  MethodDeclaration,
  PropertyDeclaration,
  SetAccessorDeclaration,
  SourceFile,
  Node as TsNode,
} from 'ts-morph';
import { Node, VariableDeclarationKind } from 'ts-morph';
import type { ReactExtractContext } from '../context.js';
import type { IndexedFunction } from '../index-functions.js';
import { enclosingIndexed, methodIndexed } from '../util/forward.js';
import { definePass } from './types.js';

/**
 * The browser's half of a socket, in a React application (R210).
 *
 * The same reading the Angular reader makes of `socket.emit('order:updated',
 * …)` and `socket.on('order:updated', …)`, by the same description and the
 * same name and endpoint resolution, so an event written in a browser and in
 * a gateway lands on one channel node. What a React application adds is
 * where the socket lives: in a function, a hook, a component, or a class of
 * its own no framework indexes - a service holding the socket in a field,
 * opened later with `io(`${base}/live`)`, and wrapping its `on` in a helper
 * of its own that screens call with the event:
 *
 *     on(event: string, cb: Listener) { this.socket?.on(event, cb); }
 *     onLikeAdded(cb: Listener) { this.on(EVENTS.LIKE.ADDED, cb); }
 *
 * The event is read at each caller of such a helper, as far as
 * `CALLER_DEPTH` calls out, and so is the listener handed in with it; a
 * helper nothing calls is read where it is written, its name then not read
 * and said so. A receiver the checker cannot type - the client not installed
 * - is taken from what the source states (its declared type, or the call of
 * the package it was given), its edges `heuristic`, and the service says so
 * once (`receiver-type-stated`, `receiver-handed-back`).
 *
 * Every body that runs is read, and each call once (R213): the functions the
 * index holds first, then every member of every class - a method, a
 * constructor, an accessor, a field's value, a static block, of a class
 * declared anywhere or written as an expression - and last a module's own
 * statements, `<file>:top`, as the other readers name a module's top. A call
 * two of these hold is drawn by the first that reads it.
 */

/** The transport's own description, read from the side that has no decorators. */
const SPEC = socketio;

/**
 * The browser's own client and the emitter its socket inherits `on` from: a
 * call on a receiver of these is the browser's, which the server half of a
 * full-stack directory then leaves to this reading (R220). A server's socket
 * written in the same directory is not.
 */
const BROWSER_CLIENT = { receiverPackages: ['socket.io-client', '@socket.io/component-emitter'] } as const;

/** How many calls out an event or a listener handed to a helper is followed. */
const CALLER_DEPTH = 3;

const lineColOf = (node: TsNode): { line: number; column: number } => lineAndColumnAt(node.getSourceFile(), node.getStart());

/**
 * Where a call is said to be (R220): where it starts, unless its method is
 * written on a later line - a chain, `socket\n  .on('a', …)\n  .on('b', …)`,
 * each of whose calls starts at `socket` - and then at the method's name, so
 * each listener of a chain has its own line and each emit its own place.
 */
const siteOf = (call: CallExpression): TsNode => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return call;
  const name = callee.getNameNode();
  return lineColOf(name).line === lineColOf(call).line ? call : name;
};

/** An expression past the parentheses, assertions and `!` written around it. */
const bare = (node: TsNode): TsNode => {
  let at = node;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isNonNullExpression(at) || Node.isTypeAssertion(at)) at = at.getExpression();
  return at;
};

/**
 * The parameter a value is, past `const`s of the same function that only
 * rename it: `const listener = callback as Listener` is `callback`.
 */
const parameterOf = (value: TsNode): TsNode | undefined => {
  let at = bare(value);
  for (let step = 0; step < 4; step += 1) {
    if (!Node.isIdentifier(at)) return undefined;
    const declaration = at.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined) return undefined;
    if (Node.isParameterDeclaration(declaration)) return declaration;
    if (!Node.isVariableDeclaration(declaration) || declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
    const initializer = declaration.getInitializer();
    if (initializer === undefined) return undefined;
    at = bare(initializer);
  }
  return undefined;
};

/** What callers of the function a parameter belongs to name it by. */
const holderOf = (fn: TsNode): Forwarder | undefined => {
  if (Node.isMethodDeclaration(fn)) return fn;
  if (Node.isFunctionDeclaration(fn)) return fn.getName() === undefined ? undefined : fn;
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  const holder = fn.getParent();
  if (holder === undefined) return undefined;
  if (Node.isPropertyDeclaration(holder)) return holder;
  return Node.isVariableDeclaration(holder) && holder.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const ? holder : undefined;
};

/** A member of a class whose code is a body of its own (R213). */
type ClassMember = MethodDeclaration | ConstructorDeclaration | GetAccessorDeclaration | SetAccessorDeclaration | PropertyDeclaration | ClassStaticBlockDeclaration;

type ClassLike = ClassDeclaration | ClassExpression;

const isClassLike = (node: TsNode | undefined): node is ClassLike => node !== undefined && (Node.isClassDeclaration(node) || Node.isClassExpression(node));

/** Whether a node is a member of a class, not of an object written in place. */
const isClassMember = (node: TsNode): node is ClassMember =>
  (Node.isMethodDeclaration(node) ||
    Node.isConstructorDeclaration(node) ||
    Node.isGetAccessorDeclaration(node) ||
    Node.isSetAccessorDeclaration(node) ||
    Node.isPropertyDeclaration(node) ||
    Node.isClassStaticBlockDeclaration(node)) &&
  isClassLike(node.getParent());

/** The code a member holds: its body, the body of a function a field holds, or a field's value. */
const memberBody = (member: ClassMember): TsNode | undefined => {
  if (!Node.isPropertyDeclaration(member)) return member.getBody();
  const value = member.getInitializer();
  if (value === undefined) return undefined;
  const written = bare(value);
  return Node.isArrowFunction(written) || Node.isFunctionExpression(written) ? written.getBody() : value;
};

/**
 * The name a class's members are named under (R213): core's
 * {@link classHeldAs}, the naming the broker reader shares (R217), so a class
 * gets one name from both - its own, the variable or `const` path holding
 * it, an export, an array element, a function's return, a call's argument;
 * else `class@<line>`, where it is written (this reading keeps no row for it).
 */
const classNameOf = (cls: ClassLike): string => classHeldAs(cls) ?? `class@${startLineOf(cls)}`;

/** What a member is called within its class: `constructor`, `static` for a static block, `name=` for a setter (P311). */
const memberNameOf = (member: ClassMember): string => {
  if (Node.isConstructorDeclaration(member)) return 'constructor';
  if (Node.isClassStaticBlockDeclaration(member)) return 'static';
  return Node.isSetAccessorDeclaration(member) ? `${member.getName()}=` : member.getName();
};

/** Whether a node is a body of its own a module's top does not run where it is written: a function or a class. */
const holdsOwnBody = (node: TsNode): boolean =>
  Node.isFunctionDeclaration(node) ||
  Node.isFunctionExpression(node) ||
  Node.isArrowFunction(node) ||
  Node.isMethodDeclaration(node) ||
  Node.isConstructorDeclaration(node) ||
  Node.isGetAccessorDeclaration(node) ||
  Node.isSetAccessorDeclaration(node) ||
  Node.isClassStaticBlockDeclaration(node) ||
  Node.isClassDeclaration(node) ||
  Node.isClassExpression(node);

/** A value as read at one place: where it is written, or at the call of a helper that hands it in. */
interface Handed {
  readonly value: TsNode;
  /** The outermost call the value was followed out to, where it is not written in place. */
  readonly through?: CallExpression;
}

/**
 * What a value written in a helper stands for at each caller: itself, where it
 * is no parameter of the function it is written in or nothing calls that
 * function; else what each call hands in its place, followed on out.
 * Undefined where a caller hands in nothing for it.
 */
const handedAt = (value: TsNode, depth = 0): Handed[] | undefined => {
  const parameter = parameterOf(value);
  if (parameter === undefined || depth >= CALLER_DEPTH) return [{ value }];
  const fn = parameter.getParent();
  if (fn === undefined) return [{ value }];
  const holder = holderOf(fn);
  if (holder === undefined) return [{ value }];
  const index = (fn as unknown as { getParameters(): TsNode[] }).getParameters().indexOf(parameter);
  const calls = callSitesOf(holder);
  if (calls.length === 0) return [{ value }];
  const out: Handed[] = [];
  for (const call of calls) {
    const argument = call.getArguments()[index];
    if (argument === undefined) return undefined;
    const outer = handedAt(argument, depth + 1);
    if (outer === undefined) return undefined;
    for (const each of outer) out.push({ value: each.value, through: each.through ?? call });
  }
  return out;
};

/** A subscription's event and listener as read at one place. */
interface HandedPair {
  readonly event: TsNode;
  readonly listener: TsNode | undefined;
  /** The outermost call the event was followed out to, where it is not written in place. */
  readonly through?: CallExpression;
}

/**
 * A subscription's event and listener at each caller of the helper they are
 * written in, read together: where the listener is a parameter of the same
 * helper as the event, what each call hands in for it beside the event. The
 * listener is followed further out on its own afterwards, where the place the
 * event is read hands it in too.
 */
const pairsAt = (event: TsNode, listener: TsNode | undefined, depth = 0): HandedPair[] | undefined => {
  const parameter = parameterOf(event);
  if (parameter === undefined || depth >= CALLER_DEPTH) return [{ event, listener }];
  const fn = parameter.getParent();
  const holder = fn === undefined ? undefined : holderOf(fn);
  if (fn === undefined || holder === undefined) return [{ event, listener }];
  const parameters = (fn as unknown as { getParameters(): TsNode[] }).getParameters();
  const index = parameters.indexOf(parameter);
  const listenerParameter = listener === undefined ? undefined : parameterOf(listener);
  const listenerIndex = listenerParameter !== undefined && listenerParameter.getParent() === fn ? parameters.indexOf(listenerParameter) : -1;
  const calls = callSitesOf(holder);
  if (calls.length === 0) return [{ event, listener }];
  const out: HandedPair[] = [];
  for (const call of calls) {
    const argument = call.getArguments()[index];
    if (argument === undefined) return undefined;
    const handed = listenerIndex < 0 ? listener : call.getArguments()[listenerIndex];
    const outer = pairsAt(argument, handed, depth + 1);
    if (outer === undefined) return undefined;
    for (const each of outer) out.push({ ...each, through: each.through ?? call });
  }
  return out;
};

export const socketsPass = definePass('sockets', (ctx: ReactExtractContext) => {
  noteUnreadMessages(ctx);
  // The browser only holds a socket where the repository depends on a client
  // for one: the same question the service half asks of its own manifest.
  if (!SPEC.detect(ctx.pkg)) return;
  const handedBack = new HandedBackReads((node) => ctx.fileOf(node));

  /**
   * A member of a class as the function it is read as (R213): a method, an
   * accessor or a field holding a function of a named class declaration as
   * P293 names it wherever it is met, `Class.method`; any other member -
   * a constructor, a static block, a field's value, every member of a class
   * written as an expression - by {@link classNameOf} and {@link memberNameOf}.
   * Adopted as a caller only, so no other pass reads it as a function of the
   * module.
   */
  const memberFunction = (member: ClassMember): IndexedFunction | undefined => {
    const cls = member.getParent();
    if (!isClassLike(cls) || member.getSourceFile().isInNodeModules() || member.getSourceFile().isDeclarationFile()) return undefined;
    const named = methodIndexed(ctx, member);
    if (named !== undefined) return named;
    const body = memberBody(member);
    if (body === undefined) return undefined;
    const value = Node.isPropertyDeclaration(member) ? member.getInitializer() : undefined;
    const written = value === undefined ? undefined : bare(value);
    // A field holding a function is that function; any other member is held as itself.
    const declaration = (written !== undefined && (Node.isArrowFunction(written) || Node.isFunctionExpression(written)) ? written : member) as unknown as NamedFunction['declaration'];
    return ctx.functions.adoptCaller({ name: `${classNameOf(cls)}.${memberNameOf(member)}`, declaration, body, line: startLineOf(member) });
  };

  /** The member of a class a node is written in, the nearest, where it is in one. */
  const memberAround = (node: TsNode): ClassMember | undefined => {
    for (let at = node.getParent(); at !== undefined && !Node.isSourceFile(at); at = at.getParent()) if (isClassMember(at)) return at;
    return undefined;
  };

  /**
   * A function written in place that a module's top hands a subscription
   * (R213): `socket.on('connect', () => socket.emit(…))` at the top, which the
   * top stands for, as a function a subscription in a function is handed
   * belongs to that function. No other function written at the top runs there.
   */
  const subscriberMethods = new Set((SPEC.subscriberPatterns ?? []).flatMap((pattern) => (typeof pattern.method === 'string' ? [pattern.method] : [...pattern.method])));
  const handedToTop = (node: TsNode): boolean => {
    if ((!Node.isArrowFunction(node) && !Node.isFunctionExpression(node)) || ctx.functions.get(node) !== undefined) return false;
    let at: TsNode = node;
    let parent = at.getParent();
    while (parent !== undefined && (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent))) {
      at = parent;
      parent = parent.getParent();
    }
    if (parent === undefined || !Node.isCallExpression(parent) || !(parent.getArguments() as TsNode[]).includes(at)) return false;
    const callee = parent.getExpression();
    return Node.isPropertyAccessExpression(callee) && subscriberMethods.has(callee.getName());
  };
  /**
   * The socket a chain of its own calls is made on (R220): `socket.on('a', …)
   * .on('b', …).emit('c')` is three calls on `socket`, as each of them hands
   * back the socket it is called on. Followed through the transport's own
   * subscriptions and emits only; any other call stays the receiver.
   */
  const chainMethods = new Set([...subscriberMethods, ...SPEC.producerPatterns.flatMap((pattern) => (typeof pattern.method === 'string' ? [pattern.method] : [...pattern.method]))]);
  const chainedFrom = (receiver: TsNode): TsNode => {
    let at = receiver;
    for (;;) {
      const inner = bare(at);
      if (!Node.isCallExpression(inner)) return at;
      const callee = inner.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || !chainMethods.has(callee.getName())) return at;
      at = callee.getExpression();
    }
  };
  const runsAtTop = (node: TsNode): boolean => node.getFirstAncestor((at) => holdsOwnBody(at) && !handedToTop(at)) === undefined;

  /** The calls a module's own statements make, outside every function and class but those {@link handedToTop}, in the order they are written. */
  const topCallsOf = (source: SourceFile): CallExpression[] => {
    const out: CallExpression[] = [];
    const visit = (node: TsNode): void => {
      if (holdsOwnBody(node) && !handedToTop(node)) return;
      if (Node.isCallExpression(node)) out.push(node);
      node.forEachChild(visit);
    };
    source.forEachChild(visit);
    return out;
  };

  /**
   * A module's top as a function of its own (R213), `<file>:top`, as the other
   * readers name it (P334, R198): starting where the call that first asks for
   * it is, one per file. Only a file this reading reads has one. A plain
   * script's top the index already holds is that one.
   */
  const tops = new Map<SourceFile, IndexedFunction>();
  /**
   * A function the index holds whose body is a whole file: a `.vue` or
   * `.svelte` component, whose script runs for each instance (P233). Its
   * script's statements are the component's, not a module top's (R220).
   */
  const wholeFile = new Map<TsNode, IndexedFunction>();
  for (const indexed of ctx.functions.all()) if (Node.isSourceFile(indexed.fn.body) && !wholeFile.has(indexed.fn.body)) wholeFile.set(indexed.fn.body, indexed);
  const topOf = (node: TsNode): IndexedFunction | undefined => {
    const source = node.getSourceFile();
    if (!runsAtTop(node)) return undefined;
    const known = tops.get(source) ?? wholeFile.get(source);
    if (known !== undefined) return known;
    if (!ctx.functions.readsFile(source)) return undefined;
    const top = ctx.functions.adoptCaller({ name: `${source.getBaseName()}:top`, declaration: source as unknown as NamedFunction['declaration'], body: source, line: lineColOf(node).line });
    tops.set(source, top);
    return top;
  };

  /**
   * The function a node is written in, as this reading draws it: the nearest
   * of a function the index holds and a member of a class (R213), else the top
   * of its module where it runs there.
   */
  const holderAt = (node: TsNode): IndexedFunction | undefined => {
    const indexed = enclosingIndexed(ctx, node);
    const member = memberAround(node);
    if (member !== undefined && (indexed === undefined || !indexed.fn.declaration.getAncestors().includes(member))) {
      const own = memberFunction(member);
      if (own !== undefined) return own;
    }
    return indexed ?? topOf(node);
  };

  const channelNodeOf = (name: string, file: string, line: number): GraphNode => {
    const id = makeChannelId(name);
    const existing = ctx.builder.getNode(id);
    const adapters = new Set([...((existing?.meta?.['adapters'] as string[] | undefined) ?? []), SPEC.name]);
    const node = ctx.builder.addNode({
      id,
      type: 'channel',
      label: name,
      repo: ctx.repo,
      file,
      line,
      meta: { channelKind: SPEC.channelKind, adapters: [...adapters] },
    });
    node.meta = { ...node.meta, adapters: [...adapters] };
    return node;
  };

  /** The row for a name, or an endpoint, this end of a channel cannot be joined on. */
  const reportUnjoined = (resolution: ChannelResolution, shaping: EndpointShaping, file: string, line: number, site: RowSite): void => {
    if (isUnreadable(shaping)) {
      ctx.report(unreadableEndpointRow(shaping, SPEC, file, line, site));
      return;
    }
    if (isResolved(resolution)) {
      for (const each of resolution.beside ?? []) reportUnjoined(each, shaping, file, line, site);
      return;
    }
    ctx.report({
      file,
      line,
      reason: resolution.unresolved,
      hint:
        resolution.why === undefined
          ? `The event name cannot be read here, so this end of the channel cannot be joined to the service that writes the other end. Write it as a literal or a constant, or annotate ${site.named} with the channel it uses.`
          : `${resolution.why} Annotate ${site.named} with the channel it uses.`,
      ...rowAbout(site, resolution.text),
    });
  };

  const channelsOf = (resolution: ChannelResolution, shaping: EndpointShaping): string[] =>
    isResolved(resolution) && !isUnreadable(shaping) ? shapeChannelNames(resolution.names, shaping) : [];

  const resolutionOf = (value: TsNode | undefined, call: CallExpression): ChannelResolution =>
    value === undefined ? { unresolved: 'channel-dynamic', text: quoteOf(call) } : withoutEmptyNames(resolveChannelName(value, ctx.config));

  /** Where something read at `through`, or in place, is drawn from: the function it is written in. */
  const drawnIn = (through: CallExpression | undefined, written: IndexedFunction): IndexedFunction =>
    through === undefined ? written : (holderAt(through) ?? written);

  const emitProducer = (
    call: CallExpression,
    receiver: TsNode,
    pattern: (typeof SPEC.producerPatterns)[number],
    owner: ClassLike | undefined,
    written: IndexedFunction,
    evidence: ReceiverEvidence,
  ): void => {
    const args = call.getArguments();
    const shaping = endpointShapingAt(SPEC, owner, receiver);
    const channelArg = args[pattern.channelArg];
    const sites = channelArg === undefined ? [{ value: call as TsNode }] : (handedAt(channelArg) ?? [{ value: channelArg }]);
    const acknowledgedKind = SPEC.acknowledgedKind !== undefined && hasAcknowledgement(args) ? SPEC.acknowledgedKind : undefined;
    const kind = acknowledgedKind ?? pattern.kind ?? 'event';
    const reply = kind === 'rpc' ? replyAt(call, acknowledgedKind !== undefined) : undefined;
    const replyType = reply === undefined ? undefined : ctx.types.collectAnswer(ctx.types.unwrapAsync(reply), call);
    const payloadArg = pattern.payloadArg === undefined ? undefined : args[pattern.payloadArg];
    const payloadType = payloadArg === undefined ? undefined : ctx.types.collectType(payloadArg.getType(), payloadArg);
    const confidence = evidence === 'checked' ? 'static' : 'heuristic';
    if (evidence === 'stated') handedBack.read(call, receiver, true);
    const unstated = endpointUnstatedAt(SPEC, owner, receiver);

    for (const { value, through } of sites) {
      const resolution = channelArg === undefined ? resolutionOf(undefined, call) : resolutionOf(value, call);
      const names = channelsOf(resolution, shaping);
      // Everything this call names belongs to the library, not the application.
      if (isResolved(resolution) && !isUnreadable(shaping) && names.length === 0) continue;
      const holder = drawnIn(through, written);
      const at = through ?? siteOf(call);
      const file = ctx.fileOf(at);
      const { line, column } = lineColOf(at);
      ctx.ensureFunctionNode(holder.fn);
      const producerId = makeLeafId('producer', ctx.repo, file, line, column);
      ctx.builder.addNode({
        id: producerId,
        type: 'producer',
        label: `${kind} ${names.length > 0 ? names.join(', ') : '?'}`,
        repo: ctx.repo,
        file,
        line,
        kind,
        meta: {
          kind,
          adapter: SPEC.name,
          channelVia: isResolved(resolution) ? resolution.via : 'unresolved',
          method: pattern.method,
          ...(evidence === 'stated' ? { receiverStated: true } : {}),
          ...(unstated ? { namespaceUnread: true } : {}),
        },
      });
      ctx.builder.addEdge({ from: holder.id, to: producerId, type: 'calls', confidence: names.length === 0 ? 'heuristic' : confidence, file, line });
      reportUnjoined(resolution, shaping, file, line, { named: holder.name, node: producerId });
      for (const name of names) {
        const channel = channelNodeOf(name, file, line);
        ctx.builder.addEdge({
          from: producerId,
          to: channel.id,
          type: 'emits',
          confidence,
          file,
          line,
          ...(payloadType === undefined ? {} : { params: [payloadType] }),
          ...(replyType === undefined ? {} : { returns: replyType }),
        });
      }
    }
  };

  /** The function a listener runs, where it is one this reader indexes. */
  const handlerOf = (listener: TsNode): IndexedFunction | undefined => {
    const value = bare(listener);
    if (Node.isArrowFunction(value) || Node.isFunctionExpression(value)) return holderAt(value);
    // `this.onEvent`, or `this.onEvent.bind(this)`.
    const named = Node.isCallExpression(value) && Node.isPropertyAccessExpression(value.getExpression()) && value.getExpression().getText().endsWith('.bind')
      ? (value.getExpression() as unknown as { getExpression(): TsNode }).getExpression()
      : value;
    if (!Node.isIdentifier(named) && !Node.isPropertyAccessExpression(named)) return undefined;
    const symbol = (Node.isIdentifier(named) ? named : named.getNameNode()).getSymbol();
    const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
    if (declaration === undefined || declaration.getSourceFile().isInNodeModules() || declaration.getSourceFile().isDeclarationFile()) return undefined;
    if (isClassMember(declaration)) {
      // A field is a listener where it holds a function written in place.
      const value = Node.isPropertyDeclaration(declaration) ? declaration.getInitializer() : undefined;
      if (Node.isPropertyDeclaration(declaration) && (value === undefined || !(Node.isArrowFunction(bare(value)) || Node.isFunctionExpression(bare(value))))) return undefined;
      return memberFunction(declaration);
    }
    const indexed = ctx.functions.get(declaration);
    if (indexed !== undefined) return indexed;
    // A function written inside another one, or inside a member of a class: that one stands for it.
    if (Node.isFunctionDeclaration(declaration)) return holderAt(declaration);
    if (Node.isVariableDeclaration(declaration)) {
      const initializer = declaration.getInitializer();
      return initializer !== undefined && (Node.isArrowFunction(bare(initializer)) || Node.isFunctionExpression(bare(initializer))) ? holderAt(declaration) : undefined;
    }
    return undefined;
  };

  const emitSubscriber = (
    call: CallExpression,
    receiver: TsNode,
    pattern: NonNullable<typeof SPEC.subscriberPatterns>[number],
    owner: ClassLike | undefined,
    written: IndexedFunction,
    evidence: ReceiverEvidence,
  ): void => {
    const args = call.getArguments();
    const shaping = endpointShapingAt(SPEC, owner, receiver);
    const channelArg = args[pattern.channelArg];
    const listener = pattern.handlerArg === undefined ? undefined : args.at(pattern.handlerArg);
    const sites: HandedPair[] = channelArg === undefined ? [{ event: call, listener }] : (pairsAt(channelArg, listener) ?? [{ event: channelArg, listener }]);
    const confidence = evidence === 'checked' ? 'static' : 'heuristic';
    if (evidence === 'stated') handedBack.read(call, receiver, true);
    const unstated = endpointUnstatedAt(SPEC, owner, receiver);

    for (const { event, listener: handed, through } of sites) {
      const resolution = channelArg === undefined ? resolutionOf(undefined, call) : resolutionOf(event, call);
      const names = channelsOf(resolution, shaping);
      // `socket.on('connect', …)` listens to the library, not to a service.
      if (isResolved(resolution) && !isUnreadable(shaping) && names.length === 0) continue;
      const holder = drawnIn(through, written);
      const at = through ?? siteOf(call);
      const file = ctx.fileOf(at);
      const { line } = lineColOf(at);
      // The listener as handed in where the event is read, followed on out
      // to each caller handing it in, as the event was.
      reportUnjoined(resolution, shaping, file, line, { named: holder.name });
      if (names.length === 0) continue;
      const listeners = handed === undefined ? [] : (handedAt(handed) ?? [{ value: handed }]);
      const handlers: IndexedFunction[] = [];
      let unread = handed === undefined || listeners.length === 0;
      let uncalled = false;
      for (const each of listeners) {
        const parameter = parameterOf(each.value);
        const found = parameter === undefined ? handlerOf(each.value) : undefined;
        if (parameter !== undefined) uncalled = true;
        if (found === undefined) unread = true;
        else if (!handlers.some((known) => known.id === found.id)) handlers.push(found);
      }
      if (unread) {
        // The function the subscription is drawn in stands for a listener not read.
        if (!handlers.some((known) => known.id === holder.id)) handlers.push(holder);
        ctx.report({
          file,
          line,
          reason: 'consumer-handler-unresolved',
          hint: uncalled
            ? `The listener is handed to ${holder.name} by its callers, and no call of it handing one in is read, so the chain stops at ${holder.name}.`
            : 'The listener handed over is not a function this reads, so the chain stops at the function that registered it.',
          symbol: holder.name,
        });
      }
      for (const handler of handlers) {
        ctx.ensureFunctionNode(handler.fn);
        const consumerId = `consumer:${handler.id}`;
        ctx.builder.addNode({
          id: consumerId,
          type: 'consumer',
          label: handler.name,
          repo: ctx.repo,
          file,
          line,
          kind: pattern.kind,
          meta: {
            kind: pattern.kind,
            adapter: SPEC.name,
            decorator: typeof pattern.method === 'string' ? pattern.method : pattern.method[0],
            entryId: null,
            ...(evidence === 'stated' ? { receiverStated: true } : {}),
            ...(unstated ? { namespaceUnread: true } : {}),
          },
        });
        ctx.builder.addEdge({ from: consumerId, to: handler.id, type: 'handles', confidence: 'static', file, line });
        for (const name of names) {
          const channel = channelNodeOf(name, file, line);
          ctx.builder.addEdge({ from: channel.id, to: consumerId, type: 'consumes', confidence, file, line });
        }
      }
    }
  };

  /** The calls a body makes itself: a class written inside it, and a function of the index it holds, are read as their own. */
  const callsIn = (body: TsNode, nested: ReadonlySet<TsNode> | undefined): CallExpression[] => {
    const calls: CallExpression[] = [];
    if (Node.isCallExpression(body)) calls.push(body);
    body.forEachDescendant((node, traversal) => {
      if (Node.isClassDeclaration(node) || Node.isClassExpression(node) || nested?.has(node) === true) {
        traversal.skip();
        return;
      }
      if (Node.isCallExpression(node)) calls.push(node);
    });
    return calls;
  };

  /** The calls drawn already, so one two bodies hold is drawn by the first that reads it (R213). */
  const drawn = new Set<CallExpression>();

  /**
   * Draws the socket calls among `calls` not drawn yet, from the function
   * `holder` answers: asked with the first such call, so a member or a top
   * holding none is never made a function.
   */
  const readCalls = (calls: readonly CallExpression[], holder: (first: CallExpression) => IndexedFunction | undefined): void => {
    let written: IndexedFunction | undefined;
    for (const call of calls) {
      if (drawn.has(call)) continue;
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const receiver = chainedFrom(callee.getExpression());
      const name = callee.getName();
      const producing = SPEC.producerPatterns.find((pattern) => methodMatches(name, pattern.method));
      const subscribing = producing === undefined ? (SPEC.subscriberPatterns ?? []).find((pattern) => methodMatches(name, pattern.method)) : undefined;
      const evidence = producing !== undefined ? libraryEvidence(receiver, producing, false) : subscribing !== undefined ? libraryEvidence(receiver, subscribing, true) : undefined;
      if (evidence === undefined) continue;
      written ??= holder(call);
      if (written === undefined) continue;
      drawn.add(call);
      // The server half of a full-stack directory leaves a browser client's call to this reading (R220).
      if (libraryEvidence(receiver, BROWSER_CLIENT, subscribing !== undefined) !== undefined) markBrowserDrawn(ctx.meta, call);
      const owner = call.getFirstAncestor(isClassLike) as ClassLike | undefined;
      if (producing !== undefined) emitProducer(call, receiver, producing, owner, written, evidence);
      else if (subscribing !== undefined) emitSubscriber(call, receiver, subscribing, owner, written, evidence);
    }
  };

  // The functions the index holds: components, hooks and the rest.
  for (const indexed of [...ctx.functions.all()]) readCalls(callsIn(indexed.fn.body, ctx.functions.nestedIn(indexed)), () => indexed);
  // Every member of every class, whoever indexes the class or none does (R213):
  // a method, a constructor, an accessor, a field's value and a static block,
  // of a class declared at a module's top, inside a function, or written as
  // an expression.
  for (const source of ctx.project.getSourceFiles()) {
    if (source.isDeclarationFile() || source.isInNodeModules()) continue;
    source.forEachDescendant((node) => {
      if (!isClassLike(node)) return;
      for (const member of node.getMembers()) {
        if (!isClassMember(member)) continue;
        const body = memberBody(member);
        if (body !== undefined) readCalls(callsIn(body, undefined), () => memberFunction(member));
      }
    });
  }
  // What a module's own statements run when it is loaded, `<file>:top` (R213).
  for (const source of ctx.project.getSourceFiles()) {
    if (ctx.functions.readsFile(source)) readCalls(topCallsOf(source), (first) => topOf(first));
  }
  for (const row of handedBack.rows()) ctx.report(row);
});
