/**
 * The libraries that send tasks and are not read (P440): one row for a service
 * that asks for one of them, so that an empty answer about its tasks is not
 * taken for there being none.
 *
 * Only what the service asks for itself counts, not what a lock file holds:
 * that is of the packages it asks for, too.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Unresolved } from '@flowatlas/core';
import { pythonManifestsAmong } from './sources.js';

const UNREAD: ReadonlySet<string> = new Set(['dramatiq', 'arq', 'rq', 'taskiq']);

/** A section whose keys are packages, by Poetry and in a `Pipfile`. */
const KEYED = /^\[(?:tool\.poetry\.(?:group\.[^\]]+\.)?dependencies|packages)\]/;
/** A section whose lists are of packages: extras, and groups. */
const LISTED = /^\[(?:project\.optional-dependencies|dependency-groups)\]/;

const nameOf = (requirement: string): string => (/^[A-Za-z0-9._-]+/.exec(requirement.trim())?.[0] ?? '').toLowerCase();

interface Named {
  readonly name: string;
  readonly file: string;
  readonly line: number;
}

const inRequirements = (file: string, text: string): readonly Named[] => text.split('\n').map((line, at) => ({ name: nameOf(line), file, line: at + 1 }));

const inToml = (file: string, text: string): readonly Named[] => {
  const found: Named[] = [];
  let section = '';
  let isList = false;
  for (const [at, whole] of text.split('\n').entries()) {
    const line = whole.trim();
    if (!isList && line.startsWith('[')) {
      section = line;
      continue;
    }
    if (KEYED.test(section)) found.push({ name: nameOf(line.replace(/^["']/, '')), file, line: at + 1 });
    if (!isList && (LISTED.test(section) || (section.startsWith('[project]') && /^dependencies\s*=/.test(line)))) isList = /=\s*\[/.test(line);
    if (!isList) continue;
    for (const [, quoted = ''] of line.matchAll(/["']([^"']+)["']/g)) found.push({ name: nameOf(quoted), file, line: at + 1 });
    if (/\]\s*,?\s*(?:#.*)?$/.test(line.replace(/["'][^"']*["']/g, ''))) isList = false;
  }
  return found;
};

const textOf = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

const manifestsIn = (rootDir: string): readonly string[] => {
  try {
    return pythonManifestsAmong(readdirSync(rootDir)).filter((name) => name.startsWith('requirements') || name === 'pyproject.toml' || name === 'Pipfile');
  } catch {
    return [];
  }
};

const askedForIn = (rootDir: string): readonly Named[] => manifestsIn(rootDir).flatMap((file) => (file.startsWith('requirements') ? inRequirements : inToml)(file, textOf(join(rootDir, file))));

/** The packages a service asks for itself, by the names they are installed by. */
export const packagesAskedFor = (rootDir: string): readonly string[] => [...new Set(askedForIn(rootDir).map(({ name }) => name))].filter((name) => name !== '');

/** The row, where a manifest names one of them. */
export const otherBrokersRow = (rootDir: string): Unresolved | undefined => {
  const all = askedForIn(rootDir).filter(({ name }) => UNREAD.has(name));
  const [first] = all;
  if (first === undefined) return undefined;
  const names = [...new Set(all.map(({ name }) => name))].sort();
  const listed = names.join(' and ');
  return {
    file: first.file,
    line: first.line,
    reason: 'broker-library-unread',
    level: 'info',
    symbol: names.join(', '),
    message: `This service asks for ${listed}, which ${names.length === 1 ? 'sends tasks and is' : 'send tasks and are'} not read: none of its tasks, and nothing that sends one, is in the graph.`,
    hint: 'Nothing to fix. Take what this service says of its tasks for incomplete: a function only a task runs looks unused, and who sends a task leads nowhere.',
  };
};
