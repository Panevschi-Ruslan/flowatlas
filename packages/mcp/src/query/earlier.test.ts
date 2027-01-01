import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadContractBreaks } from './contracts.js';
import { readQuestions } from './questions.js';

/** What an earlier version wrote beside the database has the secrets in it that are out of the graph since (R249). */
describe('a file an earlier version left beside the database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-mcp-earlier-'));
  const db = join(dir, 'graph.db');
  const channel = 'channel:redis://shop:hush@bus.example.test/orders?token=hush';
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('gives the breaks of the contracts without them', () => {
    writeFileSync(join(dir, 'contracts.json'), JSON.stringify({ findings: [{ severity: 'error', kind: 'missing', message: `sent to ${channel}`, edge: { from: 'shop#a', to: channel } }] }));
    expect(loadContractBreaks(db)).toMatchObject([{ message: 'sent to channel:redis://bus.example.test/orders?token=…', edge: { to: 'channel:redis://bus.example.test/orders?token=…' } }]);
  });

  it('gives the questions asked without them', () => {
    writeFileSync(join(dir, 'questions.jsonl'), `${JSON.stringify({ at: '2026-01-01T00:00:00.000Z', via: 'cli', tool: 'who_calls', ids: [channel], gaps: [] })}\n`);
    const { entries, unreadable } = readQuestions(db);
    expect(unreadable).toBe(0);
    expect(JSON.stringify(entries)).toContain('channel:redis://bus.example.test/orders?token=…');
    expect(JSON.stringify(entries)).not.toContain('hush');
  });
});
