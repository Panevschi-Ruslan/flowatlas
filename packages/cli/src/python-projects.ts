/**
 * Which directories are Python services, for `init`, `link` and `doctor`
 * (P437), and what is said of the ones that are not.
 *
 * Told by the manifest only (`python-manifest.ts`): a scan of code would make
 * `init` slow, and guess. A project that declares FastAPI is a service. Any
 * other is named with the way it can still join, by the document it is
 * described with, because silence is what made the gap hard to see. Where a
 * `package.json` is there too, what it says decides, as it always did.
 */
import { existsSync, readdirSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { refusedSubmodulesOf } from '@flowatlas/core';
import { readPythonManifest, type PythonManifest } from './python-manifest.js';
import { submodulesUnder } from './submodules-under.js';

/** The type a configuration gives a service the Python reader reads. */
export const PYTHON_SERVICE_TYPE = 'fastapi';

/** The distributions that hold the framework this reads. */
const READ: readonly string[] = ['fastapi', 'fastapi-slim'];

/** The frameworks nothing here reads, the more telling first: each is a dependency by its own name. */
const UNREAD: readonly string[] = ['django', 'flask', 'starlette'];

/** What a Python project is called when its manifest names no framework. */
const PLAIN = 'python';

export interface PythonProject {
  readonly dir: string;
  readonly name: string;
  readonly manifest: PythonManifest;
  /** `fastapi`, `django`, `flask`, `starlette`, or `python`. */
  readonly framework: string;
  /** Whether there is a reader for it. */
  readonly isRead: boolean;
}

/** The Python project a directory is, by its manifest; undefined where it holds none. */
export const pythonProjectAt = (dir: string): PythonProject | undefined => {
  const manifest = readPythonManifest(dir);
  if (manifest === undefined) return undefined;
  const isRead = READ.some((name) => manifest.dependencies.has(name));
  const framework = isRead ? PYTHON_SERVICE_TYPE : (UNREAD.find((name) => manifest.dependencies.has(name)) ?? PLAIN);
  return { dir, name: manifest.name ?? basename(dir), manifest, framework, isRead };
};

/** `requirements.txt`, and for one whose dependencies are in code, that it was not read. */
const frameworkSaid = ({ framework, manifest }: PythonProject): string => {
  if (framework !== PLAIN) return `${framework}, by its ${manifest.file}`;
  const [unreadable] = manifest.unreadable;
  if (unreadable !== undefined) return `Python; ${unreadable}`;
  return manifest.file === 'setup.py' ? 'Python, by its setup.py, which is code and is not read' : `Python, and its ${manifest.file} declares no framework this reads`;
};

/**
 * A name no service in `taken` has, which then holds it: the one given, else
 * the same with `-api`, and a number where that is taken too. A second service
 * of one directory starts at `-api`. Every name written or suggested here goes
 * through this, since two services of one name are refused.
 */
export const freeName = (name: string, taken: Set<string>, isSecond = false): string => {
  let free = isSecond ? `${name}-api` : name;
  for (let nth = isSecond ? 2 : 1; taken.has(free); nth += 1) free = nth === 1 ? `${name}-api` : `${name}-api-${nth}`;
  taken.add(free);
  return free;
};

/** The entry of the configuration that joins a service by its document. */
export const documentAdvice = (name: string): string =>
  `{ "name": ${JSON.stringify(name)}, "document": { "kind": "openapi", "path": "<its OpenAPI document>" } }`;

/** What `init` says of a Python project nothing reads. */
const unreadPythonLine = (project: PythonProject, repo: string, taken: Set<string>): string =>
  `Not read: ${project.name}  ${repo}  (${frameworkSaid(project)}). To join it, describe it in services by its OpenAPI document: ${documentAdvice(freeName(project.name, taken))}.`;

/** Why `link` refuses such a project, and what to do instead; `names` are the services there are. */
export const unreadPythonRefusal = (project: PythonProject, names: Iterable<string>): { message: string; hint: string } => {
  const name = freeName(project.name, new Set(names));
  return {
    message: `${project.dir} is a Python project nothing here reads (${frameworkSaid(project)})`,
    hint:
      `Of Python, only FastAPI services are read. Any service that has an OpenAPI document can join by it: write ${documentAdvice(name)} in services.` +
      (project.manifest.file === 'setup.py' || project.framework === PLAIN
        ? ` If it is a FastAPI service all the same, write { "name": ${JSON.stringify(name)}, "repo": "<its directory>", "type": "${PYTHON_SERVICE_TYPE}" } by hand.`
        : ''),
  };
};

/** A line for each manifest of a directory that could not be read. */
const unreadableLines = (manifest: PythonManifest, repo: string): string[] =>
  manifest.unreadable.map((each) => `${repo}: ${each}. What it declares is not known; its other files were read.`);

/** What is said of a directory whose package.json gives no type, so that its Python manifest does. */
const untypedLine = (project: PythonProject, repo: string): string =>
  `${repo} is read as ${PYTHON_SERVICE_TYPE}, by its ${project.manifest.file}: its package.json names no framework this reads, so what that runs is not read. ` +
  'If that is a service too, add it to services under a second name, with the same repo and a type of its own.';

/** The same where `init` never came to the package.json: it reads one of a repository's root, and this directory is not known to be one. */
const besideUnseenLine = (project: PythonProject, repo: string): string =>
  `${repo} is read as ${PYTHON_SERVICE_TYPE}, by its ${project.manifest.file}. A package.json is there too, and nothing it runs is read: ` +
  'if that is a service, add it to services under a second name, with the same repo and a type of its own.';

/** What is said of a directory another manifest decided for, where a service of this kind is there too; `type` is undefined where nothing reads what it was given. */
const besideLine = (project: PythonProject, repo: string, type: string | undefined, taken: Set<string>): string =>
  `${type === undefined ? `Nothing here reads what the package.json of ${repo} is built on` : `${repo} is read as ${type}`}, and its ${project.manifest.file} declares FastAPI: a FastAPI service is there too. ` +
  `To read it as well, add it to services under a second name: { "name": ${JSON.stringify(freeName(project.name, taken, true))}, "repo": ${JSON.stringify(repo)}, "type": "${PYTHON_SERVICE_TYPE}" }.`;

/** What `build` says of a service whose type has no reader, where its directory is a Python project. */
export const pythonReaderNote = (dir: string): string | undefined => {
  const project = pythonProjectAt(dir);
  if (project === undefined) return undefined;
  return project.isRead
    ? `looks like ${PYTHON_SERVICE_TYPE}; set its type to "${PYTHON_SERVICE_TYPE}"`
    : `${project.framework}, no reader yet; a service with an OpenAPI document can join by it`;
};

/** What a service configured for the Python reader looks like when it was read and has no way in. */
export const pythonLooksLike = (dir: string): string => {
  const project = pythonProjectAt(dir);
  if (project === undefined) return `it is configured as ${PYTHON_SERVICE_TYPE} and has no Python manifest, and none of its files declares a route that reader recognises`;
  return project.isRead
    ? `its ${project.manifest.file} declares FastAPI, and none of its files declares a route that reader recognises`
    : `it is configured as ${PYTHON_SERVICE_TYPE}, and it looks like ${frameworkSaid(project)}`;
};

/* ── Looking into directories ── */

/** Directories never looked into for a service: installed packages, output, and code that shows how something is used. */
const NEVER = new Set([
  ...['node_modules', 'dist', 'build', 'coverage', 'tmp', 'out', 'vendor', 'venv', 'env', 'site-packages', '__pycache__'],
  ...['docs', 'doc', 'examples', 'example', 'samples', 'sample', 'demos', 'demo', 'templates', 'template', 'fixtures', 'test', 'tests', '__tests__'],
]);

const entriesOf = (dir: string): Array<{ name: string; isDirectory: boolean }> => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
};

const foldersOf = (dir: string): string[] =>
  entriesOf(dir).flatMap(({ name, isDirectory }) => (isDirectory && !name.startsWith('.') && !NEVER.has(name) ? [join(dir, name)] : []));

/** How deep under a repository's root a service of its own is looked for: `apps/<name>`, `apps/group/<name>`. */
const DEEPEST = 3;

/**
 * The Python projects below a repository whose own manifest is of another
 * language: `apps/api` beside `apps/web`, which no workspace of packages
 * names. What is below one of them is its own.
 */
export const pythonProjectsBelow = (root: string, passed: ReadonlySet<string>, depth = DEEPEST): PythonProject[] =>
  depth === 0
    ? []
    : foldersOf(root).flatMap((dir) => {
        if (passed.has(dir)) return [];
        const project = pythonProjectAt(dir);
        return project === undefined ? pythonProjectsBelow(dir, passed, depth - 1) : [project];
      });

/** The checked-out submodules below a directory, at any depth, each a repository looked at by itself (R260). */
const checkedOutBelow = (dir: string): string[] => submodulesUnder(dir).flatMap((submodule) => (submodule.checkedOut ? [submodule.dir] : []));

/** The Python projects of one repository: its own and those below it, none inside another of `repositories`. */
const projectsIn = (dir: string, repositories: ReadonlySet<string>): PythonProject[] => {
  const project = pythonProjectAt(dir);
  return [...(project === undefined ? [] : [project]), ...pythonProjectsBelow(dir, repositories)];
};

/** Whether one of a superproject's submodules, of those given, is or holds a FastAPI service (R260). */
export const holdPythonService = (submodules: readonly string[]): boolean => {
  const apart = new Set(submodules);
  return submodules.some((dir) => projectsIn(dir, apart).some(({ isRead }) => isRead));
};

/** Files an application is usually started from. */
const STARTED_FROM: ReadonlySet<string> = new Set(['main.py', 'app.py', 'asgi.py']);
/** Directories a service keeps its package in, which are not the service's own. */
const PACKAGE_DIRECTORY = /^(?:app|src|api)$/;

/**
 * The directories of a project that each hold a file an application is started
 * from, `` for its own and for the ones it keeps its package in; none inside
 * those `passed`.
 */
const startedBelow = (root: string, passed: readonly string[] = []): string[] => {
  const found = new Set<string>();
  const visit = (dir: string, depth: number): void => {
    if (passed.includes(dir)) return;
    if (entriesOf(dir).some(({ name, isDirectory }) => !isDirectory && STARTED_FROM.has(name))) {
      const parts = relative(root, dir).split(sep).filter((part) => part !== '');
      while (parts.length > 0 && PACKAGE_DIRECTORY.test(parts[parts.length - 1] ?? '')) parts.pop();
      found.add(parts.join('/'));
      if (dir !== root) return;
    }
    if (depth > 0) for (const folder of foldersOf(dir)) visit(folder, depth - 1);
  };
  visit(root, DEEPEST + 1);
  return [...found].sort();
};

/** How many such directories a line names. */
const NAMED = 5;

/**
 * The line for a project whose one manifest may cover several services: only
 * the project is offered, since which of its directories are services is not in
 * the manifest.
 */
const coversLine = (project: PythonProject, repo: string, taken: Set<string>, repositories: readonly string[] = checkedOutBelow(project.dir)): string | undefined => {
  const folders = startedBelow(project.dir, repositories).filter((folder) => folder !== '');
  if (folders.length < 2) return undefined;
  const name = freeName(basename(folders[0] ?? ''), taken);
  const more = folders.length > NAMED ? ` and ${folders.length - NAMED} more` : '';
  return (
    `${project.name} (${repo}) is offered as one service: its ${project.manifest.file} is the only manifest looked at, and ${folders.slice(0, NAMED).join(', ')}${more} may each be a service of its own. ` +
    `If they are, put each in services in its place: { "name": ${JSON.stringify(name)}, "repo": ${JSON.stringify(`${repo}/${folders[0] ?? ''}`)}, "type": "${PYTHON_SERVICE_TYPE}" }.`
  );
};

/** What `link` says beside a directory it added: another service there, or several, and a manifest it could not read. `taken` are the names of every service. */
export const pythonLinesOf = (dir: string, repo: string, type: string, unknown: string, taken: Set<string>): string[] => {
  const project = pythonProjectAt(dir);
  if (project === undefined) return [];
  const said = unreadableLines(project.manifest, repo);
  if (!project.isRead) return said;
  if (type !== PYTHON_SERVICE_TYPE) return [...said, besideLine(project, repo, type === unknown ? undefined : type, taken)];
  const covers = coversLine(project, repo, taken);
  return [...said, ...(existsSync(join(dir, 'package.json')) ? [untypedLine(project, repo)] : []), ...(covers === undefined ? [] : [covers])];
};

/* ── What `init` offers ── */

/** One service `init` offers, as far as this file needs to know it. */
interface Offered {
  readonly absPath: string;
  readonly repo: string;
  readonly name: string;
  readonly type: string;
  /** The framework its package.json names that nothing reads. */
  readonly unread?: string;
}

/** What the scan of the packages found, which Python is added to and never changes. */
interface Scanned<T extends Offered> {
  readonly candidates: readonly T[];
}

/** A line about a service, said once the names are settled: `taken` are those of every service written, and what it suggests is added to them. */
export type PythonNote = (taken: Set<string>) => string;

export interface PythonScan {
  /** The directory `init` was pointed at. */
  readonly root: string;
  /** The folders in it that are each looked at as a repository; undefined where the directory is one repository itself. */
  readonly folders: readonly string[] | undefined;
  /** How the configuration writes the path of a directory. */
  readonly repoOf: (dir: string) => string;
  /** The directory of the configuration, which is no service. */
  readonly self: string;
  /** The type of a repository nothing gave away. */
  readonly unknown: string;
  /** The name of a repository of a superproject, told apart from those in `taken` by the folder it is in, and added to them. */
  readonly nameApart: (name: string, dir: string, taken: Set<string>) => string;
}

const isIn = (dir: string, path: string): boolean => path === dir || path.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`);

/** What is said where a project and directories below it each declare FastAPI in a manifest of their own. */
const nestedLine = (project: PythonProject, nested: readonly PythonProject[], takesOuter: boolean, repoOf: (dir: string) => string, taken: Set<string>): string => {
  const outer = `${repoOf(project.dir)} (${project.manifest.file})`;
  const inner = nested.map(({ dir, manifest }) => `${repoOf(dir)} (${manifest.file})`).join(', ');
  const [left] = takesOuter ? nested : [project];
  const entry = left === undefined ? '' : ` To read it on its own as well, add it to services: { "name": ${JSON.stringify(freeName(left.name, taken))}, "repo": ${JSON.stringify(repoOf(left.dir))}, "type": "${PYTHON_SERVICE_TYPE}" }.`;
  return takesOuter
    ? `${outer} and ${inner} each declare FastAPI. ${repoOf(project.dir)} was taken: an application is started from a file of its own (main.py, app.py or asgi.py), and it is read with everything below it.${entry}`
    : `${outer} and ${inner} each declare FastAPI. ${nested.map(({ dir }) => repoOf(dir)).join(', ')} was taken: no file outside it starts an application (main.py, app.py or asgi.py).${entry}`;
};

/**
 * The Python services in what `init` was pointed at, on top of what it found
 * without them (P437). Python only adds: no service offered already goes, moves
 * or gets another name, and the only type that changes is one nothing gave
 * away. A new one goes before the first whose name comes after its own; the
 * list it is put into was ordered before two of one name were told apart, so
 * it is never sorted again.
 */
export const addPython = <T extends Offered>(scanned: Scanned<T>, scan: PythonScan): { candidates: Array<T | Offered>; pythonNotes: PythonNote[]; python: PythonProject[] } => {
  const { root, folders, repoOf, unknown, self, nameApart } = scan;
  const candidates: Array<T | Offered> = [...scanned.candidates];
  const notes: PythonNote[] = [];
  const python: PythonProject[] = [];
  const taken = new Set(candidates.map(({ name }) => name));

  const insert = (added: Offered): void => {
    const next = candidates.findIndex(({ name }) => name > added.name);
    candidates.splice(next < 0 ? candidates.length : next, 0, added);
  };

  const offer = (project: PythonProject, isInSubmodule: boolean): void => {
    const repo = repoOf(project.dir);
    const at = candidates.findIndex(({ absPath }) => absPath === project.dir);
    const own = candidates[at];
    if (own === undefined) {
      // Repositories of one superproject are told apart as those with a package.json are (R260).
      const name = isInSubmodule ? nameApart(project.name, project.dir, taken) : freeName(project.name, taken);
      insert({ absPath: project.dir, repo, name, type: PYTHON_SERVICE_TYPE });
      if (existsSync(join(project.dir, 'package.json'))) notes.push(() => besideUnseenLine(project, repo));
      return;
    }
    // A framework known by name that nothing reads is no reason to call the repository something else.
    if (own.type !== unknown || own.unread !== undefined) {
      notes.push((names) => besideLine(project, repo, own.type === unknown ? undefined : own.type, names));
      return;
    }
    candidates[at] = { ...own, type: PYTHON_SERVICE_TYPE };
    notes.push(() => untypedLine(project, repo));
  };

  /** Offers the services of one repository, and gives the projects there nothing reads; less the submodules in `apart`, which are looked at by themselves: where a file of theirs starts an application, that is not this one. */
  const lookAt = (dir: string, { isRepository, isSubmodule = false, apart = [] }: { isRepository: boolean; isSubmodule?: boolean; apart?: readonly string[] }, passed: ReadonlySet<string>): PythonProject[] => {
    const offered = scanned.candidates.filter(({ absPath }) => isIn(dir, absPath));
    const project = pythonProjectAt(dir);
    // A folder that is nothing yet is not looked into: its own repositories are for a scan of it to find.
    const isLookedInto = isRepository || project !== undefined || offered.some(({ type }) => type !== unknown);
    const below = isLookedInto ? pythonProjectsBelow(dir, passed) : [];
    for (const { dir: of, manifest } of [...(project === undefined ? [] : [project]), ...below]) notes.push(...unreadableLines(manifest, repoOf(of)).map((line) => () => line));

    const nested = below.filter(({ isRead }) => isRead);
    const inSubmodules = project?.isRead === true ? apart.flatMap((each) => projectsIn(each, passed)).filter(({ isRead }) => isRead) : [];
    const takesOuter =
      project?.isRead === true && (nested.length + inSubmodules.length === 0 || startedBelow(dir, [...nested.map((each) => each.dir), ...apart]).length > 0);
    // A submodule is offered whichever way that goes, so it is named only where it is why the outer one is not.
    const others = takesOuter ? nested : [...nested, ...inSubmodules];
    if (project?.isRead === true && others.length > 0) notes.push((names) => nestedLine(project, others, takesOuter, repoOf, names));
    if (takesOuter) {
      offer(project, isSubmodule);
      if (nested.length === 0) notes.push((names) => coversLine(project, repoOf(dir), names, apart) ?? '');
    } else {
      for (const each of nested) offer(each, isSubmodule);
    }

    return [...(project === undefined ? [] : [project]), ...below].filter(({ isRead }) => !isRead);
  };

  /**
   * A repository and each of its submodules (R260). `.gitmodules` names those
   * exactly, so they are asked for a manifest where it says, however deep, and
   * the walk of what is around them passes them by: each is offered once.
   */
  const lookAtAll = (dir: string, isRepository: boolean): void => {
    const apart = checkedOutBelow(dir);
    const refused = refusedSubmodulesOf(dir).map(({ superproject, path }) => resolve(superproject, path));
    const passed = new Set([self, ...apart, ...refused]);
    const unread = [...apart.flatMap((submodule) => lookAt(submodule, { isRepository: true, isSubmodule: true }, passed)), ...lookAt(dir, { isRepository: isRepository || holdPythonService(apart), apart }, passed)];
    // One of no framework is worth a line only where nothing else is said of the place.
    const isFound = candidates.some(({ absPath }) => isIn(dir, absPath));
    python.push(...unread.filter(({ framework, manifest }) => !isFound || framework !== PLAIN || manifest.unreadable.length > 0));
  };

  if (folders === undefined) lookAtAll(root, true);
  else for (const folder of folders) if (folder !== self) lookAtAll(folder, false);
  return { candidates, pythonNotes: notes, python };
};

/** The notes of a scan as they are printed, given the names of every service written. */
export const pythonNotesSaid = (notes: readonly PythonNote[], taken: Set<string>): string[] => notes.map((note) => note(taken)).filter((line) => line !== '');

/**
 * What is said where `init` read a repository alone though FastAPI services
 * stand beside it: they do not change where it looks, and are not passed over
 * in silence.
 */
export const besideRepositoryLine = (parent: string, folders: readonly string[]): string | undefined => {
  const services = folders.filter((folder) => pythonProjectAt(join(parent, folder))?.isRead === true);
  if (services.length === 0) return undefined;
  const named = services.slice(0, NAMED).join(', ');
  const more = services.length > NAMED ? ` and ${services.length - NAMED} more` : '';
  return `Beside it, ${named}${more} ${services.length === 1 ? 'is a FastAPI service' : 'are FastAPI services'}, not looked at: pass --dir ${parent} to read them together, or add each with \`flowatlas link <dir>\`.`;
};

/** What `init` prints of the projects nothing reads: each, or once there are too many, how many of each kind. */
export const unreadPythonLines = (unread: readonly PythonProject[], repoOf: (dir: string) => string, options: { all: boolean; most: number; taken: Set<string> }): string[] => {
  if (options.all || unread.length <= options.most) return unread.map((project) => unreadPythonLine(project, repoOf(project.dir), options.taken));
  const kinds = [...new Set(unread.map(({ framework }) => framework))].sort();
  const counted = kinds.map((kind) => `${kind} (${unread.filter(({ framework }) => framework === kind).length})`).join(', ');
  return [`Not read: ${unread.length} Python projects, ${counted}. Each can join by its OpenAPI document; --list-unknown names every one.`];
};
