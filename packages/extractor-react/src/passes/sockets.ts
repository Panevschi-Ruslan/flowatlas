import { callSitesOf, lineAndColumnAt, makeChannelId, makeLeafId, type Forwarder, type GraphNode } from '@flowatlas/core';
import {
  endpointShapingAt,
  endpointUnstatedAt,
  HandedBackReads,
  hasAcknowledgement,
  isResolved,
  isUnreadable,
  libraryEvidence,
  methodMatches,
  replyAt,
  resolveChannelName,
  rowAbout,
  shapeChannelNames,
  socketio,
  unreadableEndpointRow,
  type ChannelResolution,
  type EndpointShaping,
  type ReceiverEvidence,
  type RowSite,
} from '@flowatlas/adapters-broker';
import type { CallExpression, ClassDeclaration, Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind, VariableDeclarationKind } from 'ts-morph';
import type { ReactExtractContext } from '../context.js';
import type { IndexedFunction } from '../index-functions.js';
import { classMethods, enclosingIndexed, methodIndexed } from '../util/forward.js';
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
 */

/** The transport's own description, read from the side that has no decorators. */
const SPEC = socketio;

/** How many calls out an event or a listener handed to a helper is followed. */
const CALLER_DEPTH = 3;

const lineColOf = (node: TsNode): { line: number; column: number } => lineAndColumnAt(node.getSourceFile(), node.getStart());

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
  // The browser only holds a socket where the repository depends on a client
  // for one: the same question the service half asks of its own manifest.
  if (!SPEC.detect(ctx.pkg)) return;
  const handedBack = new HandedBackReads((node) => ctx.fileOf(node));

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
    if (isResolved(resolution)) return;
    ctx.report({
      file,
      line,
      reason: resolution.unresolved,
      hint: `The event name cannot be read here, so this end of the channel cannot be joined to the service that writes the other end. Write it as a literal or a constant, or annotate ${site.named} with the channel it uses.`,
      ...rowAbout(site, resolution.text),
    });
  };

  const channelsOf = (resolution: ChannelResolution, shaping: EndpointShaping): string[] =>
    isResolved(resolution) && !isUnreadable(shaping) ? shapeChannelNames(resolution.names, shaping) : [];

  const resolutionOf = (value: TsNode | undefined, call: CallExpression): ChannelResolution =>
    value === undefined ? { unresolved: 'channel-dynamic', text: call.getText().slice(0, 60) } : resolveChannelName(value, ctx.config);

  /** Where something read at `through`, or in place, is drawn from: the function it is written in. */
  const drawnIn = (through: CallExpression | undefined, written: IndexedFunction): IndexedFunction =>
    through === undefined ? written : (enclosingIndexed(ctx, through) ?? written);

  const emitProducer = (
    call: CallExpression,
    receiver: TsNode,
    pattern: (typeof SPEC.producerPatterns)[number],
    owner: ClassDeclaration | undefined,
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
    const replyType = reply === undefined ? undefined : ctx.types.collectType(ctx.types.unwrapAsync(reply), call);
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
      const at = through ?? call;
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
      if (names.length === 0) {
        reportUnjoined(resolution, shaping, file, line, { named: holder.name, node: producerId });
        continue;
      }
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
    if (Node.isArrowFunction(value) || Node.isFunctionExpression(value)) return enclosingIndexed(ctx, value);
    // `this.onEvent`, or `this.onEvent.bind(this)`.
    const named = Node.isCallExpression(value) && Node.isPropertyAccessExpression(value.getExpression()) && value.getExpression().getText().endsWith('.bind')
      ? (value.getExpression() as unknown as { getExpression(): TsNode }).getExpression()
      : value;
    if (!Node.isIdentifier(named) && !Node.isPropertyAccessExpression(named)) return undefined;
    const symbol = (Node.isIdentifier(named) ? named : named.getNameNode()).getSymbol();
    const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
    if (declaration === undefined || declaration.getSourceFile().isInNodeModules() || declaration.getSourceFile().isDeclarationFile()) return undefined;
    if (Node.isMethodDeclaration(declaration) || Node.isPropertyDeclaration(declaration)) return methodIndexed(ctx, declaration);
    const indexed = ctx.functions.get(declaration);
    if (indexed !== undefined) return indexed;
    // A function written inside another one: that one stands for it.
    if (Node.isFunctionDeclaration(declaration)) return enclosingIndexed(ctx, declaration);
    if (Node.isVariableDeclaration(declaration)) {
      const initializer = declaration.getInitializer();
      return initializer !== undefined && (Node.isArrowFunction(bare(initializer)) || Node.isFunctionExpression(bare(initializer))) ? enclosingIndexed(ctx, declaration) : undefined;
    }
    return undefined;
  };

  const emitSubscriber = (
    call: CallExpression,
    receiver: TsNode,
    pattern: NonNullable<typeof SPEC.subscriberPatterns>[number],
    owner: ClassDeclaration | undefined,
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
      const at = through ?? call;
      const file = ctx.fileOf(at);
      const { line } = lineColOf(at);
      // The listener as handed in where the event is read, followed on out
      // to each caller handing it in, as the event was.
      if (names.length === 0) {
        reportUnjoined(resolution, shaping, file, line, { named: holder.name });
        continue;
      }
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

  for (const indexed of [...ctx.functions.all(), ...classMethods(ctx)]) {
    const nested = ctx.functions.nestedIn(indexed);
    const calls: CallExpression[] = [];
    const body = indexed.fn.body;
    if (Node.isCallExpression(body)) calls.push(body);
    body.forEachDescendant((node, traversal) => {
      if (Node.isClassDeclaration(node) || Node.isClassExpression(node) || nested?.has(node) === true) {
        traversal.skip();
        return;
      }
      if (Node.isCallExpression(node)) calls.push(node);
    });
    for (const call of calls) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const receiver = callee.getExpression();
      const name = callee.getName();
      const owner = call.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      const producing = SPEC.producerPatterns.find((pattern) => methodMatches(name, pattern.method));
      if (producing !== undefined) {
        const evidence = libraryEvidence(receiver, producing, false);
        if (evidence !== undefined) emitProducer(call, receiver, producing, owner, indexed, evidence);
        continue;
      }
      const subscribing = (SPEC.subscriberPatterns ?? []).find((pattern) => methodMatches(name, pattern.method));
      if (subscribing === undefined) continue;
      const evidence = libraryEvidence(receiver, subscribing, true);
      if (evidence !== undefined) emitSubscriber(call, receiver, subscribing, owner, indexed, evidence);
    }
  }
  for (const row of handedBack.rows()) ctx.report(row);
});
