/**
 * What a message is made of and read as (P440), by the models of the service.
 *
 * Only the plain forms: a model written out by `model_dump_json()` or
 * `json.dumps(….model_dump())`, itself or by the serializer of the producer,
 * and one model made of the message by `Model.model_validate_json(…)`. What
 * is written any other way has no type, and is compared with nothing.
 */
import { pathOfThing } from './brokers.js';
import { definitionsIn } from './definitions.js';
import type { FunctionInfo, Reads } from './meaning.js';
import { Origins } from './origins.js';
import type { RequestTypes } from './request-types.js';
import type { Located, Place, Thing, Values } from './settings.js';
import type { Shapes } from './shapes.js';
import { childrenOf, isStatement, walk, type CallExpression, type Expression, type Statement } from './syntax/index.js';
import type { Annotations, Kind } from './annotations.js';

const DUMPS: ReadonlySet<string> = new Set(['json.dumps', 'orjson.dumps', 'ujson.dumps']);
/** Say how the text is laid out, and nothing of what is in it. */
const LAYOUT: ReadonlySet<string> = new Set(['indent', 'separators', 'sort_keys', 'ensure_ascii', 'default', 'option']);
const MAX_STEPS = 6;

/** What a parameter of a serializer stands for. */
interface Handed {
  readonly name: string;
  readonly by: Located;
}

/** What runs whenever the body does: no branch of an `if`, and no handler of an exception. */
const always = (body: readonly Statement[], found: Statement[] = []): readonly Statement[] => {
  for (const each of body) {
    found.push(each);
    if (each.kind === 'for' || each.kind === 'while' || each.kind === 'with' || each.kind === 'try') always(each.body, found);
  }
  return found;
};

/** The calls written in a statement itself, and in none of the statements inside it. */
const callsOf = (statement: Statement): readonly CallExpression[] => {
  const found: CallExpression[] = [];
  const go = (each: Expression): void => {
    if (each.kind === 'call') found.push(each);
    for (const child of childrenOf(each)) if (!isStatement(child)) go(child);
  };
  for (const child of childrenOf(statement)) if (!isStatement(child)) go(child);
  return found;
};

/**
 * The message whose payload an expression is, in the way its library keeps it:
 * `message.value`, `message.value()`, `message.body`, `message["data"]`, and for
 * pika the body itself. Its key and its headers are no payload.
 */
const messageIn = (value: Expression, client: string): string | undefined => {
  if (value.kind === 'call' && value.callee.kind === 'attribute' && value.callee.name === 'decode') return messageIn(value.callee.object, client);
  const on = client === 'pika' ? value : payloadOf(value, client);
  return on?.kind === 'name' ? on.id : undefined;
};

const payloadOf = (value: Expression, client: string): Expression | undefined => {
  const isNamed = (each: Expression, name: string): each is Extract<Expression, { kind: 'attribute' }> => each.kind === 'attribute' && each.name === name;
  switch (client) {
    case 'aiokafka':
    case 'kafka-python':
      return isNamed(value, 'value') ? value.object : undefined;
    case 'confluent-kafka':
      return value.kind === 'call' && value.args.length === 0 && isNamed(value.callee, 'value') ? value.callee.object : undefined;
    case 'aio-pika':
      return isNamed(value, 'body') ? value.object : undefined;
    case 'redis': {
      const isGet = value.kind === 'call' && isNamed(value.callee, 'get');
      const [key, more] = isGet ? value.args : value.kind === 'subscript' ? value.indexes : [];
      if (key?.kind !== 'string' || key.value !== 'data' || more !== undefined) return undefined;
      return isGet && value.callee.kind === 'attribute' ? value.callee.object : value.kind === 'subscript' ? value.object : undefined;
    }
    default:
      return undefined;
  }
};

export class MessageTypes {
  readonly #origins: Origins;
  /** What each function makes of a message, by the function: it is asked for each consumer it reads. */
  readonly #made = new Map<string, CallExpression | 'none'>();

  constructor(
    private readonly values: Values,
    private readonly requests: RequestTypes,
    private readonly annotations: Annotations,
    private readonly shapes: Shapes,
  ) {
    this.#origins = new Origins(values);
  }

  /** The model a message is written from, as it is sent; nothing where it is no model, or is not said. */
  sent(message: Located | undefined, producer: Thing | undefined, by: CallExpression): string | undefined {
    if (message === undefined) return undefined;
    // FastStream is handed the model itself, and writes it out.
    if (producer !== undefined && /^faststream\./.test(pathOfThing(producer) ?? '')) {
      const { value } = this.#origins.of(message);
      return value.kind === 'dict' ? undefined : (this.requests.sent(message, by).bodyType ?? undefined);
    }
    const serializer = producer?.is === 'made' ? producer.call.keywords.find(({ name }) => name === 'value_serializer')?.value : undefined;
    const dump = serializer === undefined || producer?.is !== 'made' ? this.#text(message, undefined, MAX_STEPS) : this.#serialized({ value: serializer, place: producer.place }, message);
    return dump === undefined ? undefined : (this.requests.sent(dump, by).bodyType ?? undefined);
  }

  /** What is sent through `value_serializer=lambda value: …`, or through a function that is only that. */
  #serialized({ value, place }: Located, message: Located): Located | undefined {
    if (value.kind === 'other' && value.what === 'LambdaExpression') {
      const [parameter, body, more] = value.children;
      if (parameter?.kind !== 'name' || body === undefined || more !== undefined) return undefined;
      return this.#text({ value: body, place }, { name: parameter.id, by: message }, MAX_STEPS);
    }
    const found = this.values.of(value, place);
    if (found.is !== 'function' || !this.values.isClear(found.info)) return undefined;
    const [given, more] = this.values.returnsOf(found.info);
    const parameter = found.info.fn.parameters.at(found.self === undefined ? 0 : 1);
    if (given === undefined || more !== undefined || parameter === undefined) return undefined;
    return this.#text({ value: given, place: this.values.placeOf(found.info) }, { name: parameter.name, by: message }, MAX_STEPS);
  }

  #from(located: Located, handed: Handed | undefined): Located {
    if (handed !== undefined && located.value.kind === 'name' && located.value.id === handed.name) return this.#origins.of(handed.by);
    return handed === undefined ? this.#origins.of(located) : located;
  }

  /** The dump of a model a text of JSON is written from, as `model.model_dump(…)`. */
  #text(located: Located, handed: Handed | undefined, left: number): Located | undefined {
    const { value, place } = this.#from(located, handed);
    // What the serializer was handed is read where it was handed over.
    const inner = handed !== undefined && located.value.kind === 'name' && located.value.id === handed.name ? undefined : handed;
    if (left === 0 || value.kind !== 'call' || value.callee.kind !== 'attribute') return undefined;
    const { callee, args, keywords } = value;
    if (callee.name === 'encode') return this.#text({ value: callee.object, place }, inner, left - 1);
    const by = this.values.of(callee, place);
    if (by.is === 'package' && DUMPS.has(by.path)) {
      const [first] = args;
      return first === undefined || keywords.some(({ name }) => name === undefined || !LAYOUT.has(name)) ? undefined : this.#dumped({ value: first, place }, inner);
    }
    if ((callee.name !== 'model_dump_json' && callee.name !== 'json') || args.length > 0) return undefined;
    const model = this.#from({ value: callee.object, place }, inner);
    const dump: CallExpression = { ...value, callee: { ...callee, object: model.value, name: callee.name === 'json' ? 'dict' : 'model_dump' }, keywords: keywords.filter(({ name }) => name === undefined || !LAYOUT.has(name)) };
    return { value: dump, place: model.place };
  }

  /** `model.model_dump()` where that is what `json.dumps` is handed. */
  #dumped(located: Located, handed: Handed | undefined): Located | undefined {
    const { value, place } = this.#from(located, handed);
    const isHanded = located.value.kind === 'name' && located.value.id === handed?.name;
    if (value.kind !== 'call' || value.callee.kind !== 'attribute' || (value.callee.name !== 'model_dump' && value.callee.name !== 'dict')) return undefined;
    const model = this.#from({ value: value.callee.object, place }, isHanded ? undefined : handed);
    return { value: { ...value, callee: { ...value.callee, object: model.value } }, place: model.place };
  }

  /**
   * The model a function makes of a message, where it makes one, whichever
   * message comes: not in a branch, and of none but the messages it is handed
   * under these names, by this client.
   */
  received(info: FunctionInfo, messages: ReadonlySet<string>, client: string): string | undefined {
    let only = this.#made.get(info.id);
    if (only === undefined) {
      only = onlyMade(info);
      this.#made.set(info.id, only);
    }
    if (only === 'none' || only.callee.kind !== 'attribute') return undefined;
    const [from] = only.args;
    const root = from === undefined ? undefined : messageIn(from, client);
    if (root === undefined || !messages.has(root)) return undefined;
    // `message = other` in between: another message, or none.
    const isParameter = info.fn.parameters.some(({ name }) => name === root);
    if (definitionsIn(info.fn.body, root).length > (isParameter ? 0 : 1)) return undefined;
    const found = this.values.of(only.callee.object, this.values.placeOf(info));
    return found.is === 'class' ? this.#receivedAs({ is: 'class', info: found.info, args: [] }) : undefined;
  }

  /** The model an annotation says a handler is handed: `async def paid(order: Order)`. */
  annotated(annotation: Expression, reads: Reads): string | undefined {
    return this.#receivedAs(this.annotations.read(annotation, reads));
  }

  /** The model a function says it gives back, as that is sent. */
  given(annotation: Expression, reads: Reads): string | undefined {
    const { models } = this.shapes;
    const kind = this.annotations.read(annotation, reads);
    return kind.is === 'class' && models.of(kind).isModel === true ? this.shapes.refOf(models.sideOf(kind, 'sent'), 'sent') : undefined;
  }

  #receivedAs(kind: Kind): string | undefined {
    const { models } = this.shapes;
    return kind.is === 'class' && models.of(kind).isModel === true ? this.shapes.refOf(models.sideOf(kind, 'received'), 'received') : undefined;
  }
}

/** The one `Model.model_validate_json(…)` of a function, where it is in no branch. */
const onlyMade = ({ fn }: FunctionInfo): CallExpression | 'none' => {
  const made: CallExpression[] = [];
  walk(fn.body, (node) => {
    if (node.kind === 'call' && node.callee.kind === 'attribute' && node.callee.name === 'model_validate_json') made.push(node);
  });
  const [only, more] = made;
  return only === undefined || more !== undefined || !always(fn.body).some((each) => callsOf(each).includes(only)) ? 'none' : only;
};

/** A place of a function with the names a comprehension around an expression binds. */
export const atPlace = (inner: Place, outer: Place): Place =>
  inner === outer || inner.info?.id !== outer.info?.id ? inner : inner.shadowed === undefined ? outer : { ...outer, shadowed: inner.shadowed };
