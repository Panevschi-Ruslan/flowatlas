import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { hasAnyDependency, type PackageJson } from '@flowatlas/core';
import { afterEach, describe, expect, it } from 'vitest';
import { devEvidenceOf, withSourceEvidence } from './dev-evidence.js';
import type { BrokerSpec } from './adapters/index.js';

const temporary: string[] = [];

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const service = (files: Record<string, string>): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-dev-broker-')));
  temporary.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
};

/** A description switched on by one client, the way the built-in ones are. */
const spec = {
  name: 'queue-client',
  detect: (pkg: PackageJson) => hasAnyDependency(pkg, ['@acme/queue']),
  producerPatterns: [],
  consumerDecorators: [],
  consumerPatterns: [],
  channelKind: 'queue',
} as unknown as BrokerSpec;

const DEV: PackageJson = { name: 'ingest', devDependencies: { '@acme/queue': '1.0.0', vitest: '1.0.0' } };

describe('a broker description switched on by a client declared for the build (R205)', () => {
  it('applies where a source file imports the client, and names it', () => {
    const dir = service({ 'src/main.ts': "import { Queue } from '@acme/queue/client';\n" });
    expect(devEvidenceOf(spec, DEV, undefined, dir)).toEqual({ packages: ['@acme/queue'], importer: 'src/main.ts' });
    expect(withSourceEvidence(spec).detect(DEV, undefined, dir)).toBe(true);
  });

  it('does not apply where only a test imports it', () => {
    const dir = service({ 'src/main.ts': 'export {};\n', 'src/main.spec.ts': "import '@acme/queue';\n" });
    expect(devEvidenceOf(spec, DEV, undefined, dir)).toEqual({ packages: ['@acme/queue'] });
    expect(withSourceEvidence(spec).detect(DEV, undefined, dir)).toBe(false);
  });

  it('says nothing where the client is declared for run time, or where there is no directory to read', () => {
    const dir = service({ 'src/main.ts': 'export {};\n' });
    const runTime: PackageJson = { dependencies: { '@acme/queue': '1.0.0' }, devDependencies: { '@acme/queue': '1.0.0' } };
    expect(devEvidenceOf(spec, runTime, undefined, dir)).toBeUndefined();
    expect(withSourceEvidence(spec).detect(runTime, undefined, dir)).toBe(true);
    expect(devEvidenceOf(spec, DEV)).toBeUndefined();
    expect(withSourceEvidence(spec).detect(DEV)).toBe(true);
    expect(withSourceEvidence(spec).detect({ name: 'other' }, undefined, dir)).toBe(false);
  });
});
