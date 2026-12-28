import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pythonName, readPythonManifest } from './python-manifest.js';

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const project = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-python-'));
  temporary.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

const said = (files: Record<string, string>): unknown => {
  const manifest = readPythonManifest(project(files));
  return manifest === undefined ? undefined : { ...manifest, dependencies: [...manifest.dependencies].sort() };
};

describe('what a Python manifest says (P437)', () => {
  it('reads the name and every group of a pyproject.toml, past arrays of tables, dates and inline tables', () => {
    const text = [
      '[project]',
      'name = "catalog"',
      'released = 2024-05-01T10:00:00Z',
      'dependencies = [',
      '  "FastAPI[standard]>=0.115,<1; python_version > \'3.9\'",',
      '  "SQL_Alchemy ~= 2.0", # the store',
      ']',
      '[project.optional-dependencies]',
      'docs = ["mkdocs"]',
      '[dependency-groups]',
      'dev = ["pytest", { include-group = "lint" }]',
      'lint = ["ruff"]',
      '[[tool.mypy.overrides]]',
      'module = "a.*"',
      '[[tool.mypy.overrides]]',
      'module = "b.*"',
    ].join('\n');
    expect(said({ 'pyproject.toml': text })).toEqual({
      file: 'pyproject.toml',
      name: 'catalog',
      dependencies: ['fastapi', 'mkdocs', 'pytest', 'ruff', 'sql-alchemy'],
      unreadable: [],
    });
  });

  it('reads the tables and the groups Poetry keeps', () => {
    const text = '[tool.poetry]\nname = "stock"\n[tool.poetry.dependencies]\npython = "^3.12"\nfastapi = { version = "^0.115", extras = ["all"] }\n[tool.poetry.group.dev.dependencies]\npytest = "*"\n';
    expect(said({ 'pyproject.toml': text })).toEqual({ file: 'pyproject.toml', name: 'stock', dependencies: ['fastapi', 'pytest', 'python'], unreadable: [] });
  });

  it('follows -r out of a requirements file, once each, and leaves options and constraints out', () => {
    expect(
      said({
        'requirements.txt': '# all\n-r requirements/base.txt\n-c limits.txt\n--index-url https://example.test/simple\nuvicorn==0.32.0 \\\n  --hash=sha256:00\n-e git+https://example.test/kit.git#egg=shop_kit\n',
        'requirements/base.txt': '-r ../requirements.txt\nfastapi @ https://example.test/fastapi.whl\n-r gone.txt\n',
        'limits.txt': 'django==5\n',
      }),
    ).toEqual({ file: 'requirements.txt', dependencies: ['fastapi', 'shop-kit', 'uvicorn'], unreadable: [] });
  });

  it('reads the lists of a requirements directory with no file above it, a Pipfile and a setup.cfg', () => {
    expect(said({ 'requirements/prod.txt': 'fastapi\n' })).toMatchObject({ file: 'requirements/prod.txt', dependencies: ['fastapi'] });
    expect(said({ Pipfile: '[packages]\nfastapi = "*"\n[dev-packages]\npytest = "*"\n' })).toMatchObject({ file: 'Pipfile', dependencies: ['fastapi', 'pytest'] });
    const cfg = '[metadata]\nname = reports\n[options]\ninstall_requires =\n    Flask>=3\n    gunicorn\n[options.extras_require]\nfast = orjson\n';
    expect(said({ 'setup.cfg': cfg })).toEqual({ file: 'setup.cfg', name: 'reports', dependencies: ['flask', 'gunicorn', 'orjson'], unreadable: [] });
  });

  it('takes setup.py for a mark of a Python directory and reads nothing in it', () => {
    expect(said({ 'setup.py': 'setup(name="x", install_requires=["fastapi"])\n' })).toEqual({ file: 'setup.py', dependencies: [], unreadable: [] });
  });

  it('says which file could not be read and where, and still counts what the others declare', () => {
    expect(said({ 'pyproject.toml': '[project]\nname = \n', 'requirements.txt': 'fastapi\n' })).toEqual({
      file: 'pyproject.toml',
      dependencies: ['fastapi'],
      unreadable: [expect.stringMatching(/^pyproject\.toml could not be read: .* at line 2$/)],
    });
  });

  it('makes no project of a directory with no manifest, or with the settings of a linter only', () => {
    expect(said({ 'main.py': 'from fastapi import FastAPI\n' })).toBeUndefined();
    expect(said({ 'pyproject.toml': '[tool.ruff]\nline-length = 100\n', 'setup.cfg': '[flake8]\nmax-line-length = 100\n' })).toBeUndefined();
  });

  it('compares names in lower case, `-`, `_` and `.` alike', () => {
    expect(['Fast_API', 'fast.api', 'FAST--api'].map(pythonName)).toEqual(['fast-api', 'fast-api', 'fast-api']);
  });
});
