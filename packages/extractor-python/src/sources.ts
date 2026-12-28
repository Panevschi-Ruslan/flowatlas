/**
 * Which files of a Python service are read, and which say what it is built
 * from (P435).
 *
 * A module of its own, published under its own name, because the build asks
 * for it before it knows whether any service is written in Python: it must not
 * load the reader, and the parser with it, for a project that has none.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SourceRootOptions } from '@flowatlas/core';

/**
 * Where a Python service's code is: anywhere under it, since `app`, `src` and
 * the top itself are all in use, outside what an environment installs. A
 * directory with a leading dot (`.venv`, `.tox`) is skipped by every listing.
 */
export const PYTHON_SOURCE_ROOTS: SourceRootOptions = Object.freeze({
  extensions: ['.py'],
  skipDirectories: ['venv', 'env', '__pycache__', 'site-packages'],
  testFiles: ['^test_.*\\.py$', '_test\\.py$', '^conftest\\.py$'],
  fallback: 'repository',
});

/** The files a Python project writes its dependencies in, the one it declares them in first. */
const MANIFESTS: readonly RegExp[] = [/^pyproject\.toml$/, /^requirements.*\.txt$/, /^uv\.lock$/, /^poetry\.lock$/, /^pdm\.lock$/, /^Pipfile(?:\.lock)?$/];

/** Which of these names, of the files at the top of a service, are its manifests and lock files, in that order. */
export const pythonManifestsAmong = (names: readonly string[]): string[] =>
  MANIFESTS.flatMap((pattern) => names.filter((name) => pattern.test(name)).sort());

/** `.env`, `.env.example`, `.env.dev.local`, `env.example`, `local.env`. */
const ENVIRONMENT_FILE = /^(?:\.env(?:[._-][\w.-]+)?|env\.(?:example|sample|template|dist|defaults?)|[\w-]+\.env)$/;
const NO_ENVIRONMENT_IN = /^(?:\.|node_modules$|venv$|env$|__pycache__$|site-packages$)/;
const MAX_DEPTH = 3;

const environmentFilesIn = (rootDir: string, at: string, depth: number): readonly string[] => {
  try {
    return readdirSync(join(rootDir, at), { withFileTypes: true }).flatMap((each) => {
      const path = at === '' ? each.name : `${at}/${each.name}`;
      if (each.isFile()) return ENVIRONMENT_FILE.test(each.name) ? [path] : [];
      return each.isDirectory() && depth < MAX_DEPTH && !NO_ENVIRONMENT_IN.test(each.name) ? environmentFilesIn(rootDir, path, depth + 1) : [];
    });
  } catch {
    return [];
  }
};

/**
 * The environment files a service's settings may be given by (P436), sorted.
 * The build lists them by this too: they are part of what was read, so one that
 * is added or changed is a reason to read the service again.
 */
export const pythonEnvironmentFiles = (rootDir: string): string[] => [...environmentFilesIn(rootDir, '', 0)].sort();
