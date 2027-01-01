import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { loadConfig, type RepoGraph } from '@flowatlas/core';
import { afterEach, describe, expect, it } from 'vitest';
import { pythonListening, pythonPortsIn, withPythonListening } from './python-serve.js';

let root: string | undefined;
afterEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

const DEFAULT = { port: 8000, default: true };

describe('the port a command starts a Python server on (P439)', () => {
  const ports = (command: string) => pythonPortsIn(command.split(' '));

  it.each<[string, unknown]>([
    ['uvicorn main:app --host 0.0.0.0 --port 8001', [{ port: 8001 }]],
    ['uvicorn main:app --port=8001', [{ port: 8001 }]],
    // https://uvicorn.dev/settings/
    ['uvicorn main:app', [DEFAULT]],
    ['uvicorn main:app --port $PORT', [{ setting: 'PORT' }]],
    ['uvicorn main:app --port ${PORT:-8001}', [{ port: 8001, setting: 'PORT' }]],
    ['uvicorn main:app --uds app.sock', []],
    // https://gunicorn.org/reference/settings/
    ['gunicorn main:app -k uvicorn.workers.UvicornWorker -b 0.0.0.0:8001', [{ port: 8001 }]],
    ['gunicorn main:app --bind=:8001', [{ port: 8001 }]],
    ['gunicorn -b0.0.0.0:8001 main:app', [{ port: 8001 }]],
    ['gunicorn main:app -b 0.0.0.0:8001 -b [::]:8002', [{ port: 8001 }, { port: 8002 }]],
    ['gunicorn main:app -b 0.0.0.0:$PORT', [{ setting: 'PORT' }]],
    ['gunicorn main:app -b unix:app.sock', []],
    ['gunicorn main:app', [DEFAULT]],
    ['gunicorn main:app -c gunicorn_conf.py', []],
    // https://hypercorn.readthedocs.io/en/latest/how_to_guides/binds.html
    ['hypercorn main:app --bind 0.0.0.0:8001', [{ port: 8001 }]],
    ['hypercorn main:app', [DEFAULT]],
    // https://fastapi.tiangolo.com/fastapi-cli/
    ['fastapi run app/main.py --port 80', [{ port: 80 }]],
    ['fastapi dev app/main.py', [DEFAULT]],
    ['fastapi --version', []],
    ['python -m uvicorn main:app --port 8001', [{ port: 8001 }]],
    ['uv run --extra web uvicorn main:app --port 8001', [{ port: 8001 }]],
    ['LOG=1 exec poetry run uvicorn main:app --port 8001', [{ port: 8001 }]],
    ['alembic upgrade head && uvicorn main:app --port 8001', [{ port: 8001 }]],
    ['celery -A worker worker', []],
    ['pip install uvicorn', []],
    ['echo uvicorn main:app', []],
  ])('%s', (command, expected) => {
    expect(ports(command)).toEqual(expected);
  });

  // https://gunicorn.org/reference/settings/: "If the PORT environment variable is defined, the default is ['0.0.0.0:$PORT']"; https://uvicorn.dev/settings/: `UVICORN_*`.
  it.each<[string, Record<string, string | undefined>, unknown]>([
    ['gunicorn main:app', { PORT: '9000' }, [{ port: 9000, setting: 'PORT' }]],
    ['gunicorn main:app', { PORT: undefined }, [{ setting: 'PORT' }]],
    ['gunicorn main:app -b :8001', { PORT: '9000' }, [{ port: 8001 }]],
    ['gunicorn main:app', { OTHER: '9000' }, [DEFAULT]],
    ['gunicorn main:app', { GUNICORN_CMD_ARGS: '--bind=0.0.0.0:8001 --workers=3' }, [{ port: 8001 }]],
    ['gunicorn main:app', { GUNICORN_CMD_ARGS: '--workers=3', PORT: '9000' }, [{ port: 9000, setting: 'PORT' }]],
    ['gunicorn main:app', { GUNICORN_CMD_ARGS: undefined }, []],
    ['gunicorn main:app -b :8001', { GUNICORN_CMD_ARGS: '--bind=:8002' }, [{ port: 8001 }]],
    ['PORT=9000 gunicorn main:app', {}, [{ port: 9000, setting: 'PORT' }]],
    ['export PORT=9000 && gunicorn main:app', {}, [{ port: 9000, setting: 'PORT' }]],
    ['uvicorn main:app', { PORT: '9000' }, [DEFAULT]],
    ['uvicorn main:app', { UVICORN_PORT: '9000' }, [{ port: 9000, setting: 'UVICORN_PORT' }]],
    ['uvicorn main:app', { UVICORN_UDS: 'app.sock' }, []],
    ['hypercorn main:app', { PORT: '9000' }, [DEFAULT]],
  ])('%s, with %j', (command, environment, expected) => {
    expect(pythonPortsIn(command.split(' '), new Map(Object.entries(environment)))).toEqual(expected);
  });

  it('is read inside what a shell is handed', () => {
    expect(pythonPortsIn(['sh', '-c', 'alembic upgrade head && exec uvicorn main:app --port "$PORT"'])).toEqual([{ setting: 'PORT' }]);
  });
});

describe('where each Python service of a project listens (P439)', () => {
  const project = (files: Record<string, string>, config: Record<string, unknown> = {}) => {
    root = mkdtempSync(join(tmpdir(), 'flowatlas-python-serve-'));
    const services = [{ name: 'catalog', repo: './catalog', type: 'fastapi' }, { name: 'orders', repo: './orders', type: 'express' }];
    for (const [path, text] of Object.entries({ 'flowatlas.config.json': JSON.stringify({ services, output: '.flowatlas', ...config }), 'catalog/main.py': '', 'orders/main.ts': '', ...files })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return loadConfig(join(root, 'flowatlas.config.json'));
  };
  const listening = (files: Record<string, string>, config?: Record<string, unknown>) => Object.fromEntries(pythonListening(project(files, config)));

  const IMAGE = 'FROM python:3.13\nRUN pip install uvicorn\nCMD ["uvicorn", "main:app", "--port", "8001"]\n';

  it('reads the image of the service itself', () => {
    expect(listening({ 'catalog/Dockerfile': IMAGE, 'orders/Dockerfile': IMAGE })).toEqual({ catalog: [{ port: 8001, file: 'Dockerfile', line: 3 }] });
  });

  it('takes what the image gives the variable', () => {
    expect(listening({ 'catalog/Dockerfile': 'FROM python:3.13\nENV PORT=8001\nCMD uvicorn main:app --port $PORT\n' })).toEqual({ catalog: [{ port: 8001, setting: 'PORT', file: 'Dockerfile', line: 3 }] });
  });

  it('reads the command a compose file gives it in place of the image\'s', () => {
    const compose = 'services:\n  orders:\n    build: ./orders\n    command: uvicorn main:app --port 7000\n  catalog:\n    build: ./catalog\n    command: uvicorn main:app --port 8002\n';
    expect(listening({ 'catalog/Dockerfile': IMAGE, 'compose.yaml': compose })).toEqual({ catalog: [{ port: 8002, file: '../compose.yaml', line: 7 }] });
  });

  it('reads the image a compose file builds, where the file gives no command', () => {
    expect(listening({ 'catalog/web.Dockerfile': IMAGE, 'compose.yaml': 'services:\n  api:\n    build:\n      context: ./catalog\n      dockerfile: web.Dockerfile\n' })).toEqual({ catalog: [{ port: 8001, file: 'web.Dockerfile', line: 3 }] });
  });

  it('fills a placeholder from the file compose loads, and reads nothing where nobody does', () => {
    const compose = (port: string): string => `services:\n  catalog:\n    build: ./catalog\n    command: ["uvicorn", "main:app", "--port", "${port}"]\n`;
    expect(listening({ '.env': 'CATALOG_PORT=8003\n', 'compose.yaml': compose('${CATALOG_PORT}') })['catalog']?.[0]?.port).toBe(8003);
    expect(listening({ 'compose.yaml': compose('${CATALOG_PORT}') })).toEqual({ catalog: [] });
  });

  describe('gunicorn with no bind', () => {
    const GUNICORN = 'FROM python:3.13\nENV PORT=9000\nCMD gunicorn main:app\n';
    const compose = (more: string): string => `services:\n  catalog:\n    build: ./catalog\n${more}`;
    const port = (files: Record<string, string>): unknown => listening(files)['catalog']?.map(({ file: _, line: __, ...rest }) => rest);

    it.each<[string, Record<string, string>, unknown]>([
      ['its image', { 'catalog/Dockerfile': GUNICORN }, [{ port: 9000, setting: 'PORT' }]],
      ['its image, in a way that is not read', { 'catalog/Dockerfile': GUNICORN.replace('9000', '$(random)') }, [{ setting: 'PORT' }]],
      ['nobody', { 'catalog/Dockerfile': GUNICORN.replace('ENV PORT=9000\n', '') }, [DEFAULT]],
      ['the compose file, over its image', { 'catalog/Dockerfile': GUNICORN, 'compose.yaml': compose('    environment:\n      PORT: 9001\n') }, [{ port: 9001, setting: 'PORT' }]],
      ['its image, under a command of the compose file', { 'catalog/Dockerfile': GUNICORN, 'compose.yaml': compose('    command: gunicorn main:app\n') }, [{ port: 9000, setting: 'PORT' }]],
      ['a variable of the compose file nobody fills', { 'catalog/Dockerfile': GUNICORN, 'compose.yaml': compose('    environment:\n      PORT: ${CATALOG_PORT}\n') }, [{ setting: 'PORT' }]],
      ['an environment file', { 'catalog/Dockerfile': GUNICORN, 'catalog.env': 'PORT=9002\n', 'compose.yaml': compose('    env_file: catalog.env\n') }, [{ port: 9002, setting: 'PORT' }]],
      ['an environment file that is not there', { 'catalog/Dockerfile': GUNICORN, 'compose.yaml': compose('    env_file: catalog.env\n') }, [{ setting: 'PORT' }]],
      ['whoever runs a Procfile', { 'catalog/Procfile': 'web: gunicorn main:app\n' }, [{ setting: 'PORT' }]],
      ['a file of its own settings', { 'catalog/Dockerfile': GUNICORN, 'catalog/gunicorn.conf.py': 'bind = "0.0.0.0:7000"\n' }, []],
    ])('takes the port from %s', (_, files, expected) => {
      expect(port(files)).toEqual(expected);
    });
  });

  it('reads a Procfile', () => {
    expect(listening({ 'catalog/Procfile': 'release: alembic upgrade head\nweb: gunicorn main:app -b 0.0.0.0:$PORT\n' })).toEqual({ catalog: [{ setting: 'PORT', file: 'Procfile', line: 2 }] });
  });

  it('says nothing of two services in one directory', () => {
    const services = ['catalog', 'pricing'].map((name) => ({ name, repo: './catalog', type: 'fastapi' }));
    expect(listening({ 'catalog/Dockerfile': IMAGE, 'compose.yaml': 'services:\n  api:\n    build: ./catalog\n' }, { services })).toEqual({});
  });

  it('reads nothing where the project turns its setting files off', () => {
    expect(listening({ 'catalog/Dockerfile': IMAGE }, { settingFiles: { read: false } })).toEqual({});
  });

  it('is put on a copy, behind what the code says', () => {
    const loaded = project({ 'catalog/Dockerfile': IMAGE });
    const graph = { repo: 'catalog', nodes: [{ id: 'repo:catalog', type: 'repo', label: 'catalog', repo: 'catalog', meta: { listen: [{ port: 9000, file: 'main.py', line: 1 }] } }], edges: [], unresolved: [] } as unknown as RepoGraph;
    const [after] = withPythonListening([graph], loaded);
    expect(after?.nodes[0]?.meta?.['listen']).toEqual([{ port: 9000, file: 'main.py', line: 1 }, { port: 8001, file: 'Dockerfile', line: 3 }]);
    expect(graph.nodes[0]?.meta?.['listen']).toHaveLength(1);
  });
});
