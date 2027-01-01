import { ANY_TRANSPORT, bridgedBy, messageEndOf, type GraphBuilder, type MessageEnd, type TextHanded } from '@flowatlas/core';
import { literalOf } from './annotations.js';
import { pathOfThing, TRANSPORTS } from './brokers.js';
import type { Calls } from './calls.js';
import type { Modules } from './modules.js';
import type { CallNote } from './notes.js';
import { isForeign } from './packages.js';
import { leftOutOf, written } from './requests.js';
import { expressionsIn, type Place, type Thing, type Values } from './settings.js';
import { walk, type CallExpression, type Expression, type Position, type Statement } from './syntax/index.js';

/**
 * What may be a message in a service and is drawn by nobody (R254): a call to
 * a library of messages, one named as a publish or a subscription is on
 * something nobody could follow, or such a method that is kept or handed on and
 * called where nobody can say on what. What is drawn is taken out again, by
 * `MessageCalls`.
 */

type Methods = Readonly<Record<string, readonly [end: MessageEnd, transport: string]>>;

const of = (transport: string, publishes: readonly string[], subscribes: readonly string[]): Methods =>
  Object.fromEntries([...publishes.map((name) => [name, ['publish', transport]] as const), ...subscribes.map((name) => [name, ['subscribe', transport]] as const)]);

const KAFKA = of(TRANSPORTS.kafka.adapter, ['send', 'send_and_wait', 'send_batch', 'produce'], ['subscribe']);
const RABBIT = of(TRANSPORTS.rabbit.adapter, ['publish', 'basic_publish'], ['consume', 'basic_consume', 'basic_get']);
const REDIS = of(TRANSPORTS.redis.adapter, ['publish', 'spublish'], ['subscribe', 'psubscribe', 'ssubscribe']);
const MQTT = of('mqtt', ['publish'], ['subscribe']);
const AWS: Methods = {
  ...of('aws-sqs', ['send_message', 'send_message_batch'], ['receive_message']),
  ...of('aws-sns', ['publish', 'publish_batch'], []),
  ...of('aws-eventbridge', ['put_events'], []),
  ...of('aws-kinesis', ['put_record', 'put_records'], ['get_records']),
};
const SOCKETS = of('socketio', ['emit', 'send'], ['on', 'event', 'on_event']);

/** The libraries whose transport is known, by the module they are imported as, with the methods that move a message. */
const LIBRARIES: Readonly<Record<string, Methods>> = {
  aiokafka: KAFKA,
  kafka: KAFKA,
  confluent_kafka: KAFKA,
  aio_pika: RABBIT,
  pika: RABBIT,
  redis: REDIS,
  aioredis: REDIS,
  nats: of('nats', ['publish', 'request'], ['subscribe', 'pull_subscribe']),
  paho: MQTT,
  aiomqtt: MQTT,
  gmqtt: MQTT,
  celery: of('celery', ['send_task', 'apply_async', 'delay'], []),
  boto3: AWS,
  aioboto3: AWS,
  aiobotocore: AWS,
  socketio: SOCKETS,
  flask_socketio: SOCKETS,
};

/** Packages that only type the clients of AWS: `mypy_boto3_sqs`. */
const AWS_TYPES = /^(?:mypy_boto3|types_boto3|types_aiobotocore)/;

/** Packages that are imported under another name than they are installed by, but for its dashes. */
const IMPORTED_AS: Readonly<Record<string, string>> = { 'kafka-python': 'kafka', 'kafka-python-ng': 'kafka', 'nats-py': 'nats', 'paho-mqtt': 'paho', 'python-socketio': 'socketio' };

/** A library of several transports, each a module of its own. */
const FASTSTREAM: readonly (readonly [RegExp, string])[] = [
  [/^faststream\.(?:kafka|confluent)(?:\.|$)/, TRANSPORTS.kafka.adapter],
  [/^faststream\.rabbit(?:\.|$)/, TRANSPORTS.rabbit.adapter],
  [/^faststream\.redis(?:\.|$)/, TRANSPORTS.redis.adapter],
  [/^faststream\.nats(?:\.|$)/, 'nats'],
];

/** Libraries of messages nobody reads and whose transport is not known: any call to one says that a service uses it. */
const WHOLE = /^(?:google\.cloud\.pubsub\w*|azure\.(?:servicebus|eventhub|eventgrid)|arq|dramatiq|huey|kombu|pulsar|rq|saq|stomp|taskiq|zmq)(?:\.|$)/;

/** Libraries of values that change, whose `subscribe` leaves no process. */
const VALUES: ReadonlySet<string> = new Set(['reactivex', 'rx']);

/** A subscription to such a value: it is handed what to do with it, or nothing. */
const isToValue = (call: Expression | undefined): boolean => {
  if (call?.kind !== 'call') return false;
  const [first] = call.args;
  return first === undefined ? call.keywords.length === 0 : first.kind === 'other' && first.what === 'LambdaExpression';
};

/** What a client of HTTP is told of a request it is handed: `client.send(request, stream=True)`. */
const OF_REQUEST: ReadonlySet<string> = new Set(['stream', 'auth', 'follow_redirects', 'allow_redirects', 'timeout', 'verify', 'cert', 'proxies']);

/** The last name of what is handed over: `request` of `self.request`, `build_request` of `client.build_request(…)`. */
const lastNameOf = (value: Expression): string => {
  if (value.kind === 'call') return lastNameOf(value.callee);
  return value.kind === 'name' ? value.id : value.kind === 'attribute' ? value.name : '';
};

/**
 * A call named as a publish that is known to be none, by what it is on and what
 * it is handed together: a record of a log a handler hands to another, and a
 * request a client of HTTP sends whole. `isInLog` where the call is in a class
 * built on a handler of logs.
 */
const isNoMessage = (receiver: string, method: string, call: Expression | undefined, isInLog: () => boolean): boolean => {
  if (call?.kind !== 'call' || call.args.length !== 1) return false;
  const [handed] = call.args as readonly [Expression];
  if (method === 'emit') return call.keywords.length === 0 && /handler$/i.test(receiver) && (/^(?:log_?)?record$/i.test(lastNameOf(handed)) || isInLog());
  if (method !== 'send' || !/client$/i.test(receiver) || !call.keywords.every(({ name }) => name !== undefined && OF_REQUEST.has(name))) return false;
  return call.keywords.length > 0 || /request$/i.test(lastNameOf(handed));
};

interface Said {
  readonly end: MessageEnd;
  readonly package?: string;
  readonly transport?: string;
}

/** Modules of several packages, one of which carries messages: the first of the name does not say which. */
const SHARED: ReadonlySet<string> = new Set(['azure', 'google', 'faststream']);

/** The transports a module may carry a message on, by the first of its name, `ANY_TRANSPORT` where nobody knows which; none where it is not known to carry any. */
export const transportsOfModule = (top: string): readonly string[] => {
  if (SHARED.has(top) || WHOLE.test(top)) return [ANY_TRANSPORT];
  const library = AWS_TYPES.test(top) ? AWS : Object.hasOwn(LIBRARIES, top) ? LIBRARIES[top] : undefined;
  return library === undefined ? [] : [...new Set(Object.values(library).map(([, transport]) => transport))];
};

/** What a method is by its name and what it is on: `path` where that is of a package. */
const saidOf = (receiver: string, method: string, path: string | undefined): Said | undefined => {
  if (path === undefined) {
    const end = messageEndOf(receiver, method);
    return end === undefined ? undefined : { end };
  }
  const [first = ''] = path.split('.');
  const top = AWS_TYPES.test(first) ? 'boto3' : first;
  if (WHOLE.test(path)) return { end: 'either', package: top };
  const library = Object.hasOwn(LIBRARIES, top) ? LIBRARIES[top] : undefined;
  if (library !== undefined) {
    const said = Object.hasOwn(library, method) ? library[method] : undefined;
    return said === undefined ? undefined : { end: said[0], package: top, transport: said[1] };
  }
  const end = isForeign(top) || VALUES.has(top) ? undefined : messageEndOf('', method, true);
  return end === undefined ? undefined : { end, package: top };
};

/** Notes one call, where it may be a message; `path` is that of the package it goes to, where it is known to go to one. */
export const noteMessageCall = ({ builder, modules }: { readonly builder: GraphBuilder; readonly modules: Modules }, file: string, note: CallNote, path?: string): void => {
  // A method that is handed over is one that is kept, below.
  if (note.written === undefined) return;
  const receiver = note.text.slice(0, Math.max(0, note.text.lastIndexOf('.')));
  const said = saidOf(receiver, note.name, path);
  const { owner } = note.from;
  const isInLog = (): boolean => owner !== undefined && modules.isBuiltOn(owner, (base) => /^logging(?:\.|$)/.test(base));
  if (said === undefined || (said.end === 'subscribe' && isToValue(note.written)) || (path === undefined && isNoMessage(receiver, note.name, note.written, isInLog))) return;
  builder.messageCalls.note({ ...said, file, line: note.line, column: note.written.column, callee: note.text, leftOut: leftOutOf(note.written.kind === 'call' ? note.written.callee : note.written) });
};

/** Says which transports the service has a library of, by what it imports and what it installs. */
export const noteTransports = (builder: GraphBuilder, imported: readonly string[], installed: readonly string[]): void => {
  const tops = [...imported.map((path) => path.split('.')[0] ?? ''), ...installed.map((name) => (Object.hasOwn(IMPORTED_AS, name) ? (IMPORTED_AS[name] ?? '') : name.replaceAll(/[-.]/g, '_')))];
  for (const top of new Set(tops)) {
    const library = Object.hasOwn(LIBRARIES, top) ? LIBRARIES[top] : undefined;
    for (const [, transport] of Object.values(library ?? {})) builder.messageCalls.transport(transport);
  }
  for (const [module, transport] of FASTSTREAM) if (imported.some((path) => module.test(path))) builder.messageCalls.transport(transport);
};

/** The commands of Redis that move a message, sent by their name. */
const COMMAND = 'execute_command';
const COMMAND_ENDS: Readonly<Record<string, MessageEnd>> = { PUBLISH: 'publish', SPUBLISH: 'publish', SUBSCRIBE: 'subscribe', PSUBSCRIBE: 'subscribe', SSUBSCRIBE: 'subscribe' };

const textOf = (expression: Expression | undefined): string | undefined => {
  const value = expression === undefined ? undefined : literalOf(expression);
  return typeof value === 'string' ? value : undefined;
};

/** A method that is named: `out.publish`, `out["publish"]`, `getattr(out, "publish")`. */
interface Named {
  readonly on: Expression;
  readonly method: string;
  readonly at: Position;
  readonly text: string;
  /** What `text` has a `…` for. */
  readonly leftOut: readonly string[];
}

const namedBy = (expression: Expression): Named | undefined => {
  if (expression.kind === 'attribute') return { on: expression.object, method: expression.name, at: expression, text: written(expression), leftOut: leftOutOf(expression) };
  if (expression.kind === 'subscript') {
    const method = textOf(expression.indexes[0]);
    return method === undefined ? undefined : { on: expression.object, method, at: expression, text: `${written(expression.object)}["${method}"]`, leftOut: leftOutOf(expression.object) };
  }
  if (expression.kind !== 'call' || expression.callee.kind !== 'name' || expression.callee.id !== 'getattr') return undefined;
  const [on, name, otherwise] = expression.args;
  const method = textOf(name);
  // A setting is asked for with what it is where nobody set it; a method with nothing, or `None`.
  const isSetting = otherwise !== undefined && (literalOf(otherwise) ?? undefined) !== undefined;
  return on === undefined || method === undefined || isSetting ? undefined : { on, method, at: expression, text: `getattr(${written(on)}, "${method}")`, leftOut: leftOutOf(on) };
};

/** The expressions a value may be, where it is a choice or a list of some. */
const valuesIn = (value: Expression): readonly Expression[] => {
  if (value.kind === 'binary' && /^(?:or|and)$/.test(value.operator)) return [value.left, value.right].flatMap(valuesIn);
  if (value.kind === 'list' || value.kind === 'tuple' || value.kind === 'set') return value.items.flatMap(valuesIn);
  if (value.kind === 'dict') return value.entries.flatMap((each) => valuesIn(each.value));
  if (value.kind === 'other' && value.what === 'ConditionalExpression') return value.children.flatMap((each, i) => (i === 1 ? [] : valuesIn(each)));
  return [value];
};

/** The texts written in what a call is handed, each under the name nearest to it. */
const textsIn = (value: Expression, under?: string): TextHanded[] => {
  const text = textOf(value);
  if (text !== undefined) return [{ under, text }];
  if (value.kind === 'list' || value.kind === 'tuple' || value.kind === 'set') return value.items.flatMap((each) => textsIn(each, under));
  if (value.kind === 'dict') return value.entries.flatMap((each) => textsIn(each.value, each.key === undefined ? undefined : textOf(each.key)));
  return [];
};

/** What the transports are called where a package is told of them. */
const CALLED: ReadonlyMap<string, string> = new Map([
  ['kafka', TRANSPORTS.kafka.adapter],
  ...['amqp', 'amqps', 'rabbit', 'rabbitmq'].map((name) => [name, TRANSPORTS.rabbit.adapter] as const),
  ...['redis', 'rediss'].map((name) => [name, TRANSPORTS.redis.adapter] as const),
  ['nats', 'nats'],
  ...['mqtt', 'mqtts'].map((name) => [name, 'mqtt'] as const),
  ['sqs', 'aws-sqs'],
  ['sns', 'aws-sns'],
]);

/** What holds settings: what it has under the name of a method is a switch. */
const SETTINGS = /(?:settings|config|conf|options|opts|args|params)$/i;

/** The methods a service keeps, hands on, or asks for by a name in text, and the commands it sends by name (R254). */
export class MethodsNamed {
  constructor(
    private readonly values: Values,
    private readonly modules: Modules,
    private readonly builder: GraphBuilder,
    private readonly calls: Pick<Calls, 'isOnlyDeclared'>,
  ) {}

  write(): void {
    for (const info of this.values.functions) this.#body(info.fn.body, this.values.placeOf(info));
    for (const [file, body] of this.values.bodies) this.#body(body, this.values.moduleOf(file));
  }

  #body(body: readonly Statement[], place: Place): void {
    const kept = new Set<Expression>();
    const keep = (value: Expression | undefined): void => {
      if (value !== undefined) for (const each of valuesIn(value)) kept.add(each);
    };
    walk(body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'assignment' || node.kind === 'return') keep(node.value);
      return true;
    });
    // What holds an expression is visited before it.
    expressionsIn(body, place, (each, at) => {
      if (each.kind === 'named') keep(each.value);
      if (each.kind === 'call') {
        for (const value of [...each.args, ...each.keywords.map(({ value }) => value)]) keep(value);
        this.#called(each, at);
        this.#bridge(each, at);
      }
      const named = each.kind === 'call' || kept.has(each) ? namedBy(each) : undefined;
      if (named !== undefined) this.#named(named, at);
    });
  }

  /** `out["publish"](…)`, a command by its name, and a call of a method of this service. */
  #called(call: CallExpression, place: Place): void {
    const { callee } = call;
    if (callee.kind === 'subscript') {
      const named = namedBy(callee);
      if (named !== undefined) this.#named(named, place);
    }
    if (callee.kind !== 'attribute') return;
    if (callee.name === COMMAND) this.#command(call, callee.object, place);
    else if (messageEndOf(written(callee.object), callee.name) !== undefined && this.#isOwn(this.values.of(callee.object, place), callee.name)) this.builder.messageCalls.read(place.file, call.line, call.column);
  }

  /** `Bridge(source="kafka", target="redis", topic="stock")` of a package: what it does with them is not read. */
  #bridge(call: CallExpression, place: Place): void {
    const handed = [...call.args.flatMap((each) => textsIn(each)), ...call.keywords.flatMap(({ name, value }) => textsIn(value, name))];
    const bridged = bridgedBy(handed, CALLED);
    if (bridged === undefined) return;
    const pathOf = (expression: Expression): string | undefined => {
      const thing = this.values.of(expression, place);
      return thing.is === 'package' ? thing.path : this.#pathOf(thing);
    };
    const path = pathOf(call.callee) ?? (call.callee.kind === 'attribute' ? pathOf(call.callee.object) : undefined);
    const top = path?.split('.')[0];
    if (top === undefined || isForeign(top)) return;
    this.builder.messageCalls.bridge({ package: top, file: place.file, line: call.line, column: call.column, callee: written(call.callee), leftOut: leftOutOf(call.callee), ...bridged });
  }

  #command(call: CallExpression, on: Expression, place: Place): void {
    const path = this.#pathOf(this.values.of(on, place));
    const [top] = path?.split('.') ?? [];
    if (top !== undefined && LIBRARIES[top] !== REDIS) return;
    const name = textOf(call.args[0])?.toUpperCase();
    const end = name === undefined ? 'publish' : Object.hasOwn(COMMAND_ENDS, name) ? COMMAND_ENDS[name] : undefined;
    if (end === undefined) return;
    this.#note({ end, transport: TRANSPORTS.redis.adapter, ...(top === undefined ? {} : { package: top }) }, { at: call, text: written(call.callee), leftOut: leftOutOf(call.callee) }, place);
  }

  #named(named: Named, place: Place): void {
    const { on, method } = named;
    const receiver = written(on);
    if (SETTINGS.test(receiver) || !this.#mayBeMessage(receiver, method)) return;
    const thing = this.values.of(on, place);
    if (this.#isOwn(thing, method) || (thing.is !== 'object' && thing.is !== 'made' && thing.is !== 'unread')) return;
    const said = saidOf(receiver, method, this.#pathOf(thing));
    if (said !== undefined) this.#note(said, named, place);
  }

  #mayBeMessage(receiver: string, method: string): boolean {
    return messageEndOf(receiver, method) !== undefined || Object.values(LIBRARIES).some((each) => Object.hasOwn(each, method));
  }

  #isOwn(thing: Thing, method: string): boolean {
    if (thing.is !== 'object' || !this.values.hasMethod(thing, method)) return false;
    return !this.values.attributesOf(thing, method).some((each) => each.is === 'function' && this.calls.isOnlyDeclared(each.info));
  }

  /** The path of what a thing is of another package, or is built on. */
  #pathOf(thing: Thing): string | undefined {
    if (thing.is !== 'object') return pathOfThing(thing);
    let found: string | undefined;
    this.modules.isBuiltOn(thing.info, (path) => {
      found ??= path;
      return true;
    });
    return found;
  }

  #note(said: Said, { at: { line, column }, text, leftOut }: Pick<Named, 'at' | 'text' | 'leftOut'>, { file }: Place): void {
    this.builder.messageCalls.note({ ...said, file, line, column, callee: text, leftOut });
  }
}
