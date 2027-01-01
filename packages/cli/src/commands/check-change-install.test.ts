import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@flowatlas/core';
import { checkChangeAnswer, type ChangeCheckInput } from '@flowatlas/mcp';
import { afterAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { checkWorkingTree } from './check-change.js';
import { makeShop, write, type Shop } from './test-shop.js';

/**
 * A package that came in since the build (R265): the calls it was hiding, and
 * what was always wrong with them, are not the change's. An edit beside it is.
 */
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'flowatlas-check-install-')));
let shops = 0;
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

interface Answer {
  verdict: string;
  because: string[];
  read: string[];
  readAsNow?: string[];
  breaks: Array<{ message: string; edge: { from: string } }>;
  left?: string[];
}

const checked = async (shop: Shop, input: Partial<ChangeCheckInput> = {}): Promise<Answer> => checkChangeAnswer(await checkWorkingTree(loadConfig(shop.config), input), { maxNodes: 20 }) as Answer;

/** The shop as built without the package, which comes in after. */
const builtWithout = async (before: (shop: Shop, root: string) => void = () => undefined): Promise<{ shop: Shop; root: string }> => {
  const root = join(scratch, `shop-${(shops += 1)}`);
  const shop = makeShop(root);
  before(shop, root);
  await buildProject({ config: shop.config });
  return { shop, root };
};

const swap = (path: string, from: string, to: string): void => {
  const text = readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${path} lacks ${from}`);
  writeFileSync(path, text.replace(from, () => to));
};

const ANOTHER ="\n\n  @Post('again')\n  again() {\n    return this.http.post('http://orders/orders', { total: 2 });\n  }\n}\n";
/** One more request of the caller that leaves the field out too. */
const edit = (shop: Shop): void => writeFileSync(shop.caller, readFileSync(shop.caller, 'utf8').replace(/\n\}\n$/, ANOTHER));

describe('check-change after an install', { timeout: 300_000 }, () => {
  it('has one reading on both sides where the install is all there is, asked about every service, that one or the other', async () => {
    const { shop } = await builtWithout();
    shop.install();
    for (const services of [undefined, ['billing'], ['orders']]) {
      const answer = await checked(shop, services === undefined ? {} : { services });
      expect([services, answer.verdict, answer.breaks, answer.readAsNow], answer.because.join('; ')).toEqual([services, 'safe', [], ['billing']]);
      expect((answer.left ?? []).join('\n')).not.toContain('billing changed');
    }
  });

  it('is the same where node_modules itself appears, with the lockfile it writes', async () => {
    const { shop, root } = await builtWithout((_shop, at) => {
      rmSync(join(at, 'billing/node_modules'), { recursive: true });
      rmSync(join(at, 'billing/package-lock.json'));
    });
    shop.install();
    writeFileSync(join(root, 'billing/package-lock.json'), '{"lockfileVersion":3}');
    const answer = await checked(shop);
    expect([answer.verdict, answer.readAsNow], answer.because.join('; ')).toEqual(['safe', ['billing']]);
  });

  it('finds an edit of the other service, and of that one, and blames neither for what the install let be read', async () => {
    const { shop, root } = await builtWithout();
    shop.install();
    edit(shop);
    const own = await checked(shop);
    expect([own.verdict, own.read], own.because.join('; ')).toEqual(['unsafe', ['billing']]);
    // The request that was there before leaves the field out as well, and is not new.
    const line = readFileSync(shop.caller, 'utf8').split('\n').findIndex((text) => text.includes('total: 2')) + 1;
    expect(own.breaks.map(({ edge }) => edge.from)).toEqual([expect.stringContaining(`billing.controller.ts:${line}:`)]);

    shop.git('billing', 'checkout', '-q', '--', '.');
    const controller = join(root, 'orders/src/orders.controller.ts');
    writeFileSync(controller, readFileSync(controller, 'utf8').replace("@Controller('orders')", "@Controller('sales')"));
    const other = await checked(shop);
    expect([other.verdict, other.read, other.readAsNow], other.because.join('; ')).toEqual(['unsafe', ['orders'], ['billing']]);
    expect(other.because.join('; ')).toContain('lost its target');
  });

  it('says that the two can not be told apart where the code the build read is in no commit, lists what it found and decides nothing', async () => {
    const { shop } = await builtWithout((made) => writeFileSync(made.caller, `${readFileSync(made.caller, 'utf8')}// not committed\n`));
    shop.install();
    writeFileSync(shop.caller, readFileSync(shop.caller, 'utf8').replace('// not committed\n', ''));
    edit(shop);
    const answer = await checked(shop);
    expect(answer.verdict).toBe('unknown');
    expect(answer.because[0]).toMatch(/^billing was edited and a package it lacked was installed since the build, .*: run flowatlas check-change --base HEAD/);
    expect(answer.breaks.length).toBeGreaterThan(0);
    const since = await checked(shop, { base: 'HEAD' });
    expect([since.verdict, since.breaks.length], since.because.join('; ')).toEqual(['unsafe', 1]);
  });

  const GOOD = 'export class Sent {\n  channel: string;\n}\n';
  const POOR = 'export class Sent {\n  total: number;\n}\n';
  it.each<[string, string, string, string, 'one' | 'none', string]>([
    ['as the commit has it', GOOD, GOOD, POOR, 'one', 'unsafe'],
    ['good and not committed, poor as in the commit now', POOR, GOOD, POOR, 'one', 'unknown'],
    ['poor and not committed, as it is now', GOOD, POOR, POOR, 'one', 'unknown'],
    ['in no repository of the service', GOOD, GOOD, GOOD, 'none', 'unknown'],
  ])('compares what was read outside the folder with the commit too: %s', async (_name, committed, atBuild, now, repository, verdict) => {
    const { shop, root } = await builtWithout((made, at) => {
      const lib = join(at, 'lib/index.ts');
      write(lib, committed);
      swap(made.caller, 'import { HttpService }', "import { Sent } from '../../lib/index';\nimport { HttpService }");
      swap(made.caller, '  pay() {', '  pay(sent: Sent) {');
      swap(made.caller, '{ total: 1 }', 'sent');
      if (repository === 'one') {
        for (const name of ['orders', 'billing']) rmSync(join(at, name, '.git'), { recursive: true });
        write(join(at, '.gitignore'), 'node_modules\n.flowatlas\n');
        made.git('.', 'init', '-q', '-b', 'main');
      }
      const where = repository === 'one' ? '.' : 'billing';
      made.git(where, 'add', '-A');
      made.git(where, 'commit', '-qm', 'shared');
      write(lib, atBuild);
    });
    shop.install();
    write(join(root, 'lib/index.ts'), now);
    // Nothing that matters, and no more an install alone.
    swap(join(root, 'billing/src/main.ts'), 'void Nest', 'export const seen = 1;\nvoid Nest');
    const answer = await checked(shop);
    expect(answer.verdict, answer.because.join('; ')).toBe(verdict);
    if (verdict === 'unknown') expect(answer.because[0]).toMatch(/^billing was edited and a package it lacked was installed since the build, /);
  });

  it('says that the other service may be joined, whichever of the two got the package and whichever was asked about', async () => {
    const { shop, root } = await builtWithout((made) => {
      swap(made.caller, '{ total: 1 }', "{ channel: 'a' }");
      made.git('billing', 'commit', '-qam', 'good');
    });
    shop.install();
    swap(join(root, 'orders/src/orders.controller.ts'), "@Controller('orders')", "@Controller('sales')");
    const billing = await checked(shop, { services: ['billing'] });
    expect(billing.verdict).toBe('unknown');
    expect(billing.because.join('; ')).toMatch(/orders changed, may be joined to billing .*run flowatlas check-change --service billing --service orders/);
    expect((await checked(shop, { services: ['billing', 'orders'] })).verdict).toBe('unsafe');

    // The call the package was hiding is gone as well: nothing that is read has it.
    swap(shop.caller, "return this.http.post('http://orders/orders', { channel: 'a' });", "return 'paid';");
    const orders = await checked(shop, { services: ['orders'] });
    expect(orders.verdict).toBe('unknown');
    expect(orders.because.join('; ')).toMatch(/billing changed, may be joined to orders .*run flowatlas check-change --service orders --service billing/);

    // A build takes the install in, and with it the doubt.
    await buildProject({ config: shop.config });
    swap(shop.caller, "return 'paid';", "return 'paid twice';");
    swap(join(root, 'orders/src/orders.controller.ts'), 'return body.channel;', "return 'made';");
    for (const services of [['billing'], ['orders']]) expect([services, (await checked(shop, { services })).verdict]).toEqual([services, 'safe']);
  });
});
