import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { localBaseClassNames, localBaseTableProperty,
  CONFIG_FILENAME,
  DEFAULT_OUTPUT,
  DEFAULT_TYPE_MAX_DEPTH,
  findConfig,
  loadConfig,
  parseConfig,
  searchConfig,
  serviceNamesOf,
} from './config.js';
import { ConfigInvalidError, ConfigNotFoundError } from './errors.js';
import { ruleSetOf } from './rule-config.js';

const temporary: string[] = [];

const makeRoot = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'flowatlas-config-'));
  temporary.push(dir);
  return dir;
};

const writeConfig = (root: string, config: unknown): string => {
  const path = join(root, CONFIG_FILENAME);
  writeFileSync(path, JSON.stringify(config, null, 2));
  return path;
};

afterEach(() => {
  while (temporary.length > 0) {
    const dir = temporary.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('parseConfig', () => {
  it('applies every default to an empty configuration', () => {
    expect(parseConfig({})).toEqual({
      services: [],
      sharedPackages: [],
      adapters: {
        auto: true,
        force: {},
        entry: { registries: [], http: [], procedures: [] },
        broker: { custom: [] },
        starters: [],
        http: { clients: [] },
        infra: { modules: [] },
        db: { localBaseClasses: [], tables: [] },
        frontend: { localClientClasses: [] },
      },
      settingFiles: { read: true },
      output: DEFAULT_OUTPUT,
      types: { maxDepth: DEFAULT_TYPE_MAX_DEPTH },
      contracts: {
        depth: DEFAULT_TYPE_MAX_DEPTH,
        rules: { disable: [] },
        ignoreEdges: [],
      },
      doctor: {
        ignoreReasons: [],
        publicDecorators: ['Public', 'IsPublic', 'AllowAnonymous', 'SkipAuth'],
        publicRoutes: [],
        nonGateWrappers: ['ThrottlerGuard'],
        skipGuardDecorators: {},
        markers: { warnAsError: false },
      },
      callShape: { conditionalWrites: [], perItemHosts: [], boundedCalls: [] },
      dead: { infrastructure: { paths: [], decorators: [], names: [], builtIn: true } },
      rules: [],
      rulesSettings: { failOnHeuristic: false },
    });
  });

  it('fills the inner defaults when a section is given partially', () => {
    expect(parseConfig({ adapters: { auto: false } }).adapters).toEqual({
      auto: false,
      force: {},
      entry: { registries: [], http: [], procedures: [] },
      broker: { custom: [] },
      starters: [],
      http: { clients: [] },
      infra: { modules: [] },
      db: { localBaseClasses: [], tables: [] },
      frontend: { localClientClasses: [] },
    });
    expect(parseConfig({ types: {} }).types).toEqual({ maxDepth: DEFAULT_TYPE_MAX_DEPTH });
  });

  it('keeps the values it was given', () => {
    const config = parseConfig({
      services: [
        { name: 'gateway', repo: '../gateway', type: 'backend', baseUrlEnv: ['GATEWAY_URL'] },
        { name: 'web', repo: '../web-app', type: 'frontend', apiBaseEnv: ['apiUrl'] },
      ],
      sharedPackages: ['@project/contracts'],
      adapters: { auto: true, force: { entry: ['some-entry-adapter'] } },
      output: '.out',
      types: { maxDepth: 5 },
    });
    expect(config.services.map((s) => s.name)).toEqual(['gateway', 'web']);
    expect(config.services[0]?.baseUrlEnv).toEqual(['GATEWAY_URL']);
    expect(config.services[1]?.apiBaseEnv).toEqual(['apiUrl']);
    expect(config.adapters.force.entry).toEqual(['some-entry-adapter']);
    expect(config.output).toBe('.out');
    expect(config.types.maxDepth).toBe(5);
  });

  it('accepts the optional per-service paths', () => {
    const config = parseConfig({
      services: [
        {
          name: 'bot',
          repo: '../bot',
          type: 'backend',
          tsconfig: 'tsconfig.build.json',
          bootstrap: 'src/worker.ts',
        },
      ],
    });
    expect(config.services[0]).toMatchObject({
      tsconfig: 'tsconfig.build.json',
      bootstrap: 'src/worker.ts',
    });
  });

  it('rejects a duplicate service name', () => {
    expect(() =>
      parseConfig({
        services: [
          { name: 'orders', repo: '../a', type: 'backend' },
          { name: 'orders', repo: '../b', type: 'backend' },
        ],
      }),
    ).toThrow(ConfigInvalidError);
  });

  // The name keys every per-service table, and these the language keeps (R130).
  it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'])(
    'rejects a service named %s',
    (name) => {
      expect(() => parseConfig({ services: [{ name, repo: '../a', type: 'backend' }] })).toThrow(
        /a name every object already has/,
      );
    },
  );

  it('rejects an unknown key', () => {
    expect(() => parseConfig({ servces: [] })).toThrow(ConfigInvalidError);
    expect(() => parseConfig({ services: [{ name: 'a', repo: '../a', type: 'backend', extra: 1 }] })).toThrow(
      ConfigInvalidError,
    );
  });

  it('rejects a service that is missing a required field', () => {
    expect(() => parseConfig({ services: [{ name: 'a', type: 'backend' }] })).toThrow(
      ConfigInvalidError,
    );
  });

  it('accepts a frontend that names which service answers its settings key', () => {
    const config = parseConfig({
      services: [
        { name: 'gateway', repo: '../gateway', type: 'backend' },
        {
          name: 'web',
          repo: '../web',
          type: 'frontend',
          apiBaseEnv: ['apiUrl'],
          apiTarget: { apiUrl: 'gateway' },
        },
      ],
    });
    expect(config.services[1]?.apiTarget).toEqual({ apiUrl: 'gateway' });
  });

  it('rejects a target naming a service that does not exist, and says which key', () => {
    try {
      parseConfig({
        services: [
          { name: 'web', repo: '../web', type: 'frontend', apiTarget: { apiUrl: 'nope' } },
        ],
      });
      expect.unreachable('parseConfig should have thrown');
    } catch (error) {
      const issues = (error as ConfigInvalidError).issues.join();
      expect(issues).toContain('services.0.apiTarget.apiUrl');
      expect(issues).toContain('nope');
    }
  });

  it('names the offending path in the error', () => {
    try {
      parseConfig({ services: [{ name: '', repo: '../a', type: 'backend' }] });
      expect.unreachable('parseConfig should have thrown');
    } catch (error) {
      expect((error as ConfigInvalidError).issues.join()).toContain('services.0.name');
    }
  });
});

/**
 * The two spellings of a declared service, which must be one fact.
 *
 * `openapi: <path>` was the only way to declare a service and is still written in
 * configurations nobody is going to edit. It is normalised into `document` here,
 * so that "which format is this" and "where is the document" each have one place
 * to be answered rather than three (R79). A key that silently stopped being read
 * would be the worst kind of breaking change: the build succeeds and the service
 * quietly has no routes.
 */
describe('services named by an alias (P91)', () => {
  const services = [
    { name: 'catalog-api', repo: './catalog', type: 'nestjs', aliases: ['catalog', 'catalog-worker'] },
    { name: 'storefront', repo: './web', type: 'browser', apiTarget: { apiUrl: 'catalog' } },
  ];

  it('names a service by its name or any alias, and takes an alias as an apiTarget', () => {
    const config = parseConfig({ services });
    expect([...serviceNamesOf(config)]).toEqual([
      ['catalog-api', 'catalog-api'],
      ['catalog', 'catalog-api'],
      ['catalog-worker', 'catalog-api'],
      ['storefront', 'storefront'],
    ]);
  });

  it('refuses an alias written twice, or one that is another service\'s name', () => {
    const twice = [...services, { name: 'stock', repo: './stock', type: 'nestjs', aliases: ['catalog'] }];
    expect(() => parseConfig({ services: twice })).toThrow(/"catalog" is already a name of "catalog-api"/);
    const named = [{ ...services[0], aliases: ['storefront'] }, services[1]];
    expect(() => parseConfig({ services: named })).toThrow(/"storefront" is already a name of "storefront"/);
  });
});

describe('a service declared by a document', () => {
  const documentOf = (service: Record<string, unknown>) =>
    parseConfig({ services: [{ name: 'billing', ...service }] }).services[0];

  it('reads the older openapi key as an openapi document', () => {
    expect(documentOf({ openapi: './contracts/billing.json' })?.document).toEqual({
      kind: 'openapi',
      path: './contracts/billing.json',
    });
  });

  it('reads a document of any kind the same way', () => {
    expect(
      documentOf({ document: { kind: 'asyncapi', path: './contracts/billing.asyncapi.json' } })
        ?.document,
    ).toEqual({ kind: 'asyncapi', path: './contracts/billing.asyncapi.json' });
  });

  it('gives both spellings the same directory to live in, and the same type', () => {
    const older = documentOf({ openapi: './contracts/billing.json' });
    const newer = documentOf({ document: { kind: 'openapi', path: './contracts/billing.json' } });
    expect([older?.repo, older?.type]).toEqual([newer?.repo, newer?.type]);
    expect(older?.repo).toBe('./contracts');
  });

  it('refuses a service that writes both, rather than picking one', () => {
    expect(() =>
      documentOf({
        openapi: './contracts/billing.json',
        document: { kind: 'asyncapi', path: './contracts/billing.asyncapi.json' },
      }),
    ).toThrow(ConfigInvalidError);
  });

  it('refuses a service with neither a repo nor a document', () => {
    expect(() => documentOf({})).toThrow(ConfigInvalidError);
  });

  it('refuses a service with both a repo and a document', () => {
    expect(() =>
      documentOf({ repo: './billing', document: { kind: 'openapi', path: './b.json' } }),
    ).toThrow(ConfigInvalidError);
  });
});

describe('API documents a repository commits by hand (P195)', () => {
  const serviceOf = (service: Record<string, unknown>) =>
    parseConfig({ services: [{ name: 'billing', ...service }] }).services[0];

  it('keeps them beside a repository that is read, the code still the source', () => {
    const service = serviceOf({
      repo: './billing',
      type: 'nestjs',
      apiDocuments: [{ kind: 'openapi', path: './billing/openapi.yaml' }, { kind: 'asyncapi', path: './billing/events.yaml', application: 'admin' }],
    });
    expect(service?.apiDocuments).toEqual([
      { kind: 'openapi', path: './billing/openapi.yaml' },
      { kind: 'asyncapi', path: './billing/events.yaml', application: 'admin' },
    ]);
    expect(service?.document).toBeUndefined();
  });

  it('refuses them on a service a document declares: there is no code to compare with', () => {
    expect(() =>
      serviceOf({ document: { kind: 'openapi', path: './b.json' }, apiDocuments: [{ kind: 'openapi', path: './b.json' }] }),
    ).toThrow(/apiDocuments needs a repo/);
  });

  it('leaves a configuration without them as it was', () => {
    expect(serviceOf({ repo: './billing' })).not.toHaveProperty('apiDocuments');
  });
});

describe('findConfig', () => {
  it('finds the file in the directory itself', () => {
    const root = makeRoot();
    const path = writeConfig(root, {});
    expect(findConfig(root)).toBe(path);
  });

  it('walks up from a nested directory', () => {
    const root = makeRoot();
    const path = writeConfig(root, {});
    const nested = join(root, 'a', 'b', 'c');
    mkdirSync(nested, { recursive: true });
    expect(findConfig(nested)).toBe(path);
  });

  it('returns undefined when there is nothing to find', () => {
    expect(findConfig(makeRoot())).toBeUndefined();
  });
});

/**
 * The search stops at the checkout it starts in (R182): a configuration in a
 * folder above it is another project's unless it lists a service there.
 */
describe('searchConfig inside a checkout', () => {
  const checkout = (): { above: string; top: string; nested: string } => {
    const above = makeRoot();
    const top = join(above, 'orders');
    const nested = join(top, 'src', 'routes');
    mkdirSync(nested, { recursive: true });
    mkdirSync(join(top, '.git'));
    return { above, top, nested };
  };

  it('walks past a configuration above the checkout that lists no service in it, and names it', () => {
    const { above, nested } = checkout();
    const other = writeConfig(above, { services: [{ name: 'billing', repo: './billing', type: 'backend' }] });
    const search = searchConfig(nested);
    expect(search.path).toBeUndefined();
    expect(search.passed).toEqual([other]);
    let thrown: unknown;
    try {
      loadConfig(nested, { checkRepos: false });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ConfigNotFoundError);
    expect((thrown as Error).message).toContain(`Not used, because none of its services is in the checkout at ${resolve(above, 'orders')}: ${other}`);
  });

  it('uses a configuration above the checkout that lists it: the folder holding several repositories', () => {
    const { above, nested } = checkout();
    const path = writeConfig(above, { services: [{ name: 'orders', repo: './orders', type: 'backend' }] });
    expect(findConfig(nested)).toBe(path);
  });

  it('uses one inside the checkout above the current folder', () => {
    const { top, nested } = checkout();
    const path = writeConfig(top, { services: [] });
    expect(findConfig(nested)).toBe(path);
  });

  it('keeps walking to the top outside a checkout', () => {
    const above = makeRoot();
    const nested = join(above, 'a', 'b');
    mkdirSync(nested, { recursive: true });
    const path = writeConfig(above, { services: [{ name: 'billing', repo: './billing', type: 'backend' }] });
    expect(findConfig(nested)).toBe(path);
  });
});

describe('loadConfig', () => {
  it('reads a configuration and resolves its directories', () => {
    const root = makeRoot();
    mkdirSync(join(root, 'orders'));
    writeConfig(root, { services: [{ name: 'orders', repo: './orders', type: 'backend' }] });
    const loaded = loadConfig(root);
    expect(loaded.rootDir).toBe(resolve(root));
    expect(loaded.outputDir).toBe(resolve(root, DEFAULT_OUTPUT));
    expect(loaded.repoDir('orders')).toBe(resolve(root, 'orders'));
  });

  it('accepts the configuration file itself as the argument', () => {
    const root = makeRoot();
    const path = writeConfig(root, {});
    expect(loadConfig(path).configPath).toBe(path);
  });

  it('resolves a repository directory by service object as well as by name', () => {
    const root = makeRoot();
    mkdirSync(join(root, 'orders'));
    writeConfig(root, { services: [{ name: 'orders', repo: './orders', type: 'backend' }] });
    const loaded = loadConfig(root);
    const service = loaded.config.services[0];
    expect(service).toBeDefined();
    if (service !== undefined) expect(loaded.repoDir(service)).toBe(resolve(root, 'orders'));
  });

  it('honours an absolute repository path and an absolute output path', () => {
    const root = makeRoot();
    const elsewhere = makeRoot();
    writeConfig(root, {
      services: [{ name: 'orders', repo: elsewhere, type: 'backend' }],
      output: elsewhere,
    });
    const loaded = loadConfig(root);
    expect(loaded.repoDir('orders')).toBe(elsewhere);
    expect(loaded.outputDir).toBe(elsewhere);
  });

  it('reports a repository directory that does not exist', () => {
    const root = makeRoot();
    writeConfig(root, { services: [{ name: 'orders', repo: './missing', type: 'backend' }] });
    try {
      loadConfig(root);
      expect.unreachable('loadConfig should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigInvalidError);
      expect((error as ConfigInvalidError).issues.join()).toContain('./missing');
    }
  });

  it('skips the directory check when asked to', () => {
    const root = makeRoot();
    writeConfig(root, { services: [{ name: 'orders', repo: './missing', type: 'backend' }] });
    expect(loadConfig(root, { checkRepos: false }).config.services).toHaveLength(1);
  });

  it('throws when no configuration exists anywhere above', () => {
    expect(() => loadConfig(makeRoot())).toThrow(ConfigNotFoundError);
  });

  it('refuses a named configuration that does not exist, never reading one above it in its place (R197)', () => {
    const root = makeRoot();
    writeConfig(root, { services: [{ name: 'orders', repo: '.', type: 'backend' }] });
    const missing = join(root, 'nested', 'flowatlas.other.json');
    expect(() => loadConfig(missing, { checkRepos: false })).toThrow(/does not exist; no other configuration/);
    expect(() => loadConfig(join(root, 'flowatlas.typo.json'), { checkRepos: false })).toThrow(ConfigNotFoundError);
  });

  it('reports a file that is not valid JSON', () => {
    const root = makeRoot();
    writeFileSync(join(root, CONFIG_FILENAME), '{ "services": [ }');
    expect(() => loadConfig(root)).toThrow(ConfigInvalidError);
  });

  it('throws for a service name that is not configured', () => {
    const root = makeRoot();
    writeConfig(root, {});
    expect(() => loadConfig(root).repoDir('nope')).toThrow(ConfigInvalidError);
  });
});

describe('a repository base that says where its classes name their table (R165)', () => {
  const bases = (entries: unknown[]) =>
    parseConfig({ adapters: { db: { localBaseClasses: entries } } }).adapters.db.localBaseClasses;

  it('accepts a bare name and a name with its table property, side by side', () => {
    const entries = bases(['LegacyRepository', { name: 'BaseRepository', tableProperty: 'collectionName' }]);
    expect(localBaseClassNames(entries)).toEqual(['LegacyRepository', 'BaseRepository']);
    expect(localBaseTableProperty(entries, 'BaseRepository')).toBe('collectionName');
    expect(localBaseTableProperty(entries, 'LegacyRepository')).toBeUndefined();
  });

  it('answers nothing for a word that is not a configured base, prototype names included', () => {
    const entries = bases([{ name: 'BaseRepository', tableProperty: 'collectionName' }]);
    expect(localBaseTableProperty(entries, 'toString')).toBeUndefined();
  });

  it('refuses an entry with a key it does not know', () => {
    expect(() => bases([{ name: 'BaseRepository', table: 'x' }])).toThrow();
  });
});

describe('a starter, described (P24)', () => {
  const starter = {
    module: '@library/orchestration',
    function: 'run',
    target: 'workflow',
    name: [{ kind: 'argument', index: 0 }],
    names: { 'Process.LoanApproval': 'loan-approval' },
  };

  it('accepts a helper named by its package and function, with a table of names', () => {
    expect(parseConfig({ adapters: { starters: [starter] } }).adapters.starters).toEqual([starter]);
  });

  it('refuses one that is both a function and a method, or neither', () => {
    expect(() => parseConfig({ adapters: { starters: [{ ...starter, method: 'run', receiverType: 'Orchestrator' }] } })).toThrow(/not both/);
    expect(() => parseConfig({ adapters: { starters: [{ target: 'invoke', name: starter.name }] } })).toThrow(/names the function/);
  });

  it('refuses a target that is not something started by its deployed name', () => {
    expect(() => parseConfig({ adapters: { starters: [{ ...starter, target: 'queue' }] } })).toThrow();
  });
});

describe("a project's own request helpers, described (P30)", () => {
  const request = {
    helpers: [{ name: 'readJson', package: '@acme/http-kit', part: 'body' }],
    answers: [{ by: 'helper', name: 'respond', package: '@acme/http-kit', statusArg: 0, arg: 1 }],
  };

  it('accepts helpers that answer and parse, with their defaults filled in', () => {
    const parsed = parseConfig({ adapters: { entry: { request } } }).adapters.entry.request;
    expect(parsed?.answers).toEqual([{ ...request.answers[0], at: [] }]);
    expect(parsed?.helpers).toEqual([{ ...request.helpers[0], param: 0, arg: 0, claim: true }]);
  });

  it('refuses a helper that answers with a status no response has', () => {
    const answers = [{ ...request.answers[0], statusArg: undefined, status: 1200 }];
    expect(() => parseConfig({ adapters: { entry: { request: { answers } } } })).toThrow();
  });
});

describe('architecture rules in the configuration (P114)', () => {
  const service = { name: 'web', repo: '.', type: 'browser', tags: ['frontend'] };
  const forbid = { from: { service: 'web' }, to: { service: 'billing' } };

  it('reads tags and rules, every rule at error unless it says otherwise', () => {
    const config = parseConfig({ services: [service], rules: [{ name: 'web-not-billing', forbid }] });
    expect(config.services[0]?.tags).toEqual(['frontend']);
    expect(config.rules[0]?.severity).toBe('error');
    expect(config.rulesSettings).toEqual({ failOnHeuristic: false });
    expect(ruleSetOf(config)).toEqual({ rules: config.rules, tags: { web: ['frontend'] }, failOnHeuristic: false });
  });

  it('refuses a rule that fails its schema, naming it as rule-invalid', () => {
    expect(() => parseConfig({ services: [service], rules: [{ name: 'two', forbid, reachable: { ...forbid, must: true } }] })).toThrow(
      /rules\.0 \(rule-invalid: rule "two"\): a rule has exactly one shape, and this one has forbid and reachable/,
    );
    expect(() => parseConfig({ services: [service], rules: [{ name: 'x', forbid: { ...forbid, sideways: true } }] })).toThrow(/rule-invalid: rule "x"/);
  });

  it('refuses two rules of one name: the name is the key a baseline holds it by', () => {
    expect(() => parseConfig({ services: [service], rules: [{ name: 'a', forbid }, { name: 'a', forbid }] })).toThrow(/Duplicate rule name "a"/);
  });
});

describe('what a software catalogue says of a service (P119)', () => {
  it('reads services[].catalog as written, every key optional', () => {
    const catalog = { owner: 'team-orders', lifecycle: 'production', system: 'shop', description: 'Takes orders.', sourceUrl: 'https://example.com/shop/orders' };
    const config = parseConfig({ services: [{ name: 'orders', repo: '.', type: 'server', catalog }, { name: 'web', repo: './web', type: 'browser', catalog: {} }] });
    expect(config.services[0]?.catalog).toEqual(catalog);
    expect(config.services[1]?.catalog).toEqual({});
  });

  it('refuses a key the catalogue does not have, and an empty value', () => {
    expect(() => parseConfig({ services: [{ name: 'orders', repo: '.', catalog: { team: 'x' } }] })).toThrow();
    expect(() => parseConfig({ services: [{ name: 'orders', repo: '.', catalog: { owner: '' } }] })).toThrow();
  });
});

describe('the log block (P235)', () => {
  it('is off unless asked for, and refuses a key it does not have', () => {
    expect(parseConfig({}).log).toBeUndefined();
    expect(parseConfig({ log: { questions: true } }).log).toEqual({ questions: true, text: false });
    expect(parseConfig({ log: { questions: true, text: true, maxBytes: 1000 } }).log).toEqual({ questions: true, text: true, maxBytes: 1000 });
    expect(() => parseConfig({ log: { question: true } })).toThrow();
    expect(() => parseConfig({ log: { maxBytes: 0 } })).toThrow();
  });
});

describe("a custom broker's subscription pattern syntax (R193)", () => {
  const bus = (subscriptionSpelling: unknown) =>
    parseConfig({ adapters: { broker: { custom: [{ name: 'tenant-bus', subscriptionSpelling }] } } }).adapters.broker.custom[0];
  const refusal = (subscriptionSpelling: unknown): string => {
    try {
      bus(subscriptionSpelling);
    } catch (error) {
      return (error as ConfigInvalidError).issues.join('\n');
    }
    return 'accepted';
  };

  it('is left out unless written: names are names', () => {
    expect(parseConfig({ adapters: { broker: { custom: [{ name: 'tenant-bus' }] } } }).adapters.broker.custom[0]?.subscriptionSpelling).toBeUndefined();
  });

  it('takes segments with their defaults, a glob and a regular expression', () => {
    expect(bus({ pattern: { kind: 'segments', delimiter: ':', one: '*' } })?.subscriptionSpelling).toEqual({
      pattern: { kind: 'segments', delimiter: ':', one: '*', manyAt: 'end', manyMayBeEmpty: false },
    });
    expect(bus({ pattern: { kind: 'segments', delimiter: '/', one: '+', many: '#', manyMayBeEmpty: true, hiddenFirst: '$' } })?.subscriptionSpelling?.pattern).toMatchObject({
      many: '#',
      manyAt: 'end',
      manyMayBeEmpty: true,
      hiddenFirst: '$',
    });
    expect(bus({ pattern: { kind: 'glob' } })?.subscriptionSpelling).toEqual({ pattern: { kind: 'glob' } });
    expect(bus({ pattern: { kind: 'regex' } })?.subscriptionSpelling).toEqual({ pattern: { kind: 'regex' } });
  });

  it('refuses a kind it does not know, a field a kind does not take, and a segment syntax missing a part, naming the field', () => {
    expect(refusal({ pattern: { kind: 'wildcard' } })).toContain('subscriptionSpelling.pattern.kind');
    expect(refusal({ pattern: { kind: 'glob', one: '*' } })).toContain('subscriptionSpelling.pattern');
    expect(refusal({ pattern: { kind: 'segments', one: '*' } })).toContain('subscriptionSpelling.pattern.delimiter');
    expect(refusal({ pattern: { kind: 'segments', delimiter: ':', one: '' } })).toContain('subscriptionSpelling.pattern.one');
    expect(refusal({ syntax: 'segments' })).toContain('subscriptionSpelling');
  });

  it('refuses a wildcard holding the delimiter, many the same as one, and where many stands without many', () => {
    expect(refusal({ pattern: { kind: 'segments', delimiter: ':', one: '*:' } })).toMatch(/subscriptionSpelling\.pattern\.one.*delimiter/);
    expect(refusal({ pattern: { kind: 'segments', delimiter: '.', one: '*', many: '*' } })).toMatch(/subscriptionSpelling\.pattern\.many.*different/);
    expect(refusal({ pattern: { kind: 'segments', delimiter: '.', one: '*', manyAt: 'anywhere' } })).toMatch(/subscriptionSpelling\.pattern\.many.*write many/);
  });
});
