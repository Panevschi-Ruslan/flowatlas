import { describe, expect, it } from 'vitest';
import { addressWithoutCredentials, codeWithoutCredentials, cutCredentials, graphWithoutCredentials, quotedCode, rememberServerSchemes, valueWithoutCredentials, withoutCredentials, writtenWithoutCredentials } from './address-credentials.js';
import { literalAddress } from './address-rewrite.js';
import { GraphBuilder } from './builder.js';
import { endsAtHost } from './trace.js';

const FIXED = '2026-01-01T00:00:00.000Z';

describe('an address without its user name and password (R247)', () => {
  it('keeps the scheme, the host, the port, the path and the query as they are written', () => {
    expect(addressWithoutCredentials('http://user:secret@Orders.example.test:3000/v1/items?size=2#top')).toBe('http://Orders.example.test:3000/v1/items?size=2#top');
    expect(addressWithoutCredentials('https://user@orders.example.test/items')).toBe('https://orders.example.test/items');
    expect(addressWithoutCredentials('https://:secret@orders.example.test/items')).toBe('https://orders.example.test/items');
    expect(addressWithoutCredentials('ws://user:secret@orders.example.test/live')).toBe('ws://orders.example.test/live');
    expect(addressWithoutCredentials('//user:secret@orders.example.test/items')).toBe('//orders.example.test/items');
  });

  it.each([
    'http://orders.example.test/users/a@b.example',
    'http://orders.example.test:3000/users/a@b.example?copy=c@d.example',
    'https://registry.example.test/@scope/package',
    'http://localhost:3000/@user',
    'http://[::1]:3000/users/a@b.example',
    'http://${…}:${…}/users/a@b.example',
    'http://orders:${port}/@scope/package',
    '/users/a@b.example',
    '@scope/package',
    'a@b.example',
    '/files//a@b.example',
    'packages/@scope/a.ts:3',
    'http://orders:PORT/items',
    'postgres://db.example.test:5432/shop',
    'ssh://git@code.example.test/shop/orders.git',
    // A name alone is a place for every scheme but the web's.
    'app://@scope/orders',
    'tenant://user@acme/orders',
    's3://bucket@region/key',
    'orders://a:b/c@d',
    // A word in capitals, a hole and a named port are no password.
    'https://HOST:PORT/@scope/pkg',
    'https://{tenant}:{port}/users/a@b.example',
    'https://<host>:<port>/users/a@b.example',
    'https://orders:https/users/a@b.example',
    'https://$HOST:$PORT/users/a@b.example',
    '',
  ])('leaves an address with no user name as it is: %s', (address) => {
    expect(addressWithoutCredentials(address)).toBe(address);
  });

  it('takes out a user name or a password that is a value of the code, and one with encoded characters', () => {
    expect(addressWithoutCredentials('http://user:${…}@orders.example.test/items/${…}')).toBe('http://orders.example.test/items/${…}');
    expect(addressWithoutCredentials('http://${…}:${…}@orders.example.test/items')).toBe('http://orders.example.test/items');
    expect(addressWithoutCredentials('http://user:secret@${…}/items')).toBe('http://${…}/items');
    expect(addressWithoutCredentials("http://user:${process.env.PASSWORD ?? 'a/b@c'}@orders.example.test/items")).toBe('http://orders.example.test/items');
    expect(addressWithoutCredentials('${…}://user:secret@orders.example.test/items')).toBe('${…}://orders.example.test/items');
    expect(addressWithoutCredentials('http://user:secret%40%2F@orders.example.test/items')).toBe('http://orders.example.test/items');
    expect(addressWithoutCredentials('http://user:sec@ret@orders.example.test/items')).toBe('http://orders.example.test/items');
  });

  it('keeps every host of an address with several, and an IPv6 one', () => {
    // A store's and a broker's own addresses are in the tests of the packages that read them.
    expect(addressWithoutCredentials('store://user:secret@one.example.test:7001,two.example.test:7002/shop?set=main')).toBe('store://one.example.test:7001,two.example.test:7002/shop?set=main');
    expect(addressWithoutCredentials('ws://user:secret@one.example.test,ws://user:secret@two.example.test')).toBe('ws://one.example.test,ws://two.example.test');
    expect(addressWithoutCredentials('http://user:secret@[2001:db8::1]:3000/items')).toBe('http://[2001:db8::1]:3000/items');
  });

  it.each([
    ['a slash in the password', 'http://user:sec/ret@orders.example.test/items'],
    ['a question mark in it', 'http://user:sec?ret@orders.example.test/items'],
    ['a hash in it', 'http://user:sec#ret@orders.example.test/items'],
    ['a slash opening it', 'http://user:/secret@orders.example.test/items'],
    ['digits longer than a port, then a slash', 'http://user:123456/secret@orders.example.test/items'],
    ['digits past the last port, then a slash', 'http://user:99999/secret@orders.example.test/items'],
    ['a slash in it, for a store', 'postgres://user:sec/ret@db.example.test:5432/shop'],
    ['a space in the user name', 'http://some user:secret@orders.example.test/items'],
    ['an `@` on both sides of a slash, for a store', 'postgres://user:se@c/ret@db.example.test:5432/shop'],
    ['a space in it', 'http://user:sec ret@orders.example.test/items'],
  ])('writes no address where it cannot be told where the password ends: %s', (_why, address) => {
    expect(addressWithoutCredentials(address)).toBeUndefined();
    expect(withoutCredentials(address)).toBe('…');
  });
});

describe('a text without the user name and password of the addresses in it (R247)', () => {
  it('leaves out a password with a slash before a bare host for a scheme said to name a server, and for no other', () => {
    const texts = ['ledger://user:sec/ret@books', 'ledger+tls://user:sec/ret@books', "open('LEDGER://user:sec/ret@books', 1)"];
    for (const text of texts) expect(withoutCredentials(text)).toBe(text);
    rememberServerSchemes(['ledger']);
    expect(texts.map(withoutCredentials)).toEqual(['…', '…', "open('…', 1)"]);
    expect(withoutCredentials('ledger://user:se@c/ret@books')).toBe('…');
    expect(withoutCredentials('ledger://user:secret@books/a')).toBe('ledger://books/a');
    for (const text of ['orders://a:b/c@d', 'app://@scope/orders', 's3://bucket@region/key', 'ledger://books:7001/a@b', 'ledger://books/a@b', 'ledger://user@books/a']) expect(withoutCredentials(text)).toBe(text);
  });

  it('takes them out of code and of a sentence, and keeps the rest', () => {
    expect(withoutCredentials("fetch('http://user:secret@orders.example.test/items', { method: 'PUT' })")).toBe("fetch('http://orders.example.test/items', { method: 'PUT' })");
    expect(withoutCredentials('ORDERS is http://user:secret@orders.example.test in a.ts, ask a@b.example')).toBe('ORDERS is http://orders.example.test in a.ts, ask a@b.example');
    expect(withoutCredentials("one('http://user:secret@a.example.test'), two('redis://user:secret@b.example.test')")).toBe("one('http://a.example.test'), two('redis://b.example.test')");
    expect(withoutCredentials('https://a.example.test/?next=http://user:secret@b.example.test/')).toBe('https://a.example.test/?next=http://b.example.test/');
  });

  it('keeps nothing of an address in code cut to a length before its host is whole', () => {
    expect(withoutCredentials("fetch('http://user:secr")).toBe("fetch('…");
    // A token stands alone before its `@`; no host is written like one.
    expect(withoutCredentials("fetch('https://aB3dE6gH9jK2mN5")).toBe("fetch('…");
    // The opening of a host, or of a port.
    for (const code of ["fetch('http://ord", "fetch('http://orders:30", "fetch('http://orders:"]) expect(withoutCredentials(code)).toBe(code);
    expect(withoutCredentials("fetch('http://user:sec/re")).toBe("fetch('…");
    expect(withoutCredentials("it is handed fetch('http://user:secr, read off what load returned")).toBe("it is handed fetch('… read off what load returned");
    // Cut after the host is whole, what is there is the address.
    expect(withoutCredentials("fetch('http://orders.example.test/ite")).toBe("fetch('http://orders.example.test/ite");
  });

  it('keeps nothing of an address code puts together with a password', () => {
    // What is not of the address stays: the closing quote, and the code after it.
    expect(withoutCredentials("fetch('http://user:' + password + '@orders.example.test', { method: 'PUT' })")).toBe("fetch('…', { method: 'PUT' })");
    expect(withoutCredentials("fetch('http://user:' + 'secret' + host)")).toBe("fetch('…')");
    expect(withoutCredentials("fetch('http://' + 'user:secret@orders.example.test')")).toBe("fetch('…')");
    expect(withoutCredentials("fetch('http://user:sec/' + 'ret@orders.example.test')")).toBe("fetch('…')");
    expect(withoutCredentials("open('store://user:' + 'secret@orders.example.test')")).toBe("open('…')");
    expect(withoutCredentials("fetch('http://user:' + (await read('a)b')).password + '@orders.example.test')")).toBe("fetch('…')");
  });

  it.each([
    "fetch('https://api.example.test' + '/items', { method: 'PUT' })",
    "fetch('https://' + host + '/@scope/pkg')",
    "fetch('http://localhost:' + port + '/users/a@b.example')",
    "fetch('http://' + user + ':' + password + '@orders.example.test')",
    "fetch('https://' + 'api.example.test' + '/users/' + 'a@b.example')",
    "publish('tenant://user' + '@acme/orders')",
    "fetch(`https://${host}/items`, { mail: 'a:b@c.example' })",
    "const a = 'https://a.example.test:'; send('a@b.example')",
    "write('A=http://orders:3000\\nB=https://b.example.test\\nC=a@b.example')",
  ])('leaves code that puts an address together with no user name and password in it as it is: %s', (code) => {
    expect(withoutCredentials(code)).toBe(code);
  });

  it('reads the addresses a `${…}` holds, in a host and in a path', () => {
    expect(withoutCredentials("fetch(`${base ?? 'http://user:secret@a.example.test'}/items`)")).toBe("fetch(`${base ?? 'http://a.example.test'}/items`)");
    expect(withoutCredentials("fetch(`https://${host ?? 'http://user:secret@a.example.test'}/x?u=${'ws://user:secret@b.example.test'}`)")).toBe("fetch(`https://${host ?? 'http://a.example.test'}/x?u=${'ws://b.example.test'}`)");
    expect(withoutCredentials("say('https://a.example.test/${');\nfetch('http://user:secret@b.example.test')")).toBe("say('https://a.example.test/${');\nfetch('http://b.example.test')");
  });

  it('reads past a quote written inside the quoted text, and past what a `${…}` quotes (R249)', () => {
    expect(withoutCredentials("fetch('http://user:sec\\'ret@orders.example.test/items', 1)")).toBe("fetch('http://orders.example.test/items', 1)");
    expect(withoutCredentials('fetch("http://user:sec\\"r/et@orders.example.test/items", 1)')).toBe('fetch("…", 1)');
    // A quoted text in a quoted text ends at its own quote.
    expect(withoutCredentials('send("{\\"url\\":\\"http://user:sec/ret@orders.example.test\\",\\"mail\\":\\"a:b@c\\"}")')).toBe('send("{\\"url\\":\\"…\\",\\"mail\\":\\"a:b@c\\"}")');
    expect(withoutCredentials('fetch(`http://user:${pass ?? "se}cret"}@orders.example.test/items`)')).toBe('fetch(`http://orders.example.test/items`)');
    expect(withoutCredentials('send(`{"url":"http://user:${pass ?? "se}cret"}@orders.example.test"}`)')).toBe('send(`{"url":"http://orders.example.test"}`)');
    expect(withoutCredentials('fetch(`${is ? `http://user:secret@a.example.test/${id}` : "http://user:secret@b.example.test"}/items`)')).toBe('fetch(`${is ? `http://a.example.test/${id}` : "http://b.example.test"}/items`)');
    expect(withoutCredentials("say(`it's ${name}, don't ${more} 'http://user:secret@a.example.test'`)")).toBe("say(`it's ${name}, don't ${more} 'http://a.example.test'`)");
  });

  it.each(['http://%s:%s/a@b', 'http://{{host}}:{{port}}/a@b', 'https://a.test,b:c@d', 'oci://img:1.2@sha256:abc', 'bus://eu:orders@v2'])('leaves a place for a host, a list and a version as they are: %s (R249)', (text) => {
    expect(withoutCredentials(text)).toBe(text);
    expect(withoutCredentials(`open('${text}')`)).toBe(`open('${text}')`);
  });

  it('takes a password for one where only a host may follow it (R249)', () => {
    expect(withoutCredentials('own://user:secret@host')).toBe('own://host');
    expect(withoutCredentials('own://user:secret@10.0.0.1')).toBe('own://10.0.0.1');
    expect(withoutCredentials('https://a.test,user:secret@b.test/x')).not.toContain('secret');
    expect(withoutCredentials('https://a.test,user:secret@localhost')).not.toContain('secret');
  });

  it('leaves out a user name and a password an earlier version named as a host, and no other text with an `@` (R249)', () => {
    const said = 'The path after shop:hush@ is a value nothing here reads.';
    expect(withoutCredentials(said)).toBe('The path after … is a value nothing here reads.');
    expect(valueWithoutCredentials({ message: said })).toEqual({ message: 'The path after … is a value nothing here reads.' });
    for (const text of ['user:name @ orders', 'mail a@b.example now', 'image:1.2@sha256:9f now', 'see a:b, @ and c', '`${user}:${pass}@ `']) expect(withoutCredentials(text)).toBe(text);
  });

  it('does not take a comment, a decorator or a regular expression for an address', () => {
    for (const text of ['//@Inject() orders', 'next(); // ask a@b.example', '// see: ask a@b.example', "//orders: load('a@b.example')", '/^https?:\\/\\//.test(url) || mail(a@b)']) {
      expect(withoutCredentials(text)).toBe(text);
    }
  });

  it('ends an address at its line, so one left out takes no other line with it', () => {
    expect(codeWithoutCredentials("const a = `http://user:sec\nconst b = 'http://user:secret@orders.example.test';\n}")).toBe("const a = `…\nconst b = 'http://orders.example.test';\n}");
  });

  it('reads an address put together over two lines as one, and keeps the number of lines', () => {
    expect(codeWithoutCredentials("fetch(\n  'http://user:' +\n    'secret@orders.example.test/items',\n  options,\n);")).toBe("fetch(\n  '…'\n,\n  options,\n);");
  });

  it('cleans the code a row quotes before it is cut to a length', () => {
    expect(quotedCode("fetch('http://some-long-user-name:secret@orders.example.test/items')", 40)).toBe("fetch('http://orders.example.test/items'");
  });
});

describe('the reading of a long text (R247)', () => {
  /** Characters looked at, for each character there is. */
  const perCharacter = (text: string): number => {
    const steps = { taken: 0 };
    cutCredentials(text, steps);
    return steps.taken / text.length;
  };

  it.each<[string, (count: number) => string]>([
    ['nothing but openings', (count) => 'http://'.repeat(count)],
    ['openings joined with `+`', (count) => "'http://a:' + ".repeat(count)],
    ['openings in one quote', (count) => `'${'http://a:b '.repeat(count)}`],
    ['addresses in the query of the last', (count) => 'https://a.test/r?u='.repeat(count)],
    ['the same with a password opened in each', (count) => 'https://a:b/r?u='.repeat(count)],
    ['a list of them', (count) => 'https://a:b/r,'.repeat(count)],
    ['a style sheet', (count) => '.a{background:url(https://a.example.test/i.png)}'.repeat(count)],
    ['a long run of letters before one', (count) => `${'a'.repeat(count * 10)}://user:secret@a.test`],
    ['a long run of letters before each', (count) => `${'a'.repeat(200)}/`.repeat(count).replaceAll('/', '//')],
    ['one long address', (count) => `http://user:secret@a.test/${'items/'.repeat(count)}`],
    ['one long host', (count) => `http://${'a '.repeat(count)}:b@c`],
    ['values never closed', (count) => 'http://${'.repeat(count)],
    ['values in values', (count) => `${'`http://a:${'.repeat(count)}${'}`'.repeat(count)}`],
    ['quotes never closed in a value', (count) => `\${${"'".repeat(1)}${'"a'.repeat(count)}${"b'".repeat(count)}`],
    ['quotes with a value in each', (count) => `\${${"'${".repeat(count)}`],
    ['nothing but slashes', (count) => '/'.repeat(count * 10)],
    ['nothing but `@`', (count) => `http://${'a:@'.repeat(count)}/`],
  ])('looks at each character a bounded number of times: %s', (_what, textOf) => {
    const small = perCharacter(textOf(500));
    const large = perCharacter(textOf(4000));
    expect(large).toBeLessThan(small * 1.5 + 1);
    expect(large).toBeLessThan(150);
  });
});

describe('the readers of an address in the core (R247)', () => {
  it('cut a base into its host and its path after the user name and password are out', () => {
    expect(literalAddress('http://user:secret@orders.example.test/api')).toMatchObject({ url: 'http://orders.example.test/api', host: 'orders.example.test', path: '/api' });
    expect(literalAddress('http://user:sec/ret@orders.example.test/api')).toMatchObject({ url: null, host: null, path: null });
  });

  it('do not take the `@` of a user name for the end of the host', () => {
    expect(endsAtHost('http://user:secret@')).toBe(false);
    expect(endsAtHost('http://user:secret@orders.example.test')).toBe(true);
  });
});

describe('a graph without the user name and password of any address (R247)', () => {
  const HOST = 'user:secret@orders.example.test';
  const address = `http://${HOST}/items`;
  const request = (id: string, meta: Record<string, unknown>, label = 'GET /items') => ({ id, type: 'http_out' as const, label, repo: 'shop', file: 'src/a.ts', line: 1, meta });
  const builder = (): GraphBuilder => new GraphBuilder({ repo: 'shop', generatedAt: FIXED });

  /** What a reader that takes nothing out of what it reads would hand the builder. */
  const forgetful = (): GraphBuilder => {
    const b = builder();
    b.addNode(request('http_out:shop#src/a.ts:1:1', { url: address, path: '/items', host: HOST, baseUrlDefault: `http://${HOST}`, [address]: [{ deep: address }] }));
    b.addNode({ id: `external_api:${HOST}`, type: 'external_api', label: HOST, repo: 'shop', meta: { host: HOST } });
    b.addNode({ id: 'external_api:orders.example.test', type: 'external_api', label: 'orders.example.test', repo: 'shop', meta: { host: 'orders.example.test', seen: true } });
    b.addNode({ id: `channel:redis://${HOST}/orders`, type: 'channel', label: `redis://${HOST}/orders`, repo: 'shop' });
    b.addEdge({ from: 'http_out:shop#src/a.ts:1:1', to: `external_api:${HOST}`, type: 'calls', confidence: 'static' });
    b.addEdge({ from: 'http_out:shop#src/a.ts:1:1', to: `channel:redis://${HOST}/orders`, type: 'emits', confidence: 'static', meta: { baseUrl: address } });
    b.addType('type:shop#Target', { name: 'Target', kind: 'object', declaredIn: 'shop#src/a.ts', structuralHash: 'h', fields: [{ name: 'base', type: `'${address}'`, optional: false }] } as never);
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'dynamic-http-url', symbol: `fetch('${address}')`, message: `BASE is ${address} in a.ts`, hint: `set ${address}`, meta: { value: address } });
    return b;
  };

  it('is what the builder hands on, whatever a reader wrote: ids, labels, meta, types and rows', () => {
    const graph = forgetful().build();
    expect(JSON.stringify(graph)).not.toMatch(/user|secret/);
    expect(graph.nodes.find((node) => node.type === 'http_out')?.meta).toEqual({
      url: 'http://orders.example.test/items',
      path: '/items',
      host: 'orders.example.test',
      baseUrlDefault: 'http://orders.example.test',
      'http://orders.example.test/items': [{ deep: 'http://orders.example.test/items' }],
    });
    expect(graph.unresolved[0]).toMatchObject({ symbol: "fetch('http://orders.example.test/items')", message: 'BASE is http://orders.example.test/items in a.ts' });
  });

  it('draws one third party for a host asked with a password and without, and every edge ends at a node', () => {
    const graph = forgetful().build();
    expect(graph.nodes.filter((node) => node.type === 'external_api')).toEqual([
      { id: 'external_api:orders.example.test', type: 'external_api', label: 'orders.example.test', repo: 'shop', meta: { host: 'orders.example.test', seen: true } },
    ]);
    const ids = new Set(graph.nodes.map((node) => node.id));
    expect(graph.edges.map((edge) => edge.to)).toEqual(['channel:redis://orders.example.test/orders', 'external_api:orders.example.test']);
    for (const edge of graph.edges) expect(ids.has(edge.from) && ids.has(edge.to)).toBe(true);
  });

  it('keeps neither half of a password a reader cut in two', () => {
    const b = builder();
    b.addNode(request('http_out:shop#src/a.ts:1:1', { url: 'http://user:sec/ret@orders.example.test/items', path: '/ret@orders.example.test/items', host: 'user:sec' }, 'GET /ret@orders.example.test/items'));
    b.addNode({ id: 'external_api:user:sec', type: 'external_api', label: 'user:sec', repo: 'shop', meta: { host: 'user:sec' } });
    b.addNode(request('http_out:shop#src/a.ts:2:1', { url: '//user:secret@orders.example.test/items', path: '/user:secret@orders.example.test/items' }, 'GET /user:secret@orders.example.test/items'));
    const graph = b.build();
    expect(JSON.stringify(graph)).not.toMatch(/user|sec|ret@/);
    expect(graph.nodes.find((node) => node.id === 'http_out:shop#src/a.ts:1:1')).toMatchObject({ label: 'GET ?', meta: { url: null, path: null, host: null } });
    expect(graph.nodes.find((node) => node.id === 'http_out:shop#src/a.ts:2:1')).toMatchObject({ label: 'GET /items', meta: { url: '//orders.example.test/items', path: '/items' } });
  });

  it('keeps two channels apart whose addresses are left out whole', () => {
    const b = builder();
    b.addNode(request('http_out:shop#src/a.ts:1:1', {}));
    b.addNode(request('http_out:shop#src/a.ts:2:1', {}));
    for (const [line, password] of [[1, 'sec/ret'], [2, 'pass/word'], [2, 'other/word']] as const) {
      const id = `channel:http://user:${password}@orders.example.test/orders`;
      b.addNode({ id, type: 'channel', label: id.slice('channel:'.length), repo: 'shop' });
      b.addEdge({ from: `http_out:shop#src/a.ts:${line}:1`, to: id, type: 'emits', confidence: 'static' });
    }
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'dynamic-http-url', symbol: 'channel:http://user:sec/ret@orders.example.test/orders' });
    const graph = b.build();
    const ids = ['channel:… of http_out:shop#src/a.ts:1:1', 'channel:… of http_out:shop#src/a.ts:2:1', 'channel:… of http_out:shop#src/a.ts:2:1 (2)'];
    expect(graph.nodes.filter((node) => node.type === 'channel').map((node) => [node.id, node.label])).toEqual(ids.map((id) => [id, '…']));
    expect(graph.edges.map((edge) => [edge.from, edge.to])).toEqual([
      ['http_out:shop#src/a.ts:1:1', ids[0]],
      ['http_out:shop#src/a.ts:2:1', ids[1]],
      ['http_out:shop#src/a.ts:2:1', ids[2]],
    ]);
    expect(graph.unresolved[0]?.symbol).toBe(ids[0]);
    // Cleaned again, by the linker and where it is written, it is the same.
    expect(graphWithoutCredentials(graph)).toBe(graph);
  });

  it('says that a setting named as a secret has a default, and not what it is, in a stored graph too', () => {
    const setting = (key: string, meta: Record<string, unknown>) => ({ id: `config:shop:${key}`, type: 'config_key' as const, label: key, repo: 'shop', meta: { key, source: 'config.get', ...meta } });
    const stored = { ...builder().build(), nodes: [setting('DB_PASS', { defaultValue: 'letmein' }), setting('PASS_THROUGH', { defaultValue: 'open' }), setting('API_TOKEN', {}), setting('TOKEN_FILE', { defaultValue: 'a1b2c3d4e5f6' }), setting('TOKEN_NAME', { defaultValue: 'orders' })] };
    expect(writtenWithoutCredentials(stored).nodes.map((node) => node.meta)).toEqual([
      { key: 'API_TOKEN', source: 'config.get' },
      { key: 'DB_PASS', source: 'config.get', fallback: true },
      { key: 'PASS_THROUGH', source: 'config.get', defaultValue: 'open' },
      { key: 'TOKEN_FILE', source: 'config.get', fallback: true },
      { key: 'TOKEN_NAME', source: 'config.get', defaultValue: 'orders' },
    ]);
  });

  it('is what is written for a graph no builder made, with the fields beside it, and for any other value', () => {
    const graph = { ...builder().build(), nodes: [{ id: `channel:redis://${HOST}/a`, type: 'channel' as const, label: 'a', repo: 'shop' }], origin: address };
    expect(writtenWithoutCredentials(graph)).toMatchObject({ nodes: [{ id: 'channel:redis://orders.example.test/a' }], origin: 'http://orders.example.test/items' });
    expect(writtenWithoutCredentials({ manifest: { repository: `git+https://${HOST}/shop.git`, token: 'git+https://aB3dE6@orders.example.test/shop.git' } })).toEqual({
      manifest: { repository: 'git+https://orders.example.test/shop.git', token: 'git+https://orders.example.test/shop.git' },
    });
    const clean = { a: ['http://orders.example.test/@scope/a'] };
    expect(writtenWithoutCredentials(clean)).toBe(clean);
  });

  it('is the same graph where there is nothing to take out', () => {
    const b = builder();
    // A whole host nobody read, as the readers write it.
    b.addNode({ id: 'external_api::param', type: 'external_api', label: ':param', repo: 'shop', meta: { host: ':param' } });
    b.addNode(request('http_out:shop#src/a.ts:1:1', { url: 'http://orders.example.test/users/a@b.example', path: '/users/a@b.example', host: 'orders.example.test' }));
    const graph = b.build();
    expect(graphWithoutCredentials(graph)).toBe(graph);
    expect(graph.nodes[0]).toMatchObject({ id: 'external_api::param', label: ':param', meta: { host: ':param' } });
    expect(graph.nodes[1]?.meta).toEqual({ url: 'http://orders.example.test/users/a@b.example', path: '/users/a@b.example', host: 'orders.example.test' });
  });
});
