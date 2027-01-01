import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runFindings } from './findings.js';
import { ALERTS, CLIENT, CONTROLLER, makeCrossings, SERVICE, type Crossings } from './test-crossings.js';

/** A field that is not sent and that its receiver may do without, from the source to `flowatlas findings` (R243). */
let project: Crossings;

beforeAll(() => {
  project = makeCrossings('fields-left-out');
}, 60_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

type Swap = Crossings['swap'];
type Reads = 'given up without, by an answer that is held' | 'given up without, by a case' | 'ended for without' | 'gone over only with it' | 'given up without, asked by a name for two' | 'looked up by first' | 'given another where it is not there' | 'asked for beside another' | 'handed to a function first' | 'needed' |'needed beside a value for when it is not there' | 'needed after a check that does not leave' | 'optional, and thrown for without' | 'optional, and counted on' | 'declared optional' | 'with a value for when it is not there' | 'given up without' | 'thrown for without';

const CALL = '    return this.items.archive(id, body.reason);';
const need = (field: string): string => `const need = (of: { ${field}?: unknown }): void => {\n  if (!of.${field}) throw new Error('not whole');\n};\n\n`;
const IS_WHOLE = (field: string): string => `const isWhole = (of: { ${field}?: unknown }): boolean => Boolean(of.${field});\n\n`;
const PAGE ="    if (evt.type !== 'STOCK_LOW') return;\n    this.page(evt.sku, evt.remaining);";
const NEEDED = (swap: Swap): void => swap(ALERTS, '  remaining?: number;', '  remaining: number;');

const CROSSINGS: Record<string, { field: string; leaveOut: (swap: Swap) => void; rename: (swap: Swap) => void; reads: Record<Reads, (swap: Swap) => void> }> = {
  'a body': {
    field: 'reason',
    leaveOut: (swap) => swap(CLIENT, 'archive`, { reason }', 'archive`, { sentAt: 1 }'),
    rename: (swap) => swap(CLIENT, 'archive`, { reason }', 'archive`, { archiveReason: reason }'),
    reads: {
      needed: () => {},
      'given up without, by an answer that is held': (swap) => {
        swap(CONTROLLER, "@Controller('items')", `${IS_WHOLE('reason')}@Controller('items')`);
        swap(CONTROLLER, CALL, '    const ok = isWhole(body);\n    if (!ok) return Promise.resolve();\n    return this.items.archive(id, body.reason.trim());');
      },
      'given up without, by a case': (swap) => swap(CONTROLLER, CALL, '    switch (true) {\n      case !body.reason:\n        return Promise.resolve();\n    }\n    return this.items.archive(id, body.reason.trim());'),
      'ended for without': (swap) => swap(CONTROLLER, CALL, '    if (!body.reason) process.exit(1);\n    return this.items.archive(id, body.reason.trim());'),
      'gone over only with it': (swap) => swap(CONTROLLER, CALL, '    for (let at = 0; body.reason && at < 1; at += 1) return this.items.archive(id, body.reason.trim());\n    return Promise.resolve();'),
      'given up without, asked by a name for two': (swap) => swap(CONTROLLER, CALL, '    const ok = id && body.reason;\n    if (!ok) return Promise.resolve();\n    return this.items.archive(id, body.reason.trim());'),
      'looked up by first': (swap) => swap(CONTROLLER, CALL, '    const found = new Map<string, string>().get(body.reason);\n    return this.items.archive(found ?? id, body.reason.trim());'),
      'given another where it is not there': (swap) => swap(CONTROLLER, CALL, "    let reason = body.reason;\n    if (!reason) reason = 'none';\n    return this.items.archive(id, reason.trim());"),
      'asked for beside another': (swap) => swap(CONTROLLER, CALL, '    if (id && body.reason) return this.items.archive(id, body.reason.trim());\n    return Promise.resolve();'),
      'handed to a function first': (swap) => {
        swap(CONTROLLER, "@Controller('items')", `${need('reason')}@Controller('items')`);
        swap(CONTROLLER, CALL, '    need(body);\n    return this.items.archive(id, body.reason.trim());');
      },
      'needed beside a value for when it is not there': (swap) => swap(CONTROLLER, CALL, "    return this.items.archive(id, (body.reason ?? 'none') + body.reason.trim());"),
      'needed after a check that does not leave': (swap) => swap(CONTROLLER, CALL, '    if (body.reason) console.log(body.reason);\n    return this.items.archive(id, body.reason.trim());'),
      'optional, and thrown for without': (swap) => {
        swap(CONTROLLER, '  reason: string;', '  reason?: string;');
        swap(CONTROLLER, CALL, `    if (!body.reason) throw new Error('no reason');\n${CALL}`);
      },
      'optional, and counted on': (swap) => {
        swap(CONTROLLER, '  reason: string;', '  reason?: string;');
        swap(CONTROLLER, CALL, '    return this.items.archive(id, body.reason!.trim());');
      },
      'declared optional': (swap) => {
        swap(CONTROLLER, '  reason: string;', '  reason?: string;');
        swap(CONTROLLER, CALL, '    return this.items.archive(id, String(body.reason));');
      },
      'with a value for when it is not there': (swap) => swap(CONTROLLER, CALL, "    return this.items.archive(id, body.reason ?? 'none');"),
      'given up without': (swap) => swap(CONTROLLER, CALL, `    if (!body.reason) return Promise.resolve();\n${CALL}`),
      'thrown for without': (swap) => swap(CONTROLLER, CALL, `    if (!body.reason) throw new Error('no reason');\n${CALL}`),
    },
  },
  'an event': {
    field: 'remaining',
    leaveOut: (swap) => swap(SERVICE, "{ type: 'STOCK_LOW', sku, remaining }", "{ type: 'STOCK_LOW', sku, sentAt: 1 }"),
    rename: (swap) => swap(SERVICE, "{ type: 'STOCK_LOW', sku, remaining }", "{ type: 'STOCK_LOW', sku, stockRemaining: remaining }"),
    reads: {
      needed: NEEDED,
      'given up without, by an answer that is held': (swap) => {
        NEEDED(swap);
        swap(ALERTS, '@Injectable()', `${IS_WHOLE('remaining')}@Injectable()`);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    const ok = isWhole(evt);\n    if (!ok) return;\n    this.page('));
      },
      'given up without, by a case': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    switch (true) {\n      case !evt.remaining:\n        return;\n    }\n    this.page('));
      },
      'ended for without': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    if (!evt.remaining) process.exit(1);\n    this.page('));
      },
      'gone over only with it': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    for (let at = 0; evt.remaining && at < 1; at += 1) this.page('));
      },
      'given up without, asked by a name for two': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    const ok = evt.sku && evt.remaining;\n    if (!ok) return;\n    this.page('));
      },
      'looked up by first': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(evt.sku,', '    const found = new Map<number, string>().get(evt.remaining);\n    this.page(found ?? evt.sku,'));
      },
      'given another where it is not there': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(evt.sku, evt.remaining);', '    let remaining = evt.remaining;\n    if (!remaining) remaining = 0;\n    this.page(evt.sku, remaining);'));
      },
      'asked for beside another': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    if (evt.sku && evt.remaining) this.page('));
      },
      'handed to a function first': (swap) => {
        NEEDED(swap);
        swap(ALERTS, '@Injectable()', `${need('remaining')}@Injectable()`);
        swap(ALERTS, PAGE, PAGE.replace('    this.page(', '    need(evt);\n    this.page('));
      },
      'needed beside a value for when it is not there': (swap) => {
        NEEDED(swap);
        swap(ALERTS, 'evt.remaining);', '(evt.remaining ?? 0) + evt.remaining);');
      },
      'needed after a check that does not leave': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('return;\n', 'return;\n    if (evt.remaining) console.log(evt.remaining);\n'));
      },
      'optional, and thrown for without': (swap) => swap(ALERTS, PAGE, PAGE.replace('return;\n', "return;\n    if (!evt.remaining) throw new Error('no count');\n")),
      'optional, and counted on': (swap) => swap(ALERTS, 'evt.remaining);', 'evt.remaining!);'),
      'declared optional': () => {},
      'with a value for when it is not there': (swap) => {
        NEEDED(swap);
        swap(ALERTS, 'evt.remaining);', 'evt.remaining ?? 0);');
      },
      'given up without': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('return;\n', 'return;\n    if (!evt.remaining) return;\n'));
      },
      'thrown for without': (swap) => {
        NEEDED(swap);
        swap(ALERTS, PAGE, PAGE.replace('return;\n', "return;\n    if (!evt.remaining) throw new Error('no count');\n"));
      },
    },
  },
};

/** What is said of the one field: its precision and text, or why it is held back. */
const said = async (field: string): Promise<{ rows: Array<[string, string]>; held: string }> => {
  await buildProject({ config: project.config, builtAt: '2026-01-01T00:00:00.000Z' });
  const run = runFindings({ config: project.config, kind: 'field-never-sent' });
  return {
    rows: run.rows.filter(({ message }) => message.startsWith(`\`${field}\``)).map(({ precision, message }) => [precision, message]),
    held: run.heldBack['field-never-sent']?.why ?? '',
  };
};

describe.each(Object.entries(CROSSINGS))('a field of %s that is not sent', { timeout: 240_000 }, (_name, { field, leaveOut, rename, reads }) => {
  it.each(['needed', 'needed beside a value for when it is not there', 'needed after a check that does not leave', 'looked up by first'] as const)('is listed as sure where it is %s', async (how) => {
    leaveOut(project.swap);
    reads[how](project.swap);
    expect((await said(field)).rows).toEqual([['high', expect.not.stringContaining('it checks')]]);
  });

  it.each([
    ['declared optional', 'is declared as one that may be left out'],
    ['with a value for when it is not there', 'the code goes on without it'],
    ['given another where it is not there', 'the code goes on without it'],
    ['asked for beside another', 'the code goes on without it'],
    ['gone over only with it', 'the code goes on without it'],
  ] as const)('is held back where it is read %s', async (how, why) => {
    leaveOut(project.swap);
    reads[how](project.swap);
    const { rows, held } = await said(field);
    expect(rows).toEqual([]);
    expect(held).toContain(`\`${field}\``);
    expect(held).toContain(why);
  });

  it.each([
    ['given up without', 'it checks for it first and returns early'],
    ['given up without, asked by a name for two', 'it checks for it first and returns early'],
    ['thrown for without', 'it checks for it first and throws'],
    ['optional, and thrown for without', 'it checks for it first and throws'],
    ['optional, and counted on', 'declared as one that may be left out, and read as one that is there'],
    ['handed to a function first', 'it may be checked for in a way that was not read'],
    ['given up without, by an answer that is held', 'it may be checked for in a way that was not read'],
    ['given up without, by a case', 'it checks for it first and returns early'],
    ['ended for without', 'it checks for it first and throws'],
  ] as const)('is listed at medium where the code is %s it', async (how, effect) => {
    leaveOut(project.swap);
    reads[how](project.swap);
    expect((await said(field)).rows).toEqual([['medium', expect.stringContaining(effect)]]);
  });

  it('is listed at medium where it may be left out and looks renamed', async () => {
    rename(project.swap);
    reads['declared optional'](project.swap);
    expect((await said(field)).rows).toEqual([['medium', expect.stringContaining('declared as one that may be left out')]]);
  });
});
