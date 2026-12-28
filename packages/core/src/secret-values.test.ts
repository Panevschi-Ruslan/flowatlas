import { describe, expect, it } from 'vitest';
import { addressWithoutCredentials, codeWithoutCredentials, quotedCode, withoutCredentials, writtenWithoutCredentials } from './address-credentials.js';
import { GraphBuilder } from './builder.js';
import { withoutSecretValues } from './secret-values.js';

/** Every shape is written with this, and none of it may be left. */
const SECRET = 'hush';

describe('an address without the secrets of its query (R249)', () => {
  it.each([
    ['http://orders.example.test/items?token=hush', 'http://orders.example.test/items?token=…'],
    ['http://orders.example.test/items?page=1&token=hush&sort=price#top', 'http://orders.example.test/items?page=1&token=…&sort=price#top'],
    ['/items?api_key=hush', '/items?api_key=…'],
    ['/items?key=hush&size=2', '/items?key=…&size=2'],
    ['https://a.example.test/f?sv=2024&sig=hush%2B%2F%3D', 'https://a.example.test/f?sv=2024&sig=…'],
    ['https://a.example.test/f?X-Amz-Signature=hush&X-Amz-Expires=60', 'https://a.example.test/f?X-Amz-Signature=…&X-Amz-Expires=60'],
    ['/items?filter[token]=hush&filter%5Bpassword%5D=hush', '/items?filter[token]=…&filter%5Bpassword%5D=…'],
    ['/back#access_token=hush&state=a', '/back#access_token=…&state=a'],
    ['/go?next=https%3A%2F%2Fa.example.test%2F%3Ftoken%3Dhush%26page%3D2&page=1', '/go?next=https%3A%2F%2Fa.example.test%2F%3Ftoken%3D…%26page%3D2&page=1'],
    ['http://user:hush@orders.example.test/items?token=hush', 'http://orders.example.test/items?token=…'],
    ["/items?token=${process.env.TOKEN ?? 'hush'}&a=1", '/items?token=…&a=1'],
    ['/items?token=${id}hush', '/items?token=…'],
  ])('leaves out the value and keeps the name: %s', (address, kept) => {
    expect(addressWithoutCredentials(address)).toBe(kept);
    expect(withoutCredentials(kept)).toBe(kept);
  });

  it.each([
    '/items?page=1&sort=price',
    '/items?token=${…}&page=1',
    '/items?token=${token}',
    '/items?token=:param&key={key}',
    '/items?api_key=%s',
    '/items?token=',
    '/items?token&page=1',
    '/items?keyword=chair&monkey=1&design=2',
    'a&&key===b',
    'open?key==1:2',
  ])('leaves one with none as it is: %s', (address) => {
    expect(addressWithoutCredentials(address)).toBe(address);
    expect(withoutCredentials(address)).toBe(address);
  });
});

describe('code and sentences without the values named as a secret (R249)', () => {
  it.each([
    ["fetch('/items?token=hush', { method: 'PUT' })", "fetch('/items?token=…', { method: 'PUT' })"],
    ["fetch('/items?token=hu\\'sh hush&page=1')", "fetch('/items?token=…&page=1')"],
    ["fetch('/items?token=' + 'hush' + '&page=1')", "fetch('/items?token=' + '…' + '&page=1')"],
    ["fetch('/items?token=' + (token ?? 'hush') + '&page=1')", "fetch('/items?token=' + (token ?? '…') + '&page=1')"],
    ['fetch(`/items?token=${load(\'hush\')}&page=${page}`)', 'fetch(`/items?token=…&page=${page}`)'],
    ['send("{\\"url\\":\\"/items?token=hush\\",\\"page\\":1}")', 'send("{\\"url\\":\\"/items?token=…\\",\\"page\\":1}")'],
    ['ORDERS is http://a.example.test/?key=hush, ask (http://b.example.test/?token=hush).', 'ORDERS is http://a.example.test/?key=…, ask (http://b.example.test/?token=…).'],
    ["{ headers: { 'x-api-key': 'hush', accept: 'text/csv' } }", "{ headers: { 'x-api-key': '…', accept: 'text/csv' } }"],
    ['{ headers: { Authorization: "Bearer hush" } }', '{ headers: { Authorization: "Bearer …" } }'],
    ["{ Authorization: 'Bearer ' + 'hush' }", "{ Authorization: 'Bearer ' + '…' }"],
    ["{ Authorization: 'Basic ' + btoa('hush') }", "{ Authorization: 'Basic ' + btoa('…') }"],
    ["{ Authorization: `Basic ${btoa('user:hush')}` }", '{ Authorization: `Basic …` }'],
    ["{ Authorization: 'hush' }", "{ Authorization: '…' }"],
    ["{ 'x-api-key': key ?? 'hush' }", "{ 'x-api-key': key ?? '…' }"],
    ["{ 'x-api-key':\n  key ??\n  'hush' }", "{ 'x-api-key':\n  key ??\n  '…' }"],
    ["{ 'x-pin-token': 1234 }", "{ 'x-pin-token': … }"],
    ["{ headers: { token: 'hush', kind: 'a' } }", "{ headers: { token: '…', kind: 'a' } }"],
    ["{ params: { api_key: 'hush', page: '1' } }", "{ params: { api_key: '…', page: '1' } }"],
    ["new URLSearchParams({ token: 'hush' })", "new URLSearchParams({ token: '…' })"],
    ["params.set('token', 'hush')", "params.set('token', '…')"],
    ["request.setHeader('X-Api-Key', 'hush')", "request.setHeader('X-Api-Key', '…')"],
    ["headers['x-api-key'] = 'hush';", "headers['x-api-key'] = '…';"],
    ["config.headers.Authorization = 'Bearer hush'", "config.headers.Authorization = 'Bearer …'"],
    ["config.get('DB_PASS', 'hush')", "config.get('DB_PASS', '…')"],
    ["config.get<string>('jwt.secret', 'hush')", "config.get<string>('jwt.secret', '…')"],
    ["config.get('DB_PASS') ?? 'hush'", "config.get('DB_PASS') ?? '…'"],
    ["process.env.DB_PASS || 'hush'", "process.env.DB_PASS || '…'"],
    ["process.env['DB_PASS'] ?? 'hush'", "process.env['DB_PASS'] ?? '…'"],
    ["curl -H 'x-api-key: hush' http://a.example.test", "curl -H 'x-api-key: …' http://a.example.test"],
    ['curl -H "Authorization: Bearer hush"', 'curl -H "Authorization: Bearer …"'],
    ['send Authorization: Bearer hush, then ask', 'send Authorization: Bearer …, then ask'],
    ['Authorization: Digest username="hush"', 'Authorization: Digest …"hush"'],
    ['Cookie: session=hush; other=hush', 'Cookie: …'],
    ['send x-api-key: hush with it', 'send x-api-key: … with it'],
    ['it was "Bearer hush1234567890" before', 'it was "Bearer …" before'],
  ])('leaves out the value and keeps the rest: %s', (code, kept) => {
    expect(withoutCredentials(code)).toBe(kept);
    expect(withoutCredentials(kept)).toBe(kept);
  });

  it.each([
    "{ headers: { 'x-api-key': apiKey, Authorization: `Bearer ${token}` } }",
    "{ Authorization: 'Bearer ' + token }",
    "allowedHeaders: ['Authorization', 'Content-Type', 'x-api-key', 'x-tenant']",
    "@Inject('ORDERS_TOKEN') orders",
    "{ provide: 'token', key: 'orders', token: 'ORDER_REPOSITORY' }",
    "load(['API_KEY', 'DB_HOST'])",
    "cache.key('orders')",
    "'x-api-key': 'a' | 'b'",
    '{ authorization: string; cookie?: string }',
    'authorization: string',
    "config.get('PASS_THROUGH', 'open')",
    'Authorization: Bearer <token>',
    'the Bearer authentication of the orders',
    'x-api-key: ${KEY}',
    "translate('errors.token', 'orders')",
    'entry:issued-tokens:http:POST:/orders/:param',
    'x-key-store#src/a.ts:Orders.send',
    'issued-tokens: 3 rows, in issued-tokens:src/a.ts',
  ])('leaves what is no value as it is: %s', (code) => {
    expect(withoutCredentials(code)).toBe(code);
  });

  /** Each rule by itself: what it leaves out, as it is written and as it is kept, beside what looks like it and stays. */
  const RULES: ReadonlyArray<{ readonly rule: string; readonly left: ReadonlyArray<readonly [string, string]>; readonly kept: readonly string[] }> = [
    {
      rule: 'what stands in for the answer of a call asked with more than the name',
      left: [
        ["config.get('DB_PASSWORD', { infer: true }) ?? 'hush'", "config.get('DB_PASSWORD', { infer: true }) ?? '…'"],
        ["(config.get('DB_PASSWORD', { infer: true }) as string) || 'hush'", "(config.get('DB_PASSWORD', { infer: true }) as string) || '…'"],
      ],
      kept: ["config.get('DB_HOST', { infer: true }) ?? 'orders'", "config.get('DB_PASSWORD', { infer: true }) ?? fallback", "[config.get('DB_PASSWORD', { infer: true }), 'orders']"],
    },
    {
      rule: 'what stands in for a setting whose type is said',
      left: [
        ["(process.env.API_KEY as string) || 'hush'", "(process.env.API_KEY as string) || '…'"],
        ["process.env.API_KEY! || 'hush'", "process.env.API_KEY! || '…'"],
        ["process.env['API_KEY']! ?? 'hush'", "process.env['API_KEY']! ?? '…'"],
        ["(process.env.API_KEY) ?? 'hush'", "(process.env.API_KEY) ?? '…'"],
      ],
      kept: ["(process.env.API_HOST as string) || 'orders'", "token != 'none'", "process.env.API_KEY !== 'none'", "class Orders { token!: 'a' }"],
    },
    {
      rule: 'what stands in for a setting that is asked for twice',
      left: [
        ["process.env.API_KEY ? process.env.API_KEY : 'hush'", "process.env.API_KEY ? process.env.API_KEY : '…'"],
        ["process.env.API_KEY\n  ? process.env.API_KEY\n  : 'hush'", "process.env.API_KEY\n  ? process.env.API_KEY\n  : '…'"],
        ["config.get('API_KEY') ? config.get('API_KEY') : 'hush'", "config.get('API_KEY') ? config.get('API_KEY') : '…'"],
        ["!process.env.API_KEY ? 'hush' : process.env.API_KEY", "!process.env.API_KEY ? '…' : process.env.API_KEY"],
      ],
      kept: ["process.env.API_KEY ? 'signed' : 'open'", "process.env.API_KEY ? sign(url) : 'open'", "process.env.API_HOST ? process.env.API_HOST : 'orders'", '{ token?: string }'],
    },
    {
      rule: 'what stands in for a setting taken out of the environment',
      left: [
        ["const { API_KEY = 'hush' } = process.env;", "const { API_KEY = '…' } = process.env;"],
        ["const { DB_HOST = 'orders', DB_PASS = 'hush', PORT } = process.env;", "const { DB_HOST = 'orders', DB_PASS = '…', PORT } = process.env;"],
        ["const { API_KEY: value = 'hush' } = process.env;", "const { API_KEY: value = '…' } = process.env;"],
        ["const { env: { API_KEY = 'hush' } } = process;", "const { env: { API_KEY = '…' } } = process;"],
      ],
      kept: ["const { API_HOST = 'orders' } = process.env;", "const ORDERS_TOKEN = 'orders';", "const { key = 'id' } = options;"],
    },
    {
      rule: 'the default of the schema a setting is held to',
      left: [
        ["z.object({ API_KEY: z.string().default('hush') })", "z.object({ API_KEY: z.string().default('…') })"],
        ["{ DB_HOST: Joi.string().default('orders'), dbPassword: Joi.string().min(4).default('hush') }", "{ DB_HOST: Joi.string().default('orders'), dbPassword: Joi.string().min(4).default('…') }"],
        ["API_KEY: z.string().default('hush')", "API_KEY: z.string().default('…')"],
      ],
      kept: ["{ API_HOST: z.string().default('orders') }", "{ API_KEY: z.string().describe('the key of the orders') }", "{ API_KEY: z.string(), KIND: z.string().default('a') }"],
    },
    {
      rule: 'the default of a setting that is asked for by a call',
      left: [
        ["env.get('API_KEY').default('hush').asString()", "env.get('API_KEY').default('…').asString()"],
        ["env.get('API_KEY').required().default('hush')", "env.get('API_KEY').required().default('…')"],
      ],
      kept: ["env.get('API_HOST').default('orders')", "env.get('API_KEY').required().asString('utf8')"],
    },
    {
      rule: 'the default in an object a setting is described with',
      left: [
        ["cleanEnv(process.env, { API_KEY: str({ default: 'hush' }), PORT: port() })", "cleanEnv(process.env, { API_KEY: str({ default: '…' }), PORT: port() })"],
        ["{ API_KEY: { type: 'string', default: 'hush' } }", "{ API_KEY: { type: 'string', default: '…' } }"],
        ["{\n  API_KEY: {\n    type: 'string',\n    \"default\": 'hush',\n  },\n}", "{\n  API_KEY: {\n    type: 'string',\n    \"default\": '…',\n  },\n}"],
      ],
      kept: ["{ API_HOST: str({ default: 'orders' }) }", "{ API_KEY: { type: 'string' }, KIND: { default: 'a' } }", "{ rowKey: { type: String, default: 'id' } }"],
    },
    {
      rule: 'a secret under a name that says something of one',
      left: [
        ["process.env.TOKEN_PATH ?? 'a1b2c3d4e5f6a7'", "process.env.TOKEN_PATH ?? '…'"],
        ["process.env.SECRET_KEY_PREFIX || 'sk_live_4eC39HqLyjWDarjt'", "process.env.SECRET_KEY_PREFIX || '…'"],
        ["process.env.SLACK_WEBHOOK_PATH ?? '/services/hush'", "process.env.SLACK_WEBHOOK_PATH ?? '…'"],
      ],
      kept: ["process.env.TOKEN_SERVICE_HOST ?? 'tokenservice01'", "process.env.COOKIE_NAME ?? 'shopsession2024'", "process.env.KEY_PREFIX ?? 'production2024'", "process.env.TOKEN_FILE ?? '/run/secrets/token1'", "process.env.API_KEY_NAME ?? 'x-api-key'", "process.env.SECRET_KEY_PREFIX ?? 'sk_live_'", "open(key, process.env.LOG_NAME ?? 'a1b2c3d4e5f6a7')",'process.env.ACCESS_TOKEN_MAX_AGE ?? 3600'],
    },
    {
      rule: 'the secret in the path of a webhook',
      left: [
        ["fetch('https://hooks.example.com/services/T0000/B0000/a1b2c3d4e5f6a7')", "fetch('https://hooks.example.com/services/T0000/B0000/…')"],
        ['https://chat.example.com/api/webhooks/1234567890123/Ab1_a1b2c3d4e5f6a7?wait=1', 'https://chat.example.com/api/webhooks/1234567890123/…?wait=1'],
      ],
      kept: ['https://orders.example.com/webhooks/payments/v2', "fetch('/api/webhooks/orders')", 'https://orders.example.com/items/a1b2c3d4e5f6a7', "import { useHook } from './hooks/use-orders'"],
    },
    {
      rule: 'what a request signs in with by a call',
      left: [
        ["request(app).get('/items').auth('shop', 'hush')", "request(app).get('/items').auth('shop', '…')"],
        ["req.auth(user, 'hush', { type: 'auto' })", "req.auth(user, '…', { type: 'auto' })"],
        ["req.auth('hush', { type: 'bearer' })", "req.auth('…', { type: 'bearer' })"],
      ],
      kept: ["req.auth('shop', password)", "app.auth('orders')", "@Auth('orders', 'read')"],
    },
    {
      rule: 'a query put together of texts, or sent as a form',
      left: [
        ["fetch('http://orders.example.test/x?' + 'token=hush')", "fetch('http://orders.example.test/x?' + 'token=…')"],
        ["fetch(url + 'token=hush&page=1')", "fetch(url + 'token=…&page=1')"],
        ["send({ body: 'token=' + 'hush' })", "send({ body: 'token=' + '…' })"],
        ["curl -d 'token=hush' http://orders.example.test", "curl -d 'token=…' http://orders.example.test"],
        ['curl -d token=hush http://orders.example.test', 'curl -d token=… http://orders.example.test'],
        ['curl --data-urlencode "page=1&token=hush"', 'curl --data-urlencode "page=1&token=…"'],
      ],
      kept: ["fetch('http://orders.example.test/x?' + 'page=1')", "fetch(url + 'token=' + token)", 'curl -d page=1', "found === 'key'", 'where key=orders'],
    },
    {
      rule: 'an address held by another, once or more deeply',
      left: [
        ['/go?next=http%253A%252F%252Fa.test%252F%253Ftoken%253Dhush%2526page%253D2', '/go?next=http%253A%252F%252Fa.test%252F%253Ftoken%253D…%2526page%253D2'],
        ['/go?next=%2Fitems%3Fpage%3D1%26token%3Dhush', '/go?next=%2Fitems%3Fpage%3D1%26token%3D…'],
      ],
      kept: ['/go?next=http%253A%252F%252Fa.test%252F%253Fpage%253D2'],
    },
    {
      rule: 'a field given to the headers of a client',
      left: [
        ["client.defaults.headers.common.token = 'hush'", "client.defaults.headers.common.token = '…'"],
        ["client.defaults.headers.common['token'] = 'hush'", "client.defaults.headers.common['token'] = '…'"],
        ["request.headers.token = 'hush'", "request.headers.token = '…'"],
      ],
      kept: ["orders.token = 'ORDERS'", "names['token'] = 'orders'", "client.defaults.headers.common.accept = 'text/csv'"],
    },
    {
      rule: 'headers in parts, or given on a condition',
      left: [
        ["{ headers: { common: { token: 'hush' } } }", "{ headers: { common: { token: '…' } } }"],
        ["{ headers: signed ? { token: 'hush' } : {} }", "{ headers: signed ? { token: '…' } : {} }"],
        ["{ headers: signed ? { kind: 'a' } : { token: 'hush' } }", "{ headers: signed ? { kind: 'a' } : { token: '…' } }"],
        ["{ headers: { ...(signed && { token: 'hush' }) } }", "{ headers: { ...(signed && { token: '…' }) } }"],
        ["const headers: Record<string, string> = { token: 'hush' }", "const headers: Record<string, string> = { token: '…' }"],
        ["{ headers: { 'x-auth': 'hush' } }", "{ headers: { 'x-auth': '…' } }"],
      ],
      kept: [
        "{ query: orders.find({ key: 'price' }) }",
        "{ params: { filter: { key: 'price' } } }",
        "const params = read()\nprovide({ token: 'ORDERS' })",
        "const params = read()\nconst provider = { token: 'ORDERS' }",
        "if (headers.token != 'none') retry()",
        "{ headers: { accept: 'text/csv' }, token: 'ORDERS' }",
        "{ common: { token: 'ORDERS' } }",
      ],
    },
    {
      rule: 'what a request or a command signs in with',
      left: [
        ["client.get('/items', { auth: { username: 'shop', password: 'hush' } })", "client.get('/items', { auth: { username: 'shop', password: '…' } })"],
        ["createTransport({ auth: { user: 'shop', pass: 'hush' } })", "createTransport({ auth: { user: 'shop', pass: '…' } })"],
        ['curl -u shop:hush http://orders.example.test', 'curl -u shop:… http://orders.example.test'],
        ["curl -X PUT --user 'shop:hush hush' http://orders.example.test", "curl -X PUT --user 'shop:…' http://orders.example.test"],
      ],
      kept: ["{ username: 'shop', password: 'password' }", 'curl -u shop:$PASS http://orders.example.test', 'docker run -u 1000:1000 orders', 'curl -o out http://orders.example.test:80/items'],
    },
  ];

  it.each(RULES.flatMap(({ rule, left }) => left.map(([code, kept]) => [rule, code, kept] as const)))('leaves out %s: %s', (_rule, code, kept) => {
    expect(withoutCredentials(code)).toBe(kept);
    expect(withoutCredentials(kept)).toBe(kept);
  });

  it.each(RULES.flatMap(({ rule, kept }) => kept.map((code) => [rule, code] as const)))('beside %s, leaves as it is: %s', (_rule, code) => {
    expect(withoutCredentials(code)).toBe(code);
  });

  it('keeps the number of lines, and cleans before it cuts to a length', () => {
    const code = "call({\n  headers: {\n    'x-api-key':\n      'hush',\n  },\n});\n";
    expect(codeWithoutCredentials(code)).toBe(code.replace(SECRET, '…'));
    expect(quotedCode("fetch('/items', { headers: { 'x-api-key': 'hush' } })", 47)).toBe("fetch('/items', { headers: { 'x-api-key': '…' }");
  });

  it.each<[string, (count: number) => string]>([
    ['openings of a query', (count) => '?token='.repeat(count)],
    ['names', (count) => 'key:'.repeat(count)],
    ['quoted names', (count) => "'x-api-key':".repeat(count)],
    ['objects in objects', (count) => 'headers:{key:'.repeat(count)],
    ['a long run of letters', (count) => 'key'.repeat(count * 4)],
    ['names said to be of a type', (count) => 'key as '.repeat(count)],
    ['brackets after a name', (count) => `key${' )'.repeat(count)}`],
    ['objects of headers in each other', (count) => 'common:{key:'.repeat(count)],
    ['commands', (count) => 'curl -'.repeat(count)],
    ['encoded again and again', (count) => `?token${'%25'.repeat(count)}`],
    ['spaces after a name', (count) => `key${' '.repeat(count * 10)}:`.repeat(3)],
    ['values never closed', (count) => "?token=${'".repeat(count)],
    ['texts put together', (count) => `'?token=' ${"+ 'a' ".repeat(count)}`],
    ['calls after a name', (count) => `env.get('KEY')${'.a()'.repeat(count)}`],
    ['names with calls after each', (count) => "'KEY').a( ).a( )".repeat(count)],
    ['sign-ins never closed', (count) => ".auth(a, 'b".repeat(count)],
    ['hooks in one host', (count) => `//${'hook'.repeat(count)}`],
    ['hooks in one path', (count) => '/hooks/a1b2c3d4e5f6'.repeat(count)],
    ['a long value under a doubtful name', (count) => `TOKEN_FILE ?? '${'a'.repeat(count * 4)}'`],
  ])('reads a long text in time that grows with its length: %s', (_what, textOf) => {
    const timed = (text: string): number => {
      const from = performance.now();
      withoutSecretValues(text);
      return performance.now() - from;
    };
    timed(textOf(2000));
    expect(timed(textOf(16000))).toBeLessThan(3000);
  });
});

describe('a graph without the values named as a secret (R249)', () => {
  it('has none in what a reader wrote, keeps what a request is joined by, and is the same when cleaned again', () => {
    const b = new GraphBuilder({ repo: 'shop', generatedAt: '2026-01-01T00:00:00.000Z' });
    const url = 'http://orders.example.test/items?token=hush&page=1';
    b.addNode({ id: 'http_out:shop#src/a.ts:1:1', type: 'http_out', label: 'GET /items', repo: 'shop', meta: { url, path: '/items', host: 'orders.example.test' } });
    b.addNode({ id: `channel:${url}`, type: 'channel', label: url, repo: 'shop' });
    b.addNode({ id: 'config_key:shop#WAY_IN', type: 'config_key', label: 'WAY_IN', repo: 'shop', meta: { key: 'WAY_IN', defaultValue: url } });
    b.addEdge({ from: 'http_out:shop#src/a.ts:1:1', to: `channel:${url}`, type: 'emits', confidence: 'static' });
    b.addType('type:shop#Asked', { name: 'Asked', kind: 'object', declaredIn: 'shop#src/a.ts', structuralHash: 'h', fields: [{ name: 'headers', type: "{ authorization: string; 'x-api-key': 'a' }", optional: false }] } as never);
    b.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'dynamic-http-url', symbol: "fetch(u, { headers: { 'x-api-key': 'hush' } })" });
    const graph = b.build();
    expect(JSON.stringify(graph)).not.toContain(SECRET);
    const kept = 'http://orders.example.test/items?token=…&page=1';
    expect(graph.nodes.map((node) => node.meta ?? node.id)).toEqual([`channel:${kept}`, { key: 'WAY_IN', defaultValue: kept }, { url: kept, path: '/items', host: 'orders.example.test' }]);
    expect(graph.edges[0]?.to).toBe(`channel:${kept}`);
    expect(JSON.stringify(graph.types)).toContain("{ authorization: string; 'x-api-key': 'a' }");
    expect(writtenWithoutCredentials(graph)).toBe(graph);
  });

  it('has none in an id named after what uses it, where one address in it was left out', () => {
    const b = new GraphBuilder({ repo: 'shop', generatedAt: '2026-01-01T00:00:00.000Z' });
    b.addNode({ id: 'channel:http://user:sec/ret@a.example.test/x,http://b.example.test/?token=hush', type: 'channel', label: 'orders', repo: 'shop' });
    expect(b.build().nodes.map((node) => node.id)).toEqual(['channel:…,http://b.example.test/?token=… of shop']);
  });
});
