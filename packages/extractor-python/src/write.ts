/**
 * Draws what the walk of every module noted (P435, P436): each route at each
 * place its application or router is served, and a row for each that is not.
 */
import { makeEntryId, makeHttpEntryKey, type GraphBuilder, type ListenPort } from '@flowatlas/core';
import { Addresses, Covering, inOrder, NAMED, uncalledAround, UNCALLED_HINT, type Assumed, type InFront, type Lost, type Place, type Placing } from './addresses.js';
import type { Asking, Work } from './asking.js';
import { Calls } from './calls.js';
import { Channels } from './channels.js';
import type { Environment } from './environment.js';
import { Events } from './events.js';
import type { Flow } from './flow.js';
import { Front, type FrontOfRoute } from './front.js';
import { UNREAD, type Making, type Meaning } from './meaning.js';
import type { Modules } from './modules.js';
import { MessageTypes } from './message-types.js';
import { Refusals } from './refusals.js';
import type { HandedNote, ImportedNote, JoinNote, MiddlewareNote, RouteNote, RowNote } from './notes.js';
import { Packages } from './packages.js';
import { addressOf, isNarrowed } from './paths.js';
import { isKnown, type ModuleRoutes } from './routes.js';
import { Annotations } from './annotations.js';
import { Models, usedInCode } from './models.js';
import type { PydanticVersions } from './pydantic-version.js';
import { RouteReading } from './route-types.js';
import { Shapes } from './shapes.js';
import { listensOf } from './listen.js';
import { RequestTypes } from './request-types.js';
import { Queries } from './queries.js';
import { Requests } from './requests.js';
import { Tables } from './tables.js';
import { Tasks } from './tasks.js';
import { Values } from './settings.js';
import { MethodsNamed } from './unread-messages.js';

/** The name this reading has among the entry adapters. */
export const FASTAPI_ROUTES = 'fastapi-routes';

/** Decorators and calls that register a socket. */
const SOCKETS: ReadonlySet<string> = new Set(['websocket', 'websocket_route', 'add_api_websocket_route', 'add_websocket_route']);
/** Decorators whose routes are not drawn. */
const UNDRAWN: ReadonlySet<string> = new Set(['trace', 'route', 'websocket', 'websocket_route']);
const VERB = /^(get|post|put|patch|delete|head|options|trace|route|websocket|websocket_route|api_route)$/;

const NOT_FOLLOWED_HINT =
  'A route is drawn where this can tell which FastAPI() or APIRouter() it is on, by an import, a name given one, or a call it can follow. A request to one of these is not joined.';
const INCLUDE_HINT =
  'Include a router by the name it is imported under, app.include_router(orders.router, prefix="/orders"), or in a loop over a list written out: the routes of a router that is not known are not drawn, and a request to one is not joined.';

export interface RouteWriting {
  readonly service: string;
  readonly builder: GraphBuilder;
  readonly modules: Modules;
  readonly flow: Flow;
  readonly environment: Environment;
  readonly versions: PydanticVersions;
}

/** What the repository's own node says, once everything else is drawn. */
export interface Written {
  /** Calls of other packages, by the package. */
  readonly external: Readonly<Record<string, number>>;
  /** Where the code says the service listens. */
  readonly listen: readonly ListenPort[];
  /** What it took to say what values are. */
  readonly work: Work;
}

/** One route at one address, before it is known whether another was there first. */
interface Served {
  readonly file: string;
  readonly note: RouteNote;
  readonly verb: string;
  readonly address: string;
  readonly path: string;
  readonly place: Place;
  readonly order: readonly number[];
  readonly assumed: readonly Assumed[];
}

/** One address and what answers it, with everything that may be in front of it there. */
interface Drawn {
  readonly served: Served;
  readonly id: string;
  readonly handler: string;
  readonly fronts: FrontOfRoute[];
  /** Whether nothing registered later can be what answers. */
  settled: boolean;
}

/** Whether the name of a decorator is that of one that registers routes. */
const isVerb = (meaning: Meaning, symbol: string): boolean => VERB.test((meaning.kind === 'import' ? meaning.path : symbol).split('.').at(-1) ?? '');

const symbolOf = ({ registration: { text, pathText } }: RouteNote): string => `${text}(${pathText})`;

const listed = (all: readonly string[]): string => {
  const more = all.length - NAMED;
  return `${all.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

class Writing {
  readonly #covering = new Covering();
  readonly #routes: { readonly file: string; readonly note: RouteNote }[] = [];
  readonly #others: Placing[] = [];
  readonly #addresses: Addresses;
  readonly #front: Front;
  readonly #calls: Calls;
  readonly #shapes: Shapes;
  readonly #types: RouteReading;
  readonly #requests: Requests;
  readonly #queries: Queries;
  readonly #events: Events;
  readonly #tasks: Tasks;
  readonly #methods: MethodsNamed;
  readonly listen: readonly ListenPort[];
  readonly #asking: Asking;
  readonly #served: Served[] = [];
  /** The routes each call on the way loses. */
  readonly #lost = new Map<JoinNote, Map<string, { readonly lost: Extract<Lost, { kind: 'join' }>; readonly routes: Set<string> }>>();
  /** The routes of routers nothing includes. */
  readonly #left = new Map<Making, Set<string>>();
  readonly #assumed = new Map<string, { readonly assumed: Assumed; readonly ways: Set<string> }>();
  /** Routers handed to a call that is not followed, and that call. */
  readonly #handed = new Map<Making, { readonly by: string; readonly file: string; readonly line: number }>();

  constructor(
    read: readonly ModuleRoutes[],
    private readonly options: RouteWriting,
  ) {
    const live = read
      .flatMap(({ file, notes }) => notes.map((note) => ({ file, note })))
      .filter(({ note }) => this.#covering.isLive(note))
      .sort((a, b) => a.note.order - b.note.order);
    for (const each of live) {
      if (each.note.kind === 'route') this.#routes.push({ file: each.file, note: each.note });
      else this.#others.push(each);
    }
    this.#addresses = new Addresses(live, read, options.modules, options.flow);
    const packages = new Packages(options.modules);
    this.#calls = new Calls(read.flatMap(({ file, calls }) => calls.map((note) => ({ file, note }))), read.flatMap(({ functions }) => functions), options, packages);
    const middleware = live.flatMap(({ file, note }) => (note.kind === 'middleware' ? [{ file, note: note as MiddlewareNote }] : []));
    const refusals = new Refusals(read.flatMap(({ calls }) => calls), read.flatMap(({ touches }) => touches), read.flatMap(({ functions }) => functions), this.#calls, options.modules, packages);
    this.#front = new Front(middleware, this.#calls, refusals, options);
    for (const { file, note } of live) if (note.kind === 'handed') this.#hand(file, note);
    const classes = read.flatMap((each) => each.classes);
    const version = options.versions.read(usedInCode(options.modules.survey.paths, classes));
    this.#shapes = new Shapes(new Models(new Annotations(options.modules), version, classes), options.service, classes);
    this.#types = new RouteReading(this.#shapes, this.#calls, options.modules, read.flatMap(({ functions }) => functions));
    const values = new Values(read, options.modules);
    const { annotations } = this.#shapes.models;
    const requestTypes = new RequestTypes(values, annotations, this.#shapes);
    this.#requests = new Requests(values, requestTypes, this.#calls, options, classes);
    this.#queries = new Queries(values, new Tables(values, options.modules, classes), this.#calls, options);
    this.#events = new Events(values, options.modules, new Channels(this.#calls, options), new MessageTypes(values, requestTypes, annotations, this.#shapes));
    this.#tasks = new Tasks(values, options.modules, this.#calls, options);
    this.#methods = new MethodsNamed(values, options.modules, options.builder, this.#calls);
    this.listen = listensOf(values);
    this.#asking = values.asking;
  }

  #hand(file: string, { meanings, by, at }: HandedNote): void {
    for (const making of meanings.flatMap((each) => this.#addresses.known(each))) if (!this.#handed.has(making)) this.#handed.set(making, { by, file, line: at.line });
  }

  write(): Written {
    for (const { file, note } of this.#routes) this.#route(file, note);
    for (const { file, note } of this.#others) {
      if (note.kind === 'imported') this.#imported(file, note);
      else if (note.kind === 'row') this.#rowOf(file, note);
      else if (note.kind === 'join') this.#join(file, note);
    }
    this.#draw();
    this.#rowsOfLost();
    this.#rowsOfLeft();
    this.#rowsOfAssumed();
    this.#rowsOfChoices();
    this.#rowsOfMiddleware();
    this.#requests.write();
    // After the requests, which are asked about first and have the steps they need.
    this.#queries.write();
    this.#events.write();
    this.#tasks.write();
    this.#methods.write();
    this.#shapes.write(this.options.builder);
    this.#rowsOfModels();
    const { taken, most, limit, ranOut } = this.#asking;
    return { external: this.#calls.write(), listen: this.listen, work: { taken, most, limit, ranOut } };
  }

  #row(reason: string, file: string, line: number, symbol: string, message: string, hint: string, more: { readonly level?: 'info'; readonly sites?: number; readonly meta?: Record<string, unknown> } = {}): void {
    this.options.builder.addUnresolved({ file, line, reason, message, hint, symbol, adapter: FASTAPI_ROUTES, ...more });
  }

  #notFollowed(file: string, line: number, symbol: string, why: string, hint = NOT_FOLLOWED_HINT): void {
    this.#row('route-path-dynamic', file, line, symbol, `${symbol}: ${why}, so no way in was drawn for it.`, hint);
  }

  #route(file: string, note: RouteNote): void {
    const { modules } = this.options;
    const { registration, at } = note;
    const { on, method, text, methods } = registration;
    const symbol = symbolOf(note);
    const name = text.slice(0, -method.length - 1);
    const read = modules.textOf(registration.path);
    const made = this.#addresses.known(on);
    if (made.length === 0) {
      // `@mock.patch("shop.orders")`: the framework refuses to start with a path like that.
      if (read !== undefined && read.text !== '' && !read.text.startsWith('/')) return;
      if (modules.isElse(on, method)) return;
      this.#notFollowed(file, at.line, symbol, `what ${name} is was not read in this module`);
      return;
    }
    const uncalled = uncalledAround(note.roots, made, modules);
    if (uncalled !== undefined) {
      this.#notFollowed(file, at.line, symbol, `${uncalled.label}, which registers it, is called by nothing here`, UNCALLED_HINT);
      return;
    }
    const { at: places, lost } = this.#addresses.placesOfRoute(made);
    const isSocket = SOCKETS.has(method);
    const where = `${isSocket ? 'socket' : methods.read.length === 0 ? method : methods.read.join('|')} ${read === undefined ? '…' : `${modules.textOf(made[0]?.prefix ?? { kind: 'text', text: '' })?.text ?? '…'}${read.text}`} (${file}:${at.line})`;
    for (const each of lost) {
      if (each.kind === 'moved') this.#notFollowed(file, at.line, symbol, `${name} ${each.why}`, each.hint);
      else this.#lose(each, where);
    }
    if (places.length === 0) {
      const [router] = made;
      if (lost.length === 0 && router !== undefined) {
        const routes = this.#left.get(router) ?? new Set<string>();
        this.#left.set(router, routes.add(where));
      }
      return;
    }
    if (isSocket) {
      this.#row(
        'route-kind-unread',
        file,
        at.line,
        symbol,
        `${symbol} answers a socket, which has no way in of its own in the graph, so none was drawn for it.`,
        'Nothing in the code needs changing: a socket is not a request with a method, and what opens it is not joined to it.',
        { level: 'info' },
      );
      return;
    }
    if (UNDRAWN.has(method)) {
      this.#notFollowed(file, at.line, symbol, `a route registered with ${method} is not followed`);
      return;
    }
    if (read === undefined) {
      this.#row(
        'route-path-dynamic',
        file,
        at.line,
        symbol,
        `the path of ${symbol} is decided when the program runs, so no way in was drawn for ${this.#handlerName(note)}.`,
        'Write the path as a string that starts with "/", or as a name given one string once.',
      );
      return;
    }
    if (!methods.all) {
      const drawn = methods.read.length === 0 ? ', so no way in was drawn for it' : `: only ${methods.read.join(', ')} was drawn`;
      this.#row(
        'route-verb-unread',
        file,
        at.line,
        symbol,
        `${symbol} is handed methods that were not all read${drawn}.`,
        'Write the methods as a list of strings, methods=["GET", "POST"], so each can be named and joined to what asks for it.',
      );
    }
    for (const place of places) {
      const path = `${place.prefix}${read.text}`;
      const address = addressOf(path);
      if (address === undefined) {
        this.#row(
          'route-path-dynamic',
          file,
          at.line,
          symbol,
          `the path of ${symbol}${place.prefix === '' ? '' : `, ${JSON.stringify(path)} where it is included,`} cannot be written as an address a request is matched on, so no way in was drawn for ${this.#handlerName(note)}.`,
          'Only {name} and {name:converter} are parameters to FastAPI: anything else, :id and <id> included, is plain text there. Write a parameter in braces, by a name Python would take, and start the path with one "/".',
        );
        continue;
      }
      const assumed = [...place.assumed, ...read.assumed.map((setting) => ({ setting, text: read.text, file, line: at.line }))];
      for (const verb of methods.read) this.#served.push({ file, note, verb, address, path, place, assumed, order: [...place.order, note.order] });
    }
  }

  #handlerName({ handler, answers }: RouteNote): string {
    return handler.kind === 'function' ? handler.info.label : answers;
  }

  #draw(): void {
    const { service } = this.options;
    const all = new Map<string, Drawn>();
    for (const served of this.#served.sort((a, b) => inOrder(a.order, b.order))) {
      const { file, note, verb, address, place } = served;
      const { at, handler: answers } = note;
      const id = makeEntryId(service, 'http', makeHttpEntryKey(verb, address));
      const handler = answers.kind === 'function' ? answers.info.id : `${file}:${at.line}`;
      const taken = all.get(id);
      // Where the first may not be there, the same route registered again is what answers, with what is in front of that.
      const isSettled = !place.conditional && !note.conditional && place.maybe !== true;
      if (taken !== undefined) {
        if (taken.handler === handler) {
          if (!taken.settled) taken.fronts.push(this.#frontOf(served));
          taken.settled ||= isSettled;
          continue;
        }
        this.#row(
          'duplicate-node-id',
          file,
          at.line,
          `${verb} ${address}`,
          `${verb} ${address} is registered twice in ${service}: ${taken.handler} is drawn as what answers it, and ${handler} is not.`,
          isNarrowed(taken.served.path)
            ? 'The converter of the first takes some of the requests and leaves the rest to the other, and one address stands for both here. Give the two paths of their own to have both drawn.'
            : 'On one application the first registered answers and the other never runs: remove one. Two applications in one service share an address here; configure each as a service of its own to have both.',
        );
        continue;
      }
      all.set(id, { served, id, handler, fronts: [this.#frontOf(served)], settled: isSettled });
    }
    for (const each of all.values()) this.#drawOne(each);
  }

  #frontOf({ place, note, file }: Served): FrontOfRoute {
    return this.#front.of(place, this.#dependenciesOf(note, file), note.handler, note.place);
  }

  #drawOne({ served, id, handler, fronts }: Drawn): void {
    const { service, builder } = this.options;
    const { file, note, verb, address, path, place, assumed } = served;
    const { registration, at, handler: answers } = note;
    const front = this.#front.together(fronts);
    for (const each of assumed) {
      const known = this.#assumed.get(each.setting) ?? { assumed: each, ways: new Set<string>() };
      this.#assumed.set(each.setting, known);
      known.ways.add(id);
    }
    builder.addNode({
      id,
      type: 'entry',
      label: `${verb} ${address}`,
      repo: service,
      file,
      line: at.line,
      kind: 'http',
      meta: {
        method: verb,
        path: address,
        rawPath: path,
        adapter: FASTAPI_ROUTES,
        registration: registration.text,
        // Whether everything in front of the route was read: nothing may say it is unguarded where something was not.
        middlewareRead: front.whole,
        ...(place.conditional || note.conditional ? { conditional: true } : {}),
        // The written value of a setting is what the author meant, and the environment may say otherwise.
        ...(assumed.length > 0 ? { confidence: 'heuristic' } : {}),
      },
    });
    if (answers.kind === 'function') {
      this.#calls.ensure(answers.info);
      const { returns, meta } = this.#types.of({ registration, info: answers.info, path, place, own: this.#dependenciesOf(note, file).filter(({ dependencies }) => dependencies === registration.dependencies), isOwnClass: this.#addresses.known(registration.on).some(({ ownRoutes }) => ownRoutes) });
      builder.addEdge({
        from: id,
        to: handler,
        type: 'handles',
        confidence: 'static',
        file: answers.info.file,
        line: answers.info.fn.line,
        ...(returns === undefined ? {} : { returns }),
        ...(Object.keys(meta).length === 0 ? {} : { meta }),
      });
    } else {
      this.#row(
        'route-handler-unread',
        file,
        at.line,
        `${verb} ${address}`,
        `${verb} ${address} is answered by ${note.answers === '' ? 'something' : note.answers}, which was not read as a function of this service, so nothing after the way in is in the graph.`,
        'Hand the route a function or a method of this service by its name.',
      );
    }
    this.#front.draw(id, front);
  }

  #dependenciesOf({ registration, at }: RouteNote, file: string): readonly InFront[] {
    const front = { scope: 'route', source: registration.text, file, line: at.line } as const;
    // A class of routes of its own is run before the function, and does what it likes.
    const isOwn = this.#addresses.known(registration.on).some(({ ownRoutes }) => ownRoutes);
    return [...(registration.dependencies === undefined ? [] : [{ ...front, dependencies: registration.dependencies }]), ...(isOwn ? [{ ...front, dependencies: UNREAD }] : [])];
  }

  #rowsOfModels(): void {
    for (const { text, file, line } of this.#shapes.missing.values()) {
      this.#row('type-unresolved', file, line, text, `${text} names a type that was not found in ${this.options.service}, so what has it is not compared.`, 'Import the class from the module that defines it. One that is made as the program runs cannot be read.');
    }
    for (const { models, file, line, text, all } of this.#shapes.computed.values()) {
      const [model = '', ...more] = [...models].sort();
      const what = all ? `the names ${listed([model, ...more])} ${more.length > 0 ? 'have in JSON are made by a function of their own, so none of their' : 'has in JSON are made by a function of its own, so none of its'} fields is compared` : `the name of a field of ${model} is not written out (${text}), so that field is not compared`;
      this.#row('model-alias-unread', file, line, `${model}.${text.split(':')[0] ?? text}`, `${what}.`, 'Write the alias as a string, or use to_camel, to_pascal or to_snake of pydantic.alias_generators, which are worked out here.');
    }
  }

  #lose(lost: Extract<Lost, { kind: 'join' }>, route: string): void {
    const by = this.#lost.get(lost.note) ?? new Map<string, { lost: typeof lost; routes: Set<string> }>();
    this.#lost.set(lost.note, by);
    const had = by.get(lost.why) ?? { lost, routes: new Set<string>() };
    by.set(lost.why, had);
    had.routes.add(route);
  }

  #rowsOfLost(): void {
    for (const by of this.#lost.values()) {
      for (const { lost, routes } of by.values()) {
        const { text, at } = lost.note;
        const all = [...routes];
        this.#row(lost.reason, lost.file, at.line, text, `${text} ${lost.why}, so no way in was drawn there for ${listed(all)}.`, lost.hint, { meta: { routes: all } });
      }
    }
  }

  /** Routers nothing here includes: one row each, naming the routes that answer nowhere. */
  #rowsOfLeft(): void {
    const { unread } = this.#addresses;
    const included = new Map(unread.flatMap(({ file, note, routers, why }) => (why === 'under' ? routers.map((router) => [router, { file, note }] as const) : [])));
    const may = unread.filter(({ why }) => why === 'handed').map(({ file, note }) => `${note.text} at ${file}:${note.at.line}`);
    for (const [router, routes] of this.#left) {
      const all = [...routes];
      const name = router.name === '' ? 'the router made here' : router.name;
      const meta = { routes: all };
      const by = included.get(router);
      const above = [...this.#addresses.withAbove(router)].find((each) => this.#handed.has(each));
      const handed = above === undefined ? undefined : this.#handed.get(above);
      if (by !== undefined) {
        const { file, note } = by;
        this.#row(
          'router-include-unread',
          file,
          note.at.line,
          note.text,
          `${note.text} includes ${name} (${router.file}:${router.line}) in something that was not read as an application or a router, so no way in was drawn for ${listed(all)}.`,
          INCLUDE_HINT,
          { meta },
        );
      } else if (handed !== undefined) {
        const what = above === router || above === undefined ? 'it' : `${above.name === '' ? 'a router' : above.name}, which includes it,`;
        this.#row(
          'router-include-unread',
          router.file,
          router.line,
          name,
          `nothing read here includes ${name} in the application, and ${what} is handed to ${handed.by} at ${handed.file}:${handed.line}, which is not followed and may, so no way in was drawn for ${listed(all)}.`,
          INCLUDE_HINT,
          { meta },
        );
      } else if (may.length > 0) {
        this.#row(
          'router-include-unread',
          router.file,
          router.line,
          name,
          `nothing read here includes ${name}, and it may be what ${listed(may)} includes, so no way in was drawn for ${listed(all)}.`,
          INCLUDE_HINT,
          { meta },
        );
      } else {
        this.#row(
          'router-not-included',
          router.file,
          router.line,
          name,
          `nothing in this service includes ${name}, so ${all.length === 1 ? 'its route answers' : `its ${all.length} routes answer`} nowhere and no way in was drawn: ${listed(all)}.`,
          'Include the router in the application, app.include_router(router), or remove it. Where another package includes it, nothing in the graph can say at what address.',
          { meta },
        );
      }
    }
  }

  #rowsOfAssumed(): void {
    for (const { assumed, ways } of this.#assumed.values()) {
      const { setting, file, line } = assumed;
      const text = this.options.modules.settingTexts.get(setting) ?? assumed.text;
      const given = this.options.environment.given(this.options.modules.environmentNames.get(setting) ?? []);
      const values = given.flatMap(({ file: at, value }) => (value === undefined || value === text ? [] : [`${JSON.stringify(value)} in ${at}`]));
      const names = given.flatMap(({ file: at, value }) => (value === undefined ? [at] : []));
      const more = `${values.length === 0 ? '' : `; its value is ${listed(values)}`}${names.length === 0 ? '' : `${values.length === 0 ? '; it' : '. It'} is set in ${listed(names)}, whose values are never read`}`;
      this.#row(
        'route-path-dynamic',
        file,
        line,
        setting,
        `${setting} is part of an address and is a setting the environment may give another value: the one written, ${JSON.stringify(text)}, was read${more}.`,
        'Nothing to do where the value written is the one that runs. Where a deployment sets another, the addresses under it are not the ones drawn.',
        // One row for the setting, which every way in under it is found by.
        { level: 'info', sites: 1, meta: { ways: [...ways].sort() } },
      );
    }
  }

  /** What stands in front of a route and is one thing or another by a condition. */
  #rowsOfChoices(): void {
    for (const { file, line, text, among } of this.#front.choices.values()) {
      this.#row(
        'route-dependency-chosen',
        file,
        line,
        text,
        `${text} is chosen by a condition or given more than once, ${among.join(' or ')}, so what is in front of the routes that depend on it is not certain.`,
        'Nothing to do where every choice protects the route. Where one does not, decide it in one function that refuses, and depend on that.',
        { level: 'info' },
      );
    }
  }

  /** Middleware a condition installs: one row each, naming the ways in it leaves unread. */
  #rowsOfMiddleware(): void {
    for (const { file, note: { text, source, at }, ways } of this.#front.conditional.values()) {
      const name = text === '' ? source : text;
      this.#row(
        'route-middleware-conditional',
        file,
        at.line,
        name,
        `${name} is ${text === '' ? 'handed the application' : 'installed'} only where a condition holds, so whether it is in front of ${ways.size === 1 ? 'the route' : `the ${ways.size} routes`} of its application is not certain, and ${ways.size === 1 ? 'it is not' : 'none of them is'} called open.`,
        'Nothing to do where the condition is about how the service is run. To have the front of these routes read, install it always and let it decide by a setting inside.',
        { level: 'info', sites: 1, meta: { ways: [...ways].sort() } },
      );
    }
  }

  #join(file: string, note: JoinNote): void {
    if (note.said === true) return;
    const { modules } = this.options;
    const { under, handed, text, at, how } = note;
    if (under !== undefined && modules.isElse(under.meaning, how)) return;
    if (how === 'include_router') {
      const unread = this.#addresses.unread.find((each) => each.note === note);
      if (unread === undefined) return;
      // One whose router is known is said with the routes it loses.
      if (unread.why === 'under' && unread.routers.length > 0) return;
      const of = unread.why === 'package' ? 'a router of another package, and the routes that package gives it are not read' : 'something that was not read as a router';
      this.#row('router-include-unread', file, at.line, text, `${text} includes ${of}, so no way in was drawn for its routes.`, INCLUDE_HINT);
      return;
    }
    const known = under === undefined ? [] : this.#addresses.known(under.meaning);
    const [first] = handed;
    const isFollowed = known.length > 0 && handed.length === 1 && first !== undefined && this.#addresses.known(first.meaning).length > 0 && note.open !== true;
    if (isFollowed) return;
    // Files, or an application of another package: nothing of this service answers there.
    const may = this.#addresses.handedTo.get(note);
    if (may === undefined && handed.length > 0 && handed.every(({ meaning }) => this.#addresses.isForeign(meaning))) return;
    this.#notFollowed(file, at.line, text, `what mount adds or moves is not followed${may === undefined ? '' : `, and what is mounted ${may}`}`);
  }

  #imported(file: string, note: ImportedNote): void {
    const { modules } = this.options;
    const all = modules.followAll(note.meaning);
    const registers = all.find((each) => each.kind === 'method' || each.kind === 'registration' || (each.kind === 'function' && each.registers));
    const meaning = registers ?? all[0] ?? note.meaning;
    const { line } = note.at;
    // A verb of a class built on something not read, which may keep the routes its own way.
    const isOpen = meaning.kind === 'function' && meaning.info.owner !== undefined && VERB.test(meaning.info.fn.name) && modules.isOpen(meaning.info.owner);
    if (meaning.kind === 'function' && (meaning.registers || isOpen) && note.addressed) {
      this.#notFollowed(file, line, note.symbol, 'it is a function that may give the decorator of a route, which is not followed');
    } else if (meaning.kind === 'method' || meaning.kind === 'registration') {
      this.#notFollowed(file, line, note.symbol, 'the decorator of a route kept in another module is not followed');
    } else if (note.addressed && (meaning.kind === 'unread' || (meaning.kind === 'import' && !modules.isElsewhere(meaning.path))) && isVerb(meaning, note.symbol)) {
      this.#notFollowed(file, line, note.symbol, 'it is named as the decorator of a route and handed an address, and what it is was not read');
    }
  }

  #rowOf(file: string, { on, method, symbol, why, at, join }: RowNote): void {
    if (this.options.modules.isElse(on, method) || (join !== undefined && this.#addresses.followed.has(join))) return;
    if (SOCKETS.has(method) && isKnown(this.options.modules.follow(on))) {
      this.#row('route-kind-unread', file, at.line, symbol, `${symbol} answers a socket, which has no way in of its own in the graph, so none was drawn for it.`, 'Nothing in the code needs changing: a socket is not a request with a method, and what opens it is not joined to it.', {
        level: 'info',
      });
      return;
    }
    const handed = join === undefined ? undefined : this.#addresses.handedTo.get(join);
    this.#notFollowed(file, at.line, symbol, handed === undefined ? why : `${why}, and what is mounted ${handed}`);
  }
}

/** Draws the routes of every module of a service, what is in front of them and what they call, and a row for each that is not followed. */
export const writeRoutes = (read: readonly ModuleRoutes[], options: RouteWriting): Written => new Writing(read, options).write();
