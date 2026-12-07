import { UNREAD_PART } from '@flowatlas/core';
import { Project, SyntaxKind, type CallExpression } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { composedName, computedNameOf, heldParts, unreadIn } from './computed-name.js';
import { waits } from './forwarded.js';

/**
 * A name a channel is built as out of text and values (R221), read on
 * in-memory projects: through the `const`s it is kept in and the helpers of
 * the repository that answer it, their parameters bound to what the call
 * hands them; each value read where it is written, or waiting on the caller
 * of the function the publish is in.
 */
const config = { sharedPackages: [] };

/** The `emit(...)` call of a source, and the name its first argument is built as. */
const emitIn = (source: string): { call: CallExpression; built: ReturnType<typeof computedNameOf> } => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
  const file = project.createSourceFile('/shop/src/emitter.ts', `declare const bus: { emit(name: string, ...values: unknown[]): void };\n${source}`);
  const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'bus.emit') as CallExpression;
  return { call, built: computedNameOf(call.getArguments()[0]!) };
};

const readHere = (source: string) => {
  const { call, built } = emitIn(source);
  if (built === undefined) return undefined;
  return composedName(built, heldParts(built, call), config);
};

describe('a name built of parts (R221)', () => {
  it('reads a helper answering a template of its parameters, with what the call hands it', () => {
    expect(readHere("const eventName = (entity: string, action: string) => `${entity}.${action}`;\nbus.emit(eventName('invoice', 'created'));")).toEqual({
      name: 'invoice.created',
      names: ['invoice.created'],
      via: 'literal',
    });
    // Through a `const`, a function declaration, an enum member and a `const` name.
    expect(
      readHere(
        "enum Action { Created = 'created' }\nconst INVOICE = 'invoice';\nfunction eventName(entity: string, action: string) { return `${entity}.${action}`; }\nconst recordName = eventName(INVOICE, Action.Created);\nbus.emit(recordName);",
      ),
    ).toMatchObject({ names: ['invoice.created'] });
  });

  it('binds a destructured parameter key by key, and reads a `+` of text and a method of the class', () => {
    expect(readHere("const auditName = ({ entity, action }: { entity: string; action: string }) => `audit.${entity}.${action}` as const;\nbus.emit(auditName({ entity: 'invoice', action: 'deleted' }));")).toMatchObject({
      names: ['audit.invoice.deleted'],
    });
    expect(readHere("function stockName(warehouse: string): string { return 'stock.' + warehouse + '.counted'; }\nbus.emit(stockName('north'));")).toMatchObject({
      names: ['stock.north.counted'],
    });
    expect(readHere("class Records { name(entity: string) { return `${entity}.created`; }\n  run() { bus.emit(this.name('order')); } }")).toMatchObject({ names: ['order.created'] });
  });

  it("leaves a part the function's caller decides waiting on it, and reads the rest", () => {
    const { call, built } = emitIn("const eventName = (entity: string, action: string) => `${entity}.${action}`;\nfunction emitCreated(entity: string) { bus.emit(eventName(entity, 'created')); }");
    expect(built).toBeDefined();
    const held = heldParts(built!, call);
    expect(held.map((each) => waits(each))).toEqual([true, false]);
    const here = composedName(built!, held, config);
    expect(here).toMatchObject({ name: `${UNREAD_PART}.created`, via: 'template' });
    expect(unreadIn(here)).toBe(1);
  });

  it('reads nothing of a name no part of which is read, and is no name for what is not built of parts', () => {
    const none = readHere("declare const a: string, b: string;\nconst eventName = (x: string, y: string) => `${x}.${y}`;\nbus.emit(eventName(a, b));");
    expect(none).toMatchObject({ unresolved: 'channel-dynamic' });
    expect(unreadIn(none!)).toBe(Number.POSITIVE_INFINITY);
    expect(readHere("bus.emit('order.created');")).toBeUndefined();
    // A sum of two values is no text.
    expect(readHere('declare const a: number, b: number;\nbus.emit(String(a + b));')).toBeUndefined();
    // A helper the call hands nothing for one parameter waits on no caller.
    const { call, built } = emitIn('const eventName = (entity: string, action?: string) => `${entity}.${action}`;\nfunction emitOne() { bus.emit(eventName(\'order\')); }');
    expect(heldParts(built!, call).some((each) => waits(each))).toBe(false);
  });
});
