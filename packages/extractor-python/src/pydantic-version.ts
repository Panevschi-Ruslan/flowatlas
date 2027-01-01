/**
 * Which Pydantic a service runs on (P438): what its lock file holds, else the
 * range it asks for, else what its code uses.
 *
 * The two versions do not agree on when a field may be left out, so where
 * nothing says which it is, that is not known, and `sure` is false.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pythonManifestsAmong } from './sources.js';

export type Major = 1 | 2;

export interface PydanticVersion {
  readonly major: Major;
  readonly sure: boolean;
}

/** Names of one version alone that the code of the service uses. */
export interface UsedInCode {
  readonly first: boolean;
  readonly second: boolean;
}

const PACKAGE = 'pydantic';
const TOML_LOCKS = ['uv.lock', 'poetry.lock', 'pdm.lock'];
const DIGITS = '0123456789';
/** The longest first, so that `>=` is not read as `>`. */
const SIGNS = ['===', '==', '~=', '>=', '<=', '!=', '^', '~', '>', '<', '='];

const linesOf = (text: string): readonly string[] => text.split('\n').map((line) => line.trim());

/** The text between the first two quotes of a line. */
const quotedIn = (text: string): string | undefined => {
  const quote = [...text].find((each) => each === '"' || each === "'");
  return quote === undefined ? undefined : text.split(quote)[1];
};

/** The numbers a version starts with: `2`, `11` and `0` of `2.11.0b1`. */
const numbersOf = (version: string): readonly number[] => {
  const numbers: number[] = [];
  for (const part of version.trim().split('.')) {
    const digits = [...part].findIndex((each) => !DIGITS.includes(each));
    const own = digits === -1 ? part : part.slice(0, digits);
    if (own === '') break;
    numbers.push(Number(own));
  }
  return numbers;
};

const majorOf = (version: string | undefined): Major | undefined => {
  const [first] = version === undefined ? [] : numbersOf(version);
  return first === undefined ? undefined : first >= 2 ? 2 : 1;
};

/** The one major a range takes; nothing where it takes both, or says nothing. */
export const majorOfRange = (range: string): Major | undefined => {
  let least = 0;
  let most = Number.POSITIVE_INFINITY;
  for (const part of range.split(',').map((each) => each.trim())) {
    const sign = SIGNS.find((each) => part.startsWith(each)) ?? '';
    const [major, ...rest] = numbersOf(part.slice(sign.length));
    if (major === undefined || sign === '!=') continue;
    if (sign === '>' || sign === '>=') least = Math.max(least, major);
    else if (sign === '<=') most = Math.min(most, major);
    else if (sign === '<') most = Math.min(most, rest.some((each) => each > 0) ? major : major - 1);
    else [least, most] = [major, major];
  }
  if (least >= 2) return 2;
  return most < 2 ? 1 : undefined;
};

/** `name = "pydantic"` and the version on the line below it. */
const lockedIn = (text: string): Major | undefined => {
  const lines = linesOf(text);
  const at = lines.findIndex((line) => line.startsWith('name') && line.includes('=') && isPackage(quotedIn(line)));
  const version = at === -1 ? undefined : lines[at + 1];
  return version?.startsWith('version') === true ? majorOf(quotedIn(version)) : undefined;
};

/** The same of a `Pipfile.lock`, which is JSON. */
const lockedInJson = (text: string): Major | undefined => {
  try {
    const { default: installed } = JSON.parse(text) as { default?: Record<string, { version?: unknown }> };
    const version = installed?.[PACKAGE]?.version;
    return typeof version === 'string' ? majorOf(version.slice(version.lastIndexOf('=') + 1)) : undefined;
  } catch {
    return undefined;
  }
};

/** Names of packages are one whatever their case. */
const isPackage = (name: string | undefined): boolean => name?.trim().toLowerCase() === PACKAGE;

/** What is asked of the package by a requirement: `pydantic[email]>=2,<3 ; python_version > "3.8"`, or `Pydantic (>=2.4,<3)`. */
const askedBy = (requirement: string): string | undefined => {
  if (!isPackage(requirement.slice(0, PACKAGE.length))) return undefined;
  const rest = requirement.slice(PACKAGE.length).trimStart();
  const asked = (rest.startsWith('[') ? rest.slice(rest.indexOf(']') + 1) : rest).trimStart();
  const range = asked.startsWith('(') && asked.includes(')') ? asked.slice(1, asked.indexOf(')')).trimStart() : asked;
  return SIGNS.some((each) => range.startsWith(each)) ? range.split(';')[0]?.split('#')[0] : undefined;
};

/** The ranges a `pyproject.toml` or a `Pipfile` asks for, as a requirement in quotes or as a key. */
const askedInToml = (line: string): readonly string[] => {
  const [key = '', ...rest] = line.split('=');
  if (isPackage(key.split('"').join('').split("'").join(''))) {
    const value = rest.join('=').trim();
    const inside = value.startsWith('{') ? value.slice(value.indexOf('version') + 'version'.length) : value;
    const range = value.startsWith('{') && !value.includes('version') ? undefined : quotedIn(inside);
    return range === undefined ? [] : [range];
  }
  return line.split("'").join('"').split('"').flatMap((each) => askedBy(each.trim()) ?? []);
};

export class PydanticVersions {
  constructor(private readonly rootDir: string) {}

  read({ first, second }: UsedInCode): PydanticVersion {
    const said = this.#locked() ?? this.#asked();
    if (said !== undefined) return { major: said, sure: true };
    if (second) return { major: 2, sure: true };
    return first ? { major: 1, sure: true } : { major: 2, sure: false };
  }

  #locked(): Major | undefined {
    for (const file of TOML_LOCKS) {
      const found = lockedIn(this.#text(file));
      if (found !== undefined) return found;
    }
    return lockedInJson(this.#text('Pipfile.lock'));
  }

  #asked(): Major | undefined {
    const ranges = [
      ...['pyproject.toml', 'Pipfile'].flatMap((file) => linesOf(this.#text(file)).flatMap(askedInToml)),
      ...this.#requirements().flatMap((file) => linesOf(this.#text(file)).flatMap((line) => askedBy(line) ?? [])),
    ];
    const majors = new Set(ranges.map(majorOfRange));
    const [only] = majors;
    return majors.size === 1 ? only : undefined;
  }

  #requirements(): readonly string[] {
    try {
      return pythonManifestsAmong(readdirSync(this.rootDir)).filter((name) => name.startsWith('requirements'));
    } catch {
      return [];
    }
  }

  #text(file: string): string {
    try {
      return readFileSync(join(this.rootDir, file), 'utf8');
    } catch {
      return '';
    }
  }
}
