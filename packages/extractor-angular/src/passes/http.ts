import {
  applicationOfFile,
  builtQueryInAddress,
  builtQueryOf,
  declaredParameterType,
  enclosingMethod,
  evaluateExpression,
  forEachCall,
  isPlatformRequest,
  makeExternalApiId,
  makeLeafId,
  methodBodies,
  narrowUnionByLiteral,
  parametersOf,
  PLATFORM_FETCH,
  PLATFORM_HEADERS,
  PLATFORM_QUERY,
  writtenHeaderNames,
  writtenKey,
  responseHeadersRead,
  type AnswerHanded,
  type AnswerStart,
  requestBodyOf,
  requestVerbOf,
  resolveTypeOrigin,
  siteOf,
  toPosixPath,
  underBase,
  verbAlong,
  verbParameterOf,
  verbsAtCallers,
  writtenBodyOutward,
  writtenKeysOf,
  describedRequestsAt,
  precedenceOf,
  precedenceRows,
  quoteOf,
  quoteOfRequest,
  type BodyRead,
  type DescribedRequest,
  type CallFrame,
  type ClassMethod,
  type QueryBuilder,
  type TypeOrigin,
} from '@flowatlas/core';
import type { CallExpression, Node as TsNode } from 'ts-morph';
import { Node, SyntaxKind } from 'ts-morph';
import type { AngularExtractContext } from '../context.js';
import { ANGULAR_HTTP } from '../index-classes.js';
import { answerReader, throughOf } from '../util/answer.js';
import { noteIfUnreferenced, requestIdOf, requestsOf, wrapperOf, type RequestSite } from '../util/forward.js';
import { interceptedBase, interceptorBaseOf, interceptorHeadersOf, type InterceptorBase, type InterceptorHeaders } from '../util/interceptor-base.js';
import type { ApiUrl } from '../util/url.js';
import { definePass } from './types.js';

/**
 * What each method of the client sends, and where it writes the address.
 *
 * A `Map`, because it is asked about every method called on the client and an
 * object literal answers `toString` with the language's own function (R130).
 */
const VERBS: ReadonlyMap<string, { method: string; urlIndex: number; bodyIndex: number | null; optionsIndex: number | null }> = new Map([
  ['get', { method: 'GET', urlIndex: 0, bodyIndex: null, optionsIndex: 1 }],
  ['post', { method: 'POST', urlIndex: 0, bodyIndex: 1, optionsIndex: 2 }],
  ['put', { method: 'PUT', urlIndex: 0, bodyIndex: 1, optionsIndex: 2 }],
  ['patch', { method: 'PATCH', urlIndex: 0, bodyIndex: 1, optionsIndex: 2 }],
  ['delete', { method: 'DELETE', urlIndex: 0, bodyIndex: null, optionsIndex: 1 }],
  ['head', { method: 'HEAD', urlIndex: 0, bodyIndex: null, optionsIndex: 1 }],
  ['options', { method: 'OPTIONS', urlIndex: 0, bodyIndex: null, optionsIndex: 1 }],
  ['jsonp', { method: 'GET', urlIndex: 0, bodyIndex: null, optionsIndex: null }],
  // The verb of a generic request is its first argument, not its name.
  ['request', { method: '', urlIndex: 1, bodyIndex: null, optionsIndex: 2 }],
]);

/**
 * Whether a call is made on the framework's HTTP client.
 *
 * The subpath the client is imported from is not the package it belongs to, so
 * both spellings are accepted; the type name is what actually decides.
 */
const isHttpClient = (origin: TypeOrigin | null): boolean =>
  origin?.typeName === 'HttpClient' &&
  (origin.package === '@angular/common' || origin.package === ANGULAR_HTTP);

/** A body shape, where it was read from, and the keys it actually writes. */
interface BodyShape {
  type: string | null;
  from: BodyRead;
  keys?: readonly string[];
}

/**
 * How one request is read, whichever client it was written with.
 *
 * Two clients, and a request reads the same way through either once it is
 * known where its parts sit: the framework's, whose verb is the method's name,
 * and the platform's `fetch`, whose verb and body sit in an options object. The
 * second is described in the core, once, for this reader and the React one
 * alike (R140).
 */
interface Spelling {
  readonly urlIndex: number;
  readonly verb: (network: CallExpression) => string | null;
  /**
   * Where the verb is written when it is not a constant: the expression a
   * wrapper's own parameter may stand behind (P91), followed out to the caller
   * that hands it in.
   */
  readonly verbWritten: (network: CallExpression) => TsNode | undefined;
  /** The body, where the call is `network` and `frames` are the callers it was followed out to. */
  readonly body: (network: CallExpression, frames: readonly CallFrame[]) => BodyShape;
  /** Whether the call states what answers it: `fetch` answers with a `Response`, whatever the route sends. */
  readonly typedAnswer: boolean;
  /** What the node records about the client, beside the request itself. */
  readonly client: Readonly<Record<string, unknown>>;
  /** Where the address is, when it is not an argument at `urlIndex`: a described client's (P121). */
  readonly url?: (network: CallExpression) => TsNode | undefined;
  /** Whether the repository's interceptors rewrite what this client sends (P239): the framework's client only. */
  readonly intercepted?: true;
  /** The query the call writes among its options, where its client has one (P256). */
  readonly query?: (network: CallExpression) => QueryShape;
  /** The names of the headers the call writes among its options (P258), or `unread` where they are written and cannot be read (P262). */
  readonly headers?: (network: CallExpression) => readonly string[] | 'unread' | undefined;
  /**
   * How the answer reaches the caller, where its headers can be read off it
   * (P265): the platform's as a promise, the framework's as an observable
   * only where the call observes the whole response.
   */
  readonly answer?: (network: CallExpression) => AnswerHanded | undefined;
  /** How the answer comes back and what it is, for the fields its caller reads (P391); undefined where it is not followed. */
  readonly answerAs?: (network: CallExpression) => Pick<AnswerStart, 'comes' | 'state'> | undefined;
}

/**
 * What builds a query in code here (P258): the framework's `HttpParams`,
 * whose `set` and `append` hand back a new one, and the platform's own.
 */
const QUERY_BUILDERS: readonly QueryBuilder[] = [
  { class: 'HttpParams', object: 'fromObject', text: 'fromString', adds: ['set', 'append'], immutable: true },
  PLATFORM_QUERY,
];

/** What builds headers in code here (P258): the framework's `HttpHeaders`, and the platform's own. */
const HEADER_BUILDERS: readonly QueryBuilder[] = [
  { class: 'HttpHeaders', object: '', adds: ['set', 'append'], immutable: true },
  PLATFORM_HEADERS,
];

/** A query written among a request's options: its type, its keys where an object is written, or `unread` (P256). */
interface QueryShape {
  readonly type?: string;
  readonly keys?: readonly string[];
  readonly unread?: true;
  /** Its keys include those of a query built into the address (P258). */
  readonly inAddress?: true;
}

/**
 * Requests the browser makes.
 *
 * This is where Angular pays for itself: the address, the verb and the type of
 * the answer are all written at one call site, so a node here carries everything
 * the linker needs to join it to the route that serves it and everything P10
 * needs to compare the two sides of that boundary.
 */
export const httpPass = definePass('http', (ctx: AngularExtractContext) => {
  const apiBaseEnv = ctx.service.apiBaseEnv ?? [];
  const answers = answerReader(ctx);

  const verbOf = (call: CallExpression, name: string): string | null => {
    const shape = VERBS.get(name);
    if (shape === undefined) return null;
    if (shape.method !== '') return shape.method;
    const [written] = call.getArguments();
    const value = written === undefined ? undefined : evaluateExpression(written);
    return value?.resolved === true && typeof value.value === 'string'
      ? value.value.toUpperCase()
      : null;
  };

  /** The framework's client, called by one of its verb methods. */
  const httpClient = (name: string): Spelling | undefined => {
    const shape = VERBS.get(name);
    if (shape === undefined) return undefined;
    return {
      urlIndex: shape.urlIndex,
      verb: (network) => verbOf(network, name),
      verbWritten: (network) => (shape.method === '' ? network.getArguments()[0] : undefined),
      body: (network, frames) =>
        frames.length === 0
          ? typeOfBody(network, shape.bodyIndex)
          : bodyThrough(network, shape.bodyIndex, frames),
      typedAnswer: true,
      client: { package: ANGULAR_HTTP },
      intercepted: true,
      ...(shape.optionsIndex === null
        ? {}
        : {
            query: (network: CallExpression) => queryAt(network, shape.optionsIndex as number, shape.urlIndex),
            headers: (network: CallExpression) => headersAt(network, shape.optionsIndex as number),
            answer: (network: CallExpression) => (observesResponse(network, shape.optionsIndex as number) ? ('observable' as const) : undefined),
          }),
      answerAs: (network: CallExpression) =>
        shape.optionsIndex !== null && observesResponse(network, shape.optionsIndex)
          ? { comes: 'observable', state: { kind: 'response', bodyKeys: ['body'], bodyCalls: [] } }
          : { comes: 'observable', state: { kind: 'payload', prefix: [] } },
    };
  };

  /** Whether a call's options ask for the whole response, `observe: 'response'`, whose headers can be read (P265). */
  const observesResponse = (network: CallExpression, index: number): boolean => {
    const options = network.getArguments()[index];
    if (options === undefined || !Node.isObjectLiteralExpression(options)) return false;
    const property = options.getProperty('observe');
    const value = property !== undefined && Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
    return value !== undefined && writtenKey(value) === 'response';
  };

  /**
   * The names of the headers an options object written at `index` writes: an
   * object, or `HttpHeaders` built by calls (P258); `unread` where they are
   * written and cannot be read - held in a field, built from code (P262).
   */
  const headersAt = (network: CallExpression, index: number): readonly string[] | 'unread' | undefined => {
    const options = network.getArguments()[index];
    if (options === undefined || !Node.isObjectLiteralExpression(options)) return undefined;
    const property = options.getProperty('headers');
    if (property === undefined) return options.getProperties().some((each) => Node.isSpreadAssignment(each)) ? 'unread' : undefined;
    const written = Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
    return (written === undefined ? undefined : writtenHeaderNames(written, HEADER_BUILDERS)) ?? 'unread';
  };

  /**
   * The framework client's query, its options' `params` (P256): the keys of
   * an object written there, its type either way; `unread` where the options
   * are handed by a name. `HttpParams` built by calls - a chain of `.set`,
   * `params = params.append(...)`, `{ fromObject }` - and `URLSearchParams`
   * carry the keys each call writes (P258), and a query built so into the
   * address its keys too.
   */
  const queryAt = (network: CallExpression, index: number, urlIndex: number): QueryShape => {
    const address = network.getArguments()[urlIndex];
    const inAddress = address === undefined ? undefined : builtQueryInAddress(address, QUERY_BUILDERS);
    const withAddress = (among: QueryShape): QueryShape => {
      if (inAddress === undefined) return among;
      if ('unread' in inAddress || among.unread === true) return { ...(among.type === undefined ? {} : { type: among.type }), unread: true };
      if (among.type !== undefined && among.keys === undefined) return among;
      return { ...(among.type === undefined ? {} : { type: among.type }), keys: [...new Set([...inAddress.keys, ...(among.keys ?? [])])].sort(), inAddress: true };
    };
    const options = network.getArguments()[index];
    if (options === undefined) return withAddress({});
    if (!Node.isObjectLiteralExpression(options)) return withAddress({ unread: true });
    const property = options.getProperty('params');
    const written = property === undefined ? undefined : Node.isShorthandPropertyAssignment(property) ? property.getNameNode() : Node.isPropertyAssignment(property) ? property.getInitializer() : undefined;
    if (written === undefined) return withAddress({});
    const type = ctx.types.collectType(written.getType(), written);
    const built = builtQueryOf(written, QUERY_BUILDERS);
    if (built !== undefined) return withAddress('unread' in built ? { type, unread: true } : { type, keys: built.keys });
    const keys = writtenKeysOf([written]);
    return withAddress({ type, ...(keys === undefined ? {} : { keys }) });
  };

  /** The platform's client, read through the one description of it. */
  const platformFetch: Spelling = {
    urlIndex: PLATFORM_FETCH.urlAt,
    verb: (network) => requestVerbOf(network),
    verbWritten: (network) => {
      const options = network.getArguments()[PLATFORM_FETCH.optionsAt];
      return options !== undefined && Node.isObjectLiteralExpression(options)
        ? options.getProperty(PLATFORM_FETCH.verbKey)
        : undefined;
    },
    // Written inside the options rather than beside them, and followed out to
    // whoever wrote it the same way a framework request's body is.
    body: (network) => {
      const written = requestBodyOf(network);
      if (written === undefined) return NO_BODY;
      return { type: ctx.types.collectType(written.getType(), written), ...bodyKeysOf(written) };
    },
    typedAnswer: false,
    client: { package: null, client: PLATFORM_FETCH.name },
    headers: (network) => headersAt(network, PLATFORM_FETCH.optionsAt),
    answer: () => 'promise',
    answerAs: () => ({ comes: 'promise', state: { kind: 'response', bodyKeys: [], bodyCalls: ['json'] } }),
  };

  const typeOfResponse = (call: CallExpression): string | null => {
    const [written] = call.getTypeArguments();
    if (written !== undefined) return ctx.types.collectAnswer(written.getType(), call);
    const returned = ctx.types.unwrapAsync(call.getReturnType());
    if (returned.isAny() || returned.isUnknown() || returned.isVoid()) return null;
    return ctx.types.collectAnswer(returned, call);
  };

  /**
   * The shape a request puts on the wire, and where that was read from.
   *
   * An object written at the call site is the body. A name, or a value built
   * elsewhere, has only its declared type to go on, and a declared type says
   * what is permitted rather than what is sent — which is a weaker claim, and
   * one the finding then has to phrase as the weaker claim it is (R34).
   */
  const NO_BODY: BodyShape = { type: null, from: 'type' };

  /**
   * The keys a body writes, followed out to whoever wrote it.
   *
   * The address and the body are not decided in the same place: a service
   * method writes `this.url(id, 'zones')` and takes the body as a parameter, so
   * the address stops travelling there and the body does not (R34).
   */
  const bodyKeysOf = (argument: TsNode): { from: BodyRead; keys?: readonly string[] } => {
    const written = writtenBodyOutward(argument);
    const keys = writtenKeysOf(written);
    if (keys === undefined) return { from: 'type' };
    // One writer means the keys are what this call sends, every time. Several
    // mean they are what any of its callers may send, which is a weaker claim
    // and has to be worded as one (R34).
    return { from: written.length === 1 ? 'literal' : 'literals', keys };
  };

  const typeOfBody = (call: CallExpression, index: number | null): BodyShape => {
    if (index === null) return NO_BODY;
    const argument = call.getArguments()[index];
    if (argument === undefined) return NO_BODY;
    const declared = declaredParameterType(call, index, ctx.checker);
    const narrowed = declared === undefined ? undefined : narrowUnionByLiteral(declared, argument);
    return {
      type: ctx.types.collectType(narrowed ?? argument.getType(), argument),
      ...bodyKeysOf(argument),
    };
  };

  /**
   * The body a request carries, followed out to the caller that wrote it.
   *
   * A wrapper passes on what it was given — `post(path, body)` sends `body ?? {}`
   * — so the body only has a shape at the call site. A body the wrapper writes
   * itself, like the `{}` of a delete sent as a post, is its own.
   */
  const bodyThrough = (
    call: CallExpression,
    index: number | null,
    frames: readonly CallFrame[],
  ): BodyShape => {
    if (index === null) return NO_BODY;
    let node: TsNode | undefined = call.getArguments()[index];
    let at: CallExpression = call;
    let position = index;
    for (const frame of frames) {
      if (node === undefined) return NO_BODY;
      let value: TsNode = node;
      while (Node.isParenthesizedExpression(value) || Node.isAsExpression(value)) {
        value = value.getExpression();
      }
      if (
        Node.isBinaryExpression(value) &&
        value.getOperatorToken().getKind() === SyntaxKind.QuestionQuestionToken
      ) {
        value = value.getLeft();
      }
      if (!Node.isIdentifier(value)) break;
      const declaration = value.getSymbol()?.getDeclarations()[0];
      const parameterIndex = parametersOf(frame.method).findIndex(
        (parameter) => parameter === declaration,
      );
      if (parameterIndex < 0) break;
      node = frame.call.getArguments()[parameterIndex];
      at = frame.call;
      position = parameterIndex;
    }
    return node === undefined ? NO_BODY : typeOfBody(at, position);
  };

  /**
   * The base the repository's interceptors put in front of every request of the
   * framework's client (P239), read the first time one is recorded, and the
   * rewrites nothing could be taken from said once, where they are written.
   */
  let intercepting: InterceptorBase | undefined;
  const interceptorBase = (): InterceptorBase => {
    if (intercepting !== undefined) return intercepting;
    const repoDir = toPosixPath(ctx.repoDir).replace(/[/]+$/, '');
    const files = ctx.project.getSourceFiles().filter((file) => {
      const path = toPosixPath(file.getFilePath());
      return path.startsWith(`${repoDir}/`) && !path.includes('/node_modules/');
    });
    intercepting = interceptorBaseOf(files, ctx.config.sharedPackages);
    for (const { at, why } of intercepting.unread) {
      ctx.report({
        file: ctx.fileOf(at),
        line: siteOf(at).line,
        reason: 'api-client-base-unread',
        hint: `${why}. Requests through the framework's client are recorded with an opening not read, \`\${…}\` before the path each call writes, and join nothing. Write the base as a literal or a setting, and the rewrite unconditionally or under a test of the address.`,
        symbol: quoteOf(at, 80),
      });
    }
    return intercepting;
  };

  /** The headers the repository's interceptors put on every request of the framework's client (P262), read once. */
  let interceptorHeaders: InterceptorHeaders | undefined;
  const headersIntercepted = (): InterceptorHeaders => {
    if (interceptorHeaders !== undefined) return interceptorHeaders;
    const repoDir = toPosixPath(ctx.repoDir).replace(/[/]+$/, '');
    const files = ctx.project.getSourceFiles().filter((file) => {
      const path = toPosixPath(file.getFilePath());
      return path.startsWith(`${repoDir}/`) && !path.includes('/node_modules/');
    });
    interceptorHeaders = interceptorHeadersOf(files);
    return interceptorHeaders;
  };

  /** What a request's headers are: its own and its interceptors', and whether more may be added that are not read (P262). */
  const headersOf = (network: CallExpression, spelling: Spelling): { keys?: readonly string[]; unread?: true } => {
    const own = spelling.headers?.(network);
    const added: InterceptorHeaders = spelling.intercepted === true ? headersIntercepted() : { keys: [], unread: false };
    // A set an interceptor writes in place of the request's own is all it carries (P265).
    const ownKeys = added.replaces === true ? [] : Array.isArray(own) ? own : [];
    const keys = [...ownKeys, ...added.keys];
    const unread = (own === 'unread' && added.replaces !== true) || (added.unread && (own !== undefined || keys.length > 0));
    if (own === undefined && added.keys.length === 0) return added.unread ? { unread: true } : {};
    return { ...(keys.length === 0 && unread ? {} : { keys: [...new Set(keys)].sort() }), ...(unread ? { unread: true as const } : {}) };
  };

  const record = (
    network: CallExpression,
    spelling: Spelling,
    site: RequestSite,
    written: ApiUrl,
    frames: readonly CallFrame[],
    choice?: string,
    pathChoices?: readonly string[],
    handedIn?: string | null,
  ): void => {
    const { call, methodId, file } = site;
    // What a caller hands a wrapper may be anything, and no address.
    const asked = call === network ? quoteOfRequest(network) : quoteOf(call, 80);
    // The address the call writes, under the base an interceptor puts in front
    // of every request the framework's client makes (P239), or of the ones a
    // test of the address holds for (P280).
    const interceptor = spelling.intercepted === true ? interceptedBase(interceptorBase(), written) : undefined;
    const address = underBase(interceptor, written);
    const intercepted = address !== written;

    // A verb a wrapper is handed is read at the caller the address was read
    // at, along the same frames (P91); one handed in where the address was
    // already read is the caller's, passed here.
    const verb = handedIn !== undefined ? handedIn : verbThrough(network, spelling, frames);
    const at = siteOf(call);
    const leaf = makeLeafId('ui_api_call', ctx.repo, file, at.line, at.column);
    // One call reaching one of several segments a table spells out is one
    // request per segment, and each needs a node of its own.
    const id = requestIdOf(leaf, network, { frames, ...(choice === undefined ? {} : { choice }) });
    const responseType = spelling.typedAnswer && Node.isCallExpression(call) ? typeOfResponse(call) : null;
    const body = spelling.body(network, frames);
    const bodyType = body.type;
    const query = spelling.query?.(network) ?? {};
    const headers = headersOf(network, spelling);
    // The headers the caller reads off the answer, where the request is made where it is read (P265).
    const handed = call === network ? spelling.answer?.(network) : undefined;
    const answerHeaders = handed === undefined ? undefined : responseHeadersRead(network, handed);
    // The fields of the answer its caller reads, followed to the screen (P391).
    const answerAs = spelling.answerAs?.(network);
    const answerMeta = answerAs === undefined ? {} : answers.metaOf({ call: network, ...answerAs, through: throughOf(network, call, frames) }, id);
    const application = applicationOfFile(ctx.meta, file);

    ctx.builder.addNode({
      id,
      type: 'ui_api_call',
      label: `${verb ?? '?'} ${address.path ?? address.url ?? '?'}`,
      repo: ctx.repo,
      file,
      line: at.line,
      kind: 'http',
      meta: {
        method: verb,
        url: address.url,
        path: address.path,
        baseUrlEnv: address.baseUrlEnv,
        responseType,
        bodyType,
        // Whether the shape above is what the call writes or only what its
        // declared type permits, so a finding can say which (R34).
        ...(bodyType === null ? {} : { bodyFrom: body.from }),
        // The keys the call actually writes, where an object written in the
        // source says. A declared type says what is permitted; this says what
        // is sent, and the checker compares only these (R34).
        ...(body.keys === undefined ? {} : { bodyKeys: body.keys }),
        // The query it writes, for a route that assembles its input from it (P256).
        ...(query.type === undefined ? {} : { queryType: query.type }),
        ...(query.keys === undefined ? {} : { queryKeys: query.keys }),
        ...(query.unread === true ? { queryUnread: true } : {}),
        ...(query.inAddress === true ? { queryInAddress: true } : {}),
        // The headers it writes, for a procedure whose input takes them (P258),
        // and whether more may be added that are not read (P262).
        ...(headers.keys === undefined ? {} : { headerKeys: headers.keys }),
        ...(headers.unread === true ? { headersUnread: true } : {}),
        // The headers it reads off the answer, for a procedure whose output declares them (P265).
        ...(answerHeaders === undefined || answerHeaders.keys.length === 0 ? {} : { responseHeaderKeys: answerHeaders.keys }),
        ...(answerHeaders?.unread === true ? { responseHeadersUnread: true } : {}),
        ...answerMeta,
        ...spelling.client,
        // Which application this request is written in, where the service holds
        // more than one; the other half of what an entry records about its own
        // address (R132).
        ...(application === undefined ? {} : { application }),
        via: address.via,
        // Where the opening of the address came from, said only when it is not
        // the call's own: an interceptor in another file (P239).
        ...(intercepted ? { baseFrom: 'interceptor' } : {}),
        ...(address.host === null ? {} : { host: address.host }),
        // Only ever set, never set to false: it is a mark on the few addresses
        // a branch was guessed for, and the linker lowers the edge it draws
        // from one. Everything without it was read outright.
        ...(address.guessed ? { guessed: true } : {}),
        // The request is written in a wrapper and made here. Naming the wrapper
        // keeps the one line that reaches the network findable from every call.
        ...(frames.length === 0 ? {} : { through: wrapperOf(network) }),
        ...(choice === undefined ? {} : { choice }),
        // The same address once per value a closed segment of it can take. The
        // joiner tries these when matching the address as written lands on a
        // catch-all or on nothing at all (R31).
        ...(pathChoices === undefined ? {} : { pathChoices }),
      },
    });
    ctx.builder.addEdge({
      from: methodId,
      to: id,
      type: 'calls',
      confidence: address.path === null || verb === null ? 'heuristic' : 'static',
      file,
      line: at.line,
    });

    if (address.host !== null) {
      const apiId = makeExternalApiId(address.host);
      ctx.builder.addNode({
        id: apiId,
        type: 'external_api',
        label: address.host,
        repo: ctx.repo,
        meta: { host: address.host },
      });
      ctx.builder.addEdge({
        from: id,
        to: apiId,
        type: 'calls',
        confidence: 'static',
        file,
        line: at.line,
      });
    }

    if (address.path === null) {
      ctx.report({
        file,
        line: at.line,
        reason: 'api-path-dynamic',
        hint: 'The address is built at run time. Annotate the method with /** @flowatlas-calls METHOD /path */.',
        symbol: asked,
      });
    }
    if (verb === null) {
      ctx.report({
        file,
        line: at.line,
        reason: 'api-method-dynamic',
        hint: 'The verb is chosen at run time. Annotate the method with /** @flowatlas-calls METHOD /path */.',
        symbol: asked,
      });
    }
    if (
      address.baseUrlEnv !== null &&
      apiBaseEnv.length > 0 &&
      !apiBaseEnv.includes(address.baseUrlEnv)
    ) {
      ctx.report({
        file,
        line: at.line,
        reason: 'api-base-unknown',
        hint: `Add ${address.baseUrlEnv} to services[].apiBaseEnv, and services[].apiTarget to say which service answers it.`,
        symbol: asked,
      });
    }
  };

  /** The verb a request is sent with, followed out through the frames when it is a wrapper's parameter (P91). */
  const verbThrough = (network: CallExpression, spelling: Spelling, frames: readonly CallFrame[]): string | null => {
    const read = spelling.verb(network);
    if (read !== null || frames.length === 0) return read;
    const parameter = verbParameterOf(spelling.verbWritten(network));
    if (parameter === undefined) return null;
    return verbAlong(parameter, frames.map((frame) => frame.call)) ?? null;
  };

  /** The site a caller of a wrapper is, when it is a method of a class this reader indexes. */
  const siteOfCaller = (call: CallExpression): RequestSite | undefined => {
    const outer = enclosingMethod(call);
    const owner = outer?.getParent();
    if (outer === undefined || owner === undefined || !Node.isClassDeclaration(owner)) return undefined;
    const indexed = ctx.classes.get(owner);
    const methodId = ctx.methodIdOf(outer);
    if (indexed === undefined || indexed.role === 'module' || methodId === undefined) return undefined;
    ctx.ensureMethodNode(outer);
    return { call, methodId, file: indexed.file };
  };

  /**
   * One request per caller of a wrapper that reads its address in place and is
   * handed its verb (P91), or nothing when the verb is not a parameter. A
   * caller nobody can name keeps the request where it is written, verb unread.
   */
  const perVerbCaller = (
    network: CallExpression,
    spelling: Spelling,
    request: { site: RequestSite; address: ApiUrl },
  ): boolean => {
    if (spelling.verb(network) !== null) return false;
    const parameter = verbParameterOf(spelling.verbWritten(network));
    if (parameter === undefined) return false;
    const callers = verbsAtCallers(parameter);
    let unnamed = callers.undecided || callers.calls.length === 0;
    for (const caller of callers.calls) {
      const site = siteOfCaller(caller.site);
      if (site === undefined) {
        unnamed = true;
        continue;
      }
      record(network, spelling, site, request.address, [], undefined, undefined, caller.verb);
    }
    if (unnamed) record(network, spelling, request.site, request.address, []);
    return true;
  };

  /**
   * Records one request, at the call that decides its address.
   *
   * Written where the network is reached when it can be read there, and at each
   * caller of a wrapper when it cannot (see `requestsOf`).
   */
  const emit = (
    network: CallExpression,
    spelling: Spelling,
    method: ClassMethod,
    site: RequestSite,
    siblings: number,
  ): void => {
    const urlArg = spelling.url === undefined ? network.getArguments()[spelling.urlIndex] : spelling.url(network);
    if (urlArg === undefined) return;
    for (const request of requestsOf(ctx, urlArg, method, site, siblings)) {
      noteIfUnreferenced(ctx, request.site);
      if (request.frames.length === 0 && request.choice === undefined && perVerbCaller(network, spelling, request)) continue;
      record(
        network,
        spelling,
        request.site,
        request.address,
        request.frames,
        request.choice,
        request.pathChoices,
      );
    }
  };

  /**
   * A client the configuration describes (`adapters.http.clients`, P121),
   * read through the same spelling every request is: its verb, address and
   * body where the description says.
   */
  const describedSpelling = (described: DescribedRequest): Spelling => ({
    urlIndex: -1,
    url: () => described.url ?? undefined,
    verb: () => described.verb,
    verbWritten: () => undefined,
    body: () => {
      const written = described.body;
      if (written === undefined) return NO_BODY;
      return { type: ctx.types.collectType(written.getType(), written), ...bodyKeysOf(written) };
    },
    typedAnswer: true,
    client: { package: null, ...(described.client.describedBy === undefined ? {} : { describedBy: described.client.describedBy }) },
  });

  const { clients } = ctx.config.adapters.http;
  /** The described client a call is read as, if any, beside whether the framework's own reading has it. */
  const describedAt = (site: CallExpression, file: string, builtIn: boolean): Spelling | undefined => {
    if (clients.length === 0) return undefined;
    const matches = describedRequestsAt(site, clients);
    if (matches.length === 0) return undefined;
    const at = { file, line: siteOf(site).line, symbol: quoteOf(site.getExpression()) };
    const choice = builtIn
      ? { chosen: [], shadowed: [...new Set(matches.flatMap((match) => match.client.describedBy ?? []))], ambiguous: [] }
      : precedenceOf(matches, (match) => match.client.describedBy);
    for (const row of precedenceRows(choice, at, builtIn ? 'the built-in reading of the request' : 'a client described under adapters.http.clients')) {
      ctx.report(row);
    }
    const chosen = choice.chosen[0];
    return chosen === undefined ? undefined : describedSpelling(chosen);
  };

  for (const indexed of ctx.classes.all()) {
    if (indexed.role === 'module') continue;
    for (const { declaration: method, body } of methodBodies(indexed.declaration)) {
      const methodId = ctx.methodIdOf(method);
      if (methodId === undefined) continue;

      const found: Array<{ site: CallExpression; spelling: Spelling }> = [];
      forEachCall(body, (site: TsNode) => {
        if (!Node.isCallExpression(site)) return;
        if (isPlatformRequest(site)) {
          describedAt(site, indexed.file, true);
          found.push({ site, spelling: platformFetch });
          return;
        }
        const callee = site.getExpression();
        const spelling = Node.isPropertyAccessExpression(callee) ? httpClient(callee.getName().toLowerCase()) : undefined;
        if (spelling !== undefined && Node.isPropertyAccessExpression(callee) && isHttpClient(resolveTypeOrigin(callee.getExpression()))) {
          describedAt(site, indexed.file, true);
          found.push({ site, spelling });
          return;
        }
        const described = describedAt(site, indexed.file, false);
        if (described !== undefined) found.push({ site, spelling: described });
      });
      for (const { site, spelling } of found) {
        ctx.ensureMethodNode(method);
        emit(site, spelling, method, { call: site, methodId, file: indexed.file }, found.length);
      }
    }
  }
});
