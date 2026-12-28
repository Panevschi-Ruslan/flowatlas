/**
 * What a directory's Python manifest says: its name and what it depends on
 * (P437).
 *
 * Read from the files a Python project declares its dependencies in, and from
 * nothing else: no source is opened, so `init` stays as quick as it was and
 * never guesses. `setup.py` is code and is not read; it only says that the
 * directory is Python. A file that cannot be read is said, and what the others
 * say still counts.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readToml } from '@flowatlas/core';
import { isNotUtf8 } from './not-utf8.js';

export interface PythonManifest {
  /** The file at the top that says most, for a sentence to point at. */
  readonly file: string;
  /** The project's own name, where a file gives it one. */
  readonly name?: string;
  /** What it declares, each spelled as {@link pythonName} spells it. */
  readonly dependencies: ReadonlySet<string>;
  /** Files that could not be read, a sentence each. */
  readonly unreadable: readonly string[];
}

/** A distribution's name as Python compares two: in lower case, `-`, `_` and `.` alike. */
export const pythonName = (name: string): string => name.trim().toLowerCase().replace(/[-_.]+/g, '-');

/** The name a requirement starts with: `fastapi[standard]>=0.100 ; python_version > "3.9"`, `fastapi @ https://…`. */
const requiredName = (requirement: string): string | undefined => {
  const name = /^\s*([A-Za-z0-9][\w.-]*)/.exec(requirement)?.[1];
  return name === undefined ? undefined : pythonName(name);
};

interface Said {
  name?: string;
  readonly dependencies: Set<string>;
  /** Files that could not be read, a sentence each. */
  readonly unreadable: string[];
}

const isTable = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const tableOf = (value: unknown): Record<string, unknown> => (isTable(value) ? value : {});
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);

const nameIn = (said: Said, value: unknown): void => {
  if (said.name === undefined && typeof value === 'string' && value.trim() !== '') said.name = value.trim();
};

const addAll = (said: Said, requirements: readonly string[]): void => {
  for (const each of requirements) {
    const name = requiredName(each);
    if (name !== undefined) said.dependencies.add(name);
  }
};

/**
 * `[project]`, `[dependency-groups]`, `[tool.uv]` and `[tool.poetry]` with its
 * groups. One that holds only the settings of a linter makes no project, which
 * is how a repository of another language keeps one.
 */
const inPyproject = (text: string, said: Said): boolean => {
  const document = readToml(text);
  const project = tableOf(document['project']);
  nameIn(said, project['name']);
  addAll(said, textsOf(project['dependencies']));
  for (const group of Object.values(tableOf(project['optional-dependencies']))) addAll(said, textsOf(group));
  // A group may also hold `{ include-group = "…" }`, whose own row is read.
  for (const group of Object.values(tableOf(document['dependency-groups']))) addAll(said, textsOf(group));
  const tool = tableOf(document['tool']);
  addAll(said, textsOf(tableOf(tool['uv'])['dev-dependencies']));
  const poetry = tableOf(tool['poetry']);
  nameIn(said, poetry['name']);
  const tables = [poetry, ...Object.values(tableOf(poetry['group'])).map(tableOf)];
  addAll(said, tables.flatMap((each) => [...Object.keys(tableOf(each['dependencies'])), ...Object.keys(tableOf(each['dev-dependencies']))]));
  return ['project', 'build-system', 'dependency-groups'].some((key) => key in document) || ['poetry', 'uv'].some((key) => key in tool);
};

const inPipfile = (text: string, said: Said): boolean => {
  const document = readToml(text);
  addAll(said, [...Object.keys(tableOf(document['packages'])), ...Object.keys(tableOf(document['dev-packages']))]);
  return true;
};

/** `setup.cfg`: `name` under `[metadata]`, and the lists of `[options]` and `[options.extras_require]`; it too may hold settings only. */
const inSetupCfg = (text: string, said: Said): boolean => {
  let isProject = false;
  let section = '';
  let key = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || /^\s*[#;]/.test(line)) continue;
    const header = /^\[([^\]]+)\]/.exec(line);
    if (header !== null) {
      section = (header[1] ?? '').trim();
      key = '';
      continue;
    }
    const pair = /^([^\s=:][^=:]*?)\s*[=:]\s*(.*)$/.exec(line);
    let value = line.trim();
    if (pair !== null) {
      key = pair[1] ?? '';
      value = pair[2] ?? '';
    }
    if (section === 'metadata' && key === 'name') nameIn(said, value);
    const isList = (section === 'options' && key === 'install_requires') || section === 'options.extras_require';
    if (isList && value !== '') addAll(said, [value]);
    if (section === 'metadata' || section === 'options') isProject = true;
  }
  return isProject;
};

/** The most files one requirements file is followed into. */
const MOST_FILES = 40;

/** A requirements file and, by `-r`, the ones it names; what only constrains (`-c`) is no dependency. */
const inRequirements = (path: string, said: Said, seen: Set<string>): void => {
  if (seen.has(path) || seen.size >= MOST_FILES) return;
  seen.add(path);
  const text = textOf(path).replace(/\\\r?\n/g, ' ');
  for (const written of text.split(/\r?\n/)) {
    const line = written.replace(/(^|\s)#.*$/, '').trim();
    const other = /^(?:-r|--requirement)[\s=]*(\S+)$/.exec(line)?.[1];
    if (other !== undefined) {
      if (/^[a-z]+:/i.test(other)) continue;
      try {
        inRequirements(join(dirname(path), other), said, seen);
      } catch (cause) {
        // One it names and this checkout does not hold says nothing.
        if (cause instanceof NotUtf8) said.unreadable.push(`${other}, which it takes in, could not be read: ${cause.message}`);
      }
      continue;
    }
    // `-e git+https://…#egg=name` and the bare address name what they install at the end.
    const egg = /[#&]egg=([\w.-]+)/.exec(written)?.[1];
    if (egg !== undefined) addAll(said, [egg]);
    else if (!line.startsWith('-') && !/^(?:[a-z+]+:|\.)/i.test(line)) addAll(said, [line]);
  }
};

const REQUIREMENTS = /^requirements.*\.txt$/;

const readRequirements = (path: string, said: Said): boolean => {
  inRequirements(path, said, new Set());
  return true;
};

/** Reads one file into what is said, and gives whether it makes the directory a Python project. */
type Read = (path: string, said: Said) => boolean;

/** Each kind of manifest at the top of a directory: which files are one, and how it is read. */
const KINDS: ReadonlyArray<{ readonly is: (name: string) => boolean; readonly read: Read }> = [
  { is: (name) => name === 'pyproject.toml', read: (path, said) => inPyproject(textOf(path), said) },
  { is: (name) => REQUIREMENTS.test(name), read: readRequirements },
  { is: (name) => name === 'Pipfile', read: (path, said) => inPipfile(textOf(path), said) },
  { is: (name) => name === 'setup.cfg', read: (path, said) => inSetupCfg(textOf(path), said) },
  { is: (name) => name === 'setup.py', read: () => true },
];

/** A file in another encoding, UTF-16 as Windows writes one among them: read as text it would declare nothing. */
class NotUtf8 extends Error {
  constructor() {
    super('it is not UTF-8; save it as UTF-8');
  }
}

const textOf = (path: string): string => {
  if (isNotUtf8(path)) throw new NotUtf8();
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
};

/** The files of a directory by name, sorted; none where it cannot be listed. */
const filesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
};

/**
 * What the manifests at the top of a directory say together, or undefined for
 * a directory with none. `pyproject.toml` is asked first, and gives the name.
 */
export const readPythonManifest = (dir: string): PythonManifest | undefined => {
  const names = filesIn(dir);
  const files = KINDS.flatMap(({ is, read }) => names.filter(is).map((name) => ({ name, read })));
  for (const name of filesIn(join(dir, 'requirements'))) {
    if (name.endsWith('.txt')) files.push({ name: `requirements/${name}`, read: readRequirements });
  }
  const unreadable: string[] = [];
  const said: Said = { dependencies: new Set(), unreadable };
  const telling: string[] = [];
  for (const { name, read } of files) {
    try {
      if (read(join(dir, name), said)) telling.push(name);
    } catch (cause) {
      telling.push(name);
      unreadable.push(`${name} could not be read: ${cause instanceof Error ? cause.message : String(cause)}${lineOf(cause)}`);
    }
  }
  const [file] = telling;
  if (file === undefined) return undefined;
  return { file, ...(said.name === undefined ? {} : { name: said.name }), dependencies: said.dependencies, unreadable };
};

const lineOf = (cause: unknown): string => {
  const line = (cause as { line?: unknown }).line;
  return typeof line === 'number' ? ` at line ${line}` : '';
};
