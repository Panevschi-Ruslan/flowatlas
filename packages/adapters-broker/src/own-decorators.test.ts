import { Project, SyntaxKind, type MethodDeclaration } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { ownDecoratorUses, useArgumentAt } from './own-decorators.js';

/**
 * A decorator of the repository's own that applies one a description knows
 * (R221), read on in-memory projects: the three ways it is applied, a
 * decorator kept under a name, one of the repository's own calling another,
 * a decorator of the framework's own transports as readily as the
 * in-process emitter's, and nothing for one written on the method itself or
 * one that applies nothing known.
 */
const STUB = `
export declare function OnEvent(event: string | symbol | Array<string | symbol>, options?: unknown): MethodDecorator;
export declare function EventPattern(pattern: unknown, transport?: unknown): MethodDecorator;
export declare function applyDecorators(...decorators: MethodDecorator[]): MethodDecorator;
`;

/** Read with named imports, as a listener is written. */
const listenerOf = (decorators: string, listener: string): MethodDeclaration => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false, experimentalDecorators: true } });
  project.createSourceFile('/node_modules/fw/index.d.ts', STUB);
  project.createSourceFile('/node_modules/fw/package.json', '{ "name": "fw", "types": "index.d.ts" }');
  const names = [...decorators.matchAll(/export (?:function|const) (\w+)/g)].map((match) => match[1]);
  project.createSourceFile(`/shop/src/decorators.ts`, `import { OnEvent, EventPattern, applyDecorators } from 'fw';\n${decorators}`);
  const file = project.createSourceFile(
    `/shop/src/listeners.ts`,
    `import { OnEvent } from 'fw';\nimport { ${names.join(', ')} } from './decorators';\nclass Listeners {\n  ${listener}\n  handle(batch: unknown): void {}\n}\n`,
  );
  return file.getDescendantsOfKind(SyntaxKind.MethodDeclaration).find((each) => each.getName() === 'handle') as MethodDeclaration;
};

describe('a decorator of the repository that applies a known one (R221)', () => {
  it('reads one applied there and then, handed to applyDecorators, or answered, and moves the name to the use', () => {
    const applied = listenerOf(
      'export function OnBatch(event: string): MethodDecorator { return (t, k, d) => { OnEvent(event)(t, k, d); }; }',
      "@OnBatch('account.billed')",
    );
    const [use] = ownDecoratorUses(applied, 'OnEvent');
    expect(use?.through).toEqual(['OnBatch']);
    expect(use?.applied.getText()).toBe('OnEvent(event)');
    expect(use === undefined ? undefined : useArgumentAt(use, 0)).toBe(0);

    const composed = listenerOf("export const OnQuiet = (event: string) => applyDecorators(OnEvent(event, { async: true }));", "@OnQuiet('account.opened')");
    expect(ownDecoratorUses(composed, 'OnEvent').map((each) => each.applied.getText())).toEqual(['OnEvent(event, { async: true })']);

    const answered = listenerOf('export const OnWith = (options: object, event: string) => OnEvent(event, options);', "@OnWith({ async: true }, 'account.paused')");
    const [second] = ownDecoratorUses(answered, 'OnEvent');
    // The name is the use's second argument.
    expect(second === undefined ? undefined : useArgumentAt(second, 0)).toBe(1);
  });

  it('follows one of its own one level in, and a decorator kept under a name', () => {
    const nested = listenerOf(
      'export function OnBatch(event: string): MethodDecorator { return (t, k, d) => { OnEvent(event)(t, k, d); }; }\nexport const OnTwice = (name: string) => OnBatch(name);',
      "@OnTwice('account.paused')",
    );
    const [use] = ownDecoratorUses(nested, 'OnEvent');
    expect(use?.through).toEqual(['OnTwice', 'OnBatch']);
    expect(use === undefined ? undefined : useArgumentAt(use, 0)).toBe(0);

    const kept = listenerOf("export const OnCounted = OnEvent('stock.counted');", '@OnCounted');
    expect(ownDecoratorUses(kept, 'OnEvent').map((each) => each.applied.getText())).toEqual(["OnEvent('stock.counted')"]);
  });

  it('builds no mapping for a name the decorator builds itself, but keeps its parameters bound', () => {
    const built = listenerOf(
      'export function OnRecord(entity: string, action: string): MethodDecorator { const event = `${entity}.${action}`; return (t, k, d) => { OnEvent(event)(t, k, d); }; }',
      "@OnRecord('invoice', 'created')",
    );
    const [use] = ownDecoratorUses(built, 'OnEvent');
    expect(use === undefined ? undefined : useArgumentAt(use, 0)).toBeUndefined();
    expect([...(use?.bound.values() ?? [])].map((each) => each.getText())).toEqual(["'invoice'", "'created'"]);
  });

  it('reads each of several on one method', () => {
    const twice = listenerOf(
      'export function OnBatch(event: string): MethodDecorator { return (t, k, d) => { OnEvent(event)(t, k, d); }; }',
      "@OnBatch('member.deleted')\n  @OnBatch('member.destroyed')",
    );
    expect(ownDecoratorUses(twice, 'OnEvent').map((each) => each.use.getArguments()[0]?.getText())).toEqual(["'member.deleted'", "'member.destroyed'"]);
  });

  it("reads a framework transport's decorator as readily", () => {
    const pattern = listenerOf("export const OnOrders = (cmd: string) => EventPattern({ cmd });", "@OnOrders('orders.placed')");
    expect(ownDecoratorUses(pattern, 'EventPattern').map((each) => each.through)).toEqual([['OnOrders']]);
  });

  it('reads nothing where the method carries the known decorator itself, or a decorator that applies nothing known', () => {
    const both = listenerOf(
      'export function OnBatch(event: string): MethodDecorator { return (t, k, d) => { OnEvent(event)(t, k, d); }; }',
      "@OnEvent('order.placed')\n  @OnBatch('account.billed')",
    );
    expect(ownDecoratorUses(both, 'OnEvent')).toEqual([]);
    const traced = listenerOf('export function Traced(label: string): MethodDecorator { return (t, k, d) => d; }', "@Traced('x')");
    expect(ownDecoratorUses(traced, 'OnEvent')).toEqual([]);
    // A decorator of the repository's own spelled like the known one is not it.
    const spelled = listenerOf('export function Process(name: string): MethodDecorator { return (t, k, d) => d; }\nexport const OnJob = (name: string) => Process(name);', "@OnJob('mail')");
    expect(ownDecoratorUses(spelled, 'Process')).toEqual([]);
  });
});
