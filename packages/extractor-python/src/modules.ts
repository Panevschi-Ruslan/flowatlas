/**
 * The modules of a service, and what a name imported from one stands for
 * there (P435, P436). A module is walked when it is first asked about, as it
 * runs when it is first imported.
 */
import { isPlain, UNREAD, type ClassInfo, type Meaning, type Reads } from './meaning.js';
import { changedElsewhere, importsIn, importsOf, namesBoundIn } from './scope.js';
import { Survey } from './survey.js';
import { walk, type Expression, type FunctionStatement, type Module } from './syntax/index.js';

/**
 * Libraries nothing of which is an application, a router or a thing that
 * makes one: a `get` of theirs registers no route here. Evidence that a name
 * is something else has to be listed; a library that is not is unread, and a
 * route on something of it is a row. `functools`, `typing` and `importlib` are
 * left out on purpose, since they hand back what they are given.
 */
const ELSEWHERE: ReadonlySet<string> = new Set(
  (
    'aio_pika aiocache aiohttp aiokafka boto3 bottle cachetools celery click collections configparser confluent_kafka diskcache django dogpile falcon flask ' +
    'flask_restful flask_restx flask_smorest hashlib http httpretty httpx json kafka logging mock mocket numpy os pandas pathlib ' +
    'pika prometheus_client pydantic pymongo pytest pytest_mock pyramid queue re redis requests requests_mock respx responses ' +
    'sanic shelve shutil sqlalchemy sqlite3 subprocess threading tornado typer unittest urllib urllib3 vcr'
  ).split(' '),
);

/** Libraries a service often names its own module of settings after: `app/redis.py`, `app/celery.py`. */
const BROKERS: ReadonlySet<string> = new Set(['aio_pika', 'aiokafka', 'celery', 'confluent_kafka', 'faststream', 'kafka', 'pika', 'redis']);

/** Bases that add no method a route could be registered with. */
const BARE_BASES: ReadonlySet<string> = new Set(['abc.ABC', 'typing.Generic', 'typing.Protocol', 'typing.NamedTuple', 'enum.Enum']);

/** Packages whose `*` is known to bring no application and no name one is made by, but for what an import of it is read to bring. */
const PLAIN_STARS: ReadonlySet<string> = new Set(['fastapi', 'starlette', 'typing', 'typing_extensions', 'datetime', 'math', 'dataclasses']);

/** No path is longer; text built up past this is not one. */
const MAX_TEXT = 4096;

export interface Located {
  readonly file: string;
  /** Absent where it is the module itself. */
  readonly name?: string;
}

/** Classes whose fields the environment gives a value over the one written. */
export const SETTINGS: ReadonlySet<string> = new Set(['pydantic_settings.BaseSettings', 'pydantic.BaseSettings', 'pydantic_settings.main.BaseSettings', 'pydantic.v1.BaseSettings']);

const HTTP_EXCEPTION = /^(fastapi|starlette)\.(exceptions\.)?(HTTPException|WebSocketException)$/;

/** Whether a path is that of an exception the framework answers a request with. */
export const isHttpException = (path: string): boolean => HTTP_EXCEPTION.test(path);

/** Imports of imports, followed this far. */
const MAX_STEPS = 8;

/** The classes one search has gone through in vain, with the steps it had left: several bases built on the same ones are many ways to each. */
type Searched = Map<ClassInfo, number>;

/** Whether a class was gone through as far as this before; from now on it was. */
const wasSearched = (searched: Searched, info: ClassInfo, steps: number): boolean => {
  if ((searched.get(info) ?? 0) >= steps) return true;
  searched.set(info, steps);
  return false;
};

/** A path of names and calls is no longer than this. */
const MAX_PATH = 400;

/**
 * What something of a known thing is, `sqlalchemy.create_engine` and
 * `.connect`, or what it gives, `()`. A statement of a thousand lines would
 * name all of them in each (P441): past a length no known path has, it stays.
 */
export const pathOn = (path: string, added: string): string => (path.length > MAX_PATH ? path : `${path}${added}`);

/** The place of the parameter that is all a function ever gives back, `app` in `def configure(app): ...; return app`. */
export const givesOf = ({ parameters, decorators, body, async: later }: FunctionStatement): number | undefined => {
  if (later || decorators.length > 0) return undefined;
  const given = new Set<string | undefined>();
  walk(body, (node) => {
    if (node.kind === 'function' || node.kind === 'class') return false;
    if (node.kind === 'return') given.add(node.value?.kind === 'name' ? node.value.id : undefined);
    if (node.kind === 'other' && node.what.startsWith('Yield')) given.add(undefined);
    return true;
  });
  const [name] = given;
  if (given.size !== 1 || name === undefined || namesBoundIn(body).includes(name)) return undefined;
  const at = parameters.findIndex((each) => each.name === name && each.kind.startsWith('positional'));
  return at === -1 ? undefined : at;
};

const valuesOf = (body: Module['body'], times: ReadonlyMap<string, number>): ReadonlyMap<string, Expression> => {
  const values = new Map<string, Expression>();
  for (const each of body) {
    const [target, value] = each.kind === 'assignment' ? [each.targets.length === 1 ? each.targets[0] : undefined, each.value] : each.kind === 'other' && each.what === 'TypeDefinition' && each.children.length === 2 ? each.children : [];
    if (target?.kind !== 'name' || value === undefined || !('kind' in value)) continue;
    if ((times.get(target.id) ?? 0) === (each.kind === 'assignment' ? 1 : 0)) values.set(target.id, value as Expression);
  }
  return values;
};

/** What a module asks of each library that sends messages: `Redis` of `redis` by `from redis import Redis`, and by `redis.Redis()`. */
const askedOf = (body: Module['body']): ReadonlyMap<string, ReadonlySet<string>> => {
  const asked = new Map<string, Set<string>>();
  const fronts = new Map<string, string>();
  const ask = (library: string, name: string): void => void asked.set(library, (asked.get(library) ?? new Set<string>()).add(name));
  walk(body, (node) => {
    if (node.kind === 'from-import' && node.level === 0) {
      const [library = '', ...rest] = node.module.split('.');
      if (BROKERS.has(library)) for (const name of rest.length > 0 ? rest.slice(0, 1) : node.star ? ['*'] : node.names.map((each) => each.name)) ask(library, name);
    }
    if (node.kind !== 'import') return;
    for (const { name, alias } of node.names) {
      const [library = '', next] = name.split('.');
      if (!BROKERS.has(library)) continue;
      if (next !== undefined) ask(library, next);
      if (alias === undefined || next === undefined) fronts.set(alias ?? library, library);
    }
  });
  if (fronts.size > 0) {
    walk(body, (node) => {
      const library = node.kind === 'attribute' && node.object.kind === 'name' ? fronts.get(node.object.id) : undefined;
      if (library !== undefined && node.kind === 'attribute') ask(library, node.name);
    });
  }
  return asked;
};

const NOTHING: ReadonlySet<string> = new Set();

/** A name of a module. */
export interface Home {
  readonly file: string;
  readonly name: string;
}

/** What the statements of a module bind, its functions and classes left out. */
interface Bound {
  readonly names: ReadonlySet<string>;
  /** How often each of them is bound. */
  readonly times: ReadonlyMap<string, number>;
  /** The paths each is imported by, in the order they are written. */
  readonly imports: ReadonlyMap<string, readonly string[]>;
  /** The names a function of the module gives something else. */
  readonly changed: ReadonlySet<string>;
  readonly stars: readonly string[];
  readonly gives: ReadonlyMap<string, number>;
  readonly shown: ReadonlySet<string> | undefined;
  readonly values: ReadonlyMap<string, Expression>;
}

export class Modules {
  /** `app/api/__init__.py` as `app/api`, and `main.py` as `main`. */
  readonly #files = new Map<string, string>();
  /** The same paths, by the last part of each. */
  readonly #ends = new Map<string, string[]>();
  /** Every name a module of the service could be imported by the front of. */
  readonly #names = new Set<string>();
  readonly #meanings = new Map<string, (name: string) => Meaning>();
  readonly #located = new Map<string, readonly Located[]>();
  readonly #bound = new Map<string, Bound>();
  readonly #mixed = new Map<string, boolean>();
  readonly #starred = new Map<string, readonly string[] | undefined>();
  readonly #mayBind = new Map<string, boolean>();
  /** The names each file asks of a library that sends messages. */
  readonly #asked = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
  readonly #reads = new Map<string, Reads>();
  /** Whether a module of the service, by its path, is what Python finds under the name of a library. */
  readonly #hiding = new Map<string, boolean>();
  /** The value written for each setting that part of an address was read from. */
  readonly settingTexts = new Map<string, string>();
  /** For each setting an address was read from, what the environment calls it. */
  readonly environmentNames = new Map<string, readonly string[]>();
  readonly survey = new Survey((path, file) => this.locate(path, file));
  /** Walks a module of the service, unless it was, or is being. */
  run: (file: string) => void = () => undefined;

  constructor(files: readonly string[]) {
    for (const file of files) {
      const path = file.replace(/\.py$/, '').replace(/(^|\/)__init__$/, '');
      this.#files.set(path, file);
      const end = path.slice(path.lastIndexOf('/') + 1);
      const had = this.#ends.get(end);
      if (had === undefined) this.#ends.set(end, [path]);
      else had.push(path);
      for (const part of path.split('/')) this.#names.add(part);
    }
  }

  /** The names a file binds, known of every file before any is walked. */
  declare(file: string, module: Module): void {
    const { body } = module;
    this.survey.add(file, module);
    const stars = importsIn(body).flatMap((each) => (each.kind === 'from-import' && each.star ? ['.'.repeat(each.level) + each.module] : []));
    const names = namesBoundIn(body);
    const times = new Map<string, number>();
    for (const name of names) times.set(name, (times.get(name) ?? 0) + 1);
    const gives = new Map<string, number>();
    for (const each of body) {
      const at = each.kind === 'function' && times.get(each.name) === 1 ? givesOf(each) : undefined;
      if (each.kind === 'function' && at !== undefined) gives.set(each.name, at);
    }
    const asked = askedOf(body);
    if (asked.size > 0) this.#asked.set(file, asked);
    const imports = new Map<string, string[]>();
    for (const [name, path] of importsIn(body).flatMap(importsOf)) imports.set(name, [...(imports.get(name) ?? []), path]);
    this.#bound.set(file, { names: new Set(names), times, imports, changed: imports.size + stars.length === 0 ? NOTHING : changedElsewhere(body), stars, gives, shown: shownBy(body), values: valuesOf(body, times) });
  }

  /**
   * Whether a module gives a name by an import and by something else as well:
   * another import, a value, an `import *` that may have it. Which of them it
   * is depends on the line and the branch, so nobody goes on through one of
   * them, and it is asked of the module itself.
   */
  isMixed(file: string, name: string): boolean {
    const key = `${file}\n${name}`;
    const known = this.#mixed.get(key) ?? this.#findMixed(file, name);
    this.#mixed.set(key, known);
    return known;
  }

  #findMixed(file: string, name: string): boolean {
    const bound = this.#bound.get(file);
    if (bound === undefined) return false;
    const times = bound.times.get(name) ?? 0;
    const stars = bound.stars.filter((star) => this.starBrings(star, name, file) !== 'not');
    if (stars.length > 0) return times + stars.length > 1 || bound.changed.has(name);
    const imports = bound.imports.get(name) ?? [];
    if (imports.length === 0) return false;
    // `app.names` and `.names` are one module, and the same thing imported twice is that thing.
    return times > imports.length || bound.changed.has(name) || new Set(imports.length === 1 ? imports : imports.map((path) => this.#placeOf(path, file))).size > 1;
  }

  #placeOf(path: string, file: string): string {
    const [at, more] = this.locate(path, file);
    return at === undefined || more !== undefined ? path : `${at.file}\n${at.name ?? ''}`;
  }

  /** Whether `from module import *` in a file has this name: `may` where that is not all read. */
  starBrings(module: string, name: string, file: string, asked = new Set<string>()): 'brings' | 'may' | 'not' {
    const [source, more] = this.locate(module, file);
    const bound = source === undefined || source.name !== undefined || more !== undefined ? undefined : this.#bound.get(source.file);
    if (source === undefined || bound === undefined) return this.mayStarBind(module, name, file) ? 'may' : 'not';
    if (asked.has(source.file)) return 'not';
    asked.add(source.file);
    if (bound.shown !== undefined) return bound.shown.has(name) ? 'brings' : 'not';
    // An `__all__` that is put together says which of the names it shows, and is not read.
    const isOpen = bound.names.has('__all__');
    if (name.startsWith('_') && !isOpen) return 'not';
    const all = bound.names.has(name) ? ['brings' as const] : bound.stars.map((star) => this.starBrings(star, name, source.file, asked));
    if (all.includes('brings')) return isOpen ? 'may' : 'brings';
    return all.includes('may') ? 'may' : 'not';
  }

  /** The import a name of a module is, where it is one. What a function imports is a name of that function alone. */
  #importedAs(file: string, name: string): string | undefined {
    const bound = this.#bound.get(file);
    if (bound === undefined) return undefined;
    if (bound.names.has(name) || bound.stars.length === 0) return bound.imports.get(name)?.at(-1);
    // `from module import *` brings it as if it were named, where that is certain.
    const [star, more] = bound.stars.filter((each) => this.starBrings(each, name, file) !== 'not');
    return star === undefined || more !== undefined || this.starBrings(star, name, file) !== 'brings' ? undefined : `${star}${star.endsWith('.') ? '' : '.'}${name}`;
  }

  readBy(file: string, reads: Reads): void {
    this.#reads.set(file, reads);
  }

  readsOf(file: string): Reads | undefined {
    this.run(file);
    return this.#reads.get(file);
  }

  valueOf(file: string, path: string, steps = MAX_STEPS): { readonly value: Expression; readonly file: string; readonly name: string } | undefined {
    const [front = '', ...rest] = path.split('.');
    if (this.isMixed(file, front)) return undefined;
    const own = rest.length === 0 ? this.#bound.get(file)?.values.get(front) : undefined;
    if (own !== undefined) return { value: own, file, name: front };
    const imported = this.#importedAs(file, front);
    if (imported === undefined || steps === 0) return undefined;
    const [at, more] = this.locate([imported, ...rest].join(imported.endsWith('.') ? '' : '.'), file);
    return at?.name === undefined || more !== undefined ? undefined : this.valueOf(at.file, at.name, steps - 1);
  }

  /** The module a name is of, however often it is given a value there: the first on the way that gives it by more than an import. */
  homeOf(file: string, path: string, steps = MAX_STEPS): Home | undefined {
    const [front = '', ...rest] = path.split('.');
    if (this.isMixed(file, front)) return rest.length === 0 ? { file, name: front } : undefined;
    const imported = this.#importedAs(file, front);
    if (imported === undefined) return rest.length === 0 && this.#bound.get(file)?.names.has(front) === true ? { file, name: front } : undefined;
    return steps === 0 ? undefined : this.homeAt([imported, ...rest].join(imported.endsWith('.') ? '' : '.'), file, steps - 1);
  }

  /** The same of what an import brings. */
  homeAt(path: string, file: string, steps = MAX_STEPS): Home | undefined {
    const [at, more] = this.locate(path, file);
    if (at !== undefined) return at.name === undefined || more !== undefined ? undefined : this.homeOf(at.file, at.name, steps);
    // `kit.jobs.app`, where `kit` itself imports the module `jobs`.
    const cut = path.lastIndexOf('.');
    const [on, other] = cut > 0 && steps > 0 ? this.locate(path.slice(0, cut), file) : [];
    if (on?.name === undefined || other !== undefined || this.isMixed(on.file, on.name)) return undefined;
    const imported = this.#importedAs(on.file, on.name);
    return imported === undefined ? undefined : this.homeAt(`${imported}${imported.endsWith('.') ? '' : '.'}${path.slice(cut + 1)}`, on.file, steps - 1);
  }

  /** Every home a path may have, where its front is imported from one place or another. */
  homesOf(file: string, path: string): readonly Home[] {
    const [front = '', ...rest] = path.split('.');
    const present = (home: Home | undefined): readonly Home[] => (home === undefined ? [] : [home]);
    if (rest.length === 0 || !this.isMixed(file, front)) return present(this.homeOf(file, path));
    return (this.#bound.get(file)?.imports.get(front) ?? []).flatMap((imported) => present(this.homeAt([imported, ...rest].join(imported.endsWith('.') ? '' : '.'), file)));
  }

  /** {@link givesOf} for a function imported from a module of the service. */
  givesAt(path: string, file: string): number | undefined {
    const all = this.locate(path, file).map((at) => (at.name === undefined ? undefined : this.#bound.get(at.file)?.gives.get(at.name)));
    return new Set(all).size === 1 ? all[0] : undefined;
  }

  /**
   * The module a dotted path is, or the name of one it is: more than one where
   * the source does not say which, and none where it is of another package.
   *
   * An absolute import is looked for from a directory on the program's path,
   * which is one the importing file is under. The nearest is taken, a directory
   * that is a package itself last, since what is in a package is not imported
   * by its bare name. Under none of them (`src/`, a script beside the package)
   * it may be any that fits.
   */
  locate(path: string, file: string): readonly Located[] {
    const key = `${file}\n${path}`;
    const known = this.#located.get(key);
    if (known !== undefined) return known;
    const found = this.#locate(path, file);
    this.#located.set(key, found);
    return found;
  }

  #locate(path: string, file: string): readonly Located[] {
    const dots = /^\.*/.exec(path)?.[0].length ?? 0;
    const parts = path.slice(dots).split('.').filter((part) => part !== '');
    const around = file.split('/').slice(0, -1);
    const present = (each: Located | undefined): Located[] => (each === undefined ? [] : [each]);
    if (dots > 0) return dots - 1 > around.length ? [] : present(this.#under(around.slice(0, around.length - dots + 1), parts, file));

    const roots = Array.from({ length: around.length + 1 }, (_, up) => around.slice(0, around.length - up));
    const isPackage = (root: readonly string[]): boolean => this.#files.get(root.join('/'))?.endsWith('__init__.py') === true;
    const isBroker = BROKERS.has(parts[0] ?? '');
    const mayBeFrom = (root: readonly string[]): boolean => !isBroker || this.#isRootWith(root, parts[0] ?? '');
    const above = [...roots.filter((each) => !isPackage(each)), ...roots.filter(isPackage)].filter(mayBeFrom).flatMap((root) => present(this.#under(root, parts, file)));
    // `import requests` is of a module: what a package around this file binds under the name is no answer.
    const nearest = above.filter((each) => parts.length > 1 || each.name === undefined).find((each) => each.file !== file) ?? above.find((each) => parts.length > 1 || each.name === undefined);
    const isLibrary = PLAIN_STARS.has(parts[0] ?? '') || ELSEWHERE.has(parts[0] ?? '');
    // `import redis.asyncio` in the service's own `redis.py` is of the library, and so is one of a name the file beside it does not have.
    const isMistaken = isBroker && nearest !== undefined && (nearest.file === file || (nearest.name !== undefined && this.#bound.get(nearest.file)?.names.has(nearest.name) !== true));
    if (nearest !== undefined && !isMistaken) return [nearest];

    // A file further in that is called like a known library, `kit/sqlalchemy.py`, is not what `import sqlalchemy` brings.
    if (isLibrary || isBroker) return [];

    const tails = parts.length > 1 ? [parts, parts.slice(0, -1)] : [parts];
    const below = new Set(
      tails.flatMap((tail) => {
        const end = `/${tail.join('/')}`;
        return (this.#ends.get(tail.at(-1) ?? '') ?? []).filter((each) => each.endsWith(end)).map((each) => each.slice(0, -end.length));
      }),
    );
    const found = [...below].flatMap((root) => present(this.#under(root.split('/'), parts, file)));
    if (found.length > 0) return found;

    // The service's own directory may be the package: `catalog.main` is `main.py` in `catalog/`.
    const rest = parts.slice(1);
    if (rest.length === 0) return [];
    // `settings.settings.topic` goes on from the thing `settings.py` has under its own name, and is not the `topic` of that module.
    const isOfThing = roots.some((root) => this.#bound.get(this.#files.get([...root, parts[0] ?? ''].join('/')) ?? '')?.names.has(rest[0] ?? '') === true);
    if (isOfThing) return [];
    const own = this.#under([], rest, file);
    return rest.length === 1 && own?.name !== undefined ? [] : present(own);
  }

  /**
   * Whether a directory is one Python looks in for an absolute import, with a
   * module of this name in it: the only place where one of the service's own
   * comes before the library. A package is none, nor is a directory something
   * is imported through (`app` of `from app.jobs import expire`), nor one whose
   * module imports that library itself.
   */
  #isRootWith(root: readonly string[], library: string): boolean {
    const own = [...root, library].join('/');
    const known = this.#hiding.get(own);
    if (known !== undefined) return known;
    const file = this.#files.get(own);
    const hides =
      file !== undefined &&
      this.#files.get(root.join('/'))?.endsWith('__init__.py') !== true &&
      !this.survey.pathsOf(file).some((path) => path.split('.')[0] === library) &&
      !this.#isAskedForMore(root, library, file) &&
      !root.some((_, i) => this.#isImportedThrough(root.slice(i), root));
    this.#hiding.set(own, hides);
    return hides;
  }

  /** Whether a file in a directory asks a module there for a name it does not have, `redis.Redis`: then it is the library that is meant. */
  #isAskedForMore(root: readonly string[], library: string, own: string): boolean {
    const bound = this.#bound.get(own);
    if (bound === undefined || bound.stars.length > 0) return false;
    const under = [...root, ''].join('/');
    const has = (name: string): boolean => name === '*' || bound.names.has(name) || bound.changed.has(name) || this.#files.has([...root, library, name].join('/'));
    return [...this.#asked].some(([file, asked]) => file !== own && file.startsWith(under) && [...(asked.get(library) ?? [])].some((name) => !has(name)));
  }

  /**
   * The module of this service that is taken for a library in a file, where
   * nothing but the two standing side by side says so: `redis.py` beside
   * `main.py`, in a directory Python looks in when it runs that file by its
   * path and not when it is started from above. Another import that is only
   * found in there says that it does.
   */
  takenFor(library: string, file: string): string | undefined {
    const [at] = BROKERS.has(library) ? this.locate(library, file) : [];
    // `redis.py`, or the package `redis/__init__.py`; one at the top of the service is found however it is started.
    const own = at === undefined || at.name !== undefined ? '' : at.file.replace(/(?:\/__init__)?\.py$/, '');
    const root = own.slice(0, Math.max(0, own.lastIndexOf('/')));
    if (at === undefined || root === '') return undefined;
    const isShown = this.survey.paths.some((path) => {
      const [top = ''] = path.split('.');
      return top !== '' && top !== library && this.#files.has(`${root}/${top}`) && !this.#files.has(top);
    });
    return isShown ? undefined : at.file;
  }

  #isImportedThrough(end: readonly string[], root: readonly string[]): boolean {
    const own = end.join('.');
    return this.survey.paths.some((path) => {
      // `import app.jobs` is known as `app`; `app/app.py` may be that as well.
      if (path === own) return !this.#files.has([...root, ...end].join('/'));
      return path.startsWith(`${own}.`) && this.#files.has([...root, path.slice(own.length + 1).split('.')[0] ?? ''].join('/'));
    });
  }

  /** What the parts are under one directory. A name a package gives itself is that, and not the module called the same. */
  #under(root: readonly string[], parts: readonly string[], from: string): Located | undefined {
    const whole = this.#files.get([...root, ...parts].join('/'));
    const name = parts.at(-1);
    const parent = name === undefined ? undefined : this.#files.get([...root, ...parts.slice(0, -1)].join('/'));
    const named = parent === undefined || name === undefined ? undefined : { file: parent, name };
    if (whole === undefined) return named;
    return named !== undefined && parent !== from && this.#bound.get(named.file)?.names.has(named.name) === true ? named : { file: whole };
  }

  /** What `from module import *` brings, where that is all known: a module of this service with no star of its own that is not. */
  starred(module: string, file: string, steps = MAX_STEPS): readonly string[] | undefined {
    // Modules that take all of each other are come by in as many ways as there are paths through them.
    const key = `${steps} ${file}\n${module}`;
    if (!this.#starred.has(key)) this.#starred.set(key, this.#findStarred(module, file, steps));
    return this.#starred.get(key);
  }

  #findStarred(module: string, file: string, steps: number): readonly string[] | undefined {
    const sources = this.locate(module, file);
    const [source] = sources;
    const bound = source === undefined || source.name !== undefined || sources.length !== 1 ? undefined : this.#bound.get(source.file);
    if (source === undefined || bound === undefined || steps === 0) return undefined;
    if (bound.shown !== undefined) return [...bound.shown];
    const more = bound.stars.map((star) => (PLAIN_STARS.has(star.split('.')[0] ?? '') ? [] : this.starred(star, source.file, steps - 1)));
    if (more.some((each) => each === undefined)) return undefined;
    return [...new Set([...bound.names, ...more.flatMap((each) => each ?? [])])].filter((name) => !name.startsWith('_'));
  }

  /** Whether `from module import *` may bind this name. */
  mayStarBind(module: string, name: string, file: string, steps = MAX_STEPS): boolean {
    const key = `${steps} ${name} ${file}\n${module}`;
    const known = this.#mayBind.get(key) ?? this.#findMayBind(module, name, file, steps);
    this.#mayBind.set(key, known);
    return known;
  }

  #findMayBind(module: string, name: string, file: string, steps: number): boolean {
    const [top = ''] = module.split('.');
    if (PLAIN_STARS.has(top) || this.isElsewhere(module)) return false;
    const sources = this.locate(module, file).filter((each) => each.name === undefined);
    if (sources.length === 0 || steps === 0) return true;
    return sources.some((source) => {
      const bound = this.#bound.get(source.file);
      return bound === undefined || bound.names.has(name) || bound.stars.some((star) => this.mayStarBind(star, name, source.file, steps - 1));
    });
  }

  /** What the names of a file mean once it has run. */
  record(file: string, meaningOf: (name: string) => Meaning): void {
    this.#meanings.set(file, meaningOf);
  }

  isElsewhere(path: string): boolean {
    const [top = ''] = path.split('.');
    return ELSEWHERE.has(top) && !this.#names.has(top);
  }

  isBareBase(path: string): boolean {
    return BARE_BASES.has(path) || this.isElsewhere(path);
  }

  /** What an import stands for in the module it is from; the import itself where that is not read, or is one of several. */
  follow(meaning: Meaning): Meaning {
    const all = this.followAll(meaning);
    const [only] = all;
    return all.length === 1 && only !== undefined ? only : meaning;
  }

  /** The same, of every module the import may be from. */
  followAll(meaning: Meaning, steps = MAX_STEPS): readonly Meaning[] {
    if (meaning.kind === 'field' && steps > 0) {
      const found = this.attributeOf(this.follow(meaning.on), meaning.name);
      return found === undefined || found.kind === 'field' ? [meaning] : this.followAll(found, steps - 1);
    }
    if (meaning.kind !== 'import' || steps === 0) return [meaning];
    const { path, file } = meaning;
    const all = this.locate(path, file);
    if (all.length === 0) {
      // `shop.settings.settings.PREFIX`: what is asked of the thing the front of it is.
      const [, front, name] = /^(.*[^.])\.([^.]+)$/.exec(path) ?? [];
      if (front === undefined || name === undefined) return [meaning];
      return this.followAll({ kind: 'import', path: front, file }, steps - 1).map((on) => (on.kind === 'import' ? meaning : (this.attributeOf(on, name) ?? UNREAD)));
    }
    return all.flatMap((at): readonly Meaning[] => {
      if (at.name === undefined || at.file === file || this.survey.isSet(at.file, at.name)) return [meaning];
      this.run(at.file);
      const there = this.#meanings.get(at.file)?.(at.name);
      if (there === undefined || there.kind === 'unread') return [meaning];
      return this.followAll(there, steps - 1);
    });
  }

  /** Whether a dotted path is of another package, and of no module here. */
  isOutside({ path, file }: Extract<Meaning, { kind: 'import' }>): boolean {
    if (path.startsWith('.')) return false;
    for (let end = path.length; end > 0; end = path.lastIndexOf('.', end - 1)) if (this.locate(path.slice(0, end), file).length > 0) return false;
    return true;
  }

  /** What a thing keeps under a name; `undefined` where that was not read. */
  attributeOf(on: Meaning, name: string): Meaning | undefined {
    switch (on.kind) {
      case 'import':
        return { kind: 'import', path: pathOn(on.path, on.path.endsWith('.') ? name : `.${name}`), file: on.file };
      case 'instance': {
        const own = on.handed?.get(name) ?? on.fields?.get(name) ?? (on.fields === undefined ? this.#anyone(on, name) : undefined);
        if (own !== undefined) return own;
        const of = this.follow(on.of);
        if (of.kind !== 'class') return undefined;
        // An object nobody was seen making keeps what its class gives it, which may not have been read yet.
        return this.#boundTo(on, this.memberOf(of.info, name)) ?? { kind: 'field', on, name };
      }
      case 'class': {
        const member = this.memberOf(on.info, name);
        return member?.kind === 'text' && this.#isA(on.info, (path) => path === 'enum.Enum') ? { kind: 'instance', of: on, handed: new Map([['value', member]]) } : member;
      }
      case 'super':
        return this.#boundTo(on.self, this.#ofBases(on.of, name, MAX_STEPS));
      case 'text':
      case 'number':
        return name === 'value' ? on : undefined;
      default:
        return undefined;
    }
  }

  /** What an object keeps where only an annotation says what it is. */
  #anyone(on: Extract<Meaning, { kind: 'instance' }>, name: string): Meaning | undefined {
    const of = this.follow(on.of);
    if (of.kind !== 'class') return undefined;
    const own = of.info.anyone.get(name);
    if (own !== undefined) return own;
    for (const each of of.info.bases) {
      const base = this.follow(each);
      const found = base.kind === 'class' ? this.#anyone({ kind: 'instance', of: base }, name) : undefined;
      if (found !== undefined) return found;
    }
    return undefined;
  }

  #boundTo(self: Meaning | undefined, member: Meaning | undefined): Meaning | undefined {
    if (member?.kind !== 'function' || self === undefined || member.info.marks.includes('staticmethod')) return member;
    return { ...member, self };
  }

  /** Whether a thing is the environment's to decide: a class of settings, or an object of one. */
  isSettings(meaning: Meaning): boolean {
    const found = this.follow(meaning);
    const of = found.kind === 'instance' ? this.follow(found.of) : found;
    return of.kind === 'class' && this.#isA(of.info, (path) => SETTINGS.has(path));
  }

  /** `users.get`, where `users` is a module here: the function of it, and no method that registers a route. */
  called(meaning: Meaning): Meaning {
    const found = this.follow(meaning);
    if (found.kind !== 'method') return found;
    const on = this.follow(found.on);
    if (on.kind !== 'import' || this.isOutside(on)) return found;
    const member = this.follow(this.attributeOf(on, found.name) ?? UNREAD);
    return member.kind === 'function' || member.kind === 'class' || member.kind === 'instance' ? member : found;
  }

  /** What a dotted name written in a file stands for once the file has run. */
  namedIn(file: string, path: string): Meaning {
    const [front = '', ...rest] = path.split('.');
    const imported = this.isMixed(file, front) ? undefined : this.#importedAs(file, front);
    const first: Meaning = imported === undefined ? (this.#meanings.get(file)?.(front) ?? UNREAD) : { kind: 'import', path: imported, file };
    return this.follow(rest.reduce<Meaning>((on, name) => this.attributeOf(this.follow(on), name) ?? UNREAD, first));
  }

  /** What a class has under a name, itself or from a class of this service it is built on. */
  memberOf(info: ClassInfo, name: string, steps = MAX_STEPS, searched: Searched = new Map()): Meaning | undefined {
    const own = info.member(name);
    if (own === undefined) return this.#ofBases(info, name, steps, searched);
    if (own.kind === 'function') return own;
    // Every answer has a `status_code` somebody sets: that says nothing of an exception's.
    if (this.survey.isGiven(name) && !(name === 'status_code' && (this.isBuiltOn(info, isHttpException) || this.#isException(info)))) return UNREAD;
    if (own.kind === 'number' && this.#isA(info, (path) => SETTINGS.has(path))) return UNREAD;
    if (own.kind !== 'text' || !this.#isA(info, (path) => SETTINGS.has(path))) return own;
    const setting = `${info.name}.${name}`;
    this.environmentNames.set(setting, this.#environmentNamesOf(info, name));
    this.settingTexts.set(setting, own.text);
    return { ...own, assumed: [setting] };
  }

  /** Whether a class is an exception, by the names of what it is built on. */
  #isException({ statement, bases }: ClassInfo, steps = MAX_STEPS): boolean {
    return statement.bases.some((each, i) => {
      if (each.kind === 'name' && /^(Base)?Exception$|^[A-Z]\w*Error$/.test(each.id)) return true;
      const base = this.follow(bases[i] ?? UNREAD);
      return base.kind === 'class' && steps > 0 && this.#isException(base.info, steps - 1);
    });
  }

  /** What the environment calls a field: another name it is given, or its own behind the prefix of the class. */
  #environmentNamesOf(info: ClassInfo, name: string): readonly string[] {
    const other: string[] = [];
    for (const each of info.statement.body) {
      if (each.kind !== 'assignment' || each.value?.kind !== 'call' || !each.targets.some((target) => target.kind === 'name' && target.id === name)) continue;
      walk(each.value.keywords.flatMap((given) => (given.name === 'alias' || given.name === 'validation_alias' || given.name === 'env' ? [given.value] : [])), (node) => {
        if (node.kind === 'string') other.push(node.value);
      });
    }
    return other.length > 0 ? other : [`${this.#prefixOf(info)}${name}`];
  }

  /** `SettingsConfigDict(env_prefix="SHOP_")`, or the same in a `class Config`. */
  #prefixOf(info: ClassInfo, steps = MAX_STEPS): string {
    let prefix: string | undefined;
    walk(info.statement.body, (node) => {
      const said =
        node.kind === 'call'
          ? node.keywords.find(({ name }) => name === 'env_prefix')?.value
          : node.kind === 'assignment' && node.targets.some((target) => target.kind === 'name' && target.id === 'env_prefix')
            ? node.value
            : node.kind === 'dict'
              ? node.entries.find(({ key }) => key?.kind === 'string' && key.value === 'env_prefix')?.value
              : undefined;
      if (said?.kind === 'string') prefix ??= said.value;
    });
    if (prefix !== undefined || steps === 0) return prefix ?? '';
    for (const each of info.bases) {
      const base = this.follow(each);
      const found = base.kind === 'class' ? this.#prefixOf(base.info, steps - 1) : '';
      if (found !== '') return found;
    }
    return '';
  }

  #ofBases(info: ClassInfo, name: string, steps: number, searched: Searched = new Map()): Meaning | undefined {
    if (wasSearched(searched, info, steps)) return undefined;
    for (const each of info.bases) {
      const base = this.follow(each);
      // What a base that is not read has comes before what the next one has.
      if (base.kind !== 'class') {
        if (base.kind === 'import' && this.isBareBase(base.path)) continue;
        return undefined;
      }
      const found = this.memberOf(base.info, name, steps - 1, searched);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  /** Whether a class is built on something that is not read, which may have any method. */
  isOpen(info: ClassInfo, steps = MAX_STEPS, searched: Searched = new Map()): boolean {
    if (steps === 0) return true;
    if (wasSearched(searched, info, steps)) return false;
    return info.bases.some((each) => {
      const base = this.follow(each);
      if (base.kind === 'class') return this.isOpen(base.info, steps - 1, searched);
      return base.kind !== 'import' || !this.isBareBase(base.path);
    });
  }

  /** Whether a class is built on something imported by one of these paths, at any depth. */
  isBuiltOn(info: ClassInfo, test: (path: string) => boolean): boolean {
    return this.#isA(info, test);
  }

  #isA(info: ClassInfo, test: (path: string) => boolean, steps = MAX_STEPS, searched: Searched = new Map()): boolean {
    if (wasSearched(searched, info, steps)) return false;
    return info.bases.some((each) => {
      const base = this.follow(each);
      if (base.kind === 'import') return test(base.path);
      return base.kind === 'class' && this.#isA(base.info, test, steps - 1, searched);
    });
  }

  /** The text a thing is, once every part of it is read, and the settings that may replace some of it. */
  textOf(meaning: Meaning, steps = MAX_STEPS): { readonly text: string; readonly assumed: readonly string[] } | undefined {
    if (steps === 0) return undefined;
    const found = this.follow(meaning);
    if (found.kind === 'text') return { text: found.text, assumed: found.assumed ?? [] };
    if (found.kind !== 'sum') return undefined;
    let text = '';
    const assumed: string[] = [];
    for (const part of found.parts) {
      const read = this.textOf(part, steps - 1);
      if (read === undefined) return undefined;
      text += read.text;
      if (text.length > MAX_TEXT) return undefined;
      assumed.push(...read.assumed);
    }
    return { text, assumed: [...new Set(assumed)] };
  }

  /**
   * Whether a thing is known not to register a route by this method: another
   * library's, or of a class of this service that has the method itself.
   */
  isElse(of: Meaning, method: string): boolean {
    return this.followAll(of).every((meaning) => {
      switch (meaning.kind) {
        case 'function':
          return !meaning.info.decorated;
        case 'import':
          return this.isElsewhere(meaning.path);
        case 'class':
          return !meaning.open && meaning.own.has(method);
        case 'instance':
          // What a function of the service gives back is not read, so only a class or a library says.
          return this.followAll(meaning.of).every((maker) => (maker.kind === 'class' || maker.kind === 'import') && this.isElse(maker, method));
        default:
          return isPlain(meaning);
      }
    });
  }
}

/** The names of `__all__`, where it is written out. */
const shownBy = (body: Module['body']): ReadonlySet<string> | undefined => {
  let shown: ReadonlySet<string> | undefined;
  for (const each of body) {
    if (each.kind !== 'assignment' || !each.targets.some((target) => target.kind === 'name' && target.id === '__all__')) continue;
    const { value } = each;
    const names = value?.kind === 'list' || value?.kind === 'tuple' ? value.items.flatMap((item) => (item.kind === 'string' ? [item.value] : [])) : undefined;
    shown = names === undefined || (value !== undefined && 'items' in value && value.items.length !== names.length) ? undefined : new Set(names);
  }
  return shown;
};
