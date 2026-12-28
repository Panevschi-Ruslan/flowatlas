import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { linkRepos, unlinkRepos } from './commands/link.js';
import { installMcp } from './commands/mcp.js';
import { isNotUtf8 } from './not-utf8.js';

/**
 * A person's file the CLI reads and writes back is left as it is where it is
 * not UTF-8 (R238): `.mcp.json` and the configuration. The files `agents`
 * writes are in `agents/shared-block.test.ts`, documents in `docs.test.ts`.
 */
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-utf8-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const quiet = (): void => undefined;

/** `gateway` and `web`, joined by a configuration; `web` registers a server of its own, `café`, in Latin-1. */
const project = (name: string) => {
  const root = join(scratch, name);
  for (const service of ['gateway', 'web', 'orders']) mkdirSync(join(root, service), { recursive: true });
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(config, JSON.stringify({ services: ['gateway', 'web'].map((service) => ({ name: service, repo: `./${service}`, type: 'nestjs' })) }));
  const servers = join(root, 'web', '.mcp.json');
  writeFileSync(servers, Buffer.from('{"mcpServers":{"caf\u00e9":{"command":"x"},"flowatlas":{"command":"old"}}}', 'latin1'));
  return { root, config, servers, before: readFileSync(servers) };
};

describe('a file that is not UTF-8 (R238)', () => {
  it('stops mcp --install as one that is not JSON does, before any repository is written', () => {
    const { root, config, servers, before } = project('install');
    for (const dryRun of [true, false]) {
      expect(() => installMcp({ config, dryRun, print: quiet })).toThrow(`${servers} is not UTF-8; save it as UTF-8 and run this again`);
      expect(readFileSync(servers).equals(before)).toBe(true);
      expect(existsSync(join(root, 'gateway', '.mcp.json'))).toBe(false);
    }
    // Another repository alone is written, and so is this one once it is UTF-8, its own server kept.
    expect(installMcp({ config, repo: 'gateway', print: quiet })[0]?.changed).toBe(true);
    writeFileSync(servers, before.toString('latin1'), 'utf8');
    installMcp({ config, print: quiet });
    expect(Object.keys(JSON.parse(readFileSync(servers, 'utf8')).mcpServers)).toEqual(['caf\u00e9', 'flowatlas']);
  });

  it('is named and left by unlink, which takes the service out of the project', () => {
    const { config, servers, before } = project('unlink');
    const said: string[] = [];
    unlinkRepos(['web'], { config, print: (line) => said.push(line) });
    expect(said).toContain(`  not UTF-8, so not changed  ${servers}`);
    expect(readFileSync(servers).equals(before)).toBe(true);
    expect(readFileSync(config, 'utf8')).not.toContain('web');
  });

  it('is not written back by link or unlink where it is the configuration', () => {
    const { root, config } = project('configuration');
    writeFileSync(config, Buffer.from(readFileSync(config, 'utf8').replace('"web"', '"caf\u00e9"'), 'latin1'));
    const before = readFileSync(config);
    expect(() => linkRepos([join(root, 'orders')], { config, print: quiet })).toThrow('is not UTF-8');
    expect(() => unlinkRepos(['gateway'], { config, print: quiet })).toThrow('is not UTF-8');
    expect(readFileSync(config).equals(before)).toBe(true);
  });

  it('is told by its bytes, and one that is not there is none', () => {
    const at = join(scratch, 'one');
    for (const [bytes, not] of [
      [Buffer.from('caf\u00e9'), false],
      [Buffer.from('\uFEFFcaf\u00e9'), false],
      [Buffer.from(''), false],
      [Buffer.from('caf\u00e9', 'latin1'), true],
      [Buffer.from('plain', 'utf16le'), true],
    ] as const) {
      writeFileSync(at, bytes);
      expect(isNotUtf8(at)).toBe(not);
    }
    expect(isNotUtf8(join(scratch, 'none'))).toBe(false);
  });
});
