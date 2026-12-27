import { addressWithoutCredentials, calledFunction, classMembersOf, evaluateExpression, getDecorator, packageOfSpecifier, quotedCode, resolveTypeOrigin, returnedBy, type Unresolved } from '@flowatlas/core';
import type { CallExpression, ClassDeclaration, ClassExpression, Node as TsNode, VariableDeclaration } from 'ts-morph';
import { Node, VariableDeclarationKind } from 'ts-morph';
import type { BrokerSpec, ChannelPrefix, EndpointCarrier } from './adapters/types.js';
import { receiverMatches } from './call-site.js';
import { trimEndpoint, type ChannelShaping } from './channel-name.js';
import { rowAbout, type RowSite } from './row-site.js';
import { importOf, statedOrigin } from './stated-origin.js';

/**
 * Which endpoint a channel name is written under.
 *
 * Both ends of a socket have to answer this the same way, or the same event
 * lands on two nodes with one end each and joins nothing — invisibly, because
 * each half looks fine alone. That is how a video platform read before this: the browser
 * named `live-videos/subscribe` from the address it opened, and the server named
 * a bare `subscribe` because its namespace was the value `io.of('/live-videos')`
 * returned and nothing read it (R102). So the question is asked here, once, by
 * every reader of a channel: the service reader for a publish, a subscription
 * and a decorated handler alike, and the browser reader for its two calls. How
 * an endpoint and a name then compose into one channel is `shapeChannelNames`.
 *
 * Where an endpoint can be stated, in the order it is looked for:
 *
 * - on the **value** the call is made on — the address a socket was opened on,
 *   the namespace `of(…)` selected, or the endpoint of the value a connection
 *   listener was registered on — followed through variables, fields and chains
 *   of the transport's own calls;
 * - on the **class**, as the option of a decorator the description names;
 * - nowhere, which is the root endpoint, said by saying nothing.
 */

/** The endpoint something states, or the text of whatever hid it. */
export type Endpoint = { readonly endpoint: string } | { readonly unreadable: string };

/**
 * What the parameters of a function of the repository's own were handed at
 * the call followed into it (R219): each parameter's declaration and the
 * value given for it, read where that value is written - in the code `outer`
 * stands for. Code read where it is written, outside every function
 * followed into, is `NOTHING_BOUND`.
 */
interface Bound {
  readonly parameters: ReadonlyMap<TsNode, Handed>;
  readonly outer?: Bound;
}

/** A value handed to a parameter, and what the code it is written in was handed. */
interface Handed {
  readonly value: TsNode;
  readonly bound: Bound;
}

const NOTHING_BOUND: Bound = { parameters: new Map() };

/** What a name is handed, where it is a parameter of a function followed into. */
const handedFor = (name: TsNode, bound: Bound): Handed | undefined => {
  if (bound.parameters.size === 0 || !Node.isIdentifier(name)) return undefined;
  const declaration = name.getSymbol()?.getDeclarations()[0];
  return declaration === undefined ? undefined : bound.parameters.get(declaration);
};

/** Whether code read under `inner` is read where `bound` is, or further out. */
const isOutside = (inner: Bound, bound: Bound): boolean => {
  for (let at: Bound | undefined = bound; at !== undefined; at = at.outer) if (at === inner) return true;
  return false;
};

/**
 * An endpoint as it is found while following a value (R219): a hidden one
 * says where each of the holes that hid it was read, so a factory's own
 * unread address can be told from a path its caller hands it. No `holes`
 * means values that disagree, which hides it wherever it is read.
 */
type Found = { readonly endpoint: string } | { readonly unreadable: string; readonly holes?: readonly Bound[] };

/**
 * What the transport has to say about the names written at one call site.
 *
 * Either the rules to apply, or the one case where an endpoint is stated and
 * cannot be read. The second is not a detail to shrug at: falling back to the
 * root would put every channel of a namespaced value on the node the
 * unnamespaced ones use, and quietly join ends that never meet. `stated` says
 * where the unreadable endpoint was, because the fix differs.
 */
export type EndpointShaping =
  | ChannelShaping
  | { readonly unreadable: string; readonly stated: 'class' | 'value' };

export const isUnreadable = (
  shaping: EndpointShaping,
): shaping is { readonly unreadable: string; readonly stated: 'class' | 'value' } =>
  'unreadable' in shaping;

/** A hole in a template, written as something no URL may contain. */
const HOLE = '\u0000';

/**
 * Where the path starts: after a scheme and host, or after a hole standing for one.
 *
 * The second half is the case that matters. Almost every browser writes the
 * origin as a settings key and the namespace beside it, so the address reads as
 * a hole followed by a path, and the path is written out even though the whole
 * string is not. A hole only counts as the origin when a slash follows it in the
 * source — `${base}/orders` says where the path begins, while `${base}` alone
 * could be an origin or an origin and a namespace, and guessing which is exactly
 * what must not happen here.
 */
const ORIGIN = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/]*|\u0000[^/]*(?=\/))/i;

/**
 * The path part of an address, with the origin, the query and the slashes gone.
 *
 * An endpoint is the path it was opened on, so `http://host:3000/orders`,
 * `/orders` and `orders` all name the namespace a gateway declares as `orders`,
 * and a server's `of('/orders')` names it too.
 */
const endpointIn = (address: string): string => {
  // A password with a slash in it would leave its end in the path: where it
  // cannot be told where it ends, the endpoint is not read (R247).
  const withoutOrigin = (addressWithoutCredentials(address) ?? HOLE).replace(ORIGIN, '');
  const query = withoutOrigin.search(/[?#]/);
  return trimEndpoint(query === -1 ? withoutOrigin : withoutOrigin.slice(0, query));
};

/**
 * Where each hole of a skeleton was read (R219). A hole is written as `HOLE`
 * and a character standing for its place here, which no URL contains either,
 * so the holes left in the path can be told from those in the origin.
 */
type Holes = Bound[];

/** A hole read where `bound` is, marked with its place among `holes`. */
const holeAt = (bound: Bound, holes: Holes): string => {
  holes.push(bound);
  return HOLE + String.fromCharCode(0xe000 + ((holes.length - 1) % 0x1900));
};

/** Where the holes left in a path were read. */
const holesIn = (path: string, holes: Holes): Bound[] =>
  [...path.matchAll(/\u0000([\ue000-\uf8ff])/g)].flatMap((match) => {
    const read = holes[(match[1] ?? '').charCodeAt(0) - 0xe000];
    return read === undefined ? [] : [read];
  });

/** An address with its holes marked, so a reader can see whether a hole is in the path. */
const skeletonOf = (address: TsNode, bound: Bound, holes: Holes, depth = 0): string => {
  // A parameter of a factory followed into is what its caller hands it (R219).
  const handed = handedFor(address, bound);
  if (handed !== undefined) return depth < MOST_NAMES ? pieceOf(handed.value, handed.bound, holes, depth + 1) : holeAt(bound, holes);
  if (Node.isTemplateExpression(address)) {
    return (
      address.getHead().getLiteralText() +
      address
        .getTemplateSpans()
        .map((span) => {
          const part = span.getExpression();
          const given = handedFor(part, bound) === undefined ? holeAt(bound, holes) : skeletonOf(part, bound, holes, depth);
          return given + span.getLiteral().getLiteralText();
        })
        .join('')
    );
  }
  // `base + '/orders'` is the same address as `${base}/orders`, written with
  // the operator the evaluator folds when both sides read (R102). When one side
  // does not, the side that does is still where the path is.
  if (Node.isBinaryExpression(address) && address.getOperatorToken().getText() === '+') {
    return pieceOf(address.getLeft(), bound, holes, depth) + pieceOf(address.getRight(), bound, holes, depth);
  }
  // An address kept in a `const` first, `const url = base + '/live'`, is the
  // address its value is (R210), followed a few names deep.
  const kept = constantValue(address);
  if (kept !== undefined && depth < MOST_NAMES) return skeletonOf(kept, bound, holes, depth + 1);
  return holeAt(bound, holes);
};

/** How many `const`s an address is followed through. */
const MOST_NAMES = 3;

/** The value a `const` without an annotation holds, where a name is one. */
const constantValue = (name: TsNode): TsNode | undefined => {
  if (!Node.isIdentifier(name)) return undefined;
  const declaration = name.getSymbol()?.getDeclarations()[0];
  if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return undefined;
  if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
  return declaration.getInitializer();
};

const pieceOf = (part: TsNode, bound: Bound, holes: Holes, depth: number): string => {
  const value = evaluateExpression(part);
  return value.resolved && typeof value.value === 'string' ? value.value : skeletonOf(part, bound, holes, depth);
};

/**
 * Whether what an opening call is handed first is its options, not an
 * address (R220): `io({ path: '/api/socket.io', transports: [...] })`, or a
 * `const` holding such an object. The address is then left out, so the
 * socket is on the page's own origin and on the root namespace; `path` is
 * where the transport's HTTP requests go, not a namespace.
 */
const isOptionsOnly = (address: TsNode): boolean => {
  let at = address;
  while (Node.isParenthesizedExpression(at) || Node.isAsExpression(at) || Node.isSatisfiesExpression(at)) at = at.getExpression();
  if (Node.isObjectLiteralExpression(at)) return true;
  const kept = constantValue(at);
  return kept !== undefined && Node.isObjectLiteralExpression(kept);
};

/**
 * The endpoint an address names.
 *
 * The address is usually a settings key and a path written beside it, so the
 * whole string rarely reads as a constant while the part that matters always
 * does. What is asked is narrower than "what is this address": whether the
 * *path* is written out. A hole anywhere in the path means the endpoint is not
 * stated, and no address at all is the root.
 */
const endpointOfAddress = (address: TsNode | undefined, bound: Bound): Found => {
  if (address === undefined || isOptionsOnly(address)) return { endpoint: '' };
  const value = evaluateExpression(address);
  if (value.resolved && typeof value.value === 'string') {
    const endpoint = endpointIn(value.value);
    return endpoint.includes(HOLE) ? { unreadable: quotedCode(address.getText(), 60) } : { endpoint };
  }
  const holes: Holes = [];
  const path = endpointIn(skeletonOf(address, bound, holes));
  if (!path.includes(HOLE)) return { endpoint: path };
  return { unreadable: quotedCode(address.getText(), 60), holes: holesIn(path, holes) };
};

/** How far a value is followed before it is taken to say nothing. */
const MOST_STEPS = 12;

/**
 * Every endpoint a field is given, in the class that owns it.
 *
 * A socket kept as a field and opened later is as ordinary as one opened in
 * place, and a namespace kept as a field is how a server publishes to it from
 * anywhere else in the class.
 */
const fieldValues = (owner: ClassDeclaration | ClassExpression, name: string): TsNode[] => {
  const values: TsNode[] = [];
  const initializer = classMembersOf(owner).property(name)?.getInitializer();
  if (initializer !== undefined) values.push(initializer);
  owner.forEachDescendant((node) => {
    if (!Node.isBinaryExpression(node)) return;
    if (node.getOperatorToken().getText() !== '=') return;
    const left = node.getLeft();
    if (!Node.isPropertyAccessExpression(left)) return;
    if (!Node.isThisExpression(left.getExpression()) || left.getName() !== name) return;
    values.push(node.getRight());
  });
  return values;
};

/** The package a binding is imported from, where it is the transport's and the import resolves to nothing. */
const transportImport = (binding: TsNode, carrier: EndpointCarrier): { readonly package: string; readonly exported?: string } | undefined => {
  if (!Node.isIdentifier(binding)) return undefined;
  const symbol = binding.getSymbol();
  if ((symbol?.getAliasedSymbol()?.getDeclarations().length ?? 0) > 0) return undefined;
  const imported = importOf(binding);
  if (imported === undefined) return undefined;
  const pkg = packageOfSpecifier(imported.module);
  return pkg !== undefined && carrier.packages.includes(pkg) ? { ...imported, package: pkg } : undefined;
};

/**
 * What the source says a call or a property of the transport is, with its
 * package not installed and so nothing for the checker to say (R210): a
 * function imported from the package by name, `io(...)`, or called on a
 * namespace or default import of it, `client.connect(...)`; or a method or a
 * property of a receiver the source states is the transport's,
 * `manager.socket('/live')`. `opens` says whether it opens an endpoint: a
 * name `opens` lists, or for the first two one the package's `exports` do.
 */
const statedTransport = (
  node: TsNode,
  carrier: EndpointCarrier,
): { readonly name: string; readonly opens: boolean } | undefined => {
  const exported = (pkg: string, name: string): boolean => carrier.opens.includes(name) || (carrier.exports?.[pkg] ?? []).includes(name);
  if (Node.isIdentifier(node)) {
    const imported = transportImport(node, carrier);
    if (imported === undefined) return undefined;
    const name = imported.exported ?? 'default';
    return { name, opens: exported(imported.package, name) };
  }
  if (!Node.isPropertyAccessExpression(node)) return undefined;
  const subject = node.getExpression();
  const space = transportImport(subject, carrier);
  if (space !== undefined && space.exported === undefined) return { name: node.getName(), opens: exported(space.package, node.getName()) };
  if (Node.isThisExpression(subject)) return undefined;
  const stated = statedOrigin(subject);
  return stated !== undefined && carrier.packages.includes(stated.package)
    ? { name: node.getName(), opens: carrier.opens.includes(node.getName()) }
    : undefined;
};

/**
 * Every value a `let` is given in its module: its initialiser and each
 * assignment to it (R210).
 */
const variableValues = (declaration: VariableDeclaration): TsNode[] => {
  const values: TsNode[] = [];
  const initializer = declaration.getInitializer();
  if (initializer !== undefined) values.push(initializer);
  const nameNode = declaration.getNameNode();
  const symbol = Node.isIdentifier(nameNode) ? nameNode.getSymbol() : undefined;
  if (symbol === undefined) return values;
  declaration.getSourceFile().forEachDescendant((node) => {
    if (!Node.isBinaryExpression(node) || node.getOperatorToken().getText() !== '=') return;
    const left = node.getLeft();
    if (Node.isIdentifier(left) && left.getSymbol() === symbol) values.push(node.getRight());
  });
  return values;
};

/**
 * The endpoint every value of a name says, where those that say one agree; a
 * value that says nothing - `null`, a clearing - is passed over. Values that
 * disagree put the name on no one endpoint that can be named.
 */
const agreed = (endpoints: ReadonlyArray<Found | undefined>, name: TsNode): Found | undefined => {
  const found = endpoints.filter((each): each is Found => each !== undefined);
  const [first] = found;
  if (first === undefined) return undefined;
  const key = (each: Found): string => ('endpoint' in each ? `endpoint ${each.endpoint}` : `unreadable ${each.unreadable}`);
  const same = found.every((each) => key(each) === key(first));
  return same ? first : { unreadable: quotedCode(name.getText(), 60) };
};

/**
 * Follows a value back to where its endpoint is stated.
 *
 * Answers nothing when the value says nothing, which is different from saying
 * the root: a socket handed to a gateway's handler says nothing, and the class
 * may still declare the endpoint.
 */
const endpointOfValue = (
  value: TsNode,
  owner: ClassDeclaration | ClassExpression | undefined,
  carrier: EndpointCarrier,
  steps: number,
  bound: Bound = NOTHING_BOUND,
): Found | undefined => {
  if (steps > MOST_STEPS) return undefined;
  const next = (node: TsNode): Found | undefined =>
    endpointOfValue(node, owner, carrier, steps + 1, bound);
  const isTransport = (node: TsNode): boolean => {
    const checked = resolveTypeOrigin(node);
    return checked !== null
      ? receiverMatches(checked, { receiverPackages: [...carrier.packages] })
      : statedTransport(node, carrier) !== undefined;
  };

  if (
    Node.isParenthesizedExpression(value) ||
    Node.isNonNullExpression(value) ||
    Node.isAsExpression(value)
  ) {
    return next(value.getExpression());
  }

  if (Node.isCallExpression(value)) {
    const callee = value.getExpression();
    // Only the transport's own calls say anything about its endpoints, and
    // the functions of the repository's own that return what they open (R219).
    if (!isTransport(callee)) return endpointThroughFunction(value, carrier, steps, bound);
    // By the name it was declared with, so an import renamed at the call site,
    // or a field holding the factory, is still the call that opens a socket.
    // With the package not installed, by the name the import or the stated
    // receiver gives it (R210).
    const checked = resolveTypeOrigin(callee);
    const declared = checked === null ? undefined : checked.typeName;
    const stated = checked === null ? statedTransport(callee, carrier) : undefined;
    if (
      (declared !== undefined && carrier.opens.includes(declared)) ||
      stated?.opens === true
    ) {
      return endpointOfAddress(value.getArguments()[0], bound);
    }
    // An audience, a modifier, a middleware or a registration that returns its
    // receiver: every other call keeps the endpoint of what it was made on.
    return Node.isPropertyAccessExpression(callee) ? next(callee.getExpression()) : undefined;
  }

  if (Node.isPropertyAccessExpression(value)) {
    const subject = value.getExpression();
    if (Node.isThisExpression(subject)) {
      if (owner === undefined) return undefined;
      // Every value the field is given has to agree, or the field is on no one
      // endpoint that can be named.
      return agreed(fieldValues(owner, value.getName()).map(next), value);
    }
    // `socket.broadcast`, `io.sockets`: a property of the transport's is on the
    // endpoint of what it belongs to.
    return isTransport(value) ? next(subject) : undefined;
  }

  if (Node.isIdentifier(value)) {
    // A socket a module opens and another imports is the one it opened (R210).
    const symbol = value.getSymbol();
    const declaration = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0];
    if (declaration === undefined) return undefined;
    // A parameter of a function followed into is what its caller hands it (R219).
    const handed = bound.parameters.get(declaration);
    if (handed !== undefined) return endpointOfValue(handed.value, ownerOf(handed.value), carrier, steps + 1, handed.bound);
    if (Node.isVariableDeclaration(declaration)) {
      // A `let` opened later, `socket = io(url)` beside `let socket = null`,
      // is on whatever every value it is given agrees on, as a field is (R210).
      if (declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Let) {
        return agreed(variableValues(declaration).map(next), value);
      }
      const initializer = declaration.getInitializer();
      return initializer === undefined ? undefined : next(initializer);
    }
    // The connection a listener is handed is on the endpoint of whatever the
    // listener was registered on: `nsp.on('connection', (socket) => …)`.
    if (Node.isParameterDeclaration(declaration)) {
      const listener = declaration.getParent();
      if (!Node.isArrowFunction(listener) && !Node.isFunctionExpression(listener)) return undefined;
      if (listener.getParameters()[0] !== declaration) return undefined;
      const registration = listener.getParent();
      if (registration === undefined || !Node.isCallExpression(registration)) return undefined;
      const [event] = registration.getArguments();
      const name = event === undefined ? undefined : evaluateExpression(event);
      if (name?.resolved !== true || typeof name.value !== 'string') return undefined;
      if (!carrier.connection.includes(name.value)) return undefined;
      const callee = registration.getExpression();
      if (!Node.isPropertyAccessExpression(callee) || !isTransport(callee)) return undefined;
      return next(callee.getExpression());
    }
  }
  return undefined;
};

/** The class a node is written in, a declaration or an expression. */
const ownerOf = (node: TsNode): ClassDeclaration | ClassExpression | undefined =>
  node.getFirstAncestor((at): at is ClassDeclaration | ClassExpression => Node.isClassDeclaration(at) || Node.isClassExpression(at));

/**
 * The endpoint of a socket a function of the repository's own returns
 * (R219): `createAuthedSocket('/orders')` beside a `createAuthedSocket(ns)`
 * that returns `io(`${base}${ns}`)`. Whatever it returns is read in its body,
 * each parameter standing for what this call hands it, so the path a caller
 * writes is the namespace, through a function, a method of a class
 * (`this.sockets.open('/orders')`) or one imported from anywhere the checker
 * reaches, and on through the factories it calls in turn. Every return that
 * says an endpoint has to agree, or the call is on no one endpoint.
 *
 * An address the factory leaves unread is the factory's, not this call's,
 * and says nothing here, as it did before (R210): the class or the root
 * decides, and the reader says the namespace is unread. Only one whose path
 * is a parameter, and what the call hands that parameter cannot be read - a
 * name that several namespaces may reach - is a row. Each return, and each
 * parameter's value, is a step of `MOST_STEPS`, so a recursion stops.
 */
const endpointThroughFunction = (call: CallExpression, carrier: EndpointCarrier, steps: number, bound: Bound): Found | undefined => {
  const fn = calledFunction(call.getExpression());
  if (fn === undefined || fn.getSourceFile().isDeclarationFile() || fn.getSourceFile().isInNodeModules()) return undefined;
  if (!Node.isFunctionDeclaration(fn) && !Node.isFunctionExpression(fn) && !Node.isArrowFunction(fn) && !Node.isMethodDeclaration(fn)) return undefined;
  const returned = returnedBy(fn);
  if (returned === undefined || returned.length === 0) return undefined;
  const parameters = new Map<TsNode, Handed>();
  const inside: Bound = { parameters, outer: bound };
  const args = call.getArguments();
  fn.getParameters().forEach((parameter, index) => {
    if (parameter.isRestParameter()) return;
    const argument = args[index];
    if (argument !== undefined && !Node.isSpreadElement(argument)) {
      parameters.set(parameter, { value: argument, bound });
      return;
    }
    // A default stands for what is not handed, and is read in the factory.
    const fallback = argument === undefined ? parameter.getInitializer() : undefined;
    if (fallback !== undefined) parameters.set(parameter, { value: fallback, bound: inside });
  });
  const owner = ownerOf(fn);
  const endpoints = returned.map((each) => {
    const found = endpointOfValue(each, owner, carrier, steps + 1, inside);
    if (found === undefined || 'endpoint' in found || found.holes === undefined) return found;
    // A path with a hole in what this call hands it is the caller's to say,
    // and it does not; holes read only in the factory, or in a factory it
    // calls, are the factory's own.
    return found.holes.some((hole) => isOutside(hole, bound)) ? found : undefined;
  });
  return agreed(endpoints, call);
};

/** The endpoint the class declares, when the description says where a class does. */
const endpointOfClass = (
  owner: ClassDeclaration | ClassExpression | undefined,
  shape: ChannelPrefix,
): Endpoint | undefined => {
  if (owner === undefined) return undefined;
  const decorator = getDecorator(owner, shape.classDecorator);
  if (decorator === undefined) return undefined;
  for (const argument of decorator.getArguments()) {
    if (!Node.isObjectLiteralExpression(argument)) continue;
    const property = argument.getProperty(shape.optionKey);
    if (property === undefined || !Node.isPropertyAssignment(property)) continue;
    const initializer = property.getInitializer();
    if (initializer === undefined) return { unreadable: property.getText() };
    const value = evaluateExpression(initializer);
    if (!value.resolved || typeof value.value !== 'string') {
      return { unreadable: initializer.getText() };
    }
    return { endpoint: trimEndpoint(value.value) };
  }
  return undefined;
};

/**
 * Whether neither the value a call is made on nor its class states an
 * endpoint, on a transport whose channels have one (R210): the names are then
 * read on the root, which is what a socket opened on no path is on, and what a
 * socket whose opening was not followed may not be. A reader says so on what
 * it draws (`namespaceUnread`), and a join to a namespaced end is never made
 * on it, since the root's names are not the namespace's.
 */
export const endpointUnstatedAt = (spec: BrokerSpec, owner: ClassDeclaration | ClassExpression | undefined, receiver: TsNode): boolean => {
  const shape = spec.channelPrefix;
  if (shape === undefined) return false;
  if (shape.carriedBy !== undefined && endpointOfValue(receiver, owner, shape.carriedBy, 0) !== undefined) return false;
  return endpointOfClass(owner, shape) === undefined;
};

/**
 * What the transport says about the names written at one site.
 *
 * `receiver` is the value a call is made on, and is absent for a decorated
 * handler, which has only its class to go by. `owner` is absent for a call
 * written outside any class. The reserved names apply wherever the call is.
 */
export const endpointShapingAt = (
  spec: BrokerSpec,
  owner: ClassDeclaration | ClassExpression | undefined,
  receiver?: TsNode,
): EndpointShaping => {
  const reserved = spec.reservedChannels;
  const base: ChannelShaping = reserved === undefined ? {} : { reserved };
  const shape = spec.channelPrefix;
  if (shape === undefined) return base;
  const carried =
    receiver === undefined || shape.carriedBy === undefined
      ? undefined
      : endpointOfValue(receiver, owner, shape.carriedBy, 0);
  if (carried !== undefined) {
    return 'unreadable' in carried
      ? { unreadable: carried.unreadable, stated: 'value' }
      : { ...base, prefix: carried.endpoint, separator: shape.separator };
  }
  const declared = endpointOfClass(owner, shape);
  if (declared === undefined) return base;
  return 'unreadable' in declared
    ? { unreadable: declared.unreadable, stated: 'class' }
    : { ...base, prefix: declared.endpoint, separator: shape.separator };
};

/**
 * The row for a site whose endpoint is stated and cannot be read.
 *
 * One wording per place it was stated, whichever reader found it, so the same
 * problem reads the same way from both ends of a channel.
 */
export const unreadableEndpointRow = (
  shaping: { readonly unreadable: string; readonly stated: 'class' | 'value' },
  spec: BrokerSpec,
  file: string,
  line: number,
  site: RowSite,
): Unresolved & { reason: 'channel-dynamic' } => ({
  file,
  line,
  reason: 'channel-dynamic',
  hint:
    shaping.stated === 'class'
      ? `The ${spec.channelPrefix?.optionKey ?? 'endpoint'} this class declares cannot be read, so neither can any channel name under it. Write it as a literal or a constant.`
      : 'The address this socket was opened on cannot be read, so neither can the namespace its events belong to. Write the path beside the settings key rather than inside it.',
  ...rowAbout(site, shaping.unreadable),
});
