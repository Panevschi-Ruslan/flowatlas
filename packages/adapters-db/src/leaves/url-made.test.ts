import { Project, SyntaxKind } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { analyzeUrl } from './url.js';

/** What the one `fetch(...)` of a source is read to ask. */
const read = (argument: string, before = '', inside = '') => {
  const source = new Project({ useInMemoryFileSystem: true }).createSourceFile(
    'a.ts',
    `declare const process: { env: Record<string, string | undefined> };
declare function fetch(input: unknown): Promise<string>;
declare const settings: { models: { url: string }[] };
declare const id: string;
${before}
export class Client {
  private readonly base = process.env.ORDERS_URL;
  go(url: string) { ${inside} return fetch(${argument}); }
}`,
  );
  const call = source.getDescendantsOfKind(SyntaxKind.CallExpression).find((item) => item.getExpression().getText() === 'fetch');
  return analyzeUrl(call!.getArguments()[0]!, { whole: true });
};

describe('an address made by new URL(path, base) (R245, R248)', () => {
  it('joins it by RFC 3986 to a base that is written', () => {
    expect(read("new URL('/items', 'http://orders/api/v1')")).toMatchObject({ host: 'orders', path: '/items' });
    expect(read("new URL('items', 'http://orders/api/v1')")).toMatchObject({ host: 'orders', path: '/api/items', url: 'http://orders/api/items' });
    expect(read("new URL('items', 'http://orders/api/v1/')")).toMatchObject({ host: 'orders', path: '/api/v1/items' });
    expect(read('new URL(`/items/${id}`, BASE)', "const BASE = new URL('http://orders');")).toMatchObject({ host: 'orders', path: '/items/:param' });
    expect(read("new URL('http://orders/items')")).toMatchObject({ host: 'orders', path: '/items' });
  });

  it('says what of the path of a setting is dropped', () => {
    expect(read("new URL('/items', process.env.ORDERS_URL)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items', url: '${ORDERS_URL}/items', basePathDropped: 'all' });
    expect(read("new URL('items', process.env.ORDERS_URL)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items', basePathDropped: 'last' });
    expect(read("new URL('/items', this.base)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items', basePathDropped: 'all' });
    expect(read("new URL('items', `${process.env.ORDERS_URL}/api/v1`)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/api/items' });
    expect(read("new URL('items', `${process.env.ORDERS_URL}/api/v1`)").basePathDropped).toBeUndefined();
    expect(read("new URL('/items', process.env.ORDERS_URL ?? 'http://orders/api')")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', baseUrlDefault: 'http://orders/api', basePathDropped: 'all' });
  });

  it('is the same address written out as text or kept under a name', () => {
    const asked = { baseUrlEnv: 'ORDERS_URL', path: '/items', basePathDropped: 'all' };
    const made = "const to = new URL('/items', process.env.ORDERS_URL);";
    for (const argument of ['to', 'to.href', 'to.toString()', 'String(to)']) expect(read(argument, '', made)).toMatchObject(asked);
    expect(read('to', '', `${made} to.searchParams.set('page', '1'); to.search = 'a=1';`)).toMatchObject(asked);
  });

  it('reads nothing where the address is sent elsewhere later, or the class is the code’s own', () => {
    const nothing = { url: null, path: null, baseUrlEnv: null, host: null };
    expect(read('to', '', "const to = new URL('/items', process.env.ORDERS_URL); to.pathname = '/other';")).toEqual(nothing);
    expect(read("new URL('/items', process.env.ORDERS_URL)", 'class URL { constructor(readonly a: string, readonly b?: string) {} }')).toEqual(nothing);
    expect(read("new URL(url, 'http://orders')")).toEqual(nothing);
  });

  it('keeps the path behind a base nobody read, and what the code calls it', () => {
    const asked = { url: '${…}/predict', path: '/${…}/predict', baseUrlEnv: null, host: null };
    expect(read("new URL('predict', url)")).toEqual({ ...asked, baseUnread: 'url' });
    expect(read("new URL('/predict', model.url)", '', 'const [model] = settings.models;')).toEqual({ ...asked, baseUnread: 'model.url' });
    for (const argument of ['`${url}/predict`', "url + '/predict'"]) expect(read(argument)).toEqual({ ...asked, baseUnread: 'url' });
    expect(read("new URL('predict', settings.models[0]!.url)")).toEqual({ ...asked, baseUnread: '' });
  });
});
