import { withoutCredentials } from '@flowatlas/core';
import { Project, SyntaxKind, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { analyzeUrl, composeAddress } from './url.js';

const parse = (source: string): SourceFile =>
  new Project({ useInMemoryFileSystem: true }).createSourceFile(
    'a.ts',
    `declare const process: { env: Record<string, string | undefined> };
declare function fetch(input: string): Promise<string>;
declare const id: string;
declare const password: string;
${source}`,
  );

/** What the one `fetch(...)` of a source is read to ask. */
const read = (argument: string, before = '') => {
  const call = parse(`${before}\nexport const go = () => fetch(${argument});`)
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((item) => item.getExpression().getText() === 'fetch');
  return analyzeUrl(call!.getArguments()[0]!);
};

const ORDERS = { url: 'http://orders.example.test/items', path: '/items', host: 'orders.example.test' };

it('keeps every host of a store with several, without the user name and the password (R247)', () => {
  expect(withoutCredentials('mongodb://user:secret@db1.example.test:27017,db2.example.test:27018/shop?replicaSet=rs0')).toBe(
    'mongodb://db1.example.test:27017,db2.example.test:27018/shop?replicaSet=rs0',
  );
});

describe('a request whose address holds a user name and a password (R247)', () => {
  it('reads the address without them: a literal, a constant, a template, a piece joined with +', () => {
    expect(read("'http://user:secret@orders.example.test/items'")).toMatchObject(ORDERS);
    expect(read('`${BASE}/items`', "const BASE = 'http://user:secret@orders.example.test';")).toMatchObject(ORDERS);
    expect(read('`http://user:${password}@orders.example.test/items`')).toMatchObject(ORDERS);
    expect(read("'http://user:secret@orders.example.test/items/' + id")).toMatchObject({ url: 'http://orders.example.test/items/${…}', path: '/items/:param', host: 'orders.example.test' });
    expect(read("'http://user:' + password + '@orders.example.test/items'")).toMatchObject(ORDERS);
  });

  it('keeps the path apart from a host nobody read, which a user name stands before', () => {
    expect(read('`http://user:secret@${process.env.ORDERS_HOST}/items/${id}`')).toMatchObject({ url: 'http://${…}/items/${…}', path: '/items/:param' });
    expect(read('`http://user:secret@${process.env.ORDERS_HOST}/items/${id}`')).toEqual(read('`http://${process.env.ORDERS_HOST}/items/${id}`'));
    expect(read("'http://user:secret@' + id + '/items'")).toEqual(read("'http://' + id + '/items'"));
  });

  it('keeps no address, no host and no path where it cannot be told where the password ends', () => {
    for (const argument of ["'http://user:sec/ret@orders.example.test/items'", "'http://user:sec/ret@orders.example.test/items/' + id", '`http://user:sec/ret@orders.example.test/items/${id}`']) {
      expect(read(argument)).toEqual({ url: null, path: null, baseUrlEnv: null, host: null });
    }
  });

  it('takes them out of an address with no scheme, and out of the default of a setting', () => {
    // An address with no scheme is read as a path, with a password or without.
    expect(read("'//user:secret@orders.example.test/items'")).toEqual(read("'//orders.example.test/items'"));
    const defaulted = read("`${process.env.ORDERS_URL ?? 'http://user:secret@orders.example.test'}/items`");
    expect(defaulted).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items' });
  });

  it('leaves an `@` of the path where it is', () => {
    expect(read("'http://orders.example.test/users/a@b.example'")).toMatchObject({ url: 'http://orders.example.test/users/a@b.example', path: '/users/a@b.example' });
  });
});

describe('an address a caller fills a piece of (R247)', () => {
  const unread = { url: null, path: null, baseUrlEnv: null, host: null };
  const around = (before: string, after: string) => composeAddress(unread, { parameter: undefined as never, baseUrlEnv: null, before, after });

  it('drops the piece where it is the user name or the password', () => {
    expect(around('http://user:', '@orders.example.test/items')).toMatchObject(ORDERS);
    expect(around('http://', ':secret@orders.example.test/items')).toMatchObject(ORDERS);
  });

  it('takes a user name and a password written before the piece out', () => {
    expect(around('http://user:secret@orders.example.test/items/', '/state')).toEqual(around('http://orders.example.test/items/', '/state'));
    expect(around('http://user:secret@orders.example.test/items/', '/state')).toMatchObject({ path: '/items/:param/state', host: 'orders.example.test' });
  });
});
