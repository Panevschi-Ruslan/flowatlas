import {
  allDependencies,
  ANY_TRANSPORT,
  bodyOf,
  bridgedBy,
  describedCallKey,
  DiMap,
  findMethod,
  injectedInto,
  isNoMessage,
  isServiceSource,
  messageEndByCommand,
  messageEndOf,
  packageOfSpecifier,
  readResolvedPackageJson,
  resolveReceiver,
  siteOf,
  whyNoClass,
  type ClassMethod,
  type GraphBuilder,
  type MessageEnd,
  type PackageJson,
  type TextHanded,
} from '@flowatlas/core';
import { Node, SyntaxKind, type CallExpression, type ClassDeclaration, type ElementAccessExpression, type NewExpression, type Project, type PropertyAccessExpression, type SourceFile, type Symbol as TsSymbol } from 'ts-morph';
import { brokerAdapters } from './adapters/index.js';
import type { BrokerSpec } from './adapters/types.js';
import { isStartPattern } from './starts.js';

/**
 * What may be a message in a service and is drawn by nobody (R254).
 *
 * Every call of the service's own code is asked, whatever its manifest names: a
 * library a workspace hoists, or a client nobody typed, may carry a message
 * where no read end does. So is a method that is kept, handed on or taken out
 * of its client, which is called where nobody can say on what. What the
 * descriptions read is taken out once they have run; what is known not to be a
 * message is never noted.
 */

/** Libraries of messages no description reads: importing one says that a service uses it, wherever its calls are. */
const LIBRARIES_UNREAD: ReadonlySet<string> = new Set([
  '@azure/event-hubs',
  '@azure/service-bus',
  '@confluentinc/kafka-javascript',
  '@google-cloud/pubsub',
  '@stomp/stompjs',
  'ably',
  'agenda',
  'amqp',
  'bee-queue',
  'graphile-worker',
  'kafka-node',
  'node-rdkafka',
  'pg-boss',
  'pulsar-client',
  'pusher',
  'pusher-js',
  'rascal',
  'rhea',
  'rsmq',
  'stompit',
  'zeromq',
]);

/** Packages with a `subscribe`, a `publish` or an `emit` that leaves no process, or that is a request. */
const NO_MESSAGES = /^(?:rxjs|axios|graphql-subscriptions|graphql-ws|mobx|redux|svelte|vue|zustand|jotai|valtio|xstate|mitt|events|express|fastify|koa|hono|supertest|superagent|nodemailer|node|@types\/node|@nestjs\/(?:axios|event-emitter)|@(?:angular|apollo|trpc|ngrx|ngxs|reduxjs|tanstack|sendgrid|octokit|xstate)\/.+)$/;

/** The framework's client of several transports: which it is on, the library it needs beside it says. */
const CLIENT_OF_ANY = '@nestjs/microservices';

interface Library {
  readonly transports: ReadonlySet<string>;
  readonly publishes: ReadonlySet<string>;
  readonly subscribes: ReadonlySet<string>;
}

/** `on` listens to what a client says of itself as well, and one not drawn is that. */
const LISTENS: ReadonlySet<string> = new Set(['on', 'once', 'addListener']);

/** The libraries the descriptions read, with the methods they read; one several of them share is on no one transport, and no method of it says more. */
const librariesOf = (specs: readonly BrokerSpec[]): ReadonlyMap<string, Library> => {
  const found = new Map<string, { transports: Set<string>; publishes: Set<string>; subscribes: Set<string> }>();
  const add = (packages: readonly string[] | undefined, spec: BrokerSpec, end: 'publishes' | 'subscribes', methods: readonly string[]): void => {
    for (const name of packages ?? []) {
      const library = found.get(name) ?? { transports: new Set(), publishes: new Set(), subscribes: new Set() };
      library.transports.add(spec.name);
      for (const method of methods) library[end].add(method);
      found.set(name, library);
    }
  };
  for (const spec of specs) {
    for (const pattern of spec.producerPatterns) if (!isStartPattern(pattern) && pattern.method !== undefined) add(pattern.receiverPackages, spec, 'publishes', [pattern.method].flat());
    for (const { method, receiverPackages } of spec.subscriberPatterns ?? []) add(receiverPackages, spec, 'subscribes', [method].flat().filter((each) => !LISTENS.has(each)));
  }
  return new Map([...found].map(([name, library]) => [name, library.transports.size === 1 ? library : { transports: library.transports, publishes: new Set(), subscribes: new Set() }]));
};

const LIBRARIES = librariesOf(brokerAdapters);
const METHODS: ReadonlySet<string> = new Set([...LIBRARIES.values()].flatMap(({ publishes, subscribes }) => [...publishes, ...subscribes]));

/** Methods that send a command by its name, and the commands of Redis that move a message. */
const COMMANDS: ReadonlySet<string> = new Set(['call', 'sendCommand', 'send_command']);
const COMMAND_ENDS: Readonly<Record<string, Exclude<MessageEnd, 'either'>>> = { PUBLISH: 'publish', SPUBLISH: 'publish', SUBSCRIBE: 'subscribe', PSUBSCRIBE: 'subscribe', SSUBSCRIBE: 'subscribe' };
const OF_COMMANDS = 'ioredis';

/** A package as code imports it: one that only types it is the one it types. */
const packageNamed = (name: string | undefined): string | undefined => (name?.startsWith('@types/') === true && name !== '@types/node' ? name.slice('@types/'.length).replace('__', '/') : name);

export interface UnreadMessagesContext {
  readonly builder: GraphBuilder;
  readonly project: Project;
  readonly repoDir: string;
  /** What the service installs; read from its directory where absent. */
  readonly pkg?: PackageJson;
  readonly di?: DiMap;
  fileOf(node: Node): string;
}

const isFunction = (node: Node | undefined): boolean =>
  node !== undefined && (Node.isArrowFunction(node) || Node.isFunctionExpression(node) || ((Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node)) && node.getBody() !== undefined));

/** Whether what a name stands for is a function written in this service, whose own calls are asked for themselves. */
const isOwnFunction = (symbol: TsSymbol | undefined): boolean => {
  const declarations = (symbol?.isAlias() === true ? symbol.getAliasedSymbol() : symbol)?.getDeclarations() ?? [];
  return (
    declarations.length > 0 &&
    declarations.every((each) => !each.getSourceFile().isInNodeModules() && (isFunction(each) || (Node.isPropertyAssignment(each) && isFunction(each.getInitializer()))))
  );
};

/** Whether the injector hands this service's own object there: `{ provide: 'CLIENT', useFactory: () => ({ send: … }) }`. */
const isOwnObject = (receiver: Node, method: string): boolean => {
  const name = Node.isPropertyAccessExpression(receiver) ? receiver.getNameNode() : receiver;
  const parameter = name.getSymbol()?.getDeclarations().find((each) => Node.isParameterDeclaration(each));
  if (parameter === undefined || !Node.isParameterDeclaration(parameter)) return false;
  const handed = injectedInto(parameter);
  return handed.length > 0 && handed.every((each) => isOwnFunction(each.getType().getProperty(method)));
};

/** Whether what a method of a class does is written in the service, whose calls are asked for themselves: by the class, or, where that only declares it, by one built on it. */
const isWritten = (owner: ClassDeclaration, own: ClassMethod, method: string): boolean =>
  bodyOf(own) !== undefined ||
  owner.getDerivedClasses().some((each) => {
    const found = findMethod(each, method).method;
    return found !== undefined && bodyOf(found) !== undefined;
  });

/** Whose method it is, where that is not a class of this service or something of the language's own. */
const outsideOf = (at: Node, receiver: Node, method: string, di: DiMap): { readonly package?: string | undefined } | undefined => {
  const owner = at.getFirstAncestorByKind(SyntaxKind.ClassDeclaration);
  const found = resolveReceiver(receiver, owner, di);
  if (found.kind === 'builtin') return undefined;
  if (found.external !== undefined) return { package: packageNamed(found.external.package) };
  if (found.classDecl !== undefined) {
    const { externalPackage, method: own } = findMethod(found.classDecl, method);
    return own === undefined ? { package: packageNamed(externalPackage) } : isWritten(found.classDecl, own, method) ? undefined : {};
  }
  if (isOwnFunction(receiver.getType().getProperty(method)) || isOwnObject(receiver, method)) return undefined;
  const { cause, package: from } = whyNoClass(receiver, owner);
  return { package: cause === 'module-not-installed' ? packageNamed(from) : undefined };
};

/** What is called as it is written, and the pieces of a screen left out of that. */
interface Said {
  readonly callee: string;
  readonly leftOut: readonly string[];
}

/** A method named somewhere, and the call of it where it is called there. */
interface Named {
  readonly at: Node;
  readonly receiver: Node;
  readonly method: string;
  readonly said: Said;
  readonly call?: CallExpression;
}

const literalOf = (node: Node | undefined): string | undefined => (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node) ? node.getLiteralText() : undefined);

/** The end a command is of: `call('PUBLISH', …)`, `sendCommand(['PUBLISH', …])`. Where its name is not written, any of them. */
const endOfCommand = ({ method, call }: Named, isKnown: boolean): Exclude<MessageEnd, 'either'> | undefined => {
  const [first] = COMMANDS.has(method) ? (call?.getArguments() ?? []) : [];
  if (first === undefined) return undefined;
  const name = Node.isArrayLiteralExpression(first) ? first.getElements()[0] : Node.isNewExpression(first) ? first.getArguments()[0] : first;
  const text = literalOf(name)?.toUpperCase();
  if (text !== undefined) return Object.hasOwn(COMMAND_ENDS, text) ? COMMAND_ENDS[text] : undefined;
  return isKnown ? 'publish' : undefined;
};

/** `component.emit('closed')`: a component of a screen says by a name alone that something happened, where a message has a payload. */
const isOfScreen = (receiver: Node, method: string, args: readonly Node[]): boolean =>
  method === 'emit' && args.length === 1 && literalOf(args[0]) !== undefined && /component$/i.test(receiver.getText());

const BUILT_OF: ReadonlySet<SyntaxKind> = new Set([SyntaxKind.JsxElement, SyntaxKind.JsxSelfClosingElement, SyntaxKind.JsxFragment]);

/** Whether what a function gives back is a piece of a screen; what a function within it gives back is not asked. */
const givesScreen = (fn: Node): boolean => {
  let found = false;
  fn.forEachDescendant((node, walk) => {
    if (BUILT_OF.has(node.getKind())) {
      const holder = node.getFirstAncestor((each) => Node.isReturnStatement(each) || Node.isArrowFunction(each) || each === fn);
      found ||= Node.isReturnStatement(holder) || (holder === fn && Node.isArrowFunction(fn) && !Node.isBlock(fn.getBody()));
      if (found) walk.stop();
      else walk.skip();
    } else if (Node.isFunctionLikeDeclaration(node) || Node.isFunctionExpression(node)) walk.skip();
  });
  return found;
};

const MAKES_COMPONENT = /(?:^|\.)(?:memo|forwardRef|observer)$/;

/** A component is named with a capital, is what a file gives by default, or is handed to what makes one of it: `memo((props) => …)`. */
const isComponentName = (fn: Node): boolean => {
  const holder = fn.getParent();
  const name = Node.isFunctionDeclaration(fn) || Node.isFunctionExpression(fn) ? fn.getName() : undefined;
  const said = name ?? (Node.isVariableDeclaration(holder) ? holder.getName() : undefined);
  if (said !== undefined) return /^[A-Z]/.test(said);
  return Node.isFunctionDeclaration(fn) || Node.isExportAssignment(holder) || (Node.isCallExpression(holder) && MAKES_COMPONENT.test(holder.getExpression().getText()));
};

/** Whether it is what a component is handed: the first parameter of a function that draws, or `this.props` of a class that does. */
const isPropsOf = (receiver: Node): boolean => {
  if (Node.isPropertyAccessExpression(receiver)) {
    const owner = receiver.getName() === 'props' && Node.isThisExpression(receiver.getExpression()) ? receiver.getFirstAncestorByKind(SyntaxKind.ClassDeclaration) : undefined;
    const render = owner?.getInstanceMethod('render');
    return owner?.getExtends() !== undefined && render !== undefined && givesScreen(render);
  }
  if (!Node.isIdentifier(receiver)) return false;
  const [parameter, ...others] = receiver.getSymbol()?.getDeclarations() ?? [];
  const fn = others.length === 0 && Node.isParameterDeclaration(parameter) ? parameter.getParent() : undefined;
  return fn !== undefined && 'getParameters' in fn && parameter?.getChildIndex() === 0 && isComponentName(fn) && givesScreen(fn);
};

/** Asked by the name before anything is asked of a type: which type is asked for first decides the order the compiler lists a union in. */
const mayBeMessage = (receiver: Node, method: string): boolean => METHODS.has(method) || COMMANDS.has(method) || messageEndOf(receiver.getText(), method) !== undefined;

/**
 * What is called as it is written, for a graph to keep without its values
 * (`maskedCall`). A piece of a screen in it is text without quotes, which only
 * the parser tells from code, so it is left out here.
 */
const saidOf = (node: Node): Said => {
  const screens = node.getDescendants().filter((each) => BUILT_OF.has(each.getKind()) && each.getFirstAncestor((above) => above === node || BUILT_OF.has(above.getKind())) === node);
  let callee = node.getText();
  for (const each of [...screens].reverse()) callee = `${callee.slice(0, each.getStart() - node.getStart())}<…>${callee.slice(each.getEnd() - node.getStart())}`;
  // Each word by itself, so that a value in a screen has a mark of its own.
  return { callee, leftOut: screens.flatMap((each) => each.getDescendants().filter((word) => word.getChildCount() === 0).map((word) => word.getText())) };
};

const note = (ctx: UnreadMessagesContext, named: Named, di: DiMap): void => {
  const { at, receiver, method, said, call } = named;
  const outside = outsideOf(at, receiver, method, di);
  if (outside === undefined || (outside.package !== undefined && NO_MESSAGES.test(outside.package))) return;
  const library = outside.package === undefined ? undefined : LIBRARIES.get(outside.package);
  const ofCommands = LIBRARIES.get(OF_COMMANDS)?.transports;
  const byCommand = endOfCommand(named, library !== undefined && [...library.transports].every((each) => ofCommands?.has(each)));
  const byLibrary = library?.publishes.has(method) === true ? 'publish' : library?.subscribes.has(method) === true ? 'subscribe' : undefined;
  const end = byCommand ?? byLibrary ?? messageEndOf(receiver.getText(), method, outside.package !== undefined);
  const args = call?.getArguments() ?? [];
  if (end === undefined || (call !== undefined && byCommand === undefined && isNoMessage(end, method, args))) return;
  if (outside.package === undefined && (isOfScreen(receiver, method, args) || isPropsOf(receiver))) return;
  const [transport, ...others] = (byCommand === undefined ? library?.transports : ofCommands) ?? [];
  const [file, { line, column }] = [ctx.fileOf(at), siteOf(at)];
  ctx.builder.messageCalls.note({
    end: messageEndByCommand(end, method, args),
    file,
    line,
    column,
    ...said,
    ...(call === undefined ? {} : { key: describedCallKey(file, line, call) }),
    ...(outside.package === undefined ? {} : { package: outside.package }),
    ...(transport === undefined ? {} : { transport: others.length > 0 ? ANY_TRANSPORT : transport }),
  });
};

/** Brackets, casts and the ways of a choice: what is around them has the value too. */
const outward = (node: Node): Node => {
  let at = node;
  for (let parent = at.getParent(); parent !== undefined; parent = at.getParent()) {
    const isSame =
      Node.isParenthesizedExpression(parent) ||
      Node.isAsExpression(parent) ||
      Node.isNonNullExpression(parent) ||
      Node.isSatisfiesExpression(parent) ||
      (Node.isConditionalExpression(parent) && parent.getCondition() !== at) ||
      (Node.isBinaryExpression(parent) && ['??', '||'].includes(parent.getOperatorToken().getText()));
    if (!isSame) return at;
    at = parent;
  }
  return at;
};

const BINDS: ReadonlySet<string> = new Set(['bind', 'call', 'apply']);

/** Whether a method that is named and not called there is kept or handed on, and not only asked about: `if (client.publish)`. */
const isKept = (named: Node): boolean => {
  const at = outward(named);
  const parent = at.getParent();
  if (parent === undefined) return false;
  if (Node.isPropertyAccessExpression(parent)) return BINDS.has(parent.getName());
  if (Node.isVariableDeclaration(parent) || Node.isPropertyDeclaration(parent) || Node.isPropertyAssignment(parent) || Node.isParameterDeclaration(parent)) return parent.getInitializer() === at;
  if (Node.isCallExpression(parent) || Node.isNewExpression(parent)) return parent.getArguments().includes(at);
  if (Node.isBinaryExpression(parent)) return parent.getOperatorToken().getText() === '=' && parent.getRight() === at;
  return Node.isReturnStatement(parent) || Node.isArrowFunction(parent) || Node.isArrayLiteralExpression(parent) || Node.isJsxExpression(parent);
};

/** A property of a known type that cannot be called is a setting of that name. */
const isCallable = (node: Node): boolean => {
  const type = node.getType();
  return type.isAny() || type.isUnknown() || type.getNonNullableType().getCallSignatures().length > 0;
};

const noteAccess = (ctx: UnreadMessagesContext, at: PropertyAccessExpression | ElementAccessExpression, di: DiMap): void => {
  const method = Node.isPropertyAccessExpression(at) ? at.getName() : literalOf(at.getArgumentExpression());
  if (method === undefined || !mayBeMessage(at.getExpression(), method)) return;
  const parent = at.getParent();
  const call = Node.isCallExpression(parent) && parent.getExpression() === at ? parent : undefined;
  if (call === undefined && !(isKept(at) && isCallable(at))) return;
  note(ctx, { at: call ?? at, receiver: at.getExpression(), method, said: saidOf(at), ...(call === undefined ? {} : { call }) }, di);
};

/** `const { publish } = client`. */
const noteTakenOut = (ctx: UnreadMessagesContext, source: SourceFile, di: DiMap): void => {
  for (const each of source.getDescendantsOfKind(SyntaxKind.BindingElement)) {
    const pattern = each.getParent();
    const declaration = pattern.getParent();
    const receiver = Node.isObjectBindingPattern(pattern) && Node.isVariableDeclaration(declaration) ? declaration.getInitializer() : undefined;
    const method = each.getPropertyNameNode()?.getText() ?? each.getName();
    if (receiver === undefined || each.getDotDotDotToken() !== undefined || !mayBeMessage(receiver, method) || !isCallable(each.getNameNode())) continue;
    const { callee, leftOut } = saidOf(receiver);
    note(ctx, { at: each, receiver, method, said: { callee: `{ ${method} } = ${callee}`, leftOut } }, di);
  }
};

/** The package a thing is imported from, or is made by something imported from. */
const importedFrom = (node: Node, steps = 4): string | undefined => {
  if (steps === 0) return undefined;
  if (Node.isPropertyAccessExpression(node) || Node.isCallExpression(node) || Node.isNewExpression(node) || Node.isAwaitExpression(node)) return importedFrom(node.getExpression(), steps);
  if (!Node.isIdentifier(node)) return undefined;
  for (const each of node.getSymbol()?.getDeclarations() ?? []) {
    const from = each.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    if (from !== undefined) {
      const isOwn = from.getModuleSpecifierSourceFile()?.isInNodeModules() === false;
      return isOwn ? undefined : packageNamed(packageOfSpecifier(from.getModuleSpecifierValue()));
    }
    const made = Node.isVariableDeclaration(each) ? each.getInitializer() : undefined;
    if (made !== undefined) return importedFrom(made, steps - 1);
  }
  return undefined;
};

/** The texts written in what a call is handed, each under the name nearest to it. */
const textsIn = (value: Node | undefined, under?: string): TextHanded[] => {
  const text = literalOf(value);
  if (text !== undefined) return [{ under, text }];
  if (Node.isArrayLiteralExpression(value)) return value.getElements().flatMap((each) => textsIn(each, under));
  if (!Node.isObjectLiteralExpression(value)) return [];
  return value.getProperties().flatMap((each) => (Node.isPropertyAssignment(each) ? textsIn(each.getInitializer(), literalOf(each.getNameNode()) ?? each.getName()) : []));
};

/** What the transports are called where a package is told of them. */
const CALLED: ReadonlyMap<string, string> = new Map([
  ['kafka', 'nestjs-kafka'],
  ...['amqp', 'amqps', 'rabbit', 'rabbitmq'].map((name) => [name, 'nestjs-rabbitmq'] as const),
  ...['redis', 'rediss'].map((name) => [name, 'redis-pubsub'] as const),
  ['nats', 'nats'],
  ...['mqtt', 'mqtts'].map((name) => [name, 'mqtt'] as const),
  ['sqs', 'aws-sqs'],
  ['sns', 'aws-sns'],
]);

/** `bridge({ from: 'kafka', to: 'redis', topic: 'stock' })` of a package: what it does with them is not read. */
const noteBridge = (ctx: UnreadMessagesContext,call: CallExpression | NewExpression): void => {
  const bridged = bridgedBy(call.getArguments().flatMap((each) => textsIn(each)), CALLED);
  if (bridged === undefined) return;
  const from = importedFrom(call.getExpression());
  if (from !== undefined && !NO_MESSAGES.test(from)) ctx.builder.messageCalls.bridge({ package: from, file: ctx.fileOf(call), ...siteOf(call), ...saidOf(call.getExpression()), ...bridged });
};

const noteLibrary = (ctx: UnreadMessagesContext, name: string, at: Node): void => {
  if (LIBRARIES_UNREAD.has(name)) ctx.builder.messageCalls.note({ end: 'either', package: name, file: ctx.fileOf(at), ...siteOf(at), callee: `import '${name}'` });
};

/** Notes what a file loads of a library nobody reads; gives every package it names, types among them. */
const noteImports = (ctx: UnreadMessagesContext, source: SourceFile): string[] => {
  const named: string[] = [];
  for (const each of source.getImportDeclarations()) {
    named.push(each.getModuleSpecifierValue());
    if (!each.isTypeOnly()) noteLibrary(ctx, each.getModuleSpecifierValue(), each);
  }
  for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    const name = literalOf(call.getArguments()[0]);
    const loads = (Node.isIdentifier(callee) && callee.getText() === 'require') || callee.getKind() === SyntaxKind.ImportKeyword;
    if (!loads || name === undefined) continue;
    named.push(name);
    noteLibrary(ctx, name, call);
  }
  return named.flatMap((name) => packageNamed(packageOfSpecifier(name)) ?? []);
};

/** The transports a package may carry a message on, `ANY_TRANSPORT` where no description reads it; none where it is not known to carry any. */
export const transportsOfPackage = (name: string): readonly string[] =>
  LIBRARIES_UNREAD.has(name) || name === CLIENT_OF_ANY ? [ANY_TRANSPORT] : [...(LIBRARIES.get(name)?.transports ?? [])];

/** Says which transports the service has a library of. */
const noteTransports = ({ builder, repoDir, pkg = readResolvedPackageJson(repoDir) }: UnreadMessagesContext, imported: Iterable<string>): void => {
  const all = new Set([...Object.keys(pkg === undefined ? {} : allDependencies(pkg)), ...imported]);
  const transports = [...all].flatMap((name) => (name === CLIENT_OF_ANY ? [] : [...(LIBRARIES.get(name)?.transports ?? [])]));
  for (const each of transports) builder.messageCalls.transport(each);
  if (transports.length === 0 && all.has(CLIENT_OF_ANY)) builder.messageCalls.transport(ANY_TRANSPORT);
};

export const noteUnreadMessages = (ctx: UnreadMessagesContext): void => {
  const di = ctx.di ?? new DiMap();
  const imported = new Set<string>();
  for (const source of ctx.project.getSourceFiles()) {
    if (!isServiceSource(source.getFilePath(), ctx.repoDir)) continue;
    for (const name of noteImports(ctx, source)) imported.add(name);
    for (const at of source.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) noteAccess(ctx, at, di);
    for (const at of source.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)) noteAccess(ctx, at, di);
    noteTakenOut(ctx, source, di);
    for (const each of [...source.getDescendantsOfKind(SyntaxKind.CallExpression), ...source.getDescendantsOfKind(SyntaxKind.NewExpression)]) noteBridge(ctx, each);
  }
  noteTransports(ctx, imported);
};
