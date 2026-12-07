import { parseConfig } from '@flowatlas/core';
import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { isResolved, resolveChannelName } from './channel-name.js';

/** A name chosen from a table of names, in a helper or where it is handed over (P416). */
const config = parseConfig({ services: [{ name: 'shop', repo: '.', type: 'nestjs' }] });
let count = 0;

/** The channel the `publish(exchange, key, …)` call in the source is sent to. */
const keyOf = (source: string) => {
  const project = new Project({ useInMemoryFileSystem: true });
  const file = project.createSourceFile(`chosen-${(count += 1)}.ts`, `declare const amqp: { publish(exchange: string, key: string, message: unknown): void };\n${source}`);
  const call = file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'amqp.publish')!;
  return resolveChannelName(call.getArguments()[1]!, config);
};

const KEYS = `const KEYS = { MENTION: 'notice.mention', REPLY: 'notice.reply', DIRECT: 'notice.direct' } as const;`;

describe('a name chosen from a table of names (P416)', () => {
  it('reads a helper returning table[kind] || fallback as every name in the table and the fallback', () => {
    const read = keyOf(`${KEYS}
type Kind = string;
export class Notices {
  private keyFor(type: Kind): string {
    const keys: Record<string, string> = { mention: KEYS.MENTION, reply: KEYS.REPLY, dm: KEYS.DIRECT, joined: KEYS.DIRECT };
    return keys[type] || 'notice.unknown';
  }
  send(task: { type: Kind }): void {
    const key = this.keyFor(task.type);
    amqp.publish('notices', key, task);
  }
}`);
    expect(read).toEqual({
      name: 'notice.mention',
      names: ['notice.mention', 'notice.reply', 'notice.direct', 'notice.unknown'],
      via: 'lookup',
      chosen: { lookup: 'keys[type]', fallback: 'notice.unknown' },
    });
  });

  it('reads the same with ??, a module-level table, and a function as the helper', () => {
    const read = keyOf(`${KEYS}
const TABLE = { mention: KEYS.MENTION, reply: KEYS.REPLY } as const;
function keyFor(type: string): string {
  return TABLE[type as keyof typeof TABLE] ?? 'notice.unknown';
}
export function send(type: string): void { amqp.publish('notices', keyFor(type), {}); }`);
    expect(isResolved(read) && read.names).toEqual(['notice.mention', 'notice.reply', 'notice.unknown']);
    expect(isResolved(read) && read.chosen).toEqual({ lookup: 'TABLE[type as keyof typeof TABLE]', fallback: 'notice.unknown' });
  });

  it('reads a lookup written where the name is handed over, and a table in a readonly field', () => {
    expect(keyOf(`${KEYS}
export function send(type: string): void { amqp.publish('notices', { a: KEYS.MENTION, b: KEYS.REPLY }[type] ?? 'notice.unknown', {}); }`)).toMatchObject({ names: ['notice.mention', 'notice.reply', 'notice.unknown'], via: 'lookup' });
    expect(keyOf(`${KEYS}
export class Notices {
  private readonly keys: Record<string, string> = { mention: KEYS.MENTION, reply: KEYS.REPLY };
  send(type: string): void { amqp.publish('notices', this.keys[type] || 'notice.unknown', {}); }
}`)).toMatchObject({ names: ['notice.mention', 'notice.reply', 'notice.unknown'], via: 'lookup' });
  });

  it('narrows to the keys a union of literals names, the fallback kept only where one of them is missing; a cast is not taken at its word', () => {
    expect(keyOf(`${KEYS}
const TABLE: Record<string, string> = { mention: KEYS.MENTION, reply: KEYS.REPLY, dm: KEYS.DIRECT };
export function send(type: 'mention' | 'reply'): void { amqp.publish('notices', TABLE[type] || 'notice.unknown', {}); }`)).toMatchObject({ names: ['notice.mention', 'notice.reply'], chosen: { lookup: 'TABLE[type]' } });
    expect(keyOf(`${KEYS}
const TABLE: Record<string, string> = { mention: KEYS.MENTION };
export function send(type: 'mention' | 'other'): void { amqp.publish('notices', TABLE[type] || 'notice.unknown', {}); }`)).toMatchObject({ names: ['notice.mention', 'notice.unknown'], chosen: { fallback: 'notice.unknown' } });
  });

  it('leaves the name unread, as before, where a value, a key or the table is not read whole', () => {
    const unread = (table: string) =>
      keyOf(`${KEYS}
declare const elsewhere: string;
declare const more: Record<string, string>;
export function send(type: string): void {
  const keys: Record<string, string> = ${table};
  amqp.publish('notices', keys[type] || 'notice.unknown', {});
}`);
    expect(isResolved(unread('{ mention: KEYS.MENTION, reply: elsewhere }'))).toBe(false);
    expect(isResolved(unread('{ mention: KEYS.MENTION, ...more }'))).toBe(false);
    expect(isResolved(unread('{ [elsewhere]: KEYS.MENTION }'))).toBe(false);
    // A fallback not read is no set either.
    expect(isResolved(keyOf(`${KEYS}
declare const other: string;
const TABLE: Record<string, string> = { mention: KEYS.MENTION };
export function send(type: string): void { amqp.publish('notices', TABLE[type] || other, {}); }`))).toBe(false);
    // A helper with two answers is not one lookup.
    expect(isResolved(keyOf(`${KEYS}
const TABLE: Record<string, string> = { mention: KEYS.MENTION };
function keyFor(type: string): string { if (type === '') return 'notice.empty'; return TABLE[type] || 'notice.unknown'; }
export function send(type: string): void { amqp.publish('notices', keyFor(type), {}); }`))).toBe(false);
  });
});
