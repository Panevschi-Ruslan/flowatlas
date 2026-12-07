import { Node, Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { readConfig } from './config.js';

const HEADER = `
declare const process: { env: Record<string, string | undefined> };
declare const configService: { get<T>(key: string, fallback?: T): T | undefined };
declare const fallbackValue: string;
`;

/** Every read of a setting in a sample, as `readConfig` reads it, the outermost read of each expression only. */
const readsIn = (text: string) => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
  const file = project.createSourceFile('/api/src/a.ts', `${HEADER}${text}`);
  const found: Array<{ key: string; defaultValue?: unknown; fallback?: true }> = [];
  file.forEachDescendant((node) => {
    if (!Node.isCallExpression(node) && !Node.isPropertyAccessExpression(node) && !Node.isElementAccessExpression(node)) return;
    const read = readConfig(node);
    if (read === null || read.dynamic === true) return;
    found.push({ key: read.key, ...(read.defaultValue === undefined ? {} : { defaultValue: read.defaultValue }), ...(read.fallback === undefined ? {} : { fallback: read.fallback }) });
  });
  return found;
};

/** Whether a read goes on without its value (P388): what a key set nowhere is judged by. */
describe('a read of a setting that goes on without it', () => {
  it('is one with a default not written out, `??`, `||`, or a test of whether it is there', () => {
    expect(
      readsIn(`
        const a = configService.get('A', fallbackValue);
        const b = process.env.B ?? 'x';
        const c = process.env.C || fallbackValue;
        const d = process.env.D ? 1 : 2;
        if (process.env.E) {}
      `),
    ).toEqual([
      { key: 'A', fallback: true },
      { key: 'B', fallback: true },
      { key: 'C', fallback: true },
      { key: 'D', fallback: true },
      { key: 'E', fallback: true },
    ]);
  });

  it('is not one that needs the key set: a bare read, a refusal when it is missing', () => {
    expect(readsIn("const a = configService.get('A'); const b = process.env.B; if (!process.env.C) throw new Error('C');")).toEqual([
      { key: 'A' },
      { key: 'B' },
      { key: 'C' },
    ]);
    expect(readsIn("const a = configService.get('A', 'x');")).toEqual([{ key: 'A', defaultValue: 'x' }]);
  });
});

/** A key of settings parsed from the environment, read as the brokers read it (R218). */
describe('a read of a key of settings parsed from the environment', () => {
  const SETTINGS = `
    declare const z: any;
    declare function createEnv(options: object): any;
    declare function cleanEnv(env: unknown, spec: object): any;
    declare function str(o?: object): unknown;
    declare function keysFor(area: string): string[];
    const env = createEnv({
      server: { ORDERS_TOPIC: z.string(), AUDIT_TOPIC: z.string().default('audit') },
      runtimeEnv: { ORDERS_TOPIC: process.env.SHOP_ORDERS_TOPIC, AUDIT_TOPIC: process.env.AUDIT_TOPIC },
    });
    const computed = cleanEnv(process.env, Object.fromEntries(keysFor('orders').map((key) => [key, str()])));
  `;

  it('is the variable the runtime environment names, the schema default what stands in', () => {
    expect(readsIn(`${SETTINGS} const a = env.ORDERS_TOPIC; const b = env['AUDIT_TOPIC']; const c = env.ORDERS_TOPIC ?? 'x';`).slice(-3)).toEqual([
      { key: 'SHOP_ORDERS_TOPIC' },
      { key: 'AUDIT_TOPIC', defaultValue: 'audit' },
      { key: 'SHOP_ORDERS_TOPIC', fallback: true },
    ]);
  });

  it('is nothing for a key the settings do not declare, and left to the name where their keys are computed', () => {
    const reads = readsIn(`${SETTINGS} const a = env.OTHER_TOPIC; const b = computed.OTHER_TOPIC;`);
    expect(reads.map((read) => read.key)).toEqual(['SHOP_ORDERS_TOPIC', 'AUDIT_TOPIC']);
  });

  it('is the variable where the key is taken out by destructuring, the default written there standing in', () => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
    const file = project.createSourceFile('/api/src/a.ts', `${HEADER}${SETTINGS} const { ORDERS_TOPIC = 'orders', AUDIT_TOPIC } = env; use(ORDERS_TOPIC, AUDIT_TOPIC);`);
    const call = file.getDescendants().find((node) => Node.isCallExpression(node) && node.getExpression().getText() === 'use');
    const used = call !== undefined && Node.isCallExpression(call) ? call.getArguments() : [];
    expect(used.map((node) => readConfig(node))).toEqual([
      { key: 'SHOP_ORDERS_TOPIC', source: 'process.env', defaultValue: 'orders' },
      { key: 'AUDIT_TOPIC', source: 'process.env', defaultValue: 'audit' },
    ]);
  });
});
