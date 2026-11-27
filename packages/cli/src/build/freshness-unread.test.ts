import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { FRESHNESS_FILE, type Freshness } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { runDoctorCommand } from '../commands/doctor.js';

const FIXED = '2026-01-01T00:00:00.000Z';
const quiet = { out(): void {}, err(): void {}, tty: false };

const write = (path: string, text: string): void => {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, text);
};

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-unread-cli-'));
const project = join(scratch, 'shop');
const config = join(project, 'flowatlas.config.json');
write(config, '{ "services": [{ "name": "payments", "repo": "./payments", "type": "nestjs" }] }\n');
write(join(project, 'payments', 'package.json'), '{ "name": "payments" }\n');
write(join(project, 'payments', 'src', 'payments.service.ts'), 'export class PaymentsService {}\n');

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('files the build never read (P413)', () => {
  it('writes freshness version 2 with the directories it read and how it chose its files', async () => {
    await buildProject({ config, builtAt: FIXED, cache: false });
    const freshness = JSON.parse(readFileSync(join(project, '.flowatlas', FRESHNESS_FILE), 'utf8')) as Freshness;
    expect(freshness.freshnessFormatVersion).toBe(2);
    const payments = freshness.services['payments']!;
    expect(Object.keys(payments.files)).toContain('src/payments.service.ts');
    expect(Object.keys(payments.dirs ?? {})).toEqual(['.', 'src']);
    expect(payments.select).toBeDefined();
  }, 180_000);

  it('doctor says a source file added since, and nothing of a README', () => {
    const before = runDoctorCommand({ config, contracts: false }, quiet).complete;
    expect(JSON.stringify(before)).not.toContain('files-unread');
    write(join(project, 'payments', 'src', 'refund.client.ts'), 'export const refund = 1;\n');
    write(join(project, 'payments', 'src', 'NOTES.md'), '# notes\n');
    const { text, complete } = runDoctorCommand({ config, contracts: false }, quiet);
    const said = JSON.stringify(complete);
    expect(said).toContain('files-unread');
    expect(said).toContain('payments: 1 source file added since the build is not in the graph (src/refund.client.ts)');
    expect(said).not.toContain('NOTES.md');
    expect(text).toContain('files-unread');
  }, 180_000);
});
