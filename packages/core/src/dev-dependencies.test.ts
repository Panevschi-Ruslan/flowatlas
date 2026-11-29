import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { devOnlyDependencies, sourceImportersOf, withoutDevDependencies } from './dev-dependencies.js';

const temporary: string[] = [];

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const repository = (files: Record<string, string>): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-dev-')));
  temporary.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
};

describe('packages declared only for the build (R205)', () => {
  it('names the devDependencies declared in no other section', () => {
    const pkg = {
      dependencies: { '@acme/http': '4.0.0' },
      peerDependencies: { '@acme/streams': '7.0.0' },
      devDependencies: { '@acme/http': '4.0.0', '@acme/streams': '7.0.0', '@acme/queue': '2.0.0', vitest: '1.0.0' },
    };
    expect(devOnlyDependencies(pkg)).toEqual(['@acme/queue', 'vitest']);
    expect(withoutDevDependencies(pkg, ['@acme/queue', 'vitest']).devDependencies).toEqual({ '@acme/http': '4.0.0', '@acme/streams': '7.0.0' });
    expect(withoutDevDependencies({ name: 'a', devDependencies: { '@acme/queue': '2.0.0' } }, ['@acme/queue'])).toEqual({ name: 'a' });
  });

  it('finds the first source file importing each, in any spelling, and leaves tests and tool configuration out', () => {
    const root = repository({
      'package.json': '{ "name": "ingest" }',
      'src/consume.ts': "import { Client } from '@acme/queue';\n",
      'src/bus.ts': "const bus = require('acme-bus/callback_api');\n",
      'src/lazy.ts': "export const load = () => import('acme-stream');\n",
      'src/consume.test.ts': "import 'acme-tested';\n",
      'test/helpers.ts': "import 'acme-helper';\n",
    });
    const found = sourceImportersOf(root, ['@acme/queue', 'acme-bus', 'acme-stream', 'acme-tested', 'acme-helper']);
    expect(Object.fromEntries(found)).toEqual({
      '@acme/queue': 'src/consume.ts',
      'acme-bus': 'src/bus.ts',
      'acme-stream': 'src/lazy.ts',
    });
  });

  it('leaves out a tool configuration where the whole repository is read', () => {
    const root = repository({
      'package.json': '{ "name": "ingest" }',
      'main.ts': 'export {};\n',
      'vite.config.ts': "import '@acme/queue';\n",
    });
    expect(sourceImportersOf(root, ['@acme/queue']).size).toBe(0);
  });
});
