import { Project, SyntaxKind, type Node } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { analyzeApiUrl, analyzeClientBase } from './url.js';

/** The argument of the one `load(...)` of a source. */
const argument = (written: string, before = ''): Node => {
  const file = new Project({ useInMemoryFileSystem: true }).createSourceFile('a.ts', `declare const id: string;\ndeclare const password: string;\n${before}\nload(${written});`);
  return file.getDescendantsOfKind(SyntaxKind.CallExpression)[0]!.getArguments()[0]!;
};

describe('an address of a page that holds a user name and a password (R247)', () => {
  it('is read without them', () => {
    const orders = { url: 'http://orders.example.test/items', path: '/items', host: 'orders.example.test' };
    expect(analyzeApiUrl(argument("'http://user:secret@orders.example.test/items'"))).toMatchObject(orders);
    expect(analyzeApiUrl(argument('`${BASE}/items`', "const BASE = 'http://user:secret@orders.example.test';"))).toMatchObject(orders);
    expect(analyzeApiUrl(argument('`http://user:${password}@orders.example.test/items`'))).toMatchObject(orders);
    // An address with no scheme is read as a path, with a password or without.
    expect(analyzeApiUrl(argument("'//user:secret@orders.example.test/items'"))).toEqual(analyzeApiUrl(argument("'//orders.example.test/items'")));
  });

  it('is not read where it cannot be told where the password ends', () => {
    expect(analyzeApiUrl(argument("'http://user:sec/ret@orders.example.test/items'"))).toMatchObject({ url: null, path: null, host: null });
  });

  it('is read the same way as the base of a client', () => {
    expect(analyzeClientBase(argument("'http://user:secret@orders.example.test'"))).toMatchObject({ url: 'http://orders.example.test', host: 'orders.example.test' });
    expect(analyzeClientBase(argument("'http://user:sec/ret@orders.example.test'"))).toMatchObject({ url: null, host: null });
    const kept = (address: string) => `class Settings { static readonly base = '${address}'; }`;
    expect(analyzeClientBase(argument('Settings.base', kept('http://user:secret@orders.example.test')))).toMatchObject({ url: 'http://orders.example.test', host: 'orders.example.test' });
    expect(analyzeClientBase(argument('Settings.base', kept('http://user:sec/ret@orders.example.test')))).toMatchObject({ url: null, host: null });
  });

  it('keeps an `@` of its path', () => {
    expect(analyzeApiUrl(argument("'http://orders.example.test/users/a@b.example'"))).toMatchObject({ path: '/users/a@b.example', host: 'orders.example.test' });
  });
});
