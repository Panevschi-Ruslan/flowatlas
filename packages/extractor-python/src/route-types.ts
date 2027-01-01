/**
 * What a route takes and what it answers with (P438), as FastAPI decides it:
 * from the parameters of the function, and of everything it depends on.
 *
 * A body is written only where every parameter that could be part of one was
 * read. One that was not makes the whole of it unread, with the reason: a
 * second body parameter nobody saw would put the first one under a key.
 */
import { formatTypeRef, parseTypeRef, type TypeRefField } from '@flowatlas/core';
import type { InFront, Place } from './addresses.js';
import { ANY, isUnknown, literalOf, unionOf, type Annotations, type Kind, type Placed } from './annotations.js';
import type { Calls } from './calls.js';
import { filterOf, type Filter } from './filters.js';
import type { Dependency, FunctionInfo, Meaning, Reads, Registration } from './meaning.js';
import { notesOf, type Models } from './models.js';
import type { Modules } from './modules.js';
import type { Changes, Converts, Shapes } from './shapes.js';
import { walk, type CallExpression, type Expression, type FunctionStatement } from './syntax/index.js';

/** What is written on the edge from a route to its function. */
export interface RouteTypes {
  readonly returns?: string;
  readonly meta: Readonly<Record<string, unknown>>;
}

export interface RouteAsked {
  readonly registration: Registration;
  readonly info: FunctionInfo;
  readonly path: string;
  readonly place: Place;
  readonly own: readonly InFront[];
  readonly isOwnClass: boolean;
}

interface Parameter {
  readonly name: string;
  readonly kind: Kind;
  readonly optional: boolean;
  readonly isNone: boolean;
  readonly embed: boolean;
}

/** Everything the functions behind a route ask of a request. */
interface Asked {
  readonly body: Parameter[];
  readonly path: Parameter[];
  readonly query: Parameter[];
  readonly maybe: string[];
  form: boolean;
  /** Why it is not known what is part of the body. */
  unread: string | undefined;
  /** Whether every parameter of the address was read. */
  queryUnread: boolean;
}

const MARKERS: ReadonlySet<string> = new Set(['fastapi:Path', 'fastapi:Query', 'fastapi:Header', 'fastapi:Cookie', 'fastapi:Body', 'fastapi:Form', 'fastapi:File']);
const FORM_CLASSES = /^fastapi\.security\.(?:\w+\.)*OAuth2PasswordRequestForm(?:Strict)?$/;
/** What answers with JSON as it is handed it. */
const JSON_CLASSES: ReadonlySet<string> = new Set(['fastapi:JSONResponse', 'fastapi:ORJSONResponse', 'fastapi:UJSONResponse']);
const isResponsePath = (path: string): boolean => /^(?:fastapi|starlette)\.(?:responses\.)?\w*Response$/.test(path);
const NO_BODY: ReadonlySet<number> = new Set([204, 205, 304]);

const isConstant = (value: Expression | undefined, text: string): boolean => value?.kind === 'constant' && value.text === text;

export class RouteReading {
  readonly #annotations: Annotations;
  readonly #models: Models;

  constructor(
    private readonly shapes: Shapes,
    private readonly calls: Calls,
    private readonly modules: Modules,
    private readonly functions: readonly FunctionInfo[],
  ) {
    this.#models = shapes.models;
    this.#annotations = shapes.models.annotations;
  }

  of(asked: RouteAsked): RouteTypes {
    const isOwn = 'a route class of its own handles the request and the answer';
    const answer = this.#answer(asked);
    const { returns, why } = asked.isOwnClass && (answer.returns !== undefined || answer.why !== undefined) ? { returns: undefined, why: isOwn } : answer;
    const request = this.#request(asked);
    const { body, bodyConverts, ...rest } = request;
    const taken = asked.isOwnClass && body !== undefined ? { ...rest, bodyUnread: isOwn } : request;
    const isWire = returns !== undefined || taken['body'] !== undefined;
    return { ...(returns === undefined ? {} : { returns }), meta: { ...taken, ...(why === undefined ? {} : { returnsUnread: why }), ...(isWire ? { wireShape: true } : {}) } };
  }

  #request({ info, path, place, own }: RouteAsked): Record<string, unknown> {
    const names = new Set([...path.matchAll(/\{(\w+)(?::\w+)?\}/g)].map(([, name = '']) => name));
    const asked: Asked = { body: [], maybe: [], path: [], query: [], form: false, unread: undefined, queryUnread: false };
    const seen = new Set<string>();
    this.#parameters(info, names, asked, seen);
    for (const each of [...place.front, ...own]) {
      const list = this.modules.follow(each.dependencies);
      if (list.kind !== 'sequence' || !list.whole) this.#lose(asked, `what ${each.source} depends on was not read`);
      for (const item of list.kind === 'sequence' ? list.items : []) {
        const found = this.modules.follow(item);
        if (found.kind === 'depends') this.#dependency(found.dependency, names, asked, seen);
        else this.#lose(asked, `what ${each.source} depends on was not read`);
      }
    }
    return { ...this.#body(asked), ...this.#named('params', asked.path), ...(asked.queryUnread ? {} : this.#query(asked.query)) };
  }

  #lose(asked: Asked, why: string): void {
    asked.unread ??= why;
    asked.queryUnread = true;
  }

  #body({ body, form, unread, maybe }: Asked): Record<string, unknown> {
    if (form) return { bodyUnread: 'it takes a form, which is no JSON' };
    if (unread !== undefined) return { bodyUnread: unread };
    if (maybe.some((name) => !body.some((each) => each.name === name))) return { bodyUnread: 'a dependency asks for part of it in one of its forms' };
    const distinct = new Map(body.map((each) => [each.name, each]));
    const all = [...distinct.values()];
    const [only] = all;
    if (only === undefined) return {};
    if (all.length === 1 && !body.some(({ embed }) => embed)) {
      const why = this.shapes.whyUnread(only.kind, 'received');
      const ref = this.#received(only);
      // A body that is a model says why on the entry of the model.
      if (why !== undefined && !ref.startsWith('type:')) return { bodyUnread: why };
      return { body: ref, ...this.#converts(only.kind) };
    }
    const fields = all.map((each): TypeRefField => ({ name: each.name, optional: each.optional, type: parseTypeRef(this.#received(each)) }));
    const converts = all.map(({ kind }) => this.shapes.convertsOf(this.#models.sideOf(kind, 'received')));
    return { body: formatTypeRef({ kind: 'object', fields }), ...merged(converts) };
  }

  #converts(kind: Kind): Record<string, unknown> {
    return merged([this.shapes.convertsOf(this.#models.sideOf(kind, 'received'))]);
  }

  #received({ kind, isNone }: Parameter): string {
    return this.shapes.refOf(this.#models.sideOf(isNone && !isUnknown(kind) ? unionOf([kind, { is: 'null' }]) : kind, 'received'), 'received');
  }

  #named(part: 'params' | 'query', all: readonly Parameter[]): Record<string, unknown> {
    const distinct = new Map(all.map((each) => [each.name, each]));
    if (distinct.size === 0) return {};
    const fields = [...distinct.values()].map((each): TypeRefField => ({ name: each.name, optional: each.optional, type: parseTypeRef(this.#received(each)) }));
    return { [part]: formatTypeRef({ kind: 'object', fields }) };
  }

  /** `Annotated[Filters, Query()]` spreads the fields of a model over the address. */
  #query(all: readonly Parameter[]): Record<string, unknown> {
    const models = all.filter(({ kind }) => this.#isModel(kind));
    const [only] = models;
    if (only === undefined) return this.#named('query', all);
    return all.length === 1 ? { query: this.#received(only) } : {};
  }

  #isModel(kind: Kind): boolean {
    const bare = bareOf(kind);
    return bare.is === 'class' && this.#models.of(bare).is === 'fields';
  }

  #dependency({ on, text, asked: given }: Dependency, names: ReadonlySet<string>, asked: Asked, seen: Set<string>): void {
    const lost = (): void => this.#lose(asked, `what ${text === '' ? 'a dependency' : text} asks for was not read`);
    if (on === undefined) return lost();
    const target = this.calls.targetOf(on);
    if (target.kind === 'unread' && given !== undefined) {
      const inner = this.#madeBy(given);
      if (inner === undefined) return lost();
      this.#oneOf(inner, names, asked, seen, lost);
      return;
    }
    if (target.kind === 'function') return this.#parameters(target.info, names, asked, seen);
    if (target.kind === 'outside') {
      if (FORM_CLASSES.test(target.path)) asked.form = true;
      else if (!target.path.startsWith('fastapi.security.')) lost();
      return;
    }
    // A model that is depended on is asked for field by field, in the address.
    if (target.kind === 'unread') return lost();
    const found = this.modules.follow(on);
    if (found.kind === 'class' && found.info.statement.bases.length + found.info.statement.decorators.length > 0) lost();
  }

  #madeBy({ value, reads }: Placed): readonly FunctionInfo[] | undefined {
    const placed = value.kind === 'call' ? { value, reads } : this.#annotations.valueOf(value, reads);
    if (placed?.value.kind !== 'call') return undefined;
    const maker = this.modules.called(this.modules.follow(placed.reads.of(placed.value.callee)));
    if (maker.kind !== 'function') return undefined;
    const inner = this.functions.filter(({ outer }) => outer?.id === maker.info.id);
    const back: (FunctionInfo | undefined)[] = [];
    walk(maker.info.fn.body, (node) => {
      if (node.kind === 'attribute' && node.name === '__signature__') back.push(undefined);
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind !== 'return') return true;
      const { value: given } = node;
      const either = given?.kind === 'other' && given.what === 'ConditionalExpression' ? [given.children[0], given.children[2]] : [given];
      for (const each of either) {
        const own = each?.kind === 'name' ? inner.find(({ fn }) => fn.name === each.id) : undefined;
        const around = own === undefined && each?.kind === 'name' ? this.modules.follow(maker.info.reads.of(each)) : undefined;
        back.push(own ?? (around?.kind === 'function' ? around.info : undefined));
      }
      return true;
    });
    const found = back.flatMap((each) => each ?? []);
    return found.length === 0 || found.length < back.length ? undefined : [...new Map(found.map((each) => [each.id, each])).values()];
  }

  #oneOf(all: readonly FunctionInfo[], names: ReadonlySet<string>, asked: Asked, seen: Set<string>, lost: () => void): void {
    const [only] = all;
    if (only !== undefined && all.length === 1) return this.#parameters(only, names, asked, seen);
    for (const each of all) {
      const own: Asked = { body: [], maybe: [], path: [], query: [], form: false, unread: undefined, queryUnread: false };
      this.#parameters(each, names, own, new Set(seen));
      if (own.unread !== undefined || own.form) return lost();
      asked.maybe.push(...own.body.map(({ name }) => name));
    }
    asked.queryUnread = true;
  }

  #parameters(info: FunctionInfo, names: ReadonlySet<string>, asked: Asked, seen: Set<string>): void {
    if (seen.has(info.id)) return;
    seen.add(info.id);
    const { fn, owner, marks, reads } = info;
    const parameters = owner !== undefined && !marks.includes('staticmethod') ? fn.parameters.slice(1) : fn.parameters;
    for (const each of parameters) {
      if (each.kind === 'rest' || each.kind === 'keyword-rest') continue;
      if (info.dependsOf(each.name).length > 0) continue;
      this.#parameter(each, reads, names, asked);
    }
    for (const each of info.depends) this.#dependency(each, names, asked, seen);
  }

  #parameter({ name, annotation, default: given }: FunctionStatement['parameters'][number], reads: Reads, names: ReadonlySet<string>, asked: Asked): void {
    const lost = (why: string): void => this.#lose(asked, `the parameter ${name} was not read: ${why}`);
    const kind = annotation === undefined ? ANY : this.#annotations.read(annotation, reads);
    const bare = bareOf(kind);
    if (this.#isOfFramework(bare)) return;

    let marker: { readonly name: string; readonly call: CallExpression | undefined } | undefined;
    for (const note of notesOf(kind)) {
      if (['string', 'number', 'constant', 'fstring'].includes(note.value.kind)) continue;
      const read = this.#madeOf(note);
      if (read === undefined && this.#models.isMute(note)) continue;
      if (read === undefined) return lost('something in its Annotated is not known');
      if (MARKERS.has(read.name)) marker = read;
    }
    let value = given;
    if (given !== undefined && (given.kind === 'call' || given.kind === 'name')) {
      const read = this.#madeOf({ value: given, reads });
      if (read !== undefined && MARKERS.has(read.name)) {
        marker = read;
        value = undefined;
      } else if (given.kind === 'call' && (read === undefined || read.name.startsWith('fastapi:'))) return lost('its default is a call that is not known');
    }
    const said = (asked: string): Expression | undefined => marker?.call?.keywords.find((each) => each.name === asked)?.value;
    if (marker?.call?.keywords.some((each) => each.name === undefined) === true && marker.name !== 'fastapi:Header' && marker.name !== 'fastapi:Cookie') return lost('what it is marked with is not all written');
    value ??= marker?.call?.args[0] ?? said('default');
    if (value !== undefined && isConstant(value, '...')) value = undefined;
    const alias = said('validation_alias') ?? said('alias');
    const written = alias === undefined ? name : literalOf(alias);
    if (typeof written !== 'string') {
      if (marker?.name === 'fastapi:Body') return lost('its alias is worked out as the program runs');
      if (marker?.name === 'fastapi:Form' || marker?.name === 'fastapi:File') asked.form = true;
      else asked.queryUnread = true;
      return;
    }
    const parameter: Parameter = { name: written, kind, optional: value !== undefined || said('default_factory') !== undefined, isNone: isConstant(value, 'None'), embed: isConstant(said('embed'), 'True') };

    if (names.has(name) || marker?.name === 'fastapi:Path') {
      asked.path.push({ ...parameter, optional: false, isNone: false });
      return;
    }
    switch (marker?.name) {
      case 'fastapi:Query':
        asked.query.push(parameter);
        return;
      case 'fastapi:Header':
      case 'fastapi:Cookie':
        return;
      case 'fastapi:Form':
      case 'fastapi:File':
        asked.form = true;
        return;
      case 'fastapi:Body': {
        const embed = said('embed');
        if (embed !== undefined && !isConstant(embed, 'True') && !isConstant(embed, 'False')) return lost('whether it is embedded is worked out as the program runs');
        asked.body.push(parameter);
        return;
      }
      default:
    }
    const where = this.#placeOf(kind);
    if (where === 'form') asked.form = true;
    else if (where === 'body') asked.body.push(parameter);
    else if (where === 'query') asked.query.push(parameter);
    else lost(this.shapes.whyUnread(kind, 'received') ?? 'its type is not known');
  }

  /** The call something is, or the bare name of what is written: `Query(…)`, and `Query`. */
  #madeOf({ value, reads }: Placed): { readonly name: string; readonly call: CallExpression | undefined } | undefined {
    const placed = value.kind === 'call' ? { value, reads } : (this.#annotations.valueOf(value, reads) ?? { value, reads });
    const call = placed.value.kind === 'call' ? placed.value : undefined;
    const name = this.#annotations.named(call?.callee ?? placed.value, placed.reads)?.name;
    return name === undefined ? undefined : { name, call };
  }

  #isOfFramework(kind: Kind): boolean {
    if (kind.is === 'framework') return true;
    if (kind.is === 'union') return kind.members.some((each) => this.#isOfFramework(bareOf(each)));
    return kind.is === 'class' && this.modules.isBuiltOn(kind.info, (path) => /^(?:fastapi|starlette)\.(?:\w+\.)*(?:Request|HTTPConnection|WebSocket|BackgroundTasks|\w*Response)$/.test(path));
  }

  /** Where FastAPI looks for a parameter that nothing marks. */
  #placeOf(kind: Kind): 'body' | 'query' | 'form' | 'unread' {
    const bare = bareOf(kind);
    switch (bare.is) {
      case 'upload':
        return 'form';
      case 'array':
        return this.#placeOf(bare.of) === 'form' ? 'form' : 'body';
      case 'record':
        return 'body';
      case 'union': {
        const places = bare.members.map((each) => this.#placeOf(each));
        return (['unread', 'form', 'body'] as const).find((each) => places.includes(each)) ?? 'query';
      }
      case 'class': {
        const { is, received } = this.#models.of(bare);
        if (is === 'none') return received.unread === undefined ? 'unread' : 'body';
        return is === 'values' ? 'query' : 'body';
      }
      case 'unknown':
        return bare.why === undefined ? 'query' : 'unread';
      default:
        return 'query';
    }
  }

  #answer({ registration, info, place }: RouteAsked): { readonly returns?: string; readonly why?: string } {
    const { call, reads, on } = registration;
    const said = (name: string): Expression | undefined => call.keywords.find((each) => each.name === name)?.value;
    if (call.keywords.some(({ name }) => name === undefined)) return { why: 'what the route is registered with is not all written' };
    const model = said('response_model');
    if (model !== undefined && isConstant(model, 'None')) return {};
    if (model === undefined && info.fn.returns === undefined) return {};
    const status = said('status_code');
    if (status !== undefined && NO_BODY.has(this.#statusOf(status, reads) ?? 0)) return {};

    const making = this.modules.follow(on);
    const makings = [...('made' in making ? making.made : []), ...place.through];
    const classes: Placed[] = [
      ...makings.flatMap((each) => (each.call.kind === 'call' ? each.call.keywords.filter(({ name }) => name === 'default_response_class').flatMap(({ value }) => ({ value, reads: this.modules.readsOf(each.file) ?? reads })) : [])),
    ];
    const own = said('response_class');
    for (const { value, reads: at } of own === undefined ? classes : [{ value: own, reads }]) {
      const name = this.#annotations.named(value, at)?.name;
      if (name === undefined || !JSON_CLASSES.has(name)) return { why: `it answers with ${name === undefined ? 'a response class of its own' : name.slice(name.indexOf(':') + 1)}` };
    }

    const { returns } = info.fn;
    const written = model !== undefined ? this.#annotations.read(model, reads) : returns !== undefined ? this.#annotations.read(returns, info.reads) : ANY;
    const bare = bareOf(written);
    if (this.#isOfFramework(bare) || bare.is === 'null') return {};
    const why = this.#answersItself(info);
    if (why !== undefined) return { why };

    const changes = this.#changesOf(call, reads);
    if (changes === undefined) return { why: 'what the route leaves out of its answer is worked out as the program runs' };
    const kind = this.#models.sideOf(written, 'sent');
    if (changes !== 'none') {
      const inline = this.shapes.inline(kind, changes);
      return 'unread' in inline ? { why: inline.unread } : { returns: inline.ref };
    }
    const ref = this.shapes.refOf(kind, 'sent');
    if (ref.startsWith('type:')) return { returns: ref };
    const lost = this.shapes.whyUnread(kind, 'sent');
    return lost !== undefined && ref === 'unknown' ? { why: lost } : { returns: ref };
  }

  #statusOf(value: Expression, reads: Reads): number | undefined {
    const read = literalOf(value);
    if (typeof read === 'number') return read;
    const found = this.modules.follow(reads.of(value));
    if (found.kind === 'number') return found.values[0];
    const [, status] = found.kind === 'import' ? (/\bHTTP_(\d{3})_/.exec(found.path) ?? []) : [];
    return status === undefined ? undefined : Number(status);
  }

  /** Why what a function gives back may not be what the route says: it makes a response of its own, or gives several. */
  #answersItself({ fn, reads }: FunctionInfo): string | undefined {
    let why: string | undefined;
    walk(fn.body, (node) => {
      if (node.kind === 'function' || node.kind === 'class') return false;
      if (node.kind === 'other' && node.what.startsWith('Yield')) why ??= 'it answers with one piece after another';
      if (node.kind !== 'call') return true;
      const found = node.callee.kind === 'name' || node.callee.kind === 'attribute' ? this.modules.follow(reads.of(node.callee)) : undefined;
      const isResponse = found !== undefined && this.#isResponse(found);
      if (!isResponse) return true;
      const status = node.keywords.find(({ name }) => name === 'status_code')?.value;
      const read = status === undefined ? undefined : this.#statusOf(status, reads);
      if (read === undefined || read < 400) why ??= 'it makes a response of its own, which is sent as it is';
      return true;
    });
    return why;
  }

  #isResponse(found: Meaning): boolean {
    if (found.kind === 'import') return this.modules.isOutside(found) && isResponsePath(found.path);
    return found.kind === 'class' && this.modules.isBuiltOn(found.info, isResponsePath);
  }

  /** What the route has done to its answer; `undefined` where that is not written out. */
  #changesOf(call: CallExpression, reads: Reads): Changes | 'none' | undefined {
    const said = (name: string): Expression | undefined => call.keywords.find((each) => each.name === name)?.value;
    const flag = (name: string, usual: boolean): boolean | undefined => {
      const value = said(name);
      return value === undefined ? usual : isConstant(value, 'True') ? true : isConstant(value, 'False') ? false : undefined;
    };
    const names = (name: string): Filter | 'none' | undefined => {
      const value = said(name);
      if (value === undefined || isConstant(value, 'None')) return 'none';
      const placed = value.kind === 'name' || value.kind === 'attribute' ? this.#annotations.valueOf(value, reads)?.value : value;
      return placed === undefined ? undefined : filterOf(placed);
    };
    const [byAlias, unset, defaults, nulls] = [flag('response_model_by_alias', true), flag('response_model_exclude_unset', false), flag('response_model_exclude_defaults', false), flag('response_model_exclude_none', false)];
    const [include, exclude] = [names('response_model_include'), names('response_model_exclude')];
    if (byAlias === undefined || unset === undefined || defaults === undefined || nulls === undefined || include === undefined || exclude === undefined) return undefined;
    if (byAlias && !unset && !defaults && !nulls && include === 'none' && exclude === 'none') return 'none';
    return { byAlias, defaults: unset || defaults, nulls, include: include === 'none' ? undefined : include, exclude: exclude === 'none' ? undefined : exclude };
  }
}

/** A kind without what is written around it. */
const bareOf = (kind: Kind): Kind => (kind.is === 'annotated' || kind.is === 'marked' ? bareOf(kind.of) : kind);

const merged = (all: readonly (Converts | undefined)[]): Record<string, unknown> => {
  const found = new Map<string, Set<string>>();
  for (const each of all) for (const [to, from] of Object.entries(each ?? {})) found.set(to, new Set([...(found.get(to) ?? []), ...from]));
  return found.size === 0 ? {} : { bodyConverts: Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([to, from]) => [to, [...from].sort()])) };
};
