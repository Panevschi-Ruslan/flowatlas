import { parseConfig } from '@flowatlas/core';
import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { eventEmitter } from './adapters/event-emitter.js';
import { resolveChannelName } from './channel-name.js';
import { busReader, listAt, nameOfList, patternOfName, readBusSettings, sameNode, tokenListener, type BusOwnership, type BusSettings } from './in-process.js';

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
      walk: 'single-pass',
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

  it('keeps a name plain where patterns are off, where a part is not read, and for a symbol', () => {
    expect(patternOfName('order.*', 'literal', bus, { wildcard: false, delimiter: '.' }, scope)).toBeUndefined();
    // A part not read is `${…}` (R183): a wildcard the code wrote beside it is still only part of a pattern.
    expect(patternOfName('order.${…}', 'template', bus, on, scope)).toBeUndefined();
    expect(patternOfName('order.${…}.*', 'template', bus, on, scope)).toBeUndefined();
    expect(patternOfName('Symbol(*)', 'symbol', bus, on, scope)).toBeUndefined();
  });

  it('draws a pattern under settings not read, saying what it assumed', () => {
    const unread: BusSettings = { wildcard: undefined, delimiter: undefined, wildcardUnread: 'no maker read', delimiterUnread: 'no maker read' };
    const pattern = patternOfName('order.*', 'literal', bus, unread, scope);
    expect(pattern?.delimiter).toBe('.');
    expect(pattern?.assumed).toBe('patterns taken as on: no maker read; segments taken as split on ".": no maker read');
  });
});

/**
 * What eventemitter2 6.4.9 does where its README says nothing (P408 D1),
 * as the reading answers it: a separator of several characters, a listener
 * on a symbol, a list as the name.
 */
describe('the emitter as run, not as described (P408 D1)', () => {
  const on: BusSettings = { wildcard: true, delimiter: '.' };
  const off: BusSettings = { wildcard: false, delimiter: '.' };
  const unread: BusSettings = { wildcard: undefined, delimiter: '.', wildcardUnread: 'options built when the code runs' };

  it('reads a separator of several characters, and splits a name on the whole of it', () => {
    expect(settingsOf(`${IMPORT}EventEmitterModule.forRoot({ wildcard: true, delimiter: '::' });`)).toEqual({ wildcard: true, delimiter: '::' });
    const colons: BusSettings = { wildcard: true, delimiter: '::' };
    expect(patternOfName('order::*', 'literal', bus, colons, scope)).toMatchObject({ text: 'order::*', delimiter: '::', walk: 'single-pass' });
    // `:` alone is no separator here, so `order:*` holds no wildcard segment.
    expect(patternOfName('order:*', 'literal', bus, colons, scope)).toBeUndefined();
    // No separator at all splits into characters: drawn, and refused by the linker.
    expect(patternOfName('a*', 'literal', bus, { wildcard: true, delimiter: '' }, scope)?.delimiter).toBe('');
  });

  it('registers a listener on a symbol only with wildcards off, and says the doubt where they are not read', () => {
    expect(tokenListener(bus, off, 'Symbol(stock.low)')).toEqual({ registered: true });
    expect(tokenListener(bus, on, 'Symbol(stock.low)')).toEqual({ never: expect.stringContaining('never registers a listener on a symbol') });
    expect(tokenListener(bus, unread, 'Symbol(stock.low)')).toEqual({ registered: true, doubt: expect.stringContaining('options built when the code runs') });
  });

  it('reads a list handed as the name: written, through a const, or not read', () => {
    const argument = (text: string) => {
      const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
      const file = project.createSourceFile(`/shop/src/l${(count += 1)}.ts`, `declare function emit(e: unknown): void;\n${text}`);
      const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'emit');
      return listAt(call!.getArguments()[0]);
    };
    expect(argument("emit(['order', 'created']);")).toEqual({ list: ['order', 'created'] });
    expect(argument("const NAME = ['order', 'paid'];\nemit(NAME);")).toEqual({ list: ['order', 'paid'] });
    expect(argument("declare const id: string;\nemit(['order', id]);")).toMatchObject({ unread: expect.stringContaining('worked out when the code runs') });
    expect(argument("const LOW = Symbol('low');\nemit(['stock', LOW]);")).toMatchObject({ unread: expect.any(String) });
    expect(argument("emit('order.created');")).toBeUndefined();
  });

  it('makes a list one name: its segments with wildcards on, its text with them off', () => {
    expect(nameOfList(['order', 'created'], bus, on)).toEqual({ name: 'order.created' });
    expect(nameOfList(['order', '*'], bus, on)).toEqual({ name: 'order.*' });
    expect(nameOfList(['order', 'created'], bus, { wildcard: true, delimiter: '::' })).toEqual({ name: 'order::created' });
    expect(nameOfList(['order', 'created'], bus, off)).toEqual({ name: 'order,created' });
    // Neither reading is sure, or no text spells it.
    expect(nameOfList(['order', 'created'], bus, unread)).toMatchObject({ unread: expect.stringContaining('order.created') });
    expect(nameOfList(['order.shipped', 'payment.refunded'], bus, on)).toMatchObject({ unread: expect.stringContaining('holds the separator') });
    expect(nameOfList([], bus, on)).toMatchObject({ unread: expect.stringContaining('empty') });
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

describe('which emitter a call goes through (R203)', () => {
  const projectWith = (text: string) => {
    const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } });
    project.createSourceFile('/node_modules/@nestjs/event-emitter/index.d.ts', STUB);
    project.createSourceFile('/node_modules/@nestjs/event-emitter/package.json', '{ "name": "@nestjs/event-emitter", "types": "index.d.ts" }');
    return project.createSourceFile(`/shop/src/b${(count += 1)}.ts`, `${IMPORT}${text}`);
  };
  const fileOf = (node: { getSourceFile(): { getBaseName(): string } }): string => node.getSourceFile().getBaseName();

  /** What the reader says of every `.emit(...)` receiver in one file, by its class and the receiver's text. */
  const busesIn = (text: string): Record<string, BusOwnership> => {
    const file = projectWith(text);
    const reader = busReader(bus, fileOf);
    const found: Record<string, BusOwnership> = {};
    for (const access of file.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression)) {
      if (access.getName() !== 'emit') continue;
      const receiver = access.getExpression();
      found[`${access.getFirstAncestorByKind(SyntaxKind.ClassDeclaration)?.getName()}:${receiver.getText()}`] = reader.ofReceiver(receiver);
    }
    return found;
  };

  it("reads the injected emitter as the service's, and one a class makes and keeps as the class's own", () => {
    const found = busesIn(`
class Injected { constructor(private readonly events: EventEmitter2) {} send() { this.events.emit('a'); } }
class Field { private bus = new EventEmitter2({ wildcard: true }); send() { this.bus.emit('a'); this.bus.on('a', () => undefined); } }
class Assigned { private bus: EventEmitter2; constructor() { this.bus = new EventEmitter2(); } send() { this.bus.emit('a'); } }
class Hashed { #bus = new EventEmitter2(); send() { this.#bus.emit('a'); } }
`);
    expect(found['Injected:this.events']).toEqual({ service: true });
    expect(found['Field:this.bus']).toMatchObject({ owner: `b${count}.ts:Field`, className: 'Field' });
    expect(found['Assigned:this.bus']).toMatchObject({ owner: `b${count}.ts:Assigned` });
    expect(found['Hashed:this.#bus']).toMatchObject({ owner: `b${count}.ts:Hashed` });
  });

  it("reads an emitter the class hands out, or sets to something else too, as the service's, saying why", () => {
    const found = busesIn(`
class Getter { private bus = new EventEmitter2(); get events() { return this.bus; } send() { this.bus.emit('a'); } }
class Passed { private bus = new EventEmitter2(); send(sink: (b: EventEmitter2) => void) { sink(this.bus); this.bus.emit('a'); } }
class Mixed { private bus = new EventEmitter2(); constructor(shared?: EventEmitter2) { if (shared) this.bus = shared; } send() { this.bus.emit('a'); } }
class Reached { bus = new EventEmitter2(); send() { this.bus.emit('a'); } }
const outside = new Reached();
outside.bus.on('a', () => undefined);
`);
    expect(found['Getter:this.bus']).toMatchObject({ service: true, unread: expect.stringContaining('return this.bus') });
    expect(found['Passed:this.bus']).toMatchObject({ service: true, unread: expect.stringContaining('hands it out') });
    expect(found['Mixed:this.bus']).toMatchObject({ service: true, unread: expect.stringContaining('to shared') });
    expect(found['Reached:this.bus']).toMatchObject({ service: true, unread: expect.stringContaining('outside.bus') });
  });

  it("reads a class's own settings off its own construction, and leaves them out of the service's", () => {
    const file = projectWith(`EventEmitterModule.forRoot();
class Feed { private ticks = new EventEmitter2({ wildcard: true, delimiter: ':' }); send() { this.ticks.emit('a'); } }
`);
    const reader = busReader(bus, fileOf);
    const receiver = file.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).find((each) => each.getText() === 'this.ticks')!;
    const own = reader.ofReceiver(receiver);
    if (!('owner' in own)) throw new Error('read as the service bus');
    expect(readBusSettings([file], bus, fileOf, (maker) => own.makers.some((each) => sameNode(each, maker)))).toEqual({ wildcard: true, delimiter: ':' });
    // The service's bus, the class's construction left out: forRoot() alone, not two that disagree.
    expect(readBusSettings([file], bus, fileOf, (maker) => reader.ownerOfMaker(maker) === undefined)).toEqual({ wildcard: false, delimiter: '.' });
  });

  describe('which instance a call read at a caller goes through (R209)', () => {
    const SHELF = `
class Shelf {
  private bus = new EventEmitter2();
  listen(name: string, listener: () => void) { this.bus.on(name, listener); }
  relay(name: string, listener: () => void) { this.listen(name, listener); }
}
class Narrow extends Shelf {}
`;
    /** The reader's answer for the calls named by their text, innermost first, made through Shelf's own emitter. */
    const instanceOf = (text: string, ...hops: string[]) => {
      const file = projectWith(`${SHELF}${text}`);
      const reader = busReader(bus, fileOf);
      const receiver = file.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).find((each) => each.getText() === 'this.bus')!;
      const own = reader.ofReceiver(receiver);
      if (!('owner' in own)) throw new Error('read as the service bus');
      const calls = file.getDescendantsOfKind(SyntaxKind.CallExpression);
      return reader.instanceAt(
        own,
        hops.map((hop) => calls.find((call) => call.getText() === hop)!),
      );
    };

    it("tells apart a module's const, a function's, a field set once and a construction, each made with new", () => {
      expect(instanceOf("const front = new Shelf();\nfront.listen('a', () => undefined);", "front.listen('a', () => undefined)")).toEqual({ instance: `b${count}.ts:front` });
      expect(instanceOf("function wire() { const local = new Narrow(); local.listen('a', () => undefined); }", "local.listen('a', () => undefined)")).toEqual({
        instance: `b${count}.ts:local:${SHELF.split('\n').length + 1}`,
      });
      expect(instanceOf("class Wiring { private spare = new Shelf(); start() { this.spare.listen('a', () => undefined); } }", "this.spare.listen('a', () => undefined)")).toEqual({
        instance: `b${count}.ts:Wiring.spare`,
      });
      expect(instanceOf("new Shelf().listen('a', () => undefined);", "new Shelf().listen('a', () => undefined)")).toEqual({ instance: `b${count}.ts:${SHELF.split('\n').length + 1}` });
    });

    it('goes past calls the class makes on itself to the one made from outside', () => {
      expect(instanceOf("const back = new Shelf();\nback.relay('a', () => undefined);", 'this.listen(name, listener)', "back.relay('a', () => undefined)")).toEqual({
        instance: `b${count}.ts:back`,
      });
      // Only calls inside the class: the class's own, every instance's.
      expect(instanceOf('', 'this.listen(name, listener)')).toBeUndefined();
    });

    it("keeps the class's emitter where the instance is not told apart, and says why", () => {
      const said = (result: ReturnType<typeof instanceOf>): string => (result !== undefined && 'instanceUnread' in result ? result.instanceUnread : '');
      expect(said(instanceOf("function watch(shelf: Shelf) { shelf.listen('a', () => undefined); }", "shelf.listen('a', () => undefined)"))).toContain('is a parameter');
      expect(said(instanceOf("let moving = new Shelf();\nmoving.listen('a', () => undefined);", "moving.listen('a', () => undefined)"))).toContain('may be set again');
      expect(said(instanceOf("const front = new Shelf();\nconst alias = front;\nalias.listen('a', () => undefined);", "alias.listen('a', () => undefined)"))).toContain('is not made with new Shelf()');
      expect(
        said(instanceOf("class Twice { private s = new Shelf(); reset() { this.s = new Shelf(); } go() { this.s.listen('a', () => undefined); } }", "this.s.listen('a', () => undefined)")),
      ).toContain('not set once');
      expect(said(instanceOf("declare function pick(): Shelf;\npick().listen('a', () => undefined);", "pick().listen('a', () => undefined)"))).toContain('not a const, a field or a construction');
    });

    it('does not tell apart a field set again through another object, or in a class extending its holder (R211)', () => {
      const said = (result: ReturnType<typeof instanceOf>): string => (result !== undefined && 'instanceUnread' in result ? result.instanceUnread : '');
      const holder = "class Rack { slot = new Shelf(); go() { this.slot.listen('a', () => undefined); } }\n";
      const listen = "this.slot.listen('a', () => undefined)";
      expect(said(instanceOf(`${holder}class Yard { constructor(private rack: Rack) {} swap() { this.rack.slot = new Shelf(); } }`, listen))).toContain(
        'is a field set again through this.rack.slot = new Shelf()',
      );
      expect(said(instanceOf(`${holder}declare const loose: any;\nloose['slot'] ??= new Shelf();`, listen))).toContain('set again through');
      expect(said(instanceOf(`${holder}class Wide extends Rack { reset() { this.slot = new Shelf(); } }`, listen))).toContain('set again through this.slot');
      // The same name on a class that is not the holder's: not its field.
      expect(instanceOf(`${holder}class Other { slot = 1; bump(o: Other) { o.slot = 2; } }`, listen)).toEqual({ instance: `b${count}.ts:Rack.slot` });
    });
  });

  describe('the instances a method the class makes calls on its own emitter is called on (R211)', () => {
    const BIN = `
class Bin {
  private bus = new EventEmitter2();
  watchAll() { this.bus.on('filled', () => undefined); }
  setup() { this.watchAll(); }
  constructor() { this.bus.on('opened', () => undefined); }
}
`;
    /** The reader's answer for the `this.bus.on(...)` call whose name is `event`. */
    const instancesOf = (text: string, event = 'filled') => {
      const file = projectWith(`${BIN}${text}`);
      const reader = busReader(bus, fileOf);
      const receiver = file.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression).find((each) => each.getText() === 'this.bus')!;
      const own = reader.ofReceiver(receiver);
      if (!('owner' in own)) throw new Error('read as the service bus');
      const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getText().startsWith(`this.bus.on('${event}'`))!;
      return reader.instancesThrough(own, call);
    };

    it('reads the instances a method is called on from outside, through methods of the class that call it on this', () => {
      expect(instancesOf("const left = new Bin();\nconst right = new Bin();\nleft.watchAll();\nright.setup();")).toEqual({ instances: [`b${count}.ts:left`, `b${count}.ts:right`] });
      expect(instancesOf("class Rack { slot = new Bin(); go() { this.slot.watchAll(); this.slot.setup(); } }")).toEqual({ instances: [`b${count}.ts:Rack.slot`] });
    });

    it("keeps the class's where a call is in the constructor, nothing calls the method, or it is handed on", () => {
      expect(instancesOf("const left = new Bin();\nleft.watchAll();", 'opened')).toBeUndefined();
      expect(instancesOf('')).toBeUndefined();
      expect(instancesOf("const left = new Bin();\nleft.setup();\nconst handed = left.watchAll;")).toBeUndefined();
    });

    it("keeps the class's where a caller does not tell its instance apart, and says why (R214)", () => {
      expect(instancesOf("const left = new Bin();\nleft.watchAll();\nfunction wire(bin: Bin) { bin.setup(); }")).toEqual({
        instanceUnread: expect.stringMatching(/^the Bin it goes through, bin at b\d+\.ts:\d+, is a parameter, handed in by its callers, so which instance's emitter it is is not told apart/),
      });
      expect(instancesOf("let spare = new Bin();\nspare.watchAll();\nspare.setup();")).toEqual({ instanceUnread: expect.stringContaining('is a variable that may be set again') });
      expect(instancesOf("declare function make(): Bin;\nconst left = new Bin();\nleft.setup();\nmake().watchAll();")).toEqual({ instanceUnread: expect.stringContaining('is not a const, a field or a construction') });
      // `setup`, through which `watchAll` is reached too, is called by nothing read: the class's, no mark.
      expect(instancesOf("let spare = new Bin();\nspare.watchAll();")).toBeUndefined();
      // Something else keeps it the class's as well - handed on, or called in a way not read: no mark, as it would be the class's anyway.
      expect(instancesOf("function wire(bin: Bin) { bin.watchAll(); }\nconst handed = new Bin().setup;")).toBeUndefined();
      expect(instancesOf("function wire(bin: Bin) { bin.watchAll(); }\ndeclare const loose: any;\nloose.setup();")).toBeUndefined();
    });

    it('keeps the class\'s where the method is called by its name on a shape it fits, or on a value not typed', () => {
      expect(instancesOf("interface Watches { watchAll(): void }\nconst left = new Bin();\nleft.setup();\nconst all: Watches[] = [left];\nall[0].watchAll();")).toBeUndefined();
      expect(instancesOf("const left = new Bin();\nleft.setup();\ndeclare const loose: any;\nloose.watchAll();")).toBeUndefined();
      // Another class's method of the same name is another method.
      expect(instancesOf("class Lamp { watchAll() {} }\nconst left = new Bin();\nleft.setup();\nnew Lamp().watchAll();")).toEqual({ instances: [`b${count}.ts:left`] });
    });
  });
});
