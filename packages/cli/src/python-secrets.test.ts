import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { codeWithoutCredentials, type ProjectGraph } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './commands/build.js';

/** The secrets a FastAPI service writes in its code reach neither the graph nor an answer that shows the code (R258). */
const CLI = resolve(import.meta.dirname, '..', 'bin', 'flowatlas.js');
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-secrets-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const config = join(scratch, 'flowatlas.config.json');

const FILES: Record<string, string> = {
  'flowatlas.config.json': JSON.stringify({ services: [{ name: 'catalog', repo: './catalog', type: 'fastapi' }, { name: 'orders', repo: './orders', type: 'fastapi' }] }),
  'orders/requirements.txt': 'fastapi==0.115.0\n',
  'orders/main.py': ['from fastapi import FastAPI', '', 'app = FastAPI()', '', '', '@app.get("/items")', 'def items():', '    return []', ''].join('\n'),
  'catalog/requirements.txt': 'fastapi==0.115.0\nhttpx==0.28.0\npydantic-settings==2.6.0\n',
  'catalog/main.py': [
    'import os',
    'from typing import Annotated, Optional',
    '',
    'import httpx',
    'from fastapi import FastAPI, Header',
    'from pydantic import Field, SecretStr',
    'from pydantic_settings import BaseSettings',
    '',
    'app = FastAPI()',
    '',
    '',
    'class Settings(BaseSettings):',
    '    title: str = "Catalog of the shop"',
    '    orders_url: str = "http://orders:8000"',
    '    db_password: str = "hush-a"',
    '    api_key: Optional[str] = Field(default="hush-b", alias="KEY")',
    '    signing_secret: SecretStr = SecretStr("hush-c")',
    '    private_key: str = """-----BEGIN',
    'hush-d',
    '-----END"""',
    '    token: Annotated[str, Field(min_length=3)] = os.getenv("API_TOKEN") or "hush-e"',
    '    last: int = 1',
    '',
    '',
    'settings = Settings()',
    '',
    '',
    '@app.get("/shown")',
    'def shown(x_api_key: Annotated[str, Header()] = "hush-f"):',
    '    httpx.get(',
    '        "http://user:"',
    '        "hush-g@orders:8000/items",',
    '        headers={"X-Api-Key": b"hush-h", "Authorization": f"Bearer hush-i"},',
    '        auth=("user", "hush-j"),',
    '    )',
    '    httpx.get("http://orders:8000/items?page=1&token=" "hush-k")',
    '    connect(host="store", password="hush-m")',
    '    os.environ["API_KEY"] = "hush-n"',
    '    key = os.getenv("API_KEY") if settings.last else "hush-o"',
    '    return httpx.get(f"{settings.orders_url}/items", params={"api_key": os.environ.get("API_KEY", "hush-l")})',
    '',
  ].join('\n'),
};

const secretsIn = (text: string): string[] => [...new Set(text.match(/hush-[a-z]/g) ?? [])];

beforeAll(async () => {
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(scratch, name)), { recursive: true });
    writeFileSync(join(scratch, name), text);
  }
  await buildProject({ config });
}, 120_000);

describe('the secrets a Python service writes in its code (R258)', () => {
  it('are not in a default a function makes', () => {
    expect(codeWithoutCredentials('    api_key: str = field(default_factory=lambda: "hush-a")')).toBe('    api_key: str = field(default_factory=lambda: "…")');
    const title = '    title: str = field(default_factory=lambda: "Catalog")';
    expect(codeWithoutCredentials(title)).toBe(title);
  });

  it('are not in what a client is made with', () => {
    const MADE: ReadonlyArray<readonly [string, string]> = [
      ['redis.Redis(host="cache", password="hush-a")', 'redis.Redis(host="cache", password="…")'],
      ['psycopg2.connect(dbname="orders", password="hush-a")', 'psycopg2.connect(dbname="orders", password="…")'],
      ['boto3.client("s3", aws_secret_access_key="hush-a")', 'boto3.client("s3", aws_secret_access_key="…")'],
      ['OpenAI(api_key="hush-a")', 'OpenAI(api_key="…")'],
      ['app.add_middleware(SessionMiddleware, secret_key="hush-a")', 'app.add_middleware(SessionMiddleware, secret_key="…")'],
      ['task.apply_async(args=[1], routing_key="orders.made")', 'task.apply_async(args=[1], routing_key="orders.made")'],
      ['Column(ForeignKey("orders.id"), primary_key=True, foreign_key="orders.id")', 'Column(ForeignKey("orders.id"), primary_key=True, foreign_key="orders.id")'],
      ['events: str = Kafka(key="id")', 'events: str = Kafka(key="id")'],
    ];
    expect(MADE.map(([code]) => codeWithoutCredentials(code))).toEqual(MADE.map(([, shown]) => shown));
  });

  it('are in no file of the output, and its requests join as they did', () => {
    const output = join(scratch, '.flowatlas');
    const files = readdirSync(output, { recursive: true, encoding: 'utf8' }).map((name) => join(output, name)).filter((path) => statSync(path).isFile());
    expect(files.length).toBeGreaterThan(5);
    expect(files.flatMap((path) => secretsIn(readFileSync(path, 'latin1')).map((secret) => [path, secret]))).toEqual([]);
    const graph = JSON.parse(readFileSync(join(output, 'project-graph.json'), 'utf8')) as ProjectGraph;
    const joined = graph.edges.filter((edge) => edge.type === 'http_calls' && edge.to === 'entry:orders:http:GET:/items');
    expect(joined.length).toBeGreaterThanOrEqual(2);
  });

  it('are in no answer that shows the code, which has the lines and the names it had', async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp', '--config', config, '--all-tools'] });
    const client = new Client({ name: 'python-secrets-test', version: '0' });
    await client.connect(transport);
    try {
      const ask = async (name: string, args: Record<string, unknown>): Promise<string> => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map(({ text }) => text).join('\n');
      const route = await ask('get_source', { symbol: 'shown', whole: true });
      expect(route).toContain('X-Api-Key');
      expect(route).toContain('page=1&token=');
      // What stands after a text of several lines is shown from the line it is on.
      expect(route).toContain('def shown(');
      expect(route).toContain('params=');
      expect(route).toContain('host="store", password="…"');
      const answers = [route, await ask('get_flow', { entry: 'GET /shown', detail: 3 }), await ask('explain', { symbol: 'shown' }), await ask('search', { query: 'shown' }), await ask('cant_follow', {}), await ask('findings', {})];
      expect(answers.flatMap(secretsIn)).toEqual([]);
    } finally {
      await client.close();
    }
    const flow = spawnSync(process.execPath, [CLI, 'flow', 'GET /shown', '--detail', '3', '--config', config], { cwd: scratch, encoding: 'utf8' });
    expect(flow.stdout).toContain('def shown(');
    expect(secretsIn(flow.stdout + flow.stderr)).toEqual([]);
  }, 120_000);
});
