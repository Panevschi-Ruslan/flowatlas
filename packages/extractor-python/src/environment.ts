/**
 * What the environment files of a service give the settings an address is made
 * of (P436).
 *
 * The rule of every other reader (P77): a value is read only from a file that
 * is written to be shared, an example or the one for a developer's machine.
 * Of `.env` and of the rest only the names are read, since that is where the
 * secrets are.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { looksSecret } from '@flowatlas/core';
import { pythonEnvironmentFiles } from './sources.js';

export interface GivenValue {
  readonly file: string;
  /** Absent where the file only says that it is set. */
  readonly value?: string;
}

const SHARED = /(?:^|[._-])(?:example|sample|template|tmpl|tpl|dist|defaults?)(?=$|[._-])/i;
const DEVELOPMENT = /^\.env[._-](?:dev|development)$/i;
/** What a part of an address looks like; anything else is not repeated. */
const ADDRESS = /^(?:\/[\w\-./{}]*)?$/;

export class Environment {
  /** The files there are, opened only once a setting is asked for. */
  readonly files: readonly string[];
  #read: readonly { readonly file: string; readonly given: ReadonlyMap<string, string | undefined> }[] | undefined;

  constructor(private readonly rootDir: string) {
    this.files = pythonEnvironmentFiles(rootDir);
  }

  /** What each file gives a setting, by any of the names the environment has for it. */
  given(names: readonly string[]): readonly GivenValue[] {
    this.#read ??= this.files.map((file) => ({ file, given: this.#givenIn(file) }));
    const wanted = names.map((name) => name.toLowerCase());
    return this.#read.flatMap(({ file, given }) => {
      const name = wanted.find((each) => given.has(each));
      if (name === undefined) return [];
      const value = given.get(name);
      return [{ file, ...(value === undefined ? {} : { value }) }];
    });
  }

  #givenIn(file: string): ReadonlyMap<string, string | undefined> {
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
