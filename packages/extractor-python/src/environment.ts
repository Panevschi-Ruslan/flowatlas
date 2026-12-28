/**
 * What the environment files of a service give the settings an address is made
 * of (P436).
 *
 * The rule of every other reader (P77): a value is read only from a file that
 * is written to be shared, an example or the one for a developer's machine.
 * Of `.env` and of the rest only the names are read, since that is where the
 * secrets are.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksSecret } from '@flowatlas/core';

export interface GivenValue {
  readonly file: string;
  /** Absent where the file only says that it is set. */
  readonly value?: string;
}

/** `.env`, `.env.example`, `.env.dev.local`, `env.example`, `local.env`. */
const FILE = /^(?:\.env(?:[._-][\w.-]+)?|env\.(?:example|sample|template|dist|defaults?)|[\w-]+\.env)$/;
const SHARED = /(?:^|[._-])(?:example|sample|template|tmpl|tpl|dist|defaults?)(?=$|[._-])/i;
const DEVELOPMENT = /^\.env[._-](?:dev|development)$/i;
/** What a part of an address looks like; anything else is not repeated. */
const ADDRESS = /^(?:\/[\w\-./{}]*)?$/;

const SKIPPED =/^(?:\.|node_modules$|venv$|env$|__pycache__$|site-packages$)/;
const MAX_DEPTH = 3;

const filesUnder = (rootDir: string, at = '', depth = 0): readonly string[] => {
  try {
    return readdirSync(join(rootDir, at), { withFileTypes: true }).flatMap((each) => {
      const path = at === '' ? each.name : `${at}/${each.name}`;
      if (each.isFile()) return FILE.test(each.name) ? [path] : [];
      return each.isDirectory() && depth < MAX_DEPTH && !SKIPPED.test(each.name) ? filesUnder(rootDir, path, depth + 1) : [];
    });
  } catch {
    return [];
  }
};

export class Environment {
  #files: readonly { readonly file: string; readonly given: ReadonlyMap<string, string | undefined> }[] | undefined;

  constructor(private readonly rootDir: string) {}

  /** The files that were opened. */
  get opened(): readonly string[] {
    return (this.#files ?? []).map(({ file }) => file);
  }

  /** What each file gives a setting, by any of the names the environment has for it. */
  given(names: readonly string[]): readonly GivenValue[] {
    this.#files ??= filesUnder(this.rootDir)
      .slice()
      .sort()
      .map((file) => ({ file, given: this.#read(file) }));
    const wanted = names.map((name) => name.toLowerCase());
    return this.#files.flatMap(({ file, given }) => {
      const name = wanted.find((each) => given.has(each));
      if (name === undefined) return [];
      const value = given.get(name);
      return [{ file, ...(value === undefined ? {} : { value }) }];
    });
  }

  #read(file: string): ReadonlyMap<string, string | undefined> {
    const given = new Map<string, string | undefined>();
    let text: string;
    try {
      text = readFileSync(join(this.rootDir, file), 'utf8');
    } catch {
      return given;
    }
    const name = file.slice(file.lastIndexOf('/') + 1);
    const isRead = SHARED.test(name) || DEVELOPMENT.test(name);
    for (const line of text.split(/\r?\n/)) {
      const [, key = '', raw = ''] = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
      if (key === '') continue;
      const [, quoted] = /^(?:"([^"]*)"|'([^']*)')/.exec(raw)?.filter((each) => each !== undefined) ?? [];
      const value = quoted ?? raw.replace(/(?:^|\s+)#.*$/, '');
      if (value === '' && quoted === undefined) continue;
      given.set(key.toLowerCase(), isRead && !looksSecret(key) && ADDRESS.test(value) ? value : undefined);
    }
    return given;
  }
}
