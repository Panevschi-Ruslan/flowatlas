/**
 * The requests a service makes and the settings it reads (P439), written as
 * the TypeScript reader writes them, so that the linker joins both alike.
 *
 * A request is one where what it is called on is known to be `httpx`, its
 * continuation `httpx2`, `requests` or `aiohttp`. What nobody knows is a row where it is handed an
 * address with a scheme, and nothing otherwise; what is known for something
 * else, a dict or a session of a database, is nothing at all. A request that needs
 * its caller to be read is read once for each caller, one level up; deeper
 * than that nobody says which caller it is of.
 */
import { addressOnly, BASE_PATH_DROPPED_META, BASE_UNREAD_META, isHttpMethod, looksSecret, makeConfigKeyId, makeExternalApiId, makeLeafId, ROW_REQUEST_META, UNREAD_SPAN, wasRead, type GraphBuilder } from '@flowatlas/core';
import { addressOf, isJoinUnstated, isPrefixAssumed, joinedBy, type Address } from './address.js';
import type { Calls } from './calls.js';
import type { FunctionInfo } from './meaning.js';
import { isNoClient } from './packages.js';
import type { RequestTypes } from './request-types.js';
import { callersWithin, expressionsIn, joinedParts, partsOf, settingIn, textIn, textThing, toldAt, type Asked, type Library, type Located, type Part, type Place, type Thing, type Values } from './settings.js';
import { lastOf } from './survey.js';
import { walk, type CallExpression, type Expression, type Position, type Statement } from './syntax/index.js';

const VERBS: ReadonlySet<string> = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
/** Handed the method first. */
const NAMING: ReadonlySet<string> = new Set(['request', 'stream', 'build_request']);
/** Sends a request made before. */
const SENDING = 'send';
/** What `httpx2` has beside those, each a row: a method the graph has no name for, and two that are no request with one answer. */
const UNDRAWN: ReadonlyMap<string, string> = new Map([
  ['query', 'asks with QUERY, a method the graph does not hold'],
  ['sse', 'listens to a stream of events, which is not drawn'],
  ['websocket', 'opens a socket, which is not drawn'],
]);
const LIBRARIES: ReadonlyMap<string, Library> = new Map([
  ['httpx', 'httpx'],
  ['httpx._api', 'httpx'],
  ['httpx2', 'httpx2'],
  ['requests', 'requests'],
  ['requests.api', 'requests'],
  ['aiohttp', 'aiohttp'],
]);

const HINT =
  'Write the address from text and settings where the request is made, or give the client a base_url read from one setting. A request whose address is not read joins no route.';
const KEY_HINT = 'The key is computed, so nothing can be recorded. Use a literal key.';

/** Callers past this many are not gone through. */
const MAX_CALLERS = 200;

export interface RequestWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
}

/** One request as it is written, before its address is put together. */
interface Written {
  readonly call: CallExpression;
  /** As a row spells it. */
  readonly text: string;
  readonly library: Library | undefined;
  /** What it is asked of; the address is behind its base. */
  readonly on: Expression | undefined;
  /** The method, where the name says it. */
  readonly verb: string | undefined;
  readonly how: Located | undefined;
  readonly url: Located | undefined;
  readonly json: Located | undefined;
}

interface Reading {
  readonly verb: string | null;
  readonly address: Address;
  /** What a caller would have to say. */
  readonly asked: readonly Asked[];
}

/** A client of a library among the several things something may be. */
const A_CLIENT = /^\w+\.Client$/;

/** A place in a function a request is drawn from. */
interface Origin {
  readonly from: FunctionInfo;
  readonly at: Position;
  readonly text: string;
  readonly isHeuristic: boolean;
  /** Whether another address may be asked in its place, so that not even what the request leads to is certain. */
  readonly isAnyOf?: boolean;
}

export const written = (expression: Expression): string => {
  if (expression.kind === 'name') return expression.id;
  if (expression.kind === 'call') return `${written(expression.callee)}(…)`;
  return expression.kind === 'attribute' ? `${written(expression.object)}.${expression.name}` : '…';
};

/**
 * What `written` has a `…` for: each text and number by itself, so that a mark
 * of one is of nothing beside it, and then what is around them without them. The
 * same for two that differ only in where they stand.
 */
export const leftOutOf = (expression: Expression): string[] => {
  const piecesOf = (value: unknown): string[] => {
    const pieces: string[] = [];
    const around = JSON.stringify(value, (key, each: unknown) => {
      if (key === 'line' || key === 'column') return undefined;
      const { kind, value: text, text: number, parts } = (each ?? {}) as Partial<Record<'kind' | 'value' | 'text' | 'parts', unknown>>;
      if (kind === 'fstring' && Array.isArray(parts)) return { kind, parts: parts.map((part: unknown) => (typeof part === 'string' ? { kind: 'string', value: part } : part)) };
      if (kind === 'string') pieces.push(`'${String(text)}'`);
      else if (kind === 'number') pieces.push(String(number));
      else return each;
      return { kind };
    });
    return [...pieces, around];
  };
  if (expression.kind === 'name') return [];
  if (expression.kind === 'call') return [...leftOutOf(expression.callee), ...piecesOf([expression.args, expression.keywords])];
  return expression.kind === 'attribute' ? leftOutOf(expression.object) : piecesOf(expression);
};

const keyword = (call: CallExpression, ...names: readonly string[]): Expression | undefined => call.keywords.find(({ name }) => name !== undefined && names.includes(name))?.value;

export class Requests {
  readonly #seen = new Set<string>();
  readonly #ids = new Map<string, number>();
  /** Every name a class of settings has for a field, so that no other attribute is asked about. */
  readonly #fields: ReadonlySet<string>;

  constructor(
    private readonly values: Values,
    private readonly types: RequestTypes,
    private readonly calls: Calls,
    private readonly options: RequestWriting,
    classes: readonly Parameters<Values['classes']['isSettings']>[0][],
  ) {
    const settings = classes.filter((each) => values.classes.isSettings(each));
    const nested = classes.filter((each) => values.classes.namesOf(each).length > 0);
    this.#fields = new Set((settings.length === 0 ? [] : nested).flatMap((each) => values.classes.namesOf(each)));
  }

  write(): void {
    const { functions, bodies, asking } = this.values;
    let left: FunctionInfo | undefined;
    let count = 0;
    for (const info of functions) {
      if (!asking.isOver) this.#function(info);
      if (!asking.isOver) continue;
      left ??= info;
      count += 1;
    }
    for (const [file, body] of bodies) this.#module(file, body);
    if (left === undefined) return;
    const text = `${left.label}(…)`;
    this.#row('dynamic-http-url', left.file, left.fn, text, `The values of this service depend on each other in more ways than one reading goes through, so requests were not looked for in ${count} of its ${functions.length} functions, ${left.label} the first.`, HINT);
  }

  #function(info: FunctionInfo): void {
    const place = this.values.placeOf(info);
    const targets = targetsIn(info.fn.body);
    expressionsIn(info.fn.body, place, (each, at) => {
      if (!targets.has(each)) this.#setting(each, at, info);
      if (each.kind !== 'call') return;
      this.#undrawn(each, at);
      const request = this.#request(each, at);
      if (request !== undefined) this.#draw(request, at, info);
    });
  }

  /** What a module does as it is imported: the settings it reads are noted, with no function to draw them from. */
  #module(file: string, body: readonly Statement[]): void {
    const visit = (statements: readonly Statement[], place: Place): void => {
      const targets = targetsIn(statements);
      expressionsIn(statements, place, (each, at) => {
        if (!targets.has(each)) this.#setting(each, at, undefined);
        if (each.kind === 'call') this.#undrawn(each, at);
        const request = each.kind === 'call' ? this.#request(each, at) : undefined;
        if (request === undefined) return;
        const { address } = this.#read(request, at);
        this.#row('dynamic-http-url', file, each, request.text, `${request.text} is sent as the module is imported, by no function, so the request${address.url === null ? '' : ` to ${address.url}`} has nothing to be drawn from.`, 'Move the request into a function.');
      });
    };
    visit(body, this.values.moduleOf(file));
    walk(body, (node) => {
      if (node.kind === 'function') return false;
      if (node.kind === 'class') visit(node.body, this.values.moduleOf(file));
      return true;
    });
  }

  #row(reason: 'dynamic-http-url' | 'api-method-dynamic' | 'dynamic-config-key', file: string, { line }: Position, symbol: string, message: string, hint: string, meta?: Record<string, unknown>): void {
    this.options.builder.addUnresolved({ file, line, reason, message, hint, symbol: symbol.slice(0, 80), ...(meta === undefined ? {} : { meta }) });
  }

  // Settings.

  /** Notes a read of the environment: `os.environ["X"]`, `config("X")`, `settings.x`. */
  #setting(expression: Expression, place: Place, info: FunctionInfo | undefined): void {
    if (expression.kind === 'attribute') {
      if (!this.#fields.has(expression.name)) return;
      const read = this.values.settingOf(this.values.of(expression.object, place), expression.name);
      if (read === 'computed') this.#computed(expression, place, `the name ${written(expression)} has in the environment is worked out as the program runs, or its class says it in a way this does not read`);
      else if (read !== undefined) this.#key(read, 'settings', expression, place, info);
      return;
    }
    const asked = this.values.environmentRead(expression, place);
    if (asked === undefined) return;
    const read = settingIn(this.values.of(expression, place));
    if (read === undefined) this.#computed(expression, place, 'the name of the setting is worked out as the program runs');
    else this.#key(read, asked, expression, place, info);
  }

  #computed(expression: Expression, place: Place, why: string): void {
    this.#row('dynamic-config-key', place.file, expression, written(expression.kind === 'subscript' ? expression.object : expression), `${why.charAt(0).toUpperCase()}${why.slice(1)}, so no setting is recorded.`, KEY_HINT);
  }

  #key(part: Extract<Part, { is: 'setting' }>, source: string, at: Position, { file }: Place, info: FunctionInfo | undefined): void {
    const { builder, service } = this.options;
    for (const [i, key] of [part.key, ...(part.also ?? [])].entries()) {
      const id = makeConfigKeyId(service, key);
      if (info === undefined && builder.has(id)) continue;
      const otherwise = i > 0 || part.default === undefined || looksSecret(key) ? undefined : part.default.includes('://') ? addressOnly(part.default) : part.default;
      builder.addNode({
        id,
        type: 'config_key',
        label: key,
        repo: service,
        file,
        line: at.line,
        meta: { key, source, ...(otherwise === undefined ? {} : { defaultValue: otherwise }), ...(info === undefined ? { moduleLevel: true } : {}) },
      });
      const marker = `${info?.id ?? ''} ${id}`;
      if (info === undefined || this.#seen.has(marker)) continue;
      this.#seen.add(marker);
      builder.addEdge({ from: this.calls.ensure(info), to: id, type: 'reads_config', confidence: 'static', file, line: at.line });
    }
  }

  // Requests.

  /** A row for a call of `httpx2` that goes to another service and is no request the graph can hold. */
  #undrawn(call: CallExpression, place: Place): void {
    const { callee } = call;
    const what = UNDRAWN.get(lastOf(callee));
    if (what !== undefined && callee.kind === 'attribute') {
      const on = this.values.of(callee.object, place);
      // A method the service wrote over it is read where it is written.
      if (on.is === 'object' && this.values.attributeOf(on, callee.name).is === 'function') return;
      const client = this.values.clientOf(on);
      const isOwn = client !== undefined && client !== 'own' && client.library === 'httpx2' && !client.isTest;
      if (isOwn || (on.is === 'package' && on.path === 'httpx2')) this.#noteUndrawn(call, place, what);
    } else if (callee.kind === 'name') {
      const found = this.values.of(callee, place);
      const own = found.is === 'package' && found.path.startsWith('httpx2.') ? UNDRAWN.get(found.path.slice('httpx2.'.length)) : undefined;
      if (own !== undefined) this.#noteUndrawn(call, place, own);
    }
  }

  #noteUndrawn(call: CallExpression, { file }: Place, what: string): void {
    const text = `${written(call.callee)}(…)`;
    this.#row('dynamic-http-url', file, call, text, `${text} ${what}.`, 'Nothing to change in the code: whatever answers this is not joined, so look for it by its address.');
  }

  /** The request a call makes, where it is one. */
  #request(call: CallExpression, place: Place): Written | undefined {
    const { callee } = call;
    const name = lastOf(callee);
    if (callee.kind === 'name') {
      const found = this.values.of(callee, place);
      if (found.is !== 'package') return undefined;
      const [, from = '', own = ''] = /^(.*)\.([^.]+)$/.exec(found.path) ?? [];
      const library = LIBRARIES.get(from);
      return library === undefined || (!VERBS.has(own) && !NAMING.has(own)) ? undefined : this.#written(call, place, own, library, undefined);
    }
    if (callee.kind !== 'attribute' || (!VERBS.has(name) && !NAMING.has(name) && name !== SENDING)) return undefined;
    const on = this.values.of(callee.object, place);
    if (on.is === 'package') {
      const library = LIBRARIES.get(on.path);
      if (name === SENDING) return undefined;
      if (library !== undefined) return this.#written(call, place, name, library, undefined);
      const other = this.#written(call, place, name, undefined, callee.object);
      return !isKnownElse(on.path) && this.#isAddress(other.url) ? other : undefined;
    }
    // A method the service wrote is read where it is written.
    if (on.is === 'object' && this.values.hasMethod(on, name)) return undefined;
    const client = this.values.clientOf(on);
    if (client === 'own') return this.#written(call, place, name, undefined, callee.object);
    if (client !== undefined) {
      if (client.isTest || (name === SENDING && client.library.startsWith('httpx'))) return undefined;
      return this.#written(call, place, name, client.library, callee.object);
    }
    if ((on.is !== 'unread' && on.is !== 'made') || name === SENDING) return undefined;
    // What is known to be something else is asked for nothing over HTTP.
    const type = on.is === 'made' ? on.path : on.type;
    if (type !== undefined && isKnownElse(type)) return undefined;
    const found = this.#written(call, place, name, undefined, callee.object);
    // One of several things, one of them a client: it is not known that this is a request, and it is said.
    const mayBeClient = on.is === 'unread' && on.among?.some((each) => A_CLIENT.test(each)) === true;
    return mayBeClient || this.#isAddress(found.url) || (on.is === 'unread' && this.#isHandedClient(callee.object, on, place)) ? found : undefined;
  }

  /** Whether a caller hands a client of a library where the function calls what it was handed: `session.stream(…)` is a database's too. */
  #isHandedClient(on: Expression, { asked }: Extract<Thing, { is: 'unread' }>, place: Place): boolean {
    const { info } = place;
    if (asked === undefined || info === undefined || asked.of !== info.id) return false;
    return this.values.callersOf(info).slice(0, MAX_CALLERS).some((caller) => caller.isUnsure !== true && this.values.clientOf(this.values.of(on, atPlace(place, this.values.placeOfCall(info, caller, caller.self)))) !== undefined);
  }

  #written(call: CallExpression, place: Place, name: string, library: Library | undefined, on: Expression | undefined): Written {
    const isNamed = VERBS.has(name);
    const at = (value: Expression | undefined): Located | undefined => (value === undefined || value.kind === 'starred' ? undefined : { value, place });
    const isSent = name === SENDING;
    return {
      call,
      text: `${written(call.callee)}(…)`,
      library,
      on,
      verb: isNamed ? name.toUpperCase() : undefined,
      how: isNamed || isSent ? undefined : at(call.args[0] ?? keyword(call, 'method')),
      url: isSent ? undefined : at((isNamed ? call.args[0] : call.args[1]) ?? keyword(call, 'url', 'str_or_url')),
      json: at(keyword(call, 'json')),
    };
  }

  /** Whether what a call is handed can be nothing but an address, for a call on something that was not read: `/orders/1` is the key of a cache too. */
  #isAddress(url: Located | undefined): boolean {
    if (url === undefined) return false;
    const [first] = joinedParts(partsOf(this.values.of(url.value, url.place)));
    return first?.is === 'text' && /^https?:\/\//.test(first.text);
  }

  /** A request as it is read at one place: that of its function, or that of one call of it. */
  #read({ library, on, verb, how, url }: Written, place: Place): Reading {
    const inside = (located: Located | undefined): Thing => (located === undefined ? { is: 'unread' } : this.values.of(located.value, atPlace(located.place, place)));
    const said = how === undefined ? undefined : inside(how);
    const method = verb ?? (said === undefined ? undefined : textIn(said)?.toUpperCase());
    const asked: Asked[] = said?.is === 'unread' && said.asked !== undefined ? [said.asked] : [];
    const target = inside(url);
    const receiver = on === undefined ? undefined : this.values.of(on, place);
    const client = receiver === undefined ? undefined : this.values.clientOf(receiver);
    const own = client === undefined || client === 'own' ? undefined : client;
    const isKnown = on === undefined || own !== undefined;
    const base: Thing = (own !== undefined && receiver !== undefined && this.values.isMoved(receiver, own)) || !isKnown ? { is: 'unread' } : (own?.base ?? { is: 'none' });
    const by = own?.library ?? library ?? 'httpx';
    const read = addressOf(joinedBy(by, base, target));
    const joined = isJoinUnstated(by, base, target) || (by !== 'requests' && isPrefixAssumed(base, target)) ? { ...read, isAssumed: true } : read;
    const address = isKnown ? joined : unknownClient(joined, receiver, client === 'own', on);
    // Whose the client is matters only where the address is behind its base, or nobody knows it for a client.
    const behind = address.path !== null ? [] : [receiver, base].flatMap((each) => (each?.is === 'unread' && each.asked !== undefined ? [each.asked] : []));
    return { verb: method !== undefined && isHttpMethod(method) ? method : null, address, asked: [...asked, ...address.asked, ...behind] };
  }

  #draw(request: Written, place: Place, info: FunctionInfo): void {
    const here = this.#read(request, place);
    const isRead = here.address.path !== null && here.verb !== null && here.asked.length === 0;
    const origin: Origin = { from: info, at: request.call, text: request.text, isHeuristic: false };
    const mayAsk = here.asked.some(({ of }) => of === info.id) || (here.address.path === null && info.owner !== undefined);
    const isEndAsked = here.address.end?.of === info.id;
    if ((isRead && !isEndAsked) || (!isRead && !mayAsk)) {
      this.#emit(request, here, origin, place);
      return;
    }
    const { callers, over: left } = callersWithin(this.values.callersOf(info), MAX_CALLERS);
    const unsure = callers.filter(({ isUnsure }) => isUnsure === true).length;
    if (left > 0) {
      this.#row(
        'dynamic-http-url',
        info.file,
        request.call,
        request.text,
        `${info.label} is called in ${MAX_CALLERS + left} places, and ${request.text} in it was read for the first ${MAX_CALLERS} of them alone: the other ${left} ${left === 1 ? 'was' : 'were'} left out.`,
        'Nothing to change in the code: a request of one of the calls left out is not in the graph, so look for it by its address.',
      );
    }
    if (unsure > 0) this.#row('dynamic-http-url', info.file, request.call, request.text, `Whether ${unsure} of the calls named ${info.fn.name} run ${info.label} takes more steps to say than are given to one question, so ${request.text} in it was not read for ${unsure === 1 ? 'it' : 'them'}.`, HINT);
    const read = callers.flatMap((caller) => {
      if (caller.isUnsure === true) return [];
      const { self } = caller;
      const at = { ...this.values.placeOfCall(info, caller, self), ...(place.shadowed === undefined ? {} : { shadowed: place.shadowed }) };
      const reading = this.#read(request, at);
      return [{ caller, at, reading, isWhole: reading.address.path !== null && wasRead(reading.address.path) && reading.verb !== null }];
    });
    // `f"{URL}/{path}"` handed `orders/1/lines` is no request for one segment: where a caller writes what goes there, each is read.
    if (isRead && !read.some(({ reading }) => reading.address.path !== null && reading.address.path !== here.address.path && !/\/\d+$/.test(reading.address.path))) {
      this.#emit(request, here, origin, place);
      return;
    }
    const whole = read.filter(({ isWhole }) => isWhole);
    const [first] = whole;
    if (first === undefined) {
      const deeper = read.filter(({ reading }) => reading.asked.length > 0).length;
      const why = callers.length === 0 ? 'nothing here is seen calling it' : deeper > 0 ? 'its callers are handed that too, and only one step is followed' : 'none of its callers says it in a form that is read';
      const isAsked = here.asked.some(({ of }) => of === info.id);
      this.#emit(request, isAsked ? explained(here, `it is handed to ${info.label}, and ${why}`) : here, origin, place);
      return;
    }
    const told = read.map(({ caller, reading, isWhole }) => ({ by: caller, said: isWhole ? JSON.stringify([reading.verb, reading.address.url, reading.address.baseUrlDefault]) : undefined }));
    const { isCertain, lost, split } = toldAt(told);
    // An address its object keeps is that of each object, those nobody is seen calling it on too.
    const unmet = lost > 0 || here.asked.some(({ of }) => of === info.id) ? undefined : this.values.unmetBy(info, callers);
    // Where only the client is handed over, and every caller hands the same, the request is the function's own; or that of each of those, where somebody else may call it.
    const isSame = told.every(({ said }) => said !== undefined && said === told[0]?.said) && here.verb !== null && this.#isWrittenHere(request, place);
    if (isSame && unmet === undefined) {
      this.#emit(request, first.reading, origin, place);
      return;
    }
    for (const { caller, at, reading } of whole) {
      const from = caller.place.info;
      if (from === undefined) {
        this.#row('dynamic-http-url', caller.place.file, caller.call, written(caller.call), `${written(caller.call)} is called as the module is imported, by no function, so its request${reading.address.url === null ? '' : ` to ${reading.address.url}`} has nothing to be drawn from.`, 'Move the call into a function.');
        continue;
      }
      this.#emit(request, reading, { from, at: caller.call, text: written(caller.call), isHeuristic: !isSame, isAnyOf: !isCertain(caller) }, at);
    }
    if (split !== undefined) this.#row('dynamic-http-url', info.file, request.call, request.text, `${written(split.call.callee)}(…) may be on one of several objects, so ${request.text} in ${info.label} is read for each of them, and which of their addresses it asks for is not known.`, HINT);
    if (unmet !== undefined) this.#row('dynamic-http-url', info.file, request.call, request.text, `${request.text} in ${info.label} is read for the calls of ${info.label} that are seen, and none of them is on one of the objects of ${unmet.name}, which may ask for another address.`, HINT);
    if (lost > 0) {
      const calls = new Set(read.map(({ caller }) => caller.call)).size;
      this.#row(
        'dynamic-http-url',
        info.file,
        request.call,
        request.text,
        `${request.text} in ${info.label} is read for ${calls - lost} of the ${calls} calls of ${info.label}: ${calls === lost ? 'on some of the objects they may be on, they do' : lost === 1 ? 'the other does' : `the other ${lost} do`} not say the ${here.verb === null ? 'method or the address' : 'address'} in a form that is read.`,
        HINT,
      );
    }
  }

  /** Whether the request writes its own path, and only what it is asked of is handed over. */
  #isWrittenHere({ url }: Written, place: Place): boolean {
    if (url === undefined) return false;
    const { path } = addressOf(joinedBy('httpx', textThing('http://client'), this.values.of(url.value, atPlace(url.place, place))));
    return path !== null && wasRead(path);
  }

  #emit(request: Written, { verb, address }: Reading, { from, at, text, isHeuristic, isAnyOf }: Origin, place: Place): void {
    const { builder, service } = this.options;
    const { file } = from;
    const base = makeLeafId('http_out', service, file, at.line, at.column);
    // What is asked of a base nobody read is said all the same (R245).
    const path = address.path ?? (address.under === undefined ? null : `/${UNREAD_SPAN}${address.under}`);
    const label = `${verb ?? '?'} ${path ?? address.url ?? '?'}`;
    // One call of a wrapper may make two requests, to two services too.
    const had = this.#ids.get(base) ?? 0;
    const asks = `${base} ${label} ${address.url ?? ''} ${address.baseUrlDefault ?? ''}`;
    if (had > 0 && this.#seen.has(asks)) return;
    this.#seen.add(asks);
    this.#ids.set(base, had + 1);
    const id = had === 0 ? base : `${base}@${had + 1}`;
    const sent = this.types.sent(request.json === undefined ? undefined : { value: request.json.value, place: atPlace(request.json.place, place) }, request.call);
    builder.addNode({
      id,
      type: 'http_out',
      label,
      repo: service,
      file,
      line: at.line,
      meta: {
        method: verb,
        url: address.url,
        path,
        baseUrlEnv: address.baseUrlEnv,
        ...(address.baseUrlDefault === undefined ? {} : { baseUrlDefault: address.baseUrlDefault }),
        ...(address.baseUrlAlso === undefined ? {} : { baseUrlAlso: address.baseUrlAlso }),
        ...(address.basePathDropped === undefined ? {} : { [BASE_PATH_DROPPED_META]: address.basePathDropped }),
        ...(address.path === null && path !== null ? { [BASE_UNREAD_META]: baseOf(request) ?? '' } : {}),
        responseType: this.types.received(request.call, place),
        ...sent,
        ...(address.host === null ? {} : { host: address.host }),
      },
    });
    const isRead = address.path !== null && verb !== null;
    builder.addEdge({ from: this.calls.ensure(from), to: id, type: 'calls', confidence: isRead && !isHeuristic && !address.isAssumed ? 'static' : 'heuristic', file, line: at.line });
    if (address.host !== null) {
      const api = makeExternalApiId(address.host);
      builder.addNode({ id: api, type: 'external_api', label: address.host, repo: service, meta: { host: address.host } });
      builder.addEdge({ from: id, to: api, type: 'calls', confidence: isAnyOf === true ? 'heuristic' : 'static', file, line: at.line });
    }
    if (address.path === null) {
      this.#row('dynamic-http-url', file, at, text, `The address ${text} asks for was not read${address.under === undefined ? '' : `, but that it asks for ${verb ?? 'a method not read, at'} ${address.under}`}: ${address.why ?? 'it is built as the program runs'}.`, HINT, path === null ? undefined : { [ROW_REQUEST_META]: id });
    } else if (!wasRead(address.path) && (address.host === null || address.path.startsWith(`/${UNREAD_SPAN}`))) {
      this.#row('dynamic-http-url', file, at, text, `The path ${text} asks ${address.host ?? `the service at ${address.baseUrlEnv ?? 'its base'}`} for was not all read: ${address.path}.`, HINT);
    }
    if (verb === null && address.path !== null) {
      this.#row('api-method-dynamic', file, at, text, `The method ${text} asks with was not read${wasRead(address.path) ? `, so ${address.path} is joined to no route` : ''}.`, 'Write the method as text where the request is made, or hand it as text to the function that makes it.');
    }
  }
}

/** What the code calls the address a request is behind: what its text begins with, the base handed to `urljoin`, or the client. */
const baseOf = ({ on, url }: Written): string | undefined => {
  const name = (expression: Expression | undefined): string | undefined => {
    const text = expression === undefined ? '' : written(expression);
    return /^\w+(?:\.\w+)*$/.test(text) ? text : undefined;
  };
  const asked = url?.value;
  const [first] = asked?.kind === 'fstring' ? asked.parts : asked?.kind === 'binary' ? [asked.left] : [];
  if (first !== undefined && typeof first !== 'string') return name(first);
  if (asked?.kind === 'call') return name(asked.args[0]);
  return on === undefined || (asked !== undefined && asked.kind === 'name') ? name(asked) : name(on);
};

/** What is asked of something this does not know for a client is no request that is certain, whatever address it is handed. */
const unknownClient = (address: Address, receiver: Thing | undefined, isOwn: boolean, on: Expression | undefined): Address => {
  const name = on === undefined ? 'the client' : written(on);
  const { under: _own, basePathDropped: _dropped, ...rest } = address;
  const lost = { ...rest, path: null, baseUrlEnv: null, host: null };
  // No caller says more of these.
  if (isOwn) return { ...lost, asked: [], why: `the class of ${name} sends its requests its own way` };
  if (receiver?.is === 'made') return { ...lost, asked: [], why: `${name} is made by ${receiver.path}, whose requests this does not read` };
  if (receiver?.is === 'package') return { ...lost, asked: [], why: `the requests of ${receiver.path} are not read` };
  return { ...lost, why: `what ${name} is was not read` };
};

/** A place inside a function, as one call of the function has it. */
const atPlace = (inner: Place, outer: Place): Place =>
  inner === outer || inner.info?.id !== outer.info?.id ? inner : { ...outer, ...(inner.shadowed === undefined ? {} : { shadowed: inner.shadowed }) };

const explained = (reading: Reading, why: string): Reading => (reading.address.path === null ? { ...reading, address: { ...reading.address, why } } : reading);


/** Whether a thing of another package is known for something that sends no request it is handed the address of. */
const isKnownElse = (path: string): boolean => LIBRARIES.has(path.split('.')[0] ?? '') || isNoClient(path);

/** What is given a value, and so is not read: `os.environ["X"] = …`. */
const targetsIn = (body: readonly Statement[]): ReadonlySet<Expression> => {
  const found = new Set<Expression>();
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'assignment') for (const each of node.targets) found.add(each);
    if (node.kind === 'other' && node.what === 'DeleteStatement') for (const each of node.children) found.add(each);
    return true;
  });
  return found;
};
