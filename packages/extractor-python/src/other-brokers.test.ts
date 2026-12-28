import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-brokers-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const rowsOf = (file: string, ...lines: readonly string[]): readonly (readonly [string | undefined, number])[] => {
  const dir = mkdtempSync(join(scratch, 'x-'));
  writeFileSync(join(dir, 'main.py'), 'def run(): ...\n');
  writeFileSync(join(dir, file), `${lines.join('\n')}\n`);
  return extractPythonRepo({ rootDir: dir, service: 'stock' }).graph.unresolved.filter(({ reason }) => reason === 'broker-library-unread').map(({ symbol, line }) => [symbol, line]);
};

describe('a library that sends tasks and is not read', () => {
  it.each([
    ['requirements', 'requirements.txt', ['fastapi==0.115.0', 'dramatiq[redis]>=1.17 # tasks', 'ARQ'], 'arq, dramatiq', 2],
    ['a list of the project', 'pyproject.toml', ['[project]', 'name = "stock"', 'dependencies = [', '  "fastapi",', '  "taskiq>=0.11",', ']'], 'taskiq', 5],
    ['a list on one line', 'pyproject.toml', ['[project]', 'dependencies = ["fastapi", "rq==2.0"]'], 'rq', 2],
    ['an extra', 'pyproject.toml', ['[project.optional-dependencies]', 'worker = ["arq"]'], 'arq', 2],
    ['Poetry', 'pyproject.toml', ['[tool.poetry.dependencies]', 'python = "^3.12"', 'dramatiq = {extras = ["redis"], version = "^1.17"}'], 'dramatiq', 3],
    ['a Pipfile', 'Pipfile', ['[packages]', '"rq" = "*"'], 'rq', 2],
  ])('has one row, by %s', (_what, file, lines, symbol, line) => {
    expect(rowsOf(file, ...lines)).toEqual([[symbol, line]]);
  });

  it.each([
    ['another package that begins so', 'requirements.txt', ['rq-dashboard==0.6', 'arqtools', '# dramatiq']],
    ['a script, a keyword and a table of a tool', 'pyproject.toml', ['[project]', 'keywords = ["rq"]', 'dependencies = ["fastapi"]', '[project.scripts]', 'arq = "stock.worker:main"', '[tool.dramatiq]', 'rq = 1']],
    ['what a lock file holds', 'uv.lock', ['[[package]]', 'name = "rq"', 'version = "2.0"']],
  ])('has none for %s', (_what, file, lines) => {
    expect(rowsOf(file, ...lines)).toEqual([]);
  });
});
