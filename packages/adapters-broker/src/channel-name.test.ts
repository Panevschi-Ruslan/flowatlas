import { parseConfig } from '@flowatlas/core';
import { Project, SyntaxKind, type SourceFile } from 'ts-morph';
import { beforeAll, describe, expect, it } from 'vitest';
import { isResolved, nameForKind, resolveChannelName, withoutEmptyNames, type ResolvedChannel, type UnresolvedChannel } from './channel-name.js';

describe('an empty name is one that was not read', () => {
  const read = (...names: readonly string[]): ResolvedChannel => ({ name: names[0] as string, names, via: 'literal' });
  const unread: UnresolvedChannel = { unresolved: 'channel-dynamic', text: 'nameFor(key)' };

  it('and no channel has it, nor has one of spaces alone', () => {
    for (const each of ['', ' ', '\t\n']) expect(withoutEmptyNames(read(each))).toMatchObject({ unresolved: 'channel-dynamic', text: "''", why: expect.stringContaining('empty') as unknown });
  });

  it('the names beside it stay, and it is said beside them', () => {
    expect(withoutEmptyNames(read('', 'orders', ' ', 'refunds'))).toMatchObject({ name: 'orders', names: ['orders', 'refunds'], beside: [{ text: "''" }] });
    expect(withoutEmptyNames({ ...read('orders', ''), beside: [unread] })).toMatchObject({ names: ['orders'], beside: [unread, { text: "''" }] });
  });

  it('what was not read beside it says more', () => {
    expect(withoutEmptyNames({ ...read(''), beside: [unread] })).toBe(unread);
  });

  it('and any other is as it was', () => {
    for (const each of [read('orders'), read(' orders '), unread]) expect(withoutEmptyNames(each)).toBe(each);
  });
});

const SHARED = `export const EVENTS = { orderShipped: 'order.shipped' } as const;
export declare const ORDER_CHANNELS: readonly ['order.created', 'order.paid'];`;

const SOURCE = `
import { EVENTS, ORDER_CHANNELS } from '@project/events';
const LOCAL_CHANNELS = ['a.one', 'a.two'] as const;
const WIDE_CHANNELS = ['c1','c2','c3','c4','c5','c6','c7','c8','c9','c10','c11','c12','c13'] as const;
type WideVerb = 'v1'|'v2'|'v3'|'v4'|'v5'|'v6'|'v7';
const MIXED_CHANNELS = ['a.one', { nope: true }] as const;

export enum Topics { OrderPaid = 'order.paid' }
const ORDER_CREATED = 'order.created';
let mutable = 'nope';
// Written, and annotated wider than what is written. The binding is still a
// const: nothing can ever assign it anything but this (R140).
const WIDENED: string = 'order.widened';
// A const whose value the source does not hold: declared, never written here.
declare const AMBIENT: string;
declare function lookup(x: string): string;
const LOOKED_UP = lookup('topic');
type Verb = 'opened' | 'closed';
declare const registry: { verbFor(x: string): Verb };

export class Publisher {
  constructor(private readonly config: { get(key: string): string }) {}

  literal() { return 'order.created' }
  fromConst() { return ORDER_CREATED }
  fromEnum() { return Topics.OrderPaid }
  fromShared() { return EVENTS.orderShipped }
  // R40 — an array const from a shared package carries its values in the type.
  fromSharedList() { return ORDER_CHANNELS }
  fromLocalList() { return LOCAL_CHANNELS }
  fromMixedList() { return MIXED_CHANNELS }
  fromBuiltList() { return ['a.one'].concat(['a.two']) }
  fromConfig() { return this.config.get('ORDER_TOPIC') }
  fromTemplate(id: string) { return \`order:\${id}:created\` }
  allHoles(a: string, b: string) { return \`\${a}\${b}\` }
  objectPattern() { return { cmd: 'sum' } }
  jobPattern() { return { name: 'IntegrityChecksumFiles', data: {} } }
  emptyPattern() { return {} }

  // R42 — a hole computed from a closed set of strings is not a hole.
  folded(id: string, type: 'TICKET_OPENED' | 'TICKET_ON_HOLD' | 'TICKET_CLOSED') {
    const verb = type.slice('TICKET_'.length).toLowerCase().replace(/_/g, '-');
    return \`ticket:\${id}:\${verb}\`;
  }
  foldedDirect(id: string, kind: 'a' | 'b') { return \`x:\${id}:\${kind}\` }
  reassigned(id: string) {
    let verb = 'split';
    if (lookup('x') === 'y') verb = 'closed';
    return \`session:\${id}:\${verb}\`;
  }
  unfoldable(id: string, type: 'TICKET_OPENED' | 'TICKET_CLOSED') {
    const verb = lookup(type);
    return \`ticket:\${id}:\${verb}\`;
  }
  // The same fact stated in the type instead of in a comment, which is what a
  // reader should reach for first: checked, renamed with its members, and
  // unable to drift from the code because it is the code. It has to read the
  // same wherever the value is written.
  typedLocal(id: string, type: string) {
    const verb: Verb = registry.verbFor(type);
    return \`ticket:\${id}:\${verb}\`;
  }
  typedInline(id: string, type: string) {
    return \`ticket:\${id}:\${registry.verbFor(type)}\`;
  }
  // More combinations than the cap: the address goes back to being a pattern
  // rather than keeping whichever prefix happened to be first (R42 review).
  tooMany(a: 'x' | 'y', b: WideVerb) { return \`\${a}.\${b}.v1\` }
  // A catalogue wider than the cap is a list nobody can use, not an object.
  wideList() { return WIDE_CHANNELS }
  fromVariable() { return mutable }
  fromWidened() { return WIDENED }
  fromAmbient() { return AMBIENT }
  fromLookedUp() { return LOOKED_UP }
  fromParameter(topic: string) { return topic }
  computed(a: string) { return a.toUpperCase() }
  fromParameterProperty(event: { detail: { type: string } }) { return event.detail.type }
  fromEnvironment() { return process.env.ORDER_TOPIC }
  fromEnvironmentKey() { return process.env['ORDER_TOPIC']! }
  fromEnvironmentConst() { return ENV_TOPIC }
  fromDestructured() { return RETURNS_QUEUE_URL }
  fromEnvironmentRecord() { return SETTINGS.queueUrl }
  fromFallbackConst() { return process.env.ORDER_TOPIC || DEFAULT_TOPIC }
  fromFallbackEmpty() { return process.env.ORDER_TOPIC ?? '' }
  fromTwoVariables() { return process.env.ORDER_TOPIC ?? process.env.OTHER_TOPIC ?? 'orders' }
  fromDestructuredDefault() { return BUS }
  // A name looked up in a collection the code fills when it runs (P268).
  fromLookup(team: string) {
    const url = QUEUES.get(\`team-\${team}\`);
    return url;
  }
  fromWrittenLookup() { return QUEUES.get('team-billing') }
}
declare const QUEUES: Map<string, string>;
declare const process: { env: Record<string, string | undefined> };
const ENV_TOPIC = (process.env.ORDER_TOPIC as string) ?? 'orders';
const { RETURNS_QUEUE_URL } = process.env;
const SETTINGS = { queueUrl: process.env.SETTINGS_QUEUE_URL };
const DEFAULT_TOPIC = 'orders.default';
const { BUS = 'library' } = process.env;
`;

const config = parseConfig({ sharedPackages: ['@project/events'] });

describe('resolving which channel a call addresses', () => {
  let file: SourceFile;

  beforeAll(() => {
    const project = new Project({ useInMemoryFileSystem: true });
    // Package identity comes from the nearest manifest, so the fixture needs one.
    project.createSourceFile(
      'node_modules/@project/events/package.json',
      JSON.stringify({ name: '@project/events', version: '1.0.0', types: 'index.d.ts' }),
    );
    project.createSourceFile('node_modules/@project/events/index.d.ts', SHARED);
    file = project.createSourceFile('publisher.ts', SOURCE);
  });

  const of = (methodName: string) => {
    const method = file.getClassOrThrow('Publisher').getMethodOrThrow(methodName);
    const statement = method.getBodyOrThrow().getDescendantStatements()[0];
    const expression = statement?.getChildren().find((child) => child.getKindName() !== 'ReturnKeyword');
    if (expression === undefined) throw new Error(`no expression in ${methodName}`);
    return resolveChannelName(expression, config);
  };

  /** The returned expression, for a method whose body has more than one statement. */
  const ofReturn = (methodName: string) => {
    const method = file.getClassOrThrow('Publisher').getMethodOrThrow(methodName);
    const returned = method
      .getBodyOrThrow()
      .getDescendantStatements()
      .find((statement) => statement.getKindName() === 'ReturnStatement');
    const expression = returned
      ?.getChildren()
      .find((child) => child.getKindName() !== 'ReturnKeyword' && child.getKindName() !== 'SemicolonToken');
    if (expression === undefined) throw new Error(`no return in ${methodName}`);
    return resolveChannelName(expression, config);
  };

  describe('a name looked up in a collection (P268)', () => {
    it('says which collection, and the key worked out when the code runs', () => {
      expect(ofReturn('fromLookup')).toEqual({
        unresolved: 'channel-dynamic',
        text: 'url',
        lookup: { collection: 'QUEUES', key: '`team-${team}`' },
      });
    });

    it('says nothing of a lookup by a key the source writes', () => {
      expect(of('fromWrittenLookup')).not.toHaveProperty('lookup');
    });
  });

  describe('a list of channels (R40)', () => {
    it('reads an array const out of a shared package, where only the type has the values', () => {
      const resolved = of('fromSharedList');
      expect(isResolved(resolved) && resolved.names).toEqual(['order.created', 'order.paid']);
    });

    it('reads a local `as const` array the same way', () => {
      const resolved = of('fromLocalList');
      expect(isResolved(resolved) && resolved.names).toEqual(['a.one', 'a.two']);
    });

    it('an array with a non-string member is not half-read', () => {
      const resolved = of('fromMixedList');
      expect(isResolved(resolved) && resolved.names).not.toEqual(['a.one']);
    });

    it('an array built by a call is not a list of names', () => {
      const resolved = of('fromBuiltList');
      expect(isResolved(resolved) && resolved.names).not.toEqual(['a.one', 'a.two']);
    });
  });

  describe('a hole whose values are knowable (R42)', () => {
    it('folds pure string operations over a literal union', () => {
      const resolved = ofReturn('folded');
      expect(isResolved(resolved) && resolved.names).toEqual([
        'ticket:${…}:closed',
        'ticket:${…}:on-hold',
        'ticket:${…}:opened',
      ]);
    });

    it('keeps the wildcard pattern as the representative name', () => {
      const resolved = ofReturn('folded');
      expect(isResolved(resolved) && resolved.name).toBe('ticket:${…}:${…}');
    });

    it('expands a hole typed as a union directly, with no computation', () => {
      const resolved = of('foldedDirect');
      expect(isResolved(resolved) && resolved.names).toEqual(['x:${…}:a', 'x:${…}:b']);
    });

    it('a reassigned `let` is a hole, not its first value', () => {
      // Following a `let`'s initializer would assert `session:*:split` and
      // silently omit `session:*:closed` — a confident wrong answer, which is
      // worse than the wildcard it replaces.
      const resolved = ofReturn('reassigned');
      expect(isResolved(resolved) && resolved.names).toEqual(['session:${…}:${…}']);
    });

    it('an unsupported operation still wildcards — the closed set stays closed', () => {
      const resolved = ofReturn('unfoldable');
      expect(isResolved(resolved) && resolved.names).toEqual(['ticket:${…}:${…}']);
    });

    it('goes back to a pattern when there are more names than the cap', () => {
      // Keeping the first prefix asserted one family and hid the others: an
      // edge to `x.*.v1` for an address that reaches `y.*.v1` too.
      const resolved = ofReturn('tooMany');
      expect(isResolved(resolved) && resolved.names).toEqual(['${…}.${…}.v1']);
      expect(isResolved(resolved) && resolved.name).toBe('${…}.${…}.v1');
    });

    it('refuses a catalogue wider than the cap rather than naming a channel after it', () => {
      // It used to fall through to the object branch and write the whole array
      // out as one channel's name.
      expect(ofReturn('wideList')).toEqual({ unresolved: 'channel-dynamic', text: 'WIDE_CHANNELS' });
    });

    it('reads a union the type states, wherever the value is written', () => {
      // The annotation is the last resort, not the first: a value the type
      // already pins down needs nothing written about it, and it must not
      // matter whether it was parked in a local on the way (R42).
      for (const method of ['typedLocal', 'typedInline']) {
        const resolved = ofReturn(method);
        expect(isResolved(resolved) && resolved.names, method).toEqual([
          'ticket:${…}:closed',
          'ticket:${…}:opened',
        ]);
      }
    });
  });

  it('reads a string literal', () => {
    expect(of('literal')).toEqual({ name: 'order.created', names: ['order.created'], via: 'literal' });
  });

  it('follows a constant declared here', () => {
    expect(of('fromConst')).toEqual({ name: 'order.created', names: ['order.created'], via: 'const' });
  });

  it('follows an enum member', () => {
    expect(of('fromEnum')).toEqual({ name: 'order.paid', names: ['order.paid'], via: 'enum' });
  });

  it('follows a constant shared between services', () => {
    expect(of('fromShared')).toEqual({ name: 'order.shipped', names: ['order.shipped'], via: 'shared-package' });
  });

  it('keeps the family of a channel addressed per entity', () => {
    expect(of('fromTemplate')).toEqual({ name: 'order:${…}:created', names: ['order:${…}:created'], via: 'template' });
  });

  it('refuses a template that names nothing at all', () => {
    const result = of('allHoles');
    expect(isResolved(result)).toBe(false);
  });

  it('turns an object pattern into a stable name', () => {
    expect(of('objectPattern')).toEqual({ name: '{"cmd":"sum"}', names: ['{"cmd":"sum"}'], via: 'pattern' });
  });

  /**
   * A queue is named by a word, so a record read where a queue is named is the
   * options of whatever named it: `@Processor({ queueName, scope })` read whole
   * was the channel `{"queueName":"cron-queue"}`, which no producer can reach
   * (R181). Kept for a transport that matches patterns.
   */
  it('refuses a record as the name of a queue, and keeps it as a pattern', () => {
    const record = of('objectPattern');
    expect(nameForKind(record, 'topic')).toEqual(record);
    expect(nameForKind(record, 'exchange')).toEqual(record);
    expect(nameForKind(record, 'queue')).toEqual({ unresolved: 'channel-dynamic', text: '{"cmd":"sum"}' });
    const word = of('literal');
    expect(nameForKind(word, 'queue')).toEqual(word);
  });

  /**
   * A job is not an address.
   *
   * `{ name, data }` was stringified into a channel of its own, so the graph
   * held `channel:{"data":{},"name":"IntegrityChecksumFiles"}` beside the
   * `channel:IntegrityChecksumFiles` the consumers produced — and the publish
   * pointed at the one nothing else could ever write (R83).
   */
  it('refuses a record that carries a payload rather than addressing a channel', () => {
    const result = of('jobPattern');
    expect(isResolved(result)).toBe(false);
    if (!isResolved(result)) expect(result.unresolved).toBe('channel-dynamic');
  });

  it('refuses a record that names nothing', () => {
    expect(isResolved(of('emptyPattern'))).toBe(false);
  });

  it('will not guess a channel read from settings, and says which it was', () => {
    const result = of('fromConfig');
    expect(isResolved(result)).toBe(false);
    if (!isResolved(result)) expect(result.unresolved).toBe('channel-from-config');
  });

  /**
   * Which of the two rows a name the resolver could not read gets.
   *
   * `channel-const-unresolved` says a constant exists and its value could not be
   * followed, and its hint is to move the constant somewhere it can be. That is
   * the wrong sentence for a parameter or a `let`: neither is a constant, the
   * value is decided at run time, and no amount of moving it makes it readable.
   * Every identifier fell into the constant branch, so a parameter came out as a
   * constant nobody could follow (R140).
   */
  describe('a name that could not be read (R140)', () => {
    it('reports a parameter as decided at run time, not as a constant', () => {
      expect(of('fromParameter')).toEqual({ unresolved: 'channel-dynamic', text: 'topic' });
    });

    it('reports a reassignable binding as decided at run time', () => {
      expect(of('fromVariable')).toEqual({ unresolved: 'channel-dynamic', text: 'mutable' });
    });

    it('reports a constant whose value could not be followed as that', () => {
      expect(of('fromAmbient')).toEqual({ unresolved: 'channel-const-unresolved', text: 'AMBIENT' });
      expect(of('fromLookedUp')).toEqual({ unresolved: 'channel-const-unresolved', text: 'LOOKED_UP' });
    });

    it('still tells an expression that was never a name apart', () => {
      expect(of('computed')).toEqual({ unresolved: 'channel-dynamic', text: 'a.toUpperCase()' });
    });

    // A wrapper handed an event reads the name off it, and a property of a
    // parameter is decided by each caller exactly as the parameter is.
    it('reports a property of a parameter as decided at run time', () => {
      expect(of('fromParameterProperty')).toEqual({ unresolved: 'channel-dynamic', text: 'event.detail.type' });
    });

    /**
     * The judgement, pinned. An annotation wider than the value changes what the
     * type system lets other code assume, and nothing about what the binding
     * holds: a `const` is assigned once, here, and every call that names it sends
     * exactly this. Refusing it would drop a channel the program really uses.
     */
    it('reads a const annotated wider than the value it is written with', () => {
      expect(of('fromWidened')).toEqual({ name: 'order.widened', names: ['order.widened'], via: 'const' });
    });
  });

  /**
   * A name the deployment sets. The code names the variable and nothing else,
   * and that is a different fact from a name built at run time: the remedy is
   * to read the deployment, and the variable is the key to read it by.
   */
  describe('a name read from the environment', () => {
    it('names the variable a property of the environment is', () => {
      expect(of('fromEnvironment')).toEqual({
        unresolved: 'channel-from-environment',
        text: 'process.env.ORDER_TOPIC',
        variable: 'ORDER_TOPIC',
      });
    });

    it('reads a key written as an index, asserted', () => {
      expect(of('fromEnvironmentKey')).toMatchObject({ variable: 'ORDER_TOPIC' });
    });

    it('follows a constant bound to one, past a fallback and an assertion', () => {
      expect(of('fromEnvironmentConst')).toMatchObject({
        unresolved: 'channel-from-environment',
        variable: 'ORDER_TOPIC',
      });
    });

    it('reads a name taken out of the environment by destructuring', () => {
      expect(of('fromDestructured')).toMatchObject({ variable: 'RETURNS_QUEUE_URL' });
    });

    it('reads a property of a constant record holding one', () => {
      expect(of('fromEnvironmentRecord')).toMatchObject({ variable: 'SETTINGS_QUEUE_URL' });
    });

    // The deployment's value wins where it is set, and the code's fallback is
    // where it sends otherwise (R175).
    it('keeps the one name the code falls back to, written or a const', () => {
      expect(of('fromEnvironmentConst')).toMatchObject({ variable: 'ORDER_TOPIC', otherwise: 'orders' });
      expect(of('fromFallbackConst')).toMatchObject({ variable: 'ORDER_TOPIC', otherwise: 'orders.default' });
      expect(of('fromDestructuredDefault')).toMatchObject({ variable: 'BUS', otherwise: 'library' });
    });

    it('keeps no fallback that names nothing, nor one behind a second variable', () => {
      expect(of('fromFallbackEmpty')).not.toHaveProperty('otherwise');
      expect(of('fromTwoVariables')).not.toHaveProperty('otherwise');
      expect(of('fromEnvironment')).not.toHaveProperty('otherwise');
    });
  });
});

describe('a channel held in a const of the function (P362)', () => {
  const resolvedIn = (body: string) => {
    const project = new Project({ useInMemoryFileSystem: true });
    const source = project.createSourceFile('held.ts', `declare function publish(channel: string, message: unknown): void;\nexport function send(id: string, other: string) {\n${body}\n}`);
    const call = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish')!;
    return resolveChannelName(call.getArguments()[0]!, config);
  };

  it('reads a template written into a const, and through a name bound to it', () => {
    expect(resolvedIn('const channel = `board:${id}:orders`; publish(channel, {});')).toMatchObject({ name: 'board:${…}:orders', via: 'template' });
    expect(resolvedIn('const written = `board:${id}:orders`; const channel = written; publish(channel, {});')).toMatchObject({ name: 'board:${…}:orders' });
  });

  it('reads nothing from a let, whose value is whichever was given last', () => {
    expect(resolvedIn('let channel = `board:${id}:orders`; channel = other; publish(channel, {});')).not.toHaveProperty('name');
  });
});

describe('a part not read (R183)', () => {
  const resolvedIn = (body: string) => {
    const project = new Project({ useInMemoryFileSystem: true });
    const source = project.createSourceFile('unread.ts', `declare function publish(channel: string, message: unknown): void;\nexport function send(stream: string, event: { name: string }, version: number) {\n${body}\n}`);
    const call = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish')!;
    return resolveChannelName(call.getArguments()[0]!, config);
  };

  it('is written ${…}, which no broker reads as a wildcard, in every spelling of a name', () => {
    expect(resolvedIn('publish(`orders.${stream}`, {});')).toEqual({ name: 'orders.${…}', names: ['orders.${…}'], via: 'template' });
    expect(resolvedIn('publish(`orders:${stream}:paid`, {});')).toMatchObject({ name: 'orders:${…}:paid' });
    expect(resolvedIn('publish(`orders/${stream}/paid`, {});')).toMatchObject({ name: 'orders/${…}/paid' });
    expect(resolvedIn('publish(`orders.${stream}.v${version}`, {});')).toMatchObject({ name: 'orders.${…}.v${…}' });
  });

  it('a `*` the code writes stays a character, and a template every part of which is read is no template', () => {
    expect(resolvedIn("const ANY = '*'; publish(`orders.${ANY}`, {});")).toEqual({ name: 'orders.*', names: ['orders.*'], via: 'literal' });
  });

  it('names no channel where no part of the name is read, whatever separates the parts', () => {
    for (const written of ['`${stream}.${event.name}`', '`${stream}:${event.name}`', '`${stream}/${event.name}/${version}`', '`${stream}`']) {
      const read = resolvedIn(`publish(${written}, {});`);
      expect(read, written).toMatchObject({ unresolved: 'channel-dynamic', text: written });
      expect(isResolved(read) ? '' : read.why, written).toContain('No part of the name is read');
    }
  });
});

describe('a name read through settings parsed from the environment once (R212)', () => {
  /** What `publish`'s first argument reads as, `settings.ts` holding the settings and `send.ts` the call. */
  const resolvedIn = (settings: string, call: string) => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile('settings.ts', `declare const process: { env: Record<string, string | undefined> };\ndeclare const z: any;\n${settings}`);
    const source = project.createSourceFile('send.ts', `import * as s from './settings';\ndeclare function publish(channel: string, message: unknown): void;\nexport function send() {\n${call}\n}`);
    const found = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish')!;
    return resolveChannelName(found.getArguments()[0]!, config);
  };

  it('reads a key of what a schema parses the environment into as the variable, as written in place', () => {
    const settings = "const Model = z.object({ ORDERS_TOPIC: z.string() });\nexport const env = Model.parse(process.env);";
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toEqual({
      unresolved: 'channel-from-environment',
      text: 's.env.ORDERS_TOPIC',
      variable: 'ORDERS_TOPIC',
    });
  });

  it('follows a record built from the parsed settings, and the data of a parse that says whether it passed', () => {
    const settings = [
      'const Model = z.object({ ORDERS_TOPIC: z.string() });',
      'const configs = { orders: Model.safeParse(process.env) };',
      'function extract<T>(result: { success: boolean; data?: T }): T { if (!result.success) throw new Error("bad"); return result.data as T; }',
      'const orders = extract(configs.orders);',
      'export const settings = { kafka: { topic: orders.ORDERS_TOPIC } } as const;',
    ].join('\n');
    expect(resolvedIn(settings, 'publish(s.settings.kafka.topic, {});')).toMatchObject({ unresolved: 'channel-from-environment', variable: 'ORDERS_TOPIC' });
  });

  it('keeps the one default the schema writes as the fallback, as one written beside the read', () => {
    const settings = "const Model = z.object({ ORDERS_TOPIC: z.string().default('orders') });\nexport const env = Model.parse(process.env);";
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC', otherwise: 'orders' });
    // Two fallbacks, the schema's and the call's, are no one fallback, as two variables are not.
    expect(resolvedIn(settings, "publish(s.env.ORDERS_TOPIC ?? 'other', {});")).not.toHaveProperty('otherwise');
  });

  it('reads a key destructured out of the parsed settings', () => {
    const settings = "const Model = z.object({ ORDERS_TOPIC: z.string() });\nexport const { ORDERS_TOPIC } = Model.parse(process.env);";
    expect(resolvedIn(settings, 'publish(s.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC' });
  });

  it('reads a function handed the environment beside the variables it reads, and only those', () => {
    const settings =
      "declare function cleanEnv(env: unknown, spec: object): any;\ndeclare function str(o?: object): unknown;\nexport const env = cleanEnv(process.env, { ORDERS_TOPIC: str({ default: 'orders' }) });";
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC', otherwise: 'orders' });
    expect(resolvedIn(settings, 'publish(s.env.OTHER_TOPIC, {});')).not.toHaveProperty('variable');
  });

  it('reads no variable where the schema reshapes what it parses, or a function is handed the environment alone', () => {
    const reshaped =
      "const Model = z.object({ ORDERS_TOPIC: z.string() }).transform((v: any) => ({ topic: v.ORDERS_TOPIC }));\nexport const env = Model.parse(process.env);";
    expect(resolvedIn(reshaped, 'publish(s.env.topic, {});')).not.toHaveProperty('variable');
    const loaded = 'declare function load(env: unknown): any;\nexport const env = load(process.env);';
    expect(resolvedIn(loaded, 'publish(s.env.topic, {});')).not.toHaveProperty('variable');
  });

  it('names the settings object and the key where the value under it is not read', () => {
    const settings = "declare function topicFor(region: string): string;\nexport const settings = { region: process.env.REGION, kafka: { topic: topicFor('eu') } };";
    const read = resolvedIn(settings, 'publish(s.settings.kafka.topic, {});');
    expect(read).toMatchObject({ settings: { object: 's.settings', key: 'kafka.topic' } });
    expect(isResolved(read) ? '' : read.why).toContain('the key kafka.topic of s.settings, a settings object built from the environment');
  });
});

describe('a name read through settings a createEnv or an envalid helper builds (R215)', () => {
  /** What `publish`'s first argument reads as, `settings.ts` holding the settings and `send.ts` the call. */
  const resolvedIn = (settings: string, call: string) => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      'settings.ts',
      `declare const process: { env: Record<string, string | undefined> };\ndeclare const z: any;\ndeclare function createEnv(options: object): any;\ndeclare function cleanEnv(env: unknown, spec: object, options?: object): any;\ndeclare function str(o?: object): unknown;\n${settings}`,
    );
    const source = project.createSourceFile('send.ts', `import * as s from './settings';\ndeclare function publish(channel: string, message: unknown): void;\nexport function send() {\n${call}\n}`);
    const found = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish')!;
    return resolveChannelName(found.getArguments()[0]!, config);
  };

  it('reads a key of createEnv handed process.env whole as the variable of the same name, the schema default the fallback', () => {
    const settings = "export const env = createEnv({ server: { ORDERS_TOPIC: z.string().default('orders') }, client: { PUBLIC_TOPIC: z.string() }, runtimeEnv: process.env });";
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toEqual({
      unresolved: 'channel-from-environment',
      text: 's.env.ORDERS_TOPIC',
      variable: 'ORDERS_TOPIC',
      otherwise: 'orders',
    });
    expect(resolvedIn(settings, 'publish(s.env.PUBLIC_TOPIC, {});')).toMatchObject({ variable: 'PUBLIC_TOPIC' });
    // A key no schema writes is no variable.
    expect(resolvedIn(settings, 'publish(s.env.OTHER_TOPIC, {});')).not.toHaveProperty('variable');
  });

  it('reads a key of createEnv as the variable its runtimeEnv object gives it', () => {
    const settings = [
      'const runtime = { ORDERS_TOPIC: process.env.SHOP_ORDERS_TOPIC, AUDIT_TOPIC: process.env.AUDIT_TOPIC ?? "audit", FIXED_TOPIC: "fixed" };',
      'export const env = createEnv({ shared: { ORDERS_TOPIC: z.string(), AUDIT_TOPIC: z.string(), FIXED_TOPIC: z.string(), MISSING_TOPIC: z.string() }, runtimeEnvStrict: runtime });',
    ].join('\n');
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'SHOP_ORDERS_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.env.AUDIT_TOPIC, {});')).toMatchObject({ variable: 'AUDIT_TOPIC', otherwise: 'audit' });
    // A value that is not a variable, and a key the runtime environment does not write.
    expect(resolvedIn(settings, 'publish(s.env.FIXED_TOPIC, {});')).not.toHaveProperty('variable');
    expect(resolvedIn(settings, 'publish(s.env.MISSING_TOPIC, {});')).not.toHaveProperty('variable');
  });

  it('reads a key experimental__runtimeEnv leaves out as its own name, the library laying it over process.env', () => {
    const settings =
      'export const { ORDERS_TOPIC, PUBLIC_TOPIC } = createEnv({ server: { ORDERS_TOPIC: z.string() }, client: { PUBLIC_TOPIC: z.string() }, experimental__runtimeEnv: { PUBLIC_TOPIC: process.env.NEXT_PUBLIC_TOPIC } });';
    expect(resolvedIn(settings, 'publish(s.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.PUBLIC_TOPIC, {});')).toMatchObject({ variable: 'NEXT_PUBLIC_TOPIC' });
  });

  it('reads nothing of a createEnv whose runtime environment is not process.env or an object of variables', () => {
    const settings = 'declare const meta: { env: Record<string, string> };\nexport const env = createEnv({ server: { ORDERS_TOPIC: z.string() }, runtimeEnv: meta.env });';
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).not.toHaveProperty('variable');
  });

  it('reads the variables cleanEnv is handed in a const, and the keys a spread lays out', () => {
    const settings = [
      'declare const cached: boolean;',
      "const validators = { ORDERS_TOPIC: str(), ...(cached ? { CACHE_TOPIC: str({ default: 'cache' }) } : {}) };",
      'export const env = cleanEnv(process.env, validators, { reporter: null });',
    ].join('\n');
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.env.CACHE_TOPIC, {});')).toMatchObject({ variable: 'CACHE_TOPIC', otherwise: 'cache' });
    expect(resolvedIn(settings, 'publish(s.env.reporter, {});')).not.toHaveProperty('variable');
  });

  it('reads a default a function of the repository writes in the validator it builds, one call deep', () => {
    const settings = [
      "const described = () => str({ default: 'orders', desc: 'the orders topic' });",
      "function withDefault(fallback: string, desc = 'a topic') { return str({ default: fallback, desc }); }",
      "const optional = (fallback = 'later') => str({ default: fallback });",
      "export const env = cleanEnv(process.env, { ORDERS_TOPIC: described(), AUDIT_TOPIC: withDefault('audit'), LATER_TOPIC: optional() });",
    ].join('\n');
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC', otherwise: 'orders' });
    expect(resolvedIn(settings, 'publish(s.env.AUDIT_TOPIC, {});')).toMatchObject({ variable: 'AUDIT_TOPIC', otherwise: 'audit' });
    expect(resolvedIn(settings, 'publish(s.env.LATER_TOPIC, {});')).toMatchObject({ variable: 'LATER_TOPIC', otherwise: 'later' });
  });

  it('says a default written two calls from the key is not read, and takes no fallback', () => {
    const settings = [
      'const withDefault = (fallback: string) => str({ default: fallback });',
      "const archived = () => withDefault('archive');",
      'export const env = cleanEnv(process.env, { ARCHIVE_TOPIC: archived() });',
    ].join('\n');
    const read = resolvedIn(settings, 'publish(s.env.ARCHIVE_TOPIC, {});');
    expect(read).toMatchObject({ unresolved: 'channel-from-environment', variable: 'ARCHIVE_TOPIC' });
    expect(read).not.toHaveProperty('otherwise');
    expect(isResolved(read) ? '' : read.why).toContain('a key of settings whose default is written in withDefault, which archived calls');
    // Said apart too, for the producer's awaiting part (R218).
    expect(read).toMatchObject({ defaultUnread: 'default is written in withDefault, which archived calls: two calls from the key, deeper than a default is read' });
  });
});

describe('a name read through settings whose keys Object.fromEntries lays out (R218)', () => {
  const resolvedIn = (settings: string, call: string) => {
    const project = new Project({ useInMemoryFileSystem: true });
    project.createSourceFile(
      'settings.ts',
      `declare const process: { env: Record<string, string | undefined> };\ndeclare const z: any;\ndeclare function cleanEnv(env: unknown, spec: object, options?: object): any;\ndeclare function str(o?: object): unknown;\n${settings}`,
    );
    const source = project.createSourceFile('send.ts', `import * as s from './settings';\ndeclare function publish(channel: string, message: unknown): void;\nexport function send() {\n${call}\n}`);
    const found = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'publish')!;
    return resolveChannelName(found.getArguments()[0]!, config);
  };

  it('declares each literal of a const list mapped to a validator, as const or not', () => {
    for (const list of ["const KEYS = ['ORDERS_TOPIC', 'AUDIT_TOPIC'] as const;", "const KEYS = ['ORDERS_TOPIC', 'AUDIT_TOPIC'];"]) {
      const settings = `${list}\nexport const env = cleanEnv(process.env, Object.fromEntries(KEYS.map((key) => [key, str({ default: 'fallback' })])));`;
      expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toEqual({
        unresolved: 'channel-from-environment',
        text: 's.env.ORDERS_TOPIC',
        variable: 'ORDERS_TOPIC',
        otherwise: 'fallback',
      });
      expect(resolvedIn(settings, 'publish(s.env.AUDIT_TOPIC, {});')).toMatchObject({ variable: 'AUDIT_TOPIC' });
      // A key the list does not hold is no variable, and the keys are all written.
      const other = resolvedIn(settings, 'publish(s.env.OTHER_TOPIC, {});');
      expect(other).not.toHaveProperty('variable');
      expect(isResolved(other) ? undefined : other.settings).toEqual({ object: 's.env', key: 'OTHER_TOPIC' });
    }
  });

  it('declares pairs written in place, in a const, and laid out by a spread', () => {
    const settings = [
      "const pairs = [['AUDIT_TOPIC', str()]] as const;",
      "export const env = cleanEnv(process.env, Object.fromEntries([['ORDERS_TOPIC', str({ default: 'orders' })]]));",
      'export const audit = cleanEnv(process.env, Object.fromEntries(pairs));',
      "export const spread = cleanEnv(process.env, { ...Object.fromEntries([['SPREAD_TOPIC', str()]]), OWN_TOPIC: str() });",
      "export const schema = z.object(Object.fromEntries([['PARSED_TOPIC', z.string()]])).parse(process.env);",
    ].join('\n');
    expect(resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});')).toMatchObject({ variable: 'ORDERS_TOPIC', otherwise: 'orders' });
    expect(resolvedIn(settings, 'publish(s.audit.AUDIT_TOPIC, {});')).toMatchObject({ variable: 'AUDIT_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.spread.SPREAD_TOPIC, {});')).toMatchObject({ variable: 'SPREAD_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.spread.OWN_TOPIC, {});')).toMatchObject({ variable: 'OWN_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.schema.PARSED_TOPIC, {});')).toMatchObject({ variable: 'PARSED_TOPIC' });
    // A schema's keys, once laid out, are all it declares.
    expect(resolvedIn(settings, 'publish(s.schema.OTHER_TOPIC, {});')).not.toHaveProperty('variable');
  });

  it('declares nothing of keys worked out otherwise, and the row says the keys were computed', () => {
    const settings = [
      'declare function keysFor(area: string): string[];',
      'declare const extra: Record<string, unknown>;',
      "const pairs = [['ORDERS_TOPIC', str()], [`${'AUDIT'}_TOPIC`, str()]];",
      "export const env = cleanEnv(process.env, Object.fromEntries(keysFor('orders').map((key) => [key, str()])));",
      "export const mapped = cleanEnv(process.env, Object.fromEntries(['ORDERS_TOPIC'].map((key) => [key.toLowerCase(), str()])));",
      "export const spread = cleanEnv(process.env, { ...extra, OWN_TOPIC: str() });",
      'export const paired = cleanEnv(process.env, Object.fromEntries(pairs));',
    ].join('\n');
    // One key of the pairs not written as a literal: none of them is read.
    expect(resolvedIn(settings, 'publish(s.paired.ORDERS_TOPIC, {});')).toMatchObject({ settings: { computed: 'Object.fromEntries(pairs)' } });
    const read = resolvedIn(settings, 'publish(s.env.ORDERS_TOPIC, {});');
    expect(read).not.toHaveProperty('variable');
    expect(isResolved(read) ? undefined : read.settings).toEqual({
      object: 's.env',
      key: 'ORDERS_TOPIC',
      computed: expect.stringMatching(/^Object\.fromEntries\(keysFor\('…'\)\.map\(\(key\) => \[key, str\(\)\]\)\) …#[0-9a-f]{2}$/) as unknown,
    });
    expect(isResolved(read) ? '' : read.why).toContain('settings parsed from the environment whose keys are computed');
    // A key mapped to something other than the element is computed too.
    expect(resolvedIn(settings, 'publish(s.mapped.ORDERS_TOPIC, {});')).toMatchObject({ settings: { computed: expect.stringContaining('toLowerCase') } });
    // A spread of what is not read: the keys written beside it are still declared.
    expect(resolvedIn(settings, 'publish(s.spread.OWN_TOPIC, {});')).toMatchObject({ variable: 'OWN_TOPIC' });
    expect(resolvedIn(settings, 'publish(s.spread.OTHER_TOPIC, {});')).toMatchObject({ settings: { computed: 'extra' } });
  });
});
