import { Node, SyntaxKind, type Node as TsNode, type ObjectLiteralExpression, type SourceFile } from 'ts-morph';
import type { ExchangeRoute, ExchangeRouting, ExchangeServer } from './adapters/types.js';
import { receiverEvidence } from './call-site.js';
import { answerOf, calledOn, follow, optionBoolean, propertyValue, stringOf, type TransportReading } from './nest-transports.js';
import { quoteOf } from './row-site.js';
import type { PatternsAt } from './subscribed.js';

/**
 * The type of each exchange a repository declares, and what a binding on one
 * makes of its key (P411).
 *
 * A transport that routes through exchanges reads a binding's key by the
 * exchange's type: a topic exchange reads it as a pattern, a direct one as a
 * name, a fanout one not at all - every publish to it reaches every binding -
 * and a headers one by the message's headers instead. The type is said where
 * the exchange is declared, which is read here in the forms the transport's
 * description lists: a module handed the exchanges in its options, written in
 * place, in a constant or answered by a factory; a call declaring one; the
 * options of a server of the framework's transport. Names and types are read
 * through constants and imports, so an exchange declared in another file is
 * read where it is declared.
 */

/** What is read of one exchange's type. */
export interface Declared {
  /** The type, where every declaration read agrees on one. */
  readonly type?: string;
  /** Why the type is not read, where it is not. */
  readonly why?: string;
}

/** Every exchange declared in a repository, by name. */
export type ExchangeTypes = ReadonlyMap<string, Declared>;

/** The words a file must hold for a declaration to be in it. */
const markersOf = (routing: ExchangeRouting): string[] => [...routing.modules.map((each) => each.class), ...routing.calls.map((each) => each.method)];

/** The object a value is, where it is written out: in place, in a constant, or answered by a factory. */
const objectOf = (node: TsNode | undefined): ObjectLiteralExpression | undefined => {
  if (node === undefined) return undefined;
  const at = follow(node);
  if (!Node.isObjectLiteralExpression(at)) return undefined;
  const factory = propertyValue(at, 'useFactory');
  if (factory === undefined) return at;
  const answer = answerOf(factory);
  return answer === undefined ? undefined : objectOf(answer);
};

/** Every exchange declared in a repository's sources, and in the options of its servers of the framework's transport. */
export const readExchangeTypes = (
  sources: Iterable<SourceFile>,
  routing: ExchangeRouting,
  servers: readonly TransportReading[] = [],
  patternsOption?: string,
): ExchangeTypes => {
  const read = new Map<string, Declared[]>();
  const declare = (name: string | undefined, declared: Declared): void => {
    if (name === undefined || name === '') return;
    read.set(name, [...(read.get(name) ?? []), declared]);
  };
  const typeAt = (node: TsNode | undefined, otherwise: string | undefined): Declared => {
    if (node === undefined) return otherwise === undefined ? { why: 'no type is written' } : { type: otherwise };
    const type = stringOf(node);
    return type === undefined ? { why: `its type is ${quoteOf(follow(node))}, which is not read` } : { type };
  };

  const markers = markersOf(routing);
  for (const source of sources) {
    const text = source.getFullText();
    if (!markers.some((marker) => text.includes(marker))) continue;
    for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      const callee = call.getExpression();
      if (!Node.isPropertyAccessExpression(callee)) continue;
      const args = call.getArguments();
      for (const module of routing.modules) {
        if (!calledOn(call, module.class, module.methods)) continue;
        // The options are the argument written out as an object; an older
        // spelling hands the module itself first.
        for (const arg of args) {
          const options = objectOf(arg);
          if (options === undefined) continue;
          const listed = propertyValue(options, module.list);
          const list = listed === undefined ? undefined : follow(listed);
          if (list === undefined || !Node.isArrayLiteralExpression(list)) continue;
          const fallback = stringOf(propertyValue(options, module.defaultType.option)) ?? module.defaultType.otherwise;
          for (const element of list.getElements()) {
            const entry = objectOf(element);
            if (entry === undefined) continue;
            declare(stringOf(propertyValue(entry, module.name)), typeAt(propertyValue(entry, module.type), fallback));
          }
        }
      }
      for (const declaration of routing.calls) {
        if (callee.getName() !== declaration.method) continue;
        if (receiverEvidence(callee.getExpression(), { receiverPackages: declaration.receiverPackages }) === undefined) continue;
        declare(stringOf(args[declaration.nameArg]), typeAt(args[declaration.typeArg], undefined));
      }
    }
  }
  const server = routing.server;
  if (server !== undefined) {
    for (const reading of servers) {
      if (reading.transport !== server.transport || reading.options === undefined) continue;
      const exchange = serverExchange(reading.options, server, patternsOption);
      if (exchange !== undefined) declare(exchange, typeAt(propertyValue(reading.options, server.type), server.defaultType));
    }
  }

  const types = new Map<string, Declared>();
  for (const [name, declarations] of read) {
    const named = [...new Set(declarations.flatMap((each) => (each.type === undefined ? [] : [each.type])))].sort();
    const unread = declarations.find((each) => each.type === undefined);
    types.set(
      name,
      named.length > 1
        ? { why: `it is declared as ${named.join(' and ')}` }
        : unread !== undefined || named[0] === undefined
          ? { why: unread?.why ?? 'no type is written' }
          : { type: named[0] },
    );
  }
  return types;
};

/**
 * The exchange a server of the framework's transport binds its handlers on:
 * the one its options name, else - where its patterns are bound at all - the
 * one named for its queue.
 */
const serverExchange = (options: ObjectLiteralExpression, server: ExchangeServer, patternsOption: string | undefined): string | undefined => {
  const named = stringOf(propertyValue(options, server.exchange));
  if (named !== undefined) return named;
  const bound = patternsOption !== undefined && optionBoolean(options, patternsOption) === true;
  return bound ? stringOf(propertyValue(options, server.exchangeFallback)) : undefined;
};

/**
 * How one binding reads its key (P411): as a pattern scoped to its exchange,
 * as a name, not at all (every publish to the exchange reaches it), or as a
 * name with the headers deciding; a pattern only as a guess, said in
 * `assumed`, where the exchange's type is not read.
 */
export type Binding =
  | {
      readonly route: 'pattern';
      readonly exchange?: string;
      readonly bound: PatternsAt;
      /** A guess because the exchange, named here, is declared nowhere in the repository: another service may say its type (R201). */
      readonly undeclared?: string;
      /** A guess because the exchange is written and not read (R201): the consumer carries `exchange: null`. */
      readonly exchangeUnread?: true;
    }
  | { readonly route: 'exact'; readonly exchange?: string }
  | { readonly route: 'every'; readonly exchange: string }
  | { readonly route: 'headers'; readonly exchange: string };

/** What a key is read as where the exchange's type is not read: a pattern only as a guess. */
const guessed = (why: string, exchange?: string): Extract<Binding, { route: 'pattern' }> => ({
  route: 'pattern',
  ...(exchange === undefined ? {} : { exchange }),
  bound: { ...(exchange === undefined ? {} : { exchange }), assumed: why },
});

/** A binding on the exchange `exchange`, by the type the repository declares it as. */
export const bindingOn = (exchange: string, types: ExchangeTypes, routing: ExchangeRouting): Binding => {
  const declared = types.get(exchange);
  if (declared === undefined) return { ...guessed(`the type of the exchange ${exchange} is not read: it is declared nowhere this reads`, exchange), undeclared: exchange };
  if (declared.type === undefined) return guessed(`the type of the exchange ${exchange} is not read: ${declared.why ?? 'no type is written'}`, exchange);
  const route: ExchangeRoute | undefined = routing.types[declared.type];
  if (route === undefined) return guessed(`the exchange ${exchange} is of the type ${declared.type}, which routes in a way this does not read`, exchange);
  if (route === 'pattern') return { route, exchange, bound: { exchange } };
  return { route, exchange };
};

/** A binding whose exchange is not read, or not written; `written` where it is written and not read (R201). */
export const bindingUnread = (why: string, written = false): Binding => (written ? { ...guessed(why), exchangeUnread: true } : guessed(why));

/**
 * How a handler of a server of the framework's transport reads its pattern
 * (P411), from whether its server turns patterns on (P409's reading of the
 * option, `at`) and the exchange type its options name: a pattern where they
 * bind the handlers' patterns on a topic (or fanout) exchange - the
 * framework's own dispatch then matches it, its many-wildcard where that
 * dispatch lets it stand - a name where patterns are off or the exchange
 * compares keys whole. Not scoped to an exchange: the client publishing to it
 * is registered with options of its own, which another repository may hold.
 */
export const serverBinding = (at: PatternsAt, options: readonly ObjectLiteralExpression[], server: ExchangeServer, routing: ExchangeRouting): Binding => {
  if (at.off === true) return { route: 'exact' };
  const written = options.find((each) => propertyValue(each, server.type) !== undefined);
  const typeNode = written === undefined ? undefined : propertyValue(written, server.type);
  const type = typeNode === undefined ? server.defaultType : stringOf(typeNode);
  const assumed = at.assumed ?? (type === undefined ? `the server's ${server.type} option is not read` : undefined);
  const bound: PatternsAt = { ...(assumed === undefined ? {} : { assumed }), manyAt: server.manyAt };
  if (type === undefined) return { route: 'pattern', bound };
  const route = routing.types[type];
  return route === 'pattern' || route === 'every' ? { route: 'pattern', bound } : { route: 'exact' };
};

/**
 * The address a key names on its exchange: the key, or - where the key is
 * empty - the exchange itself, a publish to `audit` with no key being a
 * publish to that exchange and nothing narrower. Nothing where both are empty.
 */
export const keyAddress = (key: string, exchange: string | null | undefined): string | undefined => {
  if (key.trim() !== '') return key;
  return typeof exchange === 'string' && exchange.trim() !== '' ? exchange : undefined;
};
