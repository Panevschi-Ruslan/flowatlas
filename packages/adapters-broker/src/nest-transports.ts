import { evaluateExpression, getDecorator } from '@flowatlas/core';
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type ClassDeclaration,
  type Decorator,
  type MethodDeclaration,
  type Node as TsNode,
  type ObjectLiteralExpression,
  type ParameterDeclaration,
  type SourceFile,
} from 'ts-morph';

/**
 * The transport a NestJS client or server is registered with (P410).
 *
 * The framework writes its clients and handlers the same way whichever
 * transport carries them - `client.emit('orders.created', …)`,
 * `@EventPattern('orders.*')` - and says which transport once, where the
 * client or the server is made:
 *
 * - a server: `NestFactory.createMicroservice(App, { transport, options })`,
 *   `app.connectMicroservice({ transport, options })`, the options written in
 *   place or in a constant; a handler's decorator may name one itself,
 *   `@EventPattern('x', Transport.NATS)`, which the entry reader keeps;
 * - a client: `ClientsModule.register([{ name, transport }])` and
 *   `registerAsync([{ name, useFactory: () => ({ transport }) }])` under the
 *   token a class injects it by, `ClientProxyFactory.create({ transport })`
 *   in a provider's factory, a field or a variable, a property decorated
 *   `@Client({ transport })`, or a receiver typed as the transport's own client
 *   class (`ClientNats`).
 *
 * This reads those statements and nothing else; which description a transport
 * belongs to is the descriptions' to say (`RegisteredTransport`). A transport
 * left out of the options is the framework's default, TCP; one written and not
 * read, or a custom strategy, is a reading with no transport.
 */

/** The members of the framework's transport enum, in the order that numbers them. */
const MEMBERS = ['TCP', 'REDIS', 'NATS', 'MQTT', 'GRPC', 'RMQ', 'KAFKA'] as const;

/** The transport a server or client gets where its options name none. */
const DEFAULT_TRANSPORT = 'TCP';

/** The transport whose servers answer `@GrpcMethod`s, never an `@EventPattern`. */
const GRPC = 'GRPC';

/** Each client class of the framework, by the transport it is for. */
const CLIENT_CLASSES: ReadonlyMap<string, string> = new Map([
  ['ClientTCP', 'TCP'],
  ['ClientRedis', 'REDIS'],
  ['ClientNats', 'NATS'],
  ['ClientMqtt', 'MQTT'],
  ['ClientGrpcProxy', 'GRPC'],
  ['ClientRMQ', 'RMQ'],
  ['ClientKafka', 'KAFKA'],
]);

/** How far a name is followed to the value it holds. */
const MOST_FOLLOWS = 6;

/** One statement of a transport: the enum member, where it is read, and the options beside it. */
export interface TransportReading {
  /** The enum member (`NATS`); absent where it is written and not read, or the server is a custom strategy. */
  readonly transport?: string;
  /** What the code writes, for a row: `Transport.NATS`, `config.transport`. */
  readonly text: string;
  /** The `options` object, where it is written out. */
  readonly options?: ObjectLiteralExpression;
  /** What is written for `options` where it is not an object written out (P409): `config.redis`. */
  readonly optionsUnread?: string;
}

/** What is known of the transport at one client or handler. */
export interface TransportDecision {
  /** Every transport it may be on, read; empty where none is. */
  readonly transports: readonly string[];
  /** What is written for each transport it may be on that is not read: `config.transport`, `a custom strategy`. */
  readonly unread: readonly string[];
  /** Where the answer came from, for a row. */
  readonly why: string;
  /** The server options or extras, for a description that reads a group or a setting from them. */
  readonly options: readonly ObjectLiteralExpression[];
  /** What is written for each server's options that are not read (P409), so a setting missing from `options` may be in them. */
  readonly unreadOptions: readonly string[];
  /**
   * For a handler on the servers the repository starts: the handler's own
   * extras and each server apart, so a description drawing it on one of
   * several transports reads the options of that transport's server alone (R194).
   */
  readonly perServer?: { readonly extras: readonly ObjectLiteralExpression[]; readonly servers: readonly TransportReading[] };
}

/**
 * A handler's decision narrowed to some of its transports (R194): the
 * options of their servers alone, the handler's extras first. The decision
 * itself where it holds no servers apart.
 */
export const narrowedTo = (decision: TransportDecision, names: readonly string[]): TransportDecision => {
  const apart = decision.perServer;
  if (apart === undefined) return decision;
  const servers = apart.servers.filter((server) => server.transport !== undefined && names.includes(server.transport));
  return {
    ...decision,
    transports: decision.transports.filter((name) => names.includes(name)),
    options: [...apart.extras, ...servers.flatMap((server) => (server.options === undefined ? [] : [server.options]))],
    unreadOptions: servers.flatMap((server) => (server.optionsUnread === undefined ? [] : [server.optionsUnread])),
  };
};

/** Every transport statement of one repository. */
export interface NestTransports {
  /** Each microservice the repository starts, gRPC ones left out: they answer no `@EventPattern`. */
  readonly servers: readonly TransportReading[];
  /** Each client registered under a token, by `tokenKey`. */
  readonly byToken: ReadonlyMap<string, TransportReading>;
  /** Each client a class keeps in a field, by `memberKey`. */
  readonly byMember: ReadonlyMap<string, TransportReading>;
  /** Every client statement read, wherever it is kept. */
  readonly clients: readonly TransportReading[];
}

/** Past the parentheses, casts and assertions around a value. */
export const bare = (node: TsNode): TsNode => {
  let at = node;
  while (
    Node.isParenthesizedExpression(at) ||
    Node.isAsExpression(at) ||
    Node.isSatisfiesExpression(at) ||
    Node.isNonNullExpression(at) ||
    Node.isTypeAssertion(at)
  ) {
    at = at.getExpression();
  }
  return at;
};

/** The declaration a name stands for, through an import. */
export const declarationOfName = (name: TsNode): TsNode | undefined => {
  const symbol = name.getSymbol();
  const target = symbol?.isAlias() === true ? symbol.getAliasedSymbol() : symbol;
  return target?.getValueDeclaration() ?? target?.getDeclarations()[0];
};

/** What a name holds, followed through constants and imports; the node itself where nothing further is written. */
export const follow = (node: TsNode, depth = 0): TsNode => {
  const at = bare(node);
  if (depth >= MOST_FOLLOWS || !Node.isIdentifier(at)) return at;
  const declaration = declarationOfName(at);
  if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return at;
  const initializer = declaration.getInitializer();
  return initializer === undefined ? at : follow(initializer, depth + 1);
};

/** The enum member an expression names: `Transport.NATS`, the number the enum gives it, or a constant holding either. */
export const transportNamed = (expression: TsNode): string | undefined => {
  const at = follow(expression);
  if (Node.isPropertyAccessExpression(at) && (MEMBERS as readonly string[]).includes(at.getName())) return at.getName();
  const value = evaluateExpression(at);
  if (!value.resolved) return undefined;
  if (typeof value.value === 'number') return MEMBERS[value.value];
  return typeof value.value === 'string' && (MEMBERS as readonly string[]).includes(value.value) ? value.value : undefined;
};

/** A property's value in an object written out, where it is assigned there. */
export const propertyValue = (object: ObjectLiteralExpression, name: string): TsNode | undefined => {
  const property = object.getProperty(name);
  if (property === undefined) return undefined;
  if (Node.isPropertyAssignment(property)) return property.getInitializer();
  if (Node.isShorthandPropertyAssignment(property)) return property.getNameNode();
  return undefined;
};

/** What a factory answers, where it is a function whose answer is written: `() => ({ … })`, `() => { return … }`. */
export const answerOf = (factory: TsNode): TsNode | undefined => {
  const fn = follow(factory);
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  const body = fn.getBody();
  if (body === undefined) return undefined;
  if (!Node.isBlock(body)) return bare(body);
  const returned = body.getStatements().filter((statement) => Node.isReturnStatement(statement));
  const [only] = returned;
  return returned.length === 1 && only !== undefined && Node.isReturnStatement(only) ? only.getExpression() : undefined;
};

/** A string a name or a value holds, where it is read. */
export const stringOf = (node: TsNode | undefined): string | undefined => {
  if (node === undefined) return undefined;
  const value = evaluateExpression(follow(node));
  return value.resolved && typeof value.value === 'string' ? value.value : undefined;
};

/**
 * What a boolean option of a server's options or a handler's extras says
 * (P409): its value where it is read, `unread` where it is written and not
 * read or a spread may hold it, nothing where it is not written.
 */
export const optionBoolean = (options: ObjectLiteralExpression, name: string): boolean | 'unread' | undefined => {
  const property = options.getProperty(name);
  if (property === undefined) return options.getProperties().some((each) => Node.isSpreadAssignment(each)) ? 'unread' : undefined;
  // `{ wildcards }`: the value is the variable of that name.
  const written = Node.isShorthandPropertyAssignment(property)
    ? property.getValueSymbol()?.getValueDeclaration()
    : Node.isPropertyAssignment(property)
      ? property.getInitializer()
      : undefined;
  const value = written === undefined ? undefined : Node.isVariableDeclaration(written) ? written.getInitializer() : written;
  if (value === undefined) return 'unread';
  const read = evaluateExpression(follow(value));
  return read.resolved && typeof read.value === 'boolean' ? read.value : 'unread';
};

/** What a string option of a server's options or a handler's extras says, where it is read. */
export const optionString = (options: ObjectLiteralExpression, name: string): string | undefined =>
  stringOf(propertyValue(options, name));

/**
 * The transport an options object names: `{ transport, options }` written in
 * place or in a constant, or the object an async registration's factory
 * answers. A value that is no options object written out is a reading with
 * no transport, saying what is written.
 */
export const readOptions = (node: TsNode): TransportReading => {
  const at = follow(node);
  if (!Node.isObjectLiteralExpression(at)) return { text: at.getText().slice(0, 60) };
  const factory = propertyValue(at, 'useFactory');
  const transport = propertyValue(at, 'transport');
  if (factory !== undefined && transport === undefined) {
    const answer = answerOf(factory);
    return answer === undefined ? { text: factory.getText().slice(0, 60) } : readOptions(answer);
  }
  const optionsNode = propertyValue(at, 'options');
  const optionsValue = optionsNode === undefined ? undefined : follow(optionsNode);
  const options = optionsValue !== undefined && Node.isObjectLiteralExpression(optionsValue) ? optionsValue : undefined;
  const beside =
    options !== undefined ? { options } : optionsValue === undefined ? {} : { optionsUnread: optionsValue.getText().slice(0, 60) };
  if (transport === undefined) {
    // A server or client of a strategy of its own carries no transport of the framework.
    if (at.getProperty('strategy') !== undefined || at.getProperty('customClass') !== undefined) return { text: 'a custom strategy', ...beside };
    return { transport: DEFAULT_TRANSPORT, text: 'no transport written (the default)', ...beside };
  }
  const named = transportNamed(transport);
  return { ...(named === undefined ? {} : { transport: named }), text: transport.getText().slice(0, 60), ...beside };
};

/**
 * The key a token is compared by: the string it holds, or the declaration it
 * names - a symbol or a class - or, where neither is read, what is written.
 */
export const tokenKey = (token: TsNode): string => {
  const read = stringOf(token);
  if (read !== undefined) return `s:${read}`;
  const at = bare(token);
  const declaration = Node.isIdentifier(at) ? declarationOfName(at) : undefined;
  if (declaration !== undefined) return `d:${declaration.getSourceFile().getFilePath()}:${declaration.getStart()}`;
  return `t:${at.getText()}`;
};

/** The key of a class's field. */
const memberKey = (owner: ClassDeclaration, name: string): string =>
  `${owner.getSourceFile().getFilePath()}:${owner.getStart()}#${name}`;

/** The receiver's text ends in this name: `ClientsModule.register`, `ms.ClientsModule.register`. */
export const calledOn = (call: CallExpression, receiver: string, methods: readonly string[]): boolean => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee) || !methods.includes(callee.getName())) return false;
  const on = bare(callee.getExpression());
  return (Node.isIdentifier(on) ? on.getText() : Node.isPropertyAccessExpression(on) ? on.getName() : '') === receiver;
};

/** Whether a call makes a client from options: `ClientProxyFactory.create({ … })`. */
const isFactoryCreate = (node: TsNode): node is CallExpression =>
  Node.isCallExpression(node) && calledOn(node, 'ClientProxyFactory', ['create']);

/** The words a file must hold for any of these statements to be in it. */
const MARKERS = ['Microservice', 'ClientsModule', 'ClientProxyFactory', '@Client('];

/** Every transport statement of the repository's sources. */
export const readNestTransports = (sources: Iterable<SourceFile>): NestTransports => {
  const servers: TransportReading[] = [];
  const byToken = new Map<string, TransportReading>();
  const byMember = new Map<string, TransportReading>();
  const clients: TransportReading[] = [];
  const keepClient = (reading: TransportReading): void => void clients.push(reading);

  for (const source of sources) {
    const text = source.getFullText();
    if (!MARKERS.some((marker) => text.includes(marker))) continue;
    for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const name = callee.getName();
      const args = call.getArguments();
      if (name === 'createMicroservice' || name === 'connectMicroservice') {
        const options = args[name === 'createMicroservice' ? 1 : 0];
        // No options at all is the framework's default transport.
        const reading = options === undefined ? { transport: DEFAULT_TRANSPORT, text: 'no options (the default)' } : readOptions(options);
        if (reading.transport !== GRPC) servers.push(reading);
        continue;
      }
      if (calledOn(call, 'ClientsModule', ['register', 'registerAsync'])) {
        const [first] = args;
        if (first === undefined) continue;
        const written = follow(first);
        const list = Node.isObjectLiteralExpression(written) ? propertyValue(written, 'clients') : written;
        const elements = list === undefined ? undefined : follow(list);
        if (elements === undefined || !Node.isArrayLiteralExpression(elements)) continue;
        for (const element of elements.getElements()) {
          const client = follow(element);
          if (!Node.isObjectLiteralExpression(client)) continue;
          const reading = readOptions(client);
          const token = propertyValue(client, 'name');
          keepClient(reading);
          if (token !== undefined) byToken.set(tokenKey(token), reading);
        }
        continue;
      }
      if (isFactoryCreate(call)) {
        const [options] = args;
        const reading = options === undefined ? { transport: DEFAULT_TRANSPORT, text: 'no options (the default)' } : readOptions(options);
        keepClient(reading);
        const held = holderOfCreate(call);
        if (held?.token !== undefined) byToken.set(held.token, reading);
        if (held?.member !== undefined) byMember.set(held.member, reading);
      }
    }
    for (const owner of source.getClasses()) {
      for (const property of owner.getProperties()) {
        const decorator = getDecorator(property, 'Client');
        if (decorator === undefined) continue;
        const [options] = decorator.getArguments();
        const reading = options === undefined ? { transport: DEFAULT_TRANSPORT, text: 'no options (the default)' } : readOptions(options);
        keepClient(reading);
        byMember.set(memberKey(owner, property.getName()), reading);
      }
    }
  }
  return { servers, byToken, byMember, clients };
};

/**
 * Where a client made by the factory is kept: under the token of the provider
 * whose factory answers it, or in a field of a class - its initializer, or an
 * assignment to `this.<field>`.
 */
const holderOfCreate = (call: CallExpression): { token?: string; member?: string } | undefined => {
  let at: TsNode = call;
  for (let step = 0; step < 6; step += 1) {
    const parent = at.getParent();
    if (parent === undefined) return undefined;
    if (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent) || Node.isReturnStatement(parent) || Node.isBlock(parent) || Node.isAwaitExpression(parent)) {
      at = parent;
      continue;
    }
    if ((Node.isArrowFunction(parent) || Node.isFunctionExpression(parent)) && Node.isPropertyAssignment(parent.getParent())) {
      at = parent;
      continue;
    }
    if (Node.isPropertyAssignment(parent) && parent.getName() === 'useFactory') {
      const object = parent.getParent();
      const provide = Node.isObjectLiteralExpression(object) ? propertyValue(object, 'provide') : undefined;
      return provide === undefined ? undefined : { token: tokenKey(provide) };
    }
    if (Node.isPropertyDeclaration(parent)) {
      const owner = parent.getParent();
      return Node.isClassDeclaration(owner) ? { member: memberKey(owner, parent.getName()) } : undefined;
    }
    if (Node.isBinaryExpression(parent) && parent.getOperatorToken().getKind() === SyntaxKind.EqualsToken) {
      const left = parent.getLeft();
      if (!Node.isPropertyAccessExpression(left) || !Node.isThisExpression(left.getExpression())) return undefined;
      const owner = parent.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
      return owner === undefined ? undefined : { member: memberKey(owner, left.getName()) };
    }
    return undefined;
  }
  return undefined;
};

/** The token an injected parameter is asked for by: `@Inject(TOKEN)`. */
const injectedToken = (parameter: ParameterDeclaration): string | undefined => {
  const decorator = getDecorator(parameter, 'Inject');
  const [token] = decorator?.getArguments() ?? [];
  return token === undefined ? undefined : tokenKey(token);
};

const decided = (readings: readonly TransportReading[], why: string, extra: readonly ObjectLiteralExpression[] = []): TransportDecision => ({
  transports: [...new Set(readings.flatMap((reading) => (reading.transport === undefined ? [] : [reading.transport])))].sort(),
  unread: readings.flatMap((reading) => (reading.transport === undefined ? [reading.text] : [])),
  why,
  options: [...readings.flatMap((reading) => (reading.options === undefined ? [] : [reading.options])), ...extra],
  unreadOptions: readings.flatMap((reading) => (reading.optionsUnread === undefined ? [] : [reading.optionsUnread])),
});

const NOTHING_READ: TransportDecision = { transports: [], unread: [], why: 'no transport is read', options: [], unreadOptions: [] };

/**
 * The transport a publish through a client is made on (P410): the client's
 * own class, the statement that made the client this receiver holds, or the
 * token it was injected by; where none of those is read, the one transport
 * every client of the repository is registered with, if they agree.
 */
export const clientTransport = (
  transports: NestTransports,
  receiver: TsNode,
  owner: ClassDeclaration | undefined,
  provider: ParameterDeclaration | undefined,
): TransportDecision => {
  const typeName = receiver.getType().getSymbol()?.getName();
  const ofClass = typeName === undefined ? undefined : CLIENT_CLASSES.get(typeName);
  if (ofClass !== undefined) return decided([{ transport: ofClass, text: typeName ?? '' }], `the client is a ${typeName ?? ''}`);
  const at = bare(receiver);
  if (Node.isPropertyAccessExpression(at) && Node.isThisExpression(at.getExpression()) && owner !== undefined) {
    const member = transports.byMember.get(memberKey(owner, at.getName()));
    if (member !== undefined) return decided([member], `the field ${at.getName()} holds a client made with ${member.text}`);
  }
  const made = follow(at);
  if (isFactoryCreate(made)) {
    const [options] = made.getArguments();
    const reading = options === undefined ? { transport: DEFAULT_TRANSPORT, text: 'no options (the default)' } : readOptions(options);
    return decided([reading], `the client is made with ${reading.text}`);
  }
  const token = provider === undefined ? undefined : injectedToken(provider);
  const registered = token === undefined ? undefined : transports.byToken.get(token);
  if (registered !== undefined) return decided([registered], `the client is registered with ${registered.text}`);
  if (transports.clients.length > 0) {
    const all = decided(transports.clients, 'the one transport every client of the repository is registered with');
    if (all.transports.length === 1 && all.unread.length === 0) return all;
  }
  return NOTHING_READ;
};

/** The decorator's own transport, and its extras, where it writes them: `@EventPattern('x', Transport.NATS, { queue })`. */
const decoratorStatement = (decorator: Decorator | undefined, entryTransport: unknown): { transport?: string; extras?: ObjectLiteralExpression } => {
  const args = decorator?.getArguments().slice(1) ?? [];
  const extrasNode = args.map((arg) => follow(arg)).find((arg) => Node.isObjectLiteralExpression(arg));
  const extras = extrasNode !== undefined && Node.isObjectLiteralExpression(extrasNode) ? extrasNode : undefined;
  const fromEntry =
    typeof entryTransport === 'number' ? MEMBERS[entryTransport] : typeof entryTransport === 'string' && (MEMBERS as readonly string[]).includes(entryTransport) ? entryTransport : undefined;
  const written = args.find((arg) => !Node.isObjectLiteralExpression(follow(arg)));
  const transport = fromEntry ?? (written === undefined ? undefined : transportNamed(written));
  return { ...(transport === undefined ? {} : { transport }), ...(extras === undefined ? {} : { extras }) };
};

/**
 * The transport a decorated handler receives on (P410): the one its decorator
 * names - as the entry reader read it, or as written - else every server the
 * repository starts, since the framework registers a handler with each.
 */
export const handlerTransport = (
  transports: NestTransports,
  method: MethodDeclaration,
  decoratorName: string,
  entryTransport: unknown,
): TransportDecision => {
  const own = decoratorStatement(getDecorator(method, decoratorName), entryTransport);
  const extras = own.extras === undefined ? [] : [own.extras];
  if (own.transport !== undefined) {
    // The server of that transport, for its options.
    const server = transports.servers.find((each) => each.transport === own.transport);
    return {
      transports: [own.transport],
      unread: [],
      why: `the decorator names Transport.${own.transport}`,
      options: [...extras, ...(server?.options === undefined ? [] : [server.options])],
      unreadOptions: server?.optionsUnread === undefined ? [] : [server.optionsUnread],
    };
  }
  if (transports.servers.length === 0) return { ...NOTHING_READ, why: 'no microservice the repository starts is read', options: extras };
  // The extras come first: a handler's own option wins over its server's.
  const read = decided(transports.servers, 'the microservices the repository starts');
  return { ...read, options: [...extras, ...read.options], perServer: { extras, servers: transports.servers } };
};
