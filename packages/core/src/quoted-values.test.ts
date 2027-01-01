import { Project, SyntaxKind, type CallExpression, type NewExpression, type Node } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { nameMark } from './message-calls.js';
import { markApart, quotedWithoutValues, quoteOf, quoteOfFirstLine, quoteOfQuery, quoteOfReceiver, quoteOfRequest, shortened, withoutMarks } from './quoted-values.js';

const quoted = (code: string): string => withoutMarks(quotedWithoutValues(code));

/** The statement's own call, whatever is called in it. */
const callOf = (code: string): CallExpression | NewExpression =>
  new Project({ useInMemoryFileSystem: true }).createSourceFile('a.ts', `${code};`).getStatementByKindOrThrow(SyntaxKind.ExpressionStatement).getExpression() as CallExpression | NewExpression;

describe('code quoted in what is written of a repository', () => {
  it.each([
    ["nameFor('hunter2')", "nameFor('…')"],
    ["open({ password: 'hunter2' }).topic", "open({ password: '…' }).topic"],
    ['open(7345).topic', 'open(…).topic'],
    ["new Names('hunter2').orders", "new Names('…').orders"],
    ["make<string>('hunter2')", "make<string>('…')"],
    ["make!('hunter2')", "make!('…')"],
    ["make?.('hunter2')", "make?.('…')"],
    ["(await open('hunter2')).topic", "(await open('…')).topic"],
    ['sql`hunter2`', 'sql`…`'],
    ["{ topic: key, password: 'hunter2' }", "{ topic: key, password: '…' }"],
    ['key /* hunter2 */', 'key '],
    ['key // hunter2', 'key …'],
    ["`orders.${key('hunter2')}.new`", "`orders.${key('…')}.new`"],
    ["['orders', key('hunter2')]", "['orders', key('…')]"],
    ["'orders.' + key(/hunter2/)", "'orders.' + key(/…/)"],
    ["key(a['hunter2'])", "key(a['…'])"],
    ["key(')', 'hunter2')", "key('…', '…')"],
    // The name of a setting is where to look, and what stands in for it is a value.
    ["this.config.get<string>('ORDERS_TOPIC', 'hunter2')", "this.config.get<string>('ORDERS_TOPIC', '…')"],
    ["this.config.get('hunter2' + key)", "this.config.get('…' + key)"],
    ["this.stock.get('hunter2')", "this.stock.get('…')"],
    ["new RegExp(`^orders\\\\.${key('hunter2')}`)", "new RegExp(`^orders\\\\.${key('…')}`)"],
  ])('has no value that is handed to a call: %s', (code, without) => {
    expect(quoted(code)).toBe(without);
    expect(quotedWithoutValues(code)).toMatch(/^[^#]*(?: …#[0-9a-f]{2})?$/);
  });

  it.each(["'orders'", '`orders.${region}`', "['orders', KEY]", '/^orders\\./', "live ? 'orders' : other", "table['orders']", "name ?? 'orders'", "('orders')", "`orders.${live ? 'a' : b}`", 'keys[0]', "this.config.get('ORDERS_TOPIC')","`it's ${key}`"])(
    'keeps a text that is the name, or a part of it: %s',
    (code) => {
      expect(quotedWithoutValues(code)).toBe(code);
    },
  );

  it.each(['of', 'async', 'await', 'yield', 'keys.delete', 'keys. delete', 'this.#delete', 'keys.case', 'keys?.in', 'éreturn', 'voider', '$new', '_do'])('knows a call by any name a function can have: %s', (name) => {
    expect(quoted(`${name}('hunter2')`)).toBe(`${name}('…')`);
    expect(quoted(`[${name}('hunter2')]`)).toBe(`[${name}('…')]`);
  });

  it.each(['return', 'typeof', 'void', 'in', 'instanceof', 'case', 'new', 'delete', 'throw', 'else', 'do'])('and no word that can be none: %s', (word) => {
    expect(quotedWithoutValues(`key ${word} ('orders')`)).toBe(`key ${word} ('orders')`);
    expect(quotedWithoutValues(`${word} ('orders')`)).toBe(`${word} ('orders')`);
  });

  it.each([
    ["config.get('ORDERS_TOPIC')", "config.get('ORDERS_TOPIC')"],
    ['config.get("orders.topic:new-1", 5)', 'config.get("orders.topic:new-1", …)'],
    ['config.get(`ORDERS_TOPIC` )', 'config.get(`ORDERS_TOPIC` )'],
    ["this.configService!.getOrThrow('ORDERS_TOPIC')", "this.configService!.getOrThrow('ORDERS_TOPIC')"],
    ["env.require('ORDERS_TOPIC')", "env.require('ORDERS_TOPIC')"],
    ["config.get('hunter2 word')", "config.get('…')"],
    ["config.get('hunter2/word')", "config.get('…')"],
    ["config.get('')", "config.get('…')"],
    ["config.get('hunter2'.trim())", "config.get('…'.trim())"],
    ['config.get(`hunter2${key}`)', 'config.get(`…${key}`)'],
    ["config.set('hunter2')", "config.set('…')"],
    ["config.get('ORDERS_TOPIC', 'hunter2')", "config.get('ORDERS_TOPIC', '…')"],
    ["config.get(key, 'hunter2')", "config.get(key, '…')"],
  ])('takes for the name of a setting what is one, and stands first: %s', (code, without) => {
    expect(quoted(code)).toBe(without);
  });

  it('has the mark of what is left out of what is quoted, and of nothing behind it', () => {
    const codeWith = (value: string, beyond: string): string => `open('${value}', ${'region, '.repeat(7)}'${beyond}')`;
    expect(quotedWithoutValues(codeWith('a', 'b'))).toBe(quotedWithoutValues(codeWith('a', 'c')));
    expect(quotedWithoutValues(codeWith('a', 'b'))).not.toBe(quotedWithoutValues(codeWith('c', 'b')));
    expect(quotedWithoutValues(`open(${'region, '.repeat(8)}'b')`)).not.toMatch(/#/);
    // The last place a value can be at: what stands for it is still there.
    expect(quotedWithoutValues(`${'a'.repeat(57)}('b')`)).toMatch(/\('… …#[0-9a-f]{2}$/);
    expect(quotedWithoutValues(`${'a'.repeat(58)}('b')`)).toBe(`${'a'.repeat(58)}('`);
  });

  describe('a whole call that names an address', () => {
    const request = (code: string): string => withoutMarks(quoteOfRequest(callOf(code), 200));

    it.each([
      ["fetch('https://shop.example/' + pathFor('hunter2'))", "fetch('https://shop.example/' + pathFor('…'))"],
      ["fetch(`/orders/${idFor('hunter2')}`, { headers: { token: 'hunter2' } })", "fetch(`/orders/${idFor('…')}`, { headers: { token: '…' } })"],
      ["this.http.get<Order[]>('/orders/' + id, 'hunter2')", "this.http.get<Order[]>('/orders/' + id, '…')"],
      ["open('hunter2').get('/orders/' + id)", "open('…').get('/orders/' + id)"],
      ["request('POST', '/orders/' + id, 'hunter2')", "request('POST', '/orders/' + id, '…')"],
      ["request({ url: '/orders/' + id, method, auth: 'hunter2' })", "request({ url: '/orders/' + id, method, auth: '…' })"],
      ["fetch(new URL('/orders/' + id, baseFor('hunter2')))", "fetch(new URL('/orders/' + id, baseFor('…')))"],
      ["fetch(pathFor('/orders', 'hunter2'))", "fetch(pathFor('…', '…'))"],
      ["request('get', 'post', 'hunter2')", "request('get', 'post', '…')"],
      ["request('/orders', 'post', 'hunter2')", "request('/orders', '…', '…')"],
      ["sign({ url: '/orders/' + id, path: 'hunter2', uri: 'hunter2' })", "sign({ url: '/orders/' + id, path: '…', uri: '…' })"],
      ["request({ url, path: 'hunter2' })", "request({ url, path: '…' })"],
      ["request({ path: '/orders/' + id, baseURL: 'https://shop.example' })", "request({ path: '/orders/' + id, baseURL: 'https://shop.example' })"],
      ["new EventSource('/orders/' + id, { token: 'hunter2' })", "new EventSource('/orders/' + id, { token: '…' })"],
    ])('says its address, and no value that is handed on: %s', (code, without) => {
      expect(request(code)).toBe(without);
    });
  });

  it.each([
    ["db.collection(`orders_${regionFor('hunter2')}`)", "db.collection(`orders_${regionFor('…')}`)"],
    ["db.table('orders').where('id', 'hunter2')", "db.table('orders').where('…', '…')"],
    ["open('hunter2').from('orders')", "open('…').from('orders')"],
    ["Buffer.from('hunter2')", "Buffer.from('…')"],
    ["db.from('orders', 'hunter2')", "db.from('orders', '…')"],
    ["this.db.select('hunter2').from('orders')", "this.db.select('…').from('orders')"],
    ["Readable.from('hunter2')", "Readable.from('…')"],
    ["crypto.from('hunter2')", "crypto.from('…')"],
    ["notdb.from('hunter2')", "notdb.from('…')"],
  ])('what a query is made on says what it reads from: %s', (code, without) => {
    const query = callOf(`${code}.find()`) as CallExpression;
    expect(withoutMarks(quoteOfReceiver(query, 200))).toBe(without);
    expect(withoutMarks(quoteOfQuery(query, 200))).toBe(`${without}.find`);
  });

  it('is a request, or made by a query, only where the call itself is handed in', () => {
    const base: Node = callOf("nameFor('hunter2')");
    // The type check is what holds this: a node that may be anything is no request.
    // @ts-expect-error an expression is quoted by `quoteOf`
    expect(quoteOfRequest(base)).toContain('hunter2');
    // @ts-expect-error a query is quoted by the call that makes it, and not by what it is made on
    expect(quoteOfReceiver(base)).toBe('nameFor');
    expect(quoteOf(base)).not.toContain('hunter2');
  });

  it('is code in the first line of a sentence, and no request', () => {
    expect(withoutMarks(quoteOfFirstLine(callOf("portFor('hunter2',\n  'hunter2')")))).toBe("portFor('…',");
  });

  it.each([
    ['link({ url: () => `${window.location.origin}/hunter2` })', 'link({ url: () => `${window.location.origin}…` })'],
    ["open(`${this.config.get('ORDERS_URL')}/hunter2`)", "open(`${this.config.get('ORDERS_URL')}…`)"],
    ["open(`hunter2 ${key('hunter2')}${live ? 'hunter2' : `hunter2${id}`}`)", "open(`…${key('…')}${live ? '…' : `…${id}`}`)"],
    ['open(``)', 'open(`…`)'],
    ['open(`hunter2 ${id', 'open(`…${id'],
  ])('keeps of a template that is handed over the code in it: %s', (code, without) => {
    expect(withoutMarks(quotedWithoutValues(code, 200))).toBe(without);
  });

  it('is cut with what says so, and the mark behind', () => {
    expect(shortened("open('hunter2')", 20)).toMatch(/^open\('…'\) …#[0-9a-f]{2}$/);
    expect(shortened(`open(\n  'hunter2', ${'region, '.repeat(5)})`, 20)).toMatch(/^open\( '…', region\.\.\. …#[0-9a-f]{2}$/);
    expect(shortened(`open(${'region, '.repeat(5)})`, 20)).toBe('open(region, regi...');
  });

  it('tells two apart by the value, by one of 256 marks of each', () => {
    expect(quotedWithoutValues("nameFor('a')")).not.toBe(quotedWithoutValues("nameFor('b')"));
    expect(quotedWithoutValues("nameFor('a')")).toBe(quotedWithoutValues('nameFor("a")').replaceAll('"', "'"));
    // Values of one mark have one text, whatever stands beside them.
    const same = Array.from({ length: 2000 }, (_, i) => `v${i}`).filter((each) => nameMark(each) === nameMark('v0'));
    expect(same.length).toBeGreaterThan(1);
    for (const host of ['a', 'b', 'c']) expect(new Set(same.map((each) => quotedWithoutValues(`open('${host}', '${each}')`))).size).toBe(1);
  });

  it('is quoted once, and cut behind what is left out', () => {
    const long = `open({ password: '${'hunter2'.repeat(20)}' }).topicOfTheOrders`;
    const once = quotedWithoutValues(long);
    expect(withoutMarks(once)).toBe("open({ password: '…' }).topicOfTheOrders");
    expect(quotedWithoutValues(once)).toBe(once);
    expect(quoted(`${'a'.repeat(58)}('hunter2')`)).toBe(`${'a'.repeat(58)}('`);
    expect(markApart(once)).toEqual([withoutMarks(once), once.slice(-5)]);
    expect(markApart('orders')).toEqual(['orders', '']);
  });
});
