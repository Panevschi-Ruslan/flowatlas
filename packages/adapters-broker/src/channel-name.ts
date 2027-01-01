import {
  declarationOf,
  environmentReadOf,
  evaluateExpression,
  foldedChoices,
  isRunTimeValue,
  listedAt,
  MOST_CHOICES,
  nameReadNowhere,
  packageNameOf,
  settingsKeyOf,
  stableKey,
  UNREAD_PART,
  type FlowatlasConfig,
  type SettingsKey,
} from '@flowatlas/core';
import type { Node as TsNode } from 'ts-morph';
import { Node, VariableDeclarationKind } from 'ts-morph';
import { lookupChoiceOf, type LookupChoice } from './chosen-name.js';
import { quoteOf } from './row-site.js';

/**
 * Reading the name a call is addressed to.
 *
 * Everything here comes from the core rather than from either extractor, which
 * is what lets a browser and a service resolve the same name the same way and
 * therefore meet on the same node.
 */

/** How a channel name was arrived at. */
export type ChannelVia = 'literal' | 'const' | 'enum' | 'shared-package' | 'pattern' | 'template' | 'symbol' | 'lookup';

/**
 * A symbol a `const` holds, spelled as the language prints it (P408):
 * `Symbol(order.paid)`, or `Symbol.for(order.paid)` for one from the
 * registry. A bus that takes a symbol as a name compares it by identity, and
 * every end that names the same `const` names the same symbol, so the
 * declaration is the name both ends read. A symbol made where it is handed
 * over is a new one every time, which nothing can listen to: not read.
 */
const symbolNameOf = (expr: TsNode): string | undefined => {
  if (!Node.isIdentifier(expr) && !Node.isPropertyAccessExpression(expr)) return undefined;
  const declaration = declarationOf(expr);
  if (declaration === undefined || !Node.isVariableDeclaration(declaration)) return undefined;
  if (declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
  const made = declaration.getInitializer();
  if (made === undefined || !Node.isCallExpression(made)) return undefined;
  const callee = made.getExpression().getText();
  if (callee !== 'Symbol' && callee !== 'Symbol.for') return undefined;
  // A symbol with no description has nothing to be told apart by from another.
  const [described] = made.getArguments();
  if (described === undefined) return undefined;
  const description = evaluateExpression(described);
  return description.resolved && typeof description.value === 'string' && description.value !== ''
    ? `${callee}(${description.value})`
    : undefined;
};

export interface ResolvedChannel {
  /** The representative name: the sole one, or the pattern the set shares. */
  readonly name: string;
  /**
   * Every channel this address reaches. One entry for an ordinary name; several
   * when a hole holds a closed set of values and each one is a real channel
   * (R42). Always non-empty, so a reader can iterate it without a fallback.
   */
  readonly names: readonly string[];
  readonly via: ChannelVia;
  /**
   * Where the name is chosen from a table of names when the code runs
   * (P416): `names` is every name it may be, and a publish reaches one of
   * them each time, which its edges say.
   */
  readonly chosen?: Omit<LookupChoice, 'names'>;
  /** The names written beside these that were not read, where a list has some of either (R254). */
  readonly beside?: readonly UnresolvedChannel[];
}

export interface UnresolvedChannel {
  readonly unresolved:
    | 'channel-from-config'
    | 'channel-from-environment'
    | 'channel-dynamic'
    | 'channel-const-unresolved';
  readonly text: string;
  /**
   * The environment variable the name is the value of, for
   * `channel-from-environment`: the one thing the code says about it, and the
   * key a reader of the deployment looks the value up by.
   */
  readonly variable?: string;
  /**
   * For `channel-from-environment`, the one name the code falls back to where
   * the variable is not set: `process.env.QUEUE_URL ?? '<url>'` waits on the
   * deployment, and sends to `<url>` from a function deployed without it.
   */
  readonly otherwise?: string;
  /**
   * For `channel-from-environment`, why a default the settings' schema may
   * write for the variable is not read, with where it is written (R215): what
   * a producer's awaiting part says in place of `otherwise` (R218).
   */
  readonly defaultUnread?: string;
  /**
   * For `channel-dynamic`, where the name is read out of a collection by a key
   * the code works out when it runs (P268): `cache.get(queueNameOf(event))`.
   */
  readonly lookup?: { readonly collection: string; readonly key: string };
  /**
   * Where the walk out to whoever decides the name stopped, said as the row's
   * advice: a publish followed out of a layer of the repository's own names
   * the instance or the argument it could not read past (P267).
   */
  readonly why?: string;
  /** The settings object and the key the name was read under, where the value there is not read (R212). */
  readonly settings?: SettingsKey;
}

export type ChannelResolution = ResolvedChannel | UnresolvedChannel;

/**
 * A fallback as a name, when it is one: a single name, written in full. An
 * empty one (`?? ''`) names nothing, and a pattern or several names are not
 * one place the code sends to.
 */
const fallbackName = (resolution: ChannelResolution): string | undefined =>
  isResolved(resolution) && resolution.names.length === 1 && resolution.via !== 'template' && resolution.name !== ''
    ? resolution.name
    : undefined;

const CONFIG_METHODS = new Set(['get', 'getOrThrow', 'require']);

/** A read of a settings value, which is a name only known once the app runs. */
const isConfigRead = (node: TsNode): boolean => {
  if (!Node.isCallExpression(node)) return false;
  const callee = node.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) return false;
  if (!CONFIG_METHODS.has(callee.getName())) return false;
  const receiver = callee.getExpression().getText().split('.').pop() ?? '';
  return /config(service)?$/i.test(receiver) || /env$/i.test(receiver);
};

/** Which shared package a declaration came from, when it came from one. */
const sharedPackageOf = (
  declaration: TsNode | undefined,
  sharedPackages: readonly string[],
): string | undefined => {
  if (declaration === undefined) return undefined;
  const path = declaration.getSourceFile().getFilePath();
  // The manifest is the reliable answer, because a workspace reaches its own
  // packages through a link. The path is the fallback for anything installed
  // the ordinary way, where no manifest is reachable.
  const owner = packageNameOf(path);
  return (
    sharedPackages.find((pkg) => pkg === owner) ??
    sharedPackages.find((pkg) => path.includes(`/node_modules/${pkg}/`))
  );
};

/**
 * The most channels one address may name before the set stops being useful.
 *
 * The same judgement core makes about how many values a hole may stand for, so
 * it is the same number and not a second copy of it (R42).
 */
const MOST_NAMES = MOST_CHOICES;

/**
 * What each hole of a template can hold, in order.
 *
 * The one string the hole evaluates to, then the closed set the code states —
 * a union in the type of whatever fills it, or a value folded from one through
 * plain string work. A hole neither can settle stays a hole and reads as
 * `${…}` (UNREAD_PART, R183).
 *
 * There is deliberately no third source. An annotation was built for this and
 * removed before it shipped: every hole it could have named can be named in
 * the type instead, which the compiler checks, which renames with its members,
 * and which cannot drift from the code because it is the code. A mechanism for
 * accepting an unverifiable claim, where a checked way of saying the same
 * thing exists, is the one thing this tool should not offer (R42).
 */
const holeValuesOf = (template: TsNode): (string[] | undefined)[] => {
  if (!Node.isTemplateExpression(template)) return [];
  return template.getTemplateSpans().map((span) => {
    const expression = span.getExpression();
    const value = evaluateExpression(expression);
    if (value.resolved && typeof value.value === 'string') return [value.value];
    return foldedChoices(expression, MOST_NAMES) ?? undefined;
  });
};

/** The template read as one name, every hole not read a `${…}`. */
const patternOf = (template: TsNode): string => {
  if (!Node.isTemplateExpression(template)) return UNREAD_PART;
  const head = template.getHead().getLiteralText();
  return (
    head +
    template
      .getTemplateSpans()
      .map((span) => {
        const value = evaluateExpression(span.getExpression());
        const piece = value.resolved && typeof value.value === 'string' ? value.value : UNREAD_PART;
        return piece + span.getLiteral().getLiteralText();
      })
      .join('')
  );
};

/**
 * Whether a record read at a call site is an address or a payload.
 *
 * A transport's message pattern is a flat record of scalars, written the same
 * way at both ends and carrying nothing. Anything nested inside it is data being
 * carried, and the address is then a property of it rather than the whole of it.
 *
 * The distinction is the whole of one instance of R83. A job handed over as
 * `{ name, data }` was stringified into its own channel, so the graph held
 * `channel:{"data":{},"name":"IntegrityChecksumFiles"}` beside the
 * `channel:IntegrityChecksumFiles` the consumers produced: two nodes for one
 * channel, and the one the publish pointed at was a node nothing else in any
 * repository could ever write. Which property of such a record holds the address
 * is a convention of whoever wrote the queue, and guessing at it is how a tool
 * silently joins two services that never talk. So the record is refused, the
 * call site is reported, and the producer stays in the graph with no channel —
 * which is exactly what it is.
 *
 * An empty record is refused for the same reason from the other end: `{}` names
 * nothing, and nothing joins on it.
 */
const isAddress = (value: object): boolean => {
  if (Array.isArray(value)) return false;
  const values = Object.values(value);
  return values.length > 0 && values.every((each) => each === null || typeof each !== 'object');
};

/** Why a template none of whose parts is read is no channel (R183). */
export const NO_PART_READ = 'No part of the name is read: every part of it is worked out when the code runs, so it names no channel, and two publishes built the same way are not drawn as one.';

/**
 * Works out which channel a call is addressed to.
 *
 * In order: a literal, then a constant or enum member the checker can follow
 * (including into a package the project shares between services), then a
 * settings lookup, then anything else. Only the first two produce a channel
 * node; the rest produce a producer with no channel and a row saying which
 * annotation would fix it. A guessed channel name would silently join two
 * services that never talk to each other.
 */
export const resolveChannelName = (
  expr: TsNode,
  config: Pick<FlowatlasConfig, 'sharedPackages'>,
): ChannelResolution => {
  if (Node.isStringLiteral(expr) || Node.isNoSubstitutionTemplateLiteral(expr)) {
    const literal = expr.getLiteralValue();
    return { name: literal, names: [literal], via: 'literal' };
  }

  const text = quoteOf(expr);

  if (isConfigRead(expr)) return { unresolved: 'channel-from-config', text };

  // Set by whoever deploys the code, and not in it. Told apart from a name built
  // at run time because the remedy differs: the deployment states the value.
  const read = environmentReadOf(expr);
  if (read !== undefined) {
    const otherwise = read.otherwise === undefined ? undefined : fallbackName(resolveChannelName(read.otherwise, config));
    return {
      unresolved: 'channel-from-environment',
      text,
      variable: read.variable,
      ...(otherwise === undefined ? {} : { otherwise }),
      // A default the settings' schema writes deeper than is read (R215).
      ...(read.defaultUnread === undefined
        ? {}
        : {
            defaultUnread: read.defaultUnread,
            why: `${text} is a key of settings whose ${read.defaultUnread}, so what the code uses where ${read.variable} is not set is not said.`,
          }),
    };
  }

  // A channel addressed per entity is written as a template. The family it
  // belongs to is fixed even though the instance is not, and the family is what
  // a producer in one service and a handler in another have in common.
  if (Node.isTemplateExpression(expr)) {
    const head = expr.getHead().getLiteralText();
    // Each hole contributes either the one string it reads as, the closed set
    // of strings it can hold, or `${…}`. A hole with a set multiplies the names
    // this address reaches; `holes` is what the annotation may narrow.
    const holes = holeValuesOf(expr);
    let names: string[] | undefined = [head];
    for (const [index, span] of expr.getTemplateSpans().entries()) {
      const tail = span.getLiteral().getLiteralText();
      const pieces = holes[index] ?? [UNREAD_PART];
      if (names === undefined || names.length * pieces.length > MOST_NAMES) {
        // More combinations than are worth listing. Keeping the first prefix
        // and dropping the rest would assert one family and hide the others —
        // `${a}.${b}` over two values of `a` became `one.${…}` alone, and the
        // edge said so. The whole address goes back to being a pattern.
        names = undefined;
        continue;
      }
      names = names.flatMap((prefix) => pieces.map((piece) => prefix + piece + tail));
    }
    // Two holes can produce the same address twice; one address said twice is
    // still one address.
    if (names !== undefined) names = [...new Set(names)];
    const pattern = names !== undefined && names.length === 1 ? (names[0] as string) : patternOf(expr);
    // Nothing but holes, and the separators between them, names nothing: two
    // publishes built as `${stream}.${name}` on two unrelated buses were one
    // channel `*.*` (R183).
    if (nameReadNowhere(pattern)) return { unresolved: 'channel-dynamic', text, why: NO_PART_READ };
    const reached = names ?? [pattern];
    return {
      name: pattern,
      names: reached,
      via: reached.some((each) => each.includes(UNREAD_PART)) ? 'template' : 'literal',
    };
  }

  const symbol = symbolNameOf(expr);
  if (symbol !== undefined) return { name: symbol, names: [symbol], via: 'symbol' };

  const value = evaluateExpression(expr);
  if (value.resolved) {
    if (typeof value.value === 'string') {
      const declaration = declarationOf(expr);
      const shared = sharedPackageOf(declaration, config.sharedPackages);
      const name = value.value;
      if (shared !== undefined) return { name, names: [name], via: 'shared-package' };
      if (declaration !== undefined && Node.isEnumMember(declaration)) {
        return { name, names: [name], via: 'enum' };
      }
      return { name, names: [name], via: 'const' };
    }
    // A list of names is several channels, not one pattern: a catalogue kept in
    // a shared package hands the whole family over at once (R40).
    if (Array.isArray(value.value) && value.value.every((each) => typeof each === 'string')) {
      const names = [...new Set(value.value as string[])];
      if (names.length > 0 && names.length <= MOST_NAMES) {
        const declaration = declarationOf(expr);
        const shared = sharedPackageOf(declaration, config.sharedPackages);
        return {
          name: names[0] as string,
          names,
          via: shared !== undefined ? 'shared-package' : 'const',
        };
      }
      // A catalogue wider than the cap is still a list of channels, and it is
      // emphatically not an object pattern: falling through to the branch
      // below wrote the whole array out as one channel's name.
      return { unresolved: 'channel-dynamic', text };
    }
    // An object pattern addresses a channel too; its stable text is the name.
    // The framework's own transport layer matches `client.send({ cmd: 'sum' })`
    // against `@MessagePattern({ cmd: 'sum' })`, so both ends write the same
    // record and meet on one node — which is the only thing a channel is for.
    if (typeof value.value === 'object' && value.value !== null && isAddress(value.value)) {
      const key = stableKey(value.value);
      return { name: key, names: [key], via: 'pattern' };
    }
  }

  // A template held in a `const` the checker cannot settle - `const channel =
  // `board:${id}:events`; publish(channel, …)` - is the channel written there
  // (P362).
  const held = heldTemplateOf(expr);
  if (held !== undefined) return resolveChannelName(held, config);

  // A name chosen from a table of names - written there, held in a `const`,
  // or returned by a helper one call away: `keys[kind] || 'orders.unknown'`.
  // Every name it may be is stated, so the publish reaches one of a known set
  // (P416); a table not read whole is left to the readings below.
  const choice = lookupChoiceOf(expr);
  if (choice !== undefined) {
    const { names, ...chosen } = choice;
    return { name: names[0] as string, names, via: 'lookup', chosen };
  }

  // A name looked up in a collection by a key worked out when the code runs:
  // the collection is filled at run time - from a listing of the account, a
  // cache - and which name it hands back is nowhere in the source (P268).
  const lookup = lookupOf(expr);
  if (lookup !== undefined) return { unresolved: 'channel-dynamic', text, lookup };

  // A name of a constant the checker could not follow is worth telling apart
  // from a value decided at run time. A parameter or a `let` is a name too, and
  // reporting one as an unreadable constant sent the reader off to move a
  // constant that does not exist (R140); which names hold a run-time value is
  // the core's answer, not this reader's.
  const unread: UnresolvedChannel =
    (Node.isIdentifier(expr) || Node.isPropertyAccessExpression(expr)) && !isRunTimeValue(value)
      ? { unresolved: 'channel-const-unresolved', text }
      : { unresolved: 'channel-dynamic', text };
  // A key of a settings object built from the environment whose value is not
  // a variable: the row names the object and the key, which is where to look (R212).
  const settings = settingsKeyOf(expr);
  if (settings === undefined) return unread;
  // Settings some of whose keys are worked out when the code runs (R218): the
  // key may be one of them, which is not the same as being no variable.
  const why =
    settings.computed === undefined
      ? `${text} is the key ${settings.key} of ${settings.object}, a settings object built from the environment, and the value written under that key is read neither as a variable nor as a name.`
      : `${text} is the key ${settings.key} of ${settings.object}, settings parsed from the environment whose keys are computed (${settings.computed}), so whether it is a variable, and which, is not read.`;
  return { ...unread, settings, why };
};

/**
 * The template a name is a `const` of, through names bound to names: the
 * address a channel written once into a local and handed on is (P362). Only a
 * `const`, whose value is the one written.
 */
const heldTemplateOf = (expr: TsNode): TsNode | undefined => {
  let current: TsNode = expr;
  for (let step = 0; step < MOST_BINDINGS; step += 1) {
    while (Node.isParenthesizedExpression(current) || Node.isAsExpression(current) || Node.isNonNullExpression(current)) current = current.getExpression();
    if (Node.isTemplateExpression(current)) return step === 0 ? undefined : current;
    if (!Node.isIdentifier(current)) return undefined;
    const declaration = current.getSymbol()?.getDeclarations()[0];
    if (declaration === undefined || !Node.isVariableDeclaration(declaration) || declaration.getVariableStatement()?.getDeclarationKind() !== VariableDeclarationKind.Const) return undefined;
    const value = declaration.getInitializer();
    if (value === undefined) return undefined;
    current = value;
  }
  return undefined;
};

/** How many `const` bindings are followed to the lookup a name is the answer of. */
const MOST_BINDINGS = 4;

/**
 * The collection and the key a name is read out of, where it is the answer
 * of `collection.get(key)` - written there, or bound to a `const` - and the
 * key is not a value the source settles (P268).
 */
const lookupOf = (expr: TsNode): { collection: string; key: string } | undefined => {
  let current: TsNode | undefined = expr;
  for (let step = 0; current !== undefined && step < MOST_BINDINGS; step += 1) {
    if (Node.isCallExpression(current)) {
      const callee = current.getExpression();
      const [key, ...rest] = current.getArguments();
      if (!Node.isPropertyAccessExpression(callee) || callee.getName() !== 'get' || key === undefined || rest.length > 0) return undefined;
      return evaluateExpression(key).resolved ? undefined : { collection: quoteOf(callee.getExpression()), key: quoteOf(key) };
    }
    if (Node.isParenthesizedExpression(current) || Node.isAsExpression(current) || Node.isNonNullExpression(current)) {
      current = current.getExpression();
      continue;
    }
    const declaration: TsNode | undefined = Node.isIdentifier(current) ? current.getSymbol()?.getDeclarations()[0] : undefined;
    current =
      declaration !== undefined &&
      Node.isVariableDeclaration(declaration) &&
      declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
        ? declaration.getInitializer()
        : undefined;
  }
  return undefined;
};

export const isResolved = (resolution: ChannelResolution): resolution is ResolvedChannel =>
  'name' in resolution;

/** The names of a list as one answer: every one that was read with those that were not beside them, or the first refusal where none was. */
export const foldedNames = (all: readonly ChannelResolution[]): ChannelResolution | undefined => {
  const resolved = all.filter(isResolved);
  const [first] = resolved;
  if (first === undefined) return all[0];
  const beside = [...resolved.flatMap((each) => each.beside ?? []), ...all.flatMap((each) => (isResolved(each) ? [] : [each]))];
  return { ...first, names: [...new Set(resolved.flatMap(({ names }) => names))], ...(beside.length === 0 ? {} : { beside }) };
};

const isEmptyName = (name: string): boolean => name.trim() === '';
const EMPTY_NAME: UnresolvedChannel = { unresolved: 'channel-dynamic', text: "''", why: 'The name is an empty text, which is the name of no channel.' };

/**
 * An empty name is one that was not read: no channel has it. The names beside
 * it stay. Not asked where a message goes to an exchange, whose own name an
 * empty key stands for (`keyAddress`).
 */
export const withoutEmptyNames = (resolution: ChannelResolution): ChannelResolution => {
  if (!isResolved(resolution) || !resolution.names.some(isEmptyName)) return resolution;
  const names = resolution.names.filter((name) => !isEmptyName(name));
  const [first] = names;
  return first === undefined ? (resolution.beside?.[0] ?? EMPTY_NAME) : { ...resolution, name: first, names, beside: [...(resolution.beside ?? []), EMPTY_NAME] };
};

/** A list of names read one by one, for one that cannot be read as a whole; undefined where none of them was read, and for what is no list. */
export const listedNames =(list: TsNode, config: Pick<FlowatlasConfig, 'sharedPackages'>): ResolvedChannel | undefined => {
  const all = foldedNames((listedAt(list) ?? []).map((each) => resolveChannelName(each, config)));
  return all !== undefined && isResolved(all) && all.names.length <= MOST_NAMES ? all : undefined;
};

/**
 * A name read for a transport, kept only where that transport can be addressed so.
 *
 * A record is a name on exactly one kind of transport: one that matches a
 * message against a pattern written the same way at both ends, `send({ cmd:
 * 'sum' })` against `@MessagePattern({ cmd: 'sum' })`. A queue is named by a
 * word, and a record read where a queue is named is the options of whatever
 * named it - `@Processor({ queueName: 'cron', scope })` read whole became a
 * channel called `{"queueName":"cron"}`, a node no producer can ever reach,
 * beside the `cron` channel the same queue's string form landed on (R181).
 * So a record read for a queue is refused, with the row any unreadable name
 * gets, and nothing serialised is ever drawn as a queue.
 */
export const nameForKind = (resolution: ChannelResolution, channelKind: string): ChannelResolution =>
  isResolved(resolution) && resolution.via === 'pattern' && channelKind === 'queue'
    ? { unresolved: 'channel-dynamic', text: resolution.name }
    : resolution;

/**
 * An endpoint written with or without its slashes, read as one name.
 *
 * `'orders'`, `'/orders'` and `'/orders/'` are the same namespace, and a gateway
 * and a browser are free to spell it differently. They have to meet on one node,
 * so the spelling is settled here rather than at either end.
 */
export const trimEndpoint = (value: string): string => value.replace(/^\/+|\/+$/g, '');

/** What the transport, rather than the call, has to say about a name. */
export interface ChannelShaping {
  /** Endpoint the class declared, prepended to every name the calls write. */
  readonly prefix?: string | undefined;
  readonly separator?: string;
  /** Names the transport keeps for itself, which are never channels. */
  readonly reserved?: readonly string[];
}

/**
 * The channels an address really reaches, once the transport has its say.
 *
 * Two things stand between the name a call writes and the node it lands on. A
 * class may declare an endpoint the name is relative to, in which case the same
 * name under two endpoints is two channels. And the transport keeps some names
 * for its own signalling, which are not channels at all and would otherwise
 * appear as nodes nobody publishes to.
 *
 * Applied in one place because both ends of a socket ask it, and a browser and
 * a gateway that disagreed about either rule would stop meeting on one node —
 * which is the only thing the channel side of the graph is for.
 */
export const shapeChannelNames = (
  names: readonly string[],
  shaping: ChannelShaping = {},
): string[] => {
  const reserved = new Set(shaping.reserved ?? []);
  const kept = names.filter((name) => !reserved.has(name));
  if (shaping.prefix === undefined || shaping.prefix === '') return kept;
  return kept.map((name) => `${shaping.prefix}${shaping.separator ?? '/'}${name}`);
};
