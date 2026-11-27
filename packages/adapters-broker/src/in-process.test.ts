import { parseConfig } from '@flowatlas/core';
import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { eventEmitter } from './adapters/event-emitter.js';
import { resolveChannelName } from './channel-name.js';
import { patternOfName, readBusSettings, type BusSettings } from './in-process.js';

/**
 * The in-process emitter's settings and patterns (P408), read on in-memory
 * projects: the option that turns patterns on and the separator, read off the
 * module's `forRoot` and a construction, literal or through a `const`; not
 * read where built at run time, spread, or set two ways; and a name made a
 * pattern only where the code wrote the wildcard.
 */
const bus = eventEmitter.inProcess!;
const STUB = `
export declare class EventEmitter2 { constructor(options?: { wildcard?: boolean; delimiter?: string }); emit(event: string | symbol, ...values: any[]): boolean }
export declare class EventEmitterModule { static forRoot(options?: { wildcard?: boolean; delimiter?: string }): any }
export declare function OnEvent(event: string | symbol | Array<string | symbol>, options?: unknown): MethodDecorator;
`;

let count = 0;
const settingsOf = (...sources: string[]): BusSettings => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
  project.createSourceFile('/node_modules/@nestjs/event-emitter/index.d.ts', STUB);
  project.createSourceFile('/node_modules/@nestjs/event-emitter/package.json', '{ "name": "@nestjs/event-emitter", "types": "index.d.ts" }');
  const files = sources.map((text) => project.createSourceFile(`/shop/src/m${(count += 1)}.ts`, text));
  return readBusSettings(files, bus, (node) => node.getSourceFile().getBaseName());
};

const IMPORT = "import { EventEmitterModule, EventEmitter2 } from '@nestjs/event-emitter';\n";
const scope = { adapter: 'event-emitter', service: 'shop' };

describe('the settings of an in-process emitter (P408)', () => {
  it('reads wildcard and delimiter written as literals, or through a const', () => {
    expect(settingsOf(`${IMPORT}EventEmitterModule.forRoot({ wildcard: true, delimiter: ':' });`)).toEqual({ wildcard: true, delimiter: ':' });
    expect(settingsOf(`${IMPORT}const OPTIONS = { wildcard: true };\nEventEmitterModule.forRoot(OPTIONS);`)).toEqual({ wildcard: true, delimiter: '.' });
    expect(settingsOf(`${IMPORT}const ON = true;\nconst emitter = new EventEmitter2({ wildcard: ON });`)).toEqual({ wildcard: true, delimiter: '.' });
  });

  it('takes the library defaults where the module is made with no options: patterns off, `.`', () => {
    expect(settingsOf(`${IMPORT}EventEmitterModule.forRoot();`)).toEqual({ wildcard: false, delimiter: '.' });
    expect(settingsOf(`${IMPORT}EventEmitterModule.forRoot({ global: true });`)).toEqual({ wildcard: false, delimiter: '.' });
  });

  it('says why where an option is built at run time, spread from elsewhere, or set two ways', () => {
    const built = settingsOf(`${IMPORT}declare const env: Record<string, string>;\nEventEmitterModule.forRoot({ wildcard: env.WILDCARD === 'on' });`);
    expect(built.wildcard).toBeUndefined();
    expect(built.wildcardUnread).toContain('worked out when the code runs');
    expect(built.delimiter).toBe('.');
    const spread = settingsOf(`${IMPORT}declare const shared: object;\nEventEmitterModule.forRoot({ ...shared });`);
    expect(spread.wildcardUnread).toContain('spreads shared');
    expect(spread.delimiterUnread).toContain('spreads shared');
    // A key written after the spread is the key's own value.
    expect(settingsOf(`${IMPORT}declare const shared: object;\nEventEmitterModule.forRoot({ ...shared, wildcard: true });`).wildcard).toBe(true);
    const handed = settingsOf(`${IMPORT}declare function options(): object;\nEventEmitterModule.forRoot(options());`);
    expect(handed.wildcardUnread).toContain('options built when the code runs');
    const twice = settingsOf(`${IMPORT}EventEmitterModule.forRoot({ wildcard: true });`, `${IMPORT}const local = new EventEmitter2();`);
    expect(twice.wildcard).toBeUndefined();
    expect(twice.wildcardUnread).toContain('set differently');
  });

  it('says so where nothing that makes the emitter was read, and reads a class of another package as nothing', () => {
    const none = settingsOf("import { EventEmitterModule } from './own';\nEventEmitterModule.forRoot({ wildcard: true });");
    expect(none.wildcard).toBeUndefined();
    expect(none.wildcardUnread).toContain('no EventEmitterModule.forRoot(…) or new EventEmitter2(…) was read');
  });
});

describe('a name made a pattern by the settings (P408)', () => {
  const on: BusSettings = { wildcard: true, delimiter: '.' };

  it('reads `*` and `**` segments as a pattern where patterns are on, split on the separator read', () => {
    expect(patternOfName('order.*', 'literal', bus, on, scope)).toEqual({
      kind: 'segments',
      text: 'order.*',
      delimiter: '.',
      one: '*',
      many: '**',
      manyAt: 'anywhere',
      manyMayBeEmpty: true,
      scope,
    });
    expect(patternOfName('**', 'const', bus, on, scope)?.text).toBe('**');
    expect(patternOfName('order.created', 'literal', bus, on, scope)).toBeUndefined();
    // `*` inside a segment is a character: the library matches whole segments.
    expect(patternOfName('order.cr*', 'literal', bus, on, scope)).toBeUndefined();
    const colons: BusSettings = { wildcard: true, delimiter: ':' };
    expect(patternOfName('stock:*', 'literal', bus, colons, scope)?.delimiter).toBe(':');
    expect(patternOfName('stock.*', 'literal', bus, colons, scope)).toBeUndefined();
  });

  it('keeps a name plain where patterns are off, where the `*` is a part not read, and for a symbol', () => {
    expect(patternOfName('order.*', 'literal', bus, { wildcard: false, delimiter: '.' }, scope)).toBeUndefined();
    expect(patternOfName('order.*', 'template', bus, on, scope)).toBeUndefined();
    expect(patternOfName('Symbol(*)', 'symbol', bus, on, scope)).toBeUndefined();
  });

  it('draws a pattern under settings not read, saying what it assumed', () => {
    const unread: BusSettings = { wildcard: undefined, delimiter: undefined, wildcardUnread: 'no maker read', delimiterUnread: 'no maker read' };
    const pattern = patternOfName('order.*', 'literal', bus, unread, scope);
    expect(pattern?.delimiter).toBe('.');
    expect(pattern?.assumed).toBe('patterns taken as on: no maker read; segments taken as split on ".": no maker read');
  });
});

describe('a symbol as a name (P408)', () => {
  const read = (text: string): unknown => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
    const file = project.createSourceFile(`/shop/src/s${(count += 1)}.ts`, text);
    const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'emit');
    return resolveChannelName(call!.getArguments()[0]!, parseConfig({}));
  };

  it('names the event by the symbol a const holds, from the registry or not', () => {
    expect(read("declare function emit(e: unknown): void;\nconst LOW = Symbol('stock.low');\nemit(LOW);")).toEqual({ name: 'Symbol(stock.low)', names: ['Symbol(stock.low)'], via: 'symbol' });
    expect(read("declare function emit(e: unknown): void;\nconst LOW = Symbol.for('stock.low');\nemit(LOW);")).toMatchObject({ name: 'Symbol.for(stock.low)', via: 'symbol' });
  });

  it('reads no symbol made where it is handed over, or with nothing to tell it apart', () => {
    expect(read("declare function emit(e: unknown): void;\nemit(Symbol('stock.low'));")).toMatchObject({ unresolved: 'channel-dynamic' });
    expect(read('declare function emit(e: unknown): void;\nconst BARE = Symbol();\nemit(BARE);')).not.toMatchObject({ via: 'symbol' });
  });
});
