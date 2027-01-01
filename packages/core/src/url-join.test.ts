import { describe, expect, it } from 'vitest';
import { normalizePath } from './ids.js';
import { joinedByRule, keptOfBase, pathUnderUnread, withoutDotSegments, type JoinedAddress } from './url-join.js';

const pathOf = (text: string): string => normalizePath(text.split(/[?#]/)[0] ?? '');

/** An address as a reader records it. */
const address = (text: string): JoinedAddress => {
  const setting = /^\$\{([A-Z_]+)\}(.*)$/.exec(text);
  if (setting !== null) return { url: text, path: setting[2] === '' ? '' : pathOf(setting[2] ?? ''), baseUrlEnv: setting[1] ?? '', host: null };
  const absolute = /^[a-z]+:\/\/([^/?#]+)(.*)$/.exec(text);
  if (absolute !== null) return { url: text, path: pathOf(absolute[2] ?? ''), baseUrlEnv: null, host: absolute[1] ?? '' };
  return { url: text, path: pathOf(text), baseUrlEnv: null, host: null };
};

const PATHS = ['/orders', 'orders', '/orders/open', 'orders/open', '../orders', '/a/../orders', './orders', 'orders?page=1', '/orders#top', '?page=1', '..', 'http://catalog/items'];
const VALUES = ['http://orders', 'http://orders/', 'http://orders/api', 'http://orders/api/', 'http://orders/api/v1', 'http://orders/api/v1/'];

describe('a path joined to a base by RFC 3986 (R248)', () => {
  it.each(VALUES.flatMap((base) => PATHS.map((path) => [base, path] as const)))('does as the platform does: %s and %s', (base, path) => {
    const real = new URL(path, base);
    expect(joinedByRule(address(base), address(path))).toMatchObject({ host: real.host, path: pathOf(real.pathname) });
  });

  it.each(VALUES.flatMap((value) => ['', '/', '/v2', '/v2/'].flatMap((behind) => PATHS.map((path) => [value, behind, path] as const))))(
    'says of a setting what the linker needs to do so: %s with %s behind it, and %s',
    (value, behind, path) => {
      const joined = joinedByRule(address(`\${ORDERS_URL}${behind}`), address(path));
      if (joined?.path?.includes('${…}') !== false) return;
      const real = new URL(path, `${value.replace(/\/$/, behind === '' ? '/' : '')}${behind}`);
      if (joined.host !== null) {
        expect(joined.host).toBe(real.host);
        return;
      }
      const set = behind === '' ? value.replace(/\/$/, '/') : value.replace(/\/$/, '');
      const own = new URL(set).pathname;
      const kept = keptOfBase(own === '/' ? undefined : own, joined.basePathDropped) ?? '';
      const expected = behind === '' ? new URL(path, set) : real;
      expect(pathOf(`${kept}/${joined.path}`)).toBe(pathOf(expected.pathname));
    },
  );

  it('does not read what goes above the path of a setting, which only its value would say', () => {
    expect(joinedByRule(address('${ORDERS_URL}'), address('../orders'))?.path).toBe('/${…}');
  });

  it('reads nothing over a part of a host, over a path alone, or for a path nobody read', () => {
    expect(joinedByRule(address('${HOST}:8000'), address('/orders'))).toBeUndefined();
    expect(joinedByRule(address('/api'), address('/orders'))).toBeUndefined();
    expect(joinedByRule(address('http://orders'), { url: null, path: null, baseUrlEnv: null, host: null })).toBeUndefined();
    expect(joinedByRule(address('http://orders'), address(`${'/'.repeat(2)}catalog/items`))).toBeUndefined();
  });

  it('reads nothing where the path begins with what the rule takes for a scheme', () => {
    const said = (path: string): JoinedAddress => ({ url: path, path: `/${path}`, baseUrlEnv: null, host: null });
    expect(new URL('v1:run', 'http://orders/api/').href).toBe('v1:run');
    for (const base of ['http://orders/api/', '${ORDERS_URL}']) {
      for (const path of ['v1:run', 'mailto:shop', 'v${…}:run', 'orders:open?page=1']) expect([base, path, joinedByRule(address(base), said(path))]).toEqual([base, path, undefined]);
      for (const path of ['orders/v1:run', '/v1:run', './v1:run', '1st:run', 'orders?at=10:30']) expect([base, path, joinedByRule(address(base), said(path)) === undefined]).toEqual([base, path, false]);
    }
  });

  it('keeps what is asked of a base nobody read (R245)', () => {
    const unread: JoinedAddress = { url: null, path: null, baseUrlEnv: null, host: null };
    for (const path of ['predict', '/predict']) expect(joinedByRule(unread, address(path))).toMatchObject({ url: '${…}/predict', path: '/${…}/predict', host: null, baseUrlEnv: null });
    expect(joinedByRule(unread, address('?page=1'))).toBeUndefined();
  });
});

it('says the path behind a base nobody read only where all of it is read and says something', () => {
  expect(pathUnderUnread('/${…}/predict/:param')).toBe('/predict/:param');
  for (const path of ['/predict', '/${…}', '/${…}/:param', '/${…}/a/${…}', '/x${…}/a', null]) expect(pathUnderUnread(path)).toBeUndefined();
});

it('takes back a part of a path only where it was read', () => {
  expect(withoutDotSegments('/a/./b/../c', true)).toBe('/a/c');
  expect(withoutDotSegments('/${…}/../c', true)).toBe('/${…}');
  expect(withoutDotSegments('/../c', false)).toBe('/${…}');
});
