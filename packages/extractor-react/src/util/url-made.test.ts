import { Project, SyntaxKind, type Node } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { analyzeApiUrl, underBase } from './url.js';

/** The argument of the one `load(...)` of a source. */
const argument = (written: string, before = ''): Node => {
  const file = new Project({ useInMemoryFileSystem: true }).createSourceFile('a.ts', `declare const process: { env: Record<string, string> };\ndeclare const id: string;\ndeclare const url: string;\n${before}\nload(${written});`);
  return file.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText() === 'load')!.getArguments()[0]!;
};

const read = (written: string, before = '') => analyzeApiUrl(argument(written, before));

describe('an address a page makes by new URL(path, base) (R245, R248)', () => {
  it('is joined by RFC 3986, and says what of the path of a setting is dropped', () => {
    expect(read("new URL('items', 'http://orders/api/v1')")).toMatchObject({ host: 'orders', path: '/api/items' });
    expect(read("new URL('/items', process.env.ORDERS_URL)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items', basePathDropped: 'all' });
    expect(read("new URL('items', process.env.ORDERS_URL)")).toMatchObject({ baseUrlEnv: 'ORDERS_URL', path: '/items', basePathDropped: 'last' });
  });

  it('is asked of the page where its base is the address of the page', () => {
    for (const base of ['window.location.origin', 'location.href', 'document.baseURI']) expect(read(`new URL('/items', ${base})`)).toMatchObject({ url: '/items', path: '/items', host: null, baseUrlEnv: null });
  });

  it('keeps the path behind a base nobody read, and no client puts its own in front', () => {
    const address = read("new URL('predict', url)");
    expect(address).toMatchObject({ path: '/${…}/predict', host: null, baseUrlEnv: null, baseUnread: 'url' });
    const base = read("'http://orders/api'");
    expect(underBase(base, address)).toEqual(address);
    expect(underBase(base, read('`${url}/predict`'))).toMatchObject({ host: 'orders', path: '/api/${…}/predict' });
  });
});
