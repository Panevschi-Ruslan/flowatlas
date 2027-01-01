import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { causePartsOf, parseConfig, type RepoGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { extractRepo } from '../extract-repo.js';

/**
 * A client injected by a token whose declared type is from a package nobody
 * installed (R265): the row about the token names the package, since the calls
 * on it are read by that type once it is there.
 */
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const read = (parameter: string, imports: string, files: Record<string, string> = {}, providers = ''): Promise<RepoGraph> => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-nest-missing-')));
  roots.push(root);
  const written: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'billing', dependencies: { '@nestjs/common': '^11', '@nestjs/axios': '^4', '@acme/orders-client': '^1' } }),
    'tsconfig.json': JSON.stringify({ compilerOptions: { experimentalDecorators: true, strict: false, moduleResolution: 'node' }, include: ['src'] }),
    'src/app.module.ts': `import { Module } from '@nestjs/common';\nimport { OrdersClient } from './orders.client';\n${imports}\n@Module({ providers: [OrdersClient${providers}] })\nexport class AppModule {}\n`,
    'src/orders.client.ts': `import { forwardRef, Inject, Injectable } from '@nestjs/common';\n${imports}\n@Injectable()\nexport class OrdersClient {\n  constructor(${parameter}) {}\n  send() {\n    return this.http.post('http://orders/orders', {});\n  }\n}\n`,
    ...files,
  };
  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return extractRepo({ rootDir: root, repo: 'billing', config: parseConfig({}) });
};

const causesOf = (graph: RepoGraph, reason: string): Array<{ cause: string; package?: string }> =>
  graph.unresolved.filter((row) => row.reason === reason).flatMap((row) => causePartsOf(row).map((part) => ({ cause: part.cause, ...(part.package === undefined ? {} : { package: part.package }) })));

const AXIOS = "import { HttpService } from '@nestjs/axios';";
const HERE = {
  'node_modules/@nestjs/axios/package.json': JSON.stringify({ name: '@nestjs/axios', version: '4.0.0', types: 'index.d.ts' }),
  'node_modules/@nestjs/axios/index.d.ts': 'export declare class HttpService { post(url: string, data?: unknown): unknown; }\n',
};

describe('a token whose declared type is from a package that is not installed (R265)', () => {
  it.each([
    ["@Inject('HTTP') private readonly http: HttpService", AXIOS, '@nestjs/axios'],
    ['@Inject(forwardRef(() => HttpService)) private readonly http: HttpService', AXIOS, '@nestjs/axios'],
    ["@Inject('CATALOG') private readonly http: OrdersApi", "import { OrdersApi } from '@acme/orders-client';", '@acme/orders-client'],
  ])('%s names the package', async (parameter, imports, name) => {
    expect(causesOf(await read(parameter, imports), 'di-token-unknown')).toEqual([{ cause: 'module-not-installed', package: name }]);
  });

  it('keeps the cause of the token where the type is known, is written in place or is not there', async () => {
    const own = { cause: 'token-not-provided' };
    expect(causesOf(await read("@Inject('HTTP') private readonly http: HttpService", AXIOS, HERE), 'di-token-unknown')).toEqual([own]);
    expect(causesOf(await read("@Inject('HTTP') private readonly http: { post(url: string, data: unknown): unknown }", ''), 'di-token-unknown')).toEqual([own]);
    expect(causesOf(await read("@Inject('HTTP') private readonly http", ''), 'di-token-unknown')).toEqual([own]);
  });

  it('names it on the call where a module provides the token, and keeps the cause of the token where the type is known', async () => {
    const provided = ", { provide: 'HTTP', useFactory: () => new HttpService() }";
    const parameter = "@Inject('HTTP') private readonly http: HttpService";
    expect(causesOf(await read(parameter, AXIOS, {}, provided), 'call-through-token')).toEqual([{ cause: 'module-not-installed', package: '@nestjs/axios' }]);
    expect(causesOf(await read(parameter, AXIOS, HERE, provided), 'call-through-token')).toEqual([{ cause: 'untyped-di-token' }]);
  });
});
