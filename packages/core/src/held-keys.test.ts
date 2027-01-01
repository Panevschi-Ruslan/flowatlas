import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { acceptedPathFor, compileAccepted, readAccepted } from './accepted.js';
import { loadConfig } from './config.js';
import { idWithoutCredentials, valueWithoutCredentials } from './address-credentials.js';
import { cleanedByPart, namesKey } from './held-keys.js';
import { readObserved } from './observed.js';

const dir = mkdtempSync(join(tmpdir(), 'flowatlas-held-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('a key kept in a file of the project (R249)', () => {
  it.each([
    ['rule|no-bus|entry:shop:http:GET:/items|channel:redis://shop:hush@bus.example.test/orders', 'rule|no-bus|entry:shop:http:GET:/items|channel:redis://bus.example.test/orders'],
    ['rule|no-bus|shop#src/a.ts~GET /items?token=hush|channel:orders', 'rule|no-bus|shop#src/a.ts~GET /items?token=…|channel:orders'],
    ['rule|no-api|shop#src/a.ts|external_api:shop:hush@api.example.test', 'rule|no-api|shop#src/a.ts|external_api:api.example.test'],
    // The host was cut inside a password with a slash in it.
    ['rule|no-api|shop#src/a.ts|external_api:shop:hush', 'rule|no-api|shop#src/a.ts|external_api:…'],
    // A `|` in the password: which part it is in cannot be told, and it is out all the same.
    ['rule|no-bus|shop#src/a.ts|channel:redis://shop:hu|hush@bus.example.test/orders', 'rule|no-bus|shop#src/a.ts|channel:redis://bus.example.test/orders'],
    // Two that have something to take out, of each kind: neither takes the other with it.
    ['rule|bus|channel:http://a.test/x?token=hush|channel:http://shop:hush@b.test/y', 'rule|bus|channel:http://a.test/x?token=…|channel:http://b.test/y'],
    ['shop#src/a.ts~GET /items?token=hush|emits|channel:redis://shop:hush@b.test/y', 'shop#src/a.ts~GET /items?token=…|emits|channel:redis://b.test/y'],
    ['shop|src/a.ts|/items?token=hush|api-path-dynamic', 'shop|src/a.ts|/items?token=…|api-path-dynamic'],
    ["shop|src/a.ts|fetch(path || '/items?token=hush')|dynamic-http-url", "shop|src/a.ts|fetch(path || '/items?token=…')|dynamic-http-url"],
  ])('is read without the secret in it: %s', (key, kept) => {
    expect(idWithoutCredentials(key)).toBe(kept);
    expect(idWithoutCredentials(kept)).toBe(kept);
    // As it stands in a report, a value as well as a name.
    if (!key.endsWith(':hush')) expect(valueWithoutCredentials({ newKeys: [key], [key]: 1 })).toEqual({ newKeys: [kept], [kept]: 1 });
  });

  it.each(['rule|no-bus|unchecked|to', 'rule|tokens|entry:issued-tokens:http:GET:/|channel:orders', 'rule|no-api|shop#src/a.ts|external_api:api.example.test:8080'])('stays as it is without one: %s', (key) => {
    expect(idWithoutCredentials(key)).toBe(key);
  });

  it.each(["process.env.API_KEY||'hush'|a|b", "API_KEY||'hush'|a|b", "a || b | c", 'KEY|', 'one text'])('is no text of code, whose name and value are read together: %s', (text) => {
    expect(cleanedByPart(text, () => '')).toBeUndefined();
  });

  it('names what is named after its user since, and nothing else', () => {
    expect(namesKey('rule|a|shop#x|channel:…', 'rule|a|shop#x|channel:… of shop#x')).toBe(true);
    expect(namesKey('rule|a|shop#x|channel:…', 'rule|a|shop#y|channel:… of shop#x')).toBe(false);
    expect(namesKey('rule|a|shop#x|channel:orders', 'rule|a|shop#x|channel:orders of shop')).toBe(false);
    expect(namesKey('rule|a|channel:orders|channel:…', 'rule|a|channel:orders of shop|channel:… of shop')).toBe(false);
  });
});

describe('what a project keeps beside its graph, written by an earlier version (R249)', () => {
  it('names in its configuration what it named', () => {
    const path = join(dir, 'flowatlas.config.json');
    const channel = 'redis://shop:hush@bus.example.test/orders';
    writeFileSync(path, JSON.stringify({
      services: [],
      rules: [{ name: 'no-bus', severity: 'error', forbid: { from: { service: 'shop' }, to: { channel } } }],
      contracts: { ignoreEdges: [`shop#src/a.ts:A.b|emits|channel:${channel}`] },
    }));
    const { config } = loadConfig(path);
    expect(config.contracts.ignoreEdges).toEqual(['shop#src/a.ts:A.b|emits|channel:redis://bus.example.test/orders']);
    expect(config.rules).toMatchObject([{ name: 'no-bus', forbid: { from: { service: 'shop' }, to: { channel: 'redis://bus.example.test/orders' } } }]);
  });

  it('accepts what it accepted, on a route too', () => {
    const db = join(dir, 'graph.db');
    const entry = { reason: 'target-route-not-found', note: 'asked with ?token=hush', path: 'GET /items?token=hush', acceptedAt: '2026-01-01T00:00:00.000Z' };
    writeFileSync(acceptedPathFor(db), JSON.stringify({ acceptedFormatVersion: 2, gaps: [entry] }));
    const { gaps } = readAccepted(db);
    expect(JSON.stringify(gaps)).not.toContain('hush');
    expect(compileAccepted(gaps).match({ reason: 'target-route-not-found', symbol: 'GET /items?token=…' })?.reason).toBe('target-route-not-found');
  });

  it('counts what was seen at run time under the ids of today', () => {
    const path = join(dir, 'observed.json');
    const channels = { 'channel:redis://shop:hush@bus.example.test/orders': { hits: 2 } };
    writeFileSync(path, JSON.stringify({ observedFormatVersion: 2, spans: 1, joins: {}, entries: {}, symbols: {}, channels, unmatched: [], ambiguous: [] }));
    const { observed, problem } = readObserved(path);
    expect(problem).toBeUndefined();
    expect(JSON.stringify(observed)).not.toContain('hush');
    expect(Object.keys(observed?.channels ?? {})).toEqual(['channel:redis://bus.example.test/orders']);
  });
});
