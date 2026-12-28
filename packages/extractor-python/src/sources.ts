/**
 * Which files of a Python service are read, and which say what it is built
 * from (P435).
 *
 * A module of its own, published under its own name, because the build asks
 * for it before it knows whether any service is written in Python: it must not
 * load the reader, and the parser with it, for a project that has none.
 */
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
