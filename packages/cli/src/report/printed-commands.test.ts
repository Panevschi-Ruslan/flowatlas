import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIVER_EDITS, makeCrossings, type Crossings } from '../commands/test-crossings.js';
import { pinsSaid, printedCommands } from './printed-commands.js';

/** A command a report prints is run as it is printed (R240): by somebody else, in the project's directory. */
const BIN = resolve(import.meta.dirname, '../../bin/flowatlas.js');
let project: Crossings;

const run = (command: string): string =>
  execFileSync('bash', ['-c', `flowatlas() { "${process.execPath}" "${BIN}" "$@"; }\n${command}`], { cwd: project.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** The command the API section names. */
const printed = (text: string): string => {
  const found = /to check\.[^`]*`(flowatlas diff [^`]+)` lists each/.exec(text)?.[1];
  if (found === undefined) throw new Error(`no command in: ${text.slice(text.indexOf('## API changes')).slice(0, 300)}`);
  return found;
};

beforeAll(() => {
  project = makeCrossings('printed');
  GIVER_EDITS['an event field renamed'](project.swap);
  project.git('catalog-api', 'checkout', '-qb', 'rename;true');
  project.git('catalog-api', 'commit', '-qam', 'rename');
}, 60_000);
afterAll(() => project.remove());

describe('the command a report prints to list the API changes', { timeout: 240_000 }, () => {
  it.each([
    ['flowatlas diff v1', 'flowatlas diff v1 --spec'],
    ['flowatlas diff v1 HEAD --service catalog-api', 'flowatlas diff v1 HEAD --spec --service catalog-api'],
    ['flowatlas diff v1 --format comment', 'flowatlas diff v1 --spec'],
    ['flowatlas diff --env prod', 'flowatlas diff --env prod --spec'],
    [
      "FLOWATLAS_PIN_STOREFRONT=main flowatlas diff --env prod 'rename;true' --service catalog-api",
      "flowatlas diff --env prod 'rename;true' --spec --service catalog-api --pin storefront=main",
    ],
    // The answer of a check is its exit code too: what it prints is the same either way.
    ['flowatlas check --env prod --format markdown || true', 'flowatlas diff --env prod --spec'],
    [
      'flowatlas check --env prod --format markdown --head HEAD --service catalog-api --config ./flowatlas.config.json || true',
      'flowatlas diff --env prod HEAD --spec --service catalog-api --config ./flowatlas.config.json',
    ],
  ])('works as printed after %s', (made, expected) => {
    const command = printed(run(made));
    expect(command).toBe(expected);
    expect(run(command)).toContain('| error | `message-property-removed` |');
  });

  it('works as printed for the docs a branch makes stale', () => {
    mkdirSync(join(project.root, 'docs'), { recursive: true });
    const page = join(project.root, 'docs/stock.md');
    writeFileSync(page, '# Stock\n\n<!-- flowatlas:flow id="POST /items/:id/take" service="catalog-api" view="steps" -->\n<!-- /flowatlas:flow -->\n');
    run('flowatlas build && flowatlas docs --write');
    const kept = readFileSync(page, 'utf8');
    project.swap('catalog-api/src/items/items.service.ts', 'await this.bus.publish(', 'await this.list();\n    await this.bus.publish(');
    const command = /Run `([^`]+)` on this branch/.exec(run('flowatlas diff HEAD'))?.[1];
    expect(command).toBe('flowatlas build && flowatlas docs --write');
    run(command as string);
    expect(readFileSync(page, 'utf8')).not.toBe(kept);
    run('flowatlas docs --check');
  });
});

describe('printedCommands', () => {
  it('names the configuration in each, and quotes what a shell would read', () => {
    const commands = printedCommands({ config: 'my app/flowatlas.config.json', pulled: true });
    expect(commands.spec).toBe("flowatlas diff --pulled --spec --config 'my app/flowatlas.config.json'");
    expect(commands.docsCheck).toBe("flowatlas build --config 'my app/flowatlas.config.json' && flowatlas docs --check --config 'my app/flowatlas.config.json'");
    expect(commands.dead).toBe("flowatlas dead --config 'my app/flowatlas.config.json'");
  });

  it('adds the pins of variables to the ones given, and none of the file', () => {
    expect(
      pinsSaid(['shop=v2'], [
        { service: 'shop', ref: 'v2', from: 'flag' },
        { service: 'orders', ref: 'v3', from: 'env' },
        { service: 'web', ref: 'v1', from: 'file' },
      ]),
    ).toEqual(['shop=v2', 'orders=v3']);
  });
});
