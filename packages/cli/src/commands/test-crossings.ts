import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Three services with one crossing of each kind - an event, a body and an
 * answer - and the edits that move a field of each (R240, R241). Every service
 * is a git repository tagged `v1`, which `prod` runs.
 */
const FIXTURES = join(resolve(import.meta.dirname, '../../../..'), 'fixtures');
export const CROSSING_SERVICES = ['catalog-api', 'storefront', 'alerts-bot'] as const;

const SHELF = 'interface Shelf {\n  row: string;\n  left: number;\n}\n';

export interface Crossings {
  root: string;
  config: string;
  git: (service: string, ...args: string[]) => void;
  /** Replaces text in a file of the project, which must hold it. */
  swap: (file: string, from: string, to: string) => void;
  /** Every service as it is at `v1`. */
  reset: () => void;
  remove: () => void;
}

export const CONTROLLER = 'catalog-api/src/items/items.controller.ts';
export const SERVICE = 'catalog-api/src/items/items.service.ts';
export const CLIENT = 'storefront/src/catalog.client.ts';
export const ALERTS = 'alerts-bot/src/stock.alerts.ts';

export const makeCrossings = (name: string): Crossings => {
  const root = mkdtempSync(join(FIXTURES, `.scratch-${name}-`));
  const git = (service: string, ...args: string[]): void => {
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: join(root, service), stdio: 'pipe' });
  };
  const swap = (file: string, from: string, to: string): void => {
    const path = join(root, file);
    const text = readFileSync(path, 'utf8');
    if (!text.includes(from)) throw new Error(`${file} does not hold ${from}`);
    writeFileSync(path, text.replace(from, to));
  };
  cpSync(join(FIXTURES, 'edit-breaks-other-repos'), root, { recursive: true, filter: (source) => !/[\\/](?:\.flowatlas|edits|expected\.[^\\/]+)$/.test(source) });
  // A route whose answer the storefront reads a field of, beside the body and the event the fixture has.
  swap(CONTROLLER, "@Controller('items')", `${SHELF}\n@Controller('items')`);
  swap(CONTROLLER, "  @Patch(':id/archive')", "  @Get(':id/shelf')\n  shelf(@Param('id') id: string): Shelf {\n    return { row: id, left: 1 };\n  }\n\n  @Patch(':id/archive')");
  swap(CLIENT, '@Injectable()', `${SHELF}\n@Injectable()`);
  swap(
    CLIENT,
    '  async item(',
    "  async shelf(id: string): Promise<number> {\n    const response = await firstValueFrom(this.http.get<Shelf>(`${this.config.get('CATALOG_API_URL')}/items/${id}/shelf`));\n    return response.data.left;\n  }\n\n  async item(",
  );
  for (const service of CROSSING_SERVICES) {
    git(service, 'init', '-q', '-b', 'main');
    git(service, 'add', '-A');
    git(service, 'commit', '-qm', 'base');
    git(service, 'tag', 'v1');
  }
  writeFileSync(
    join(root, 'flowatlas.deployed.json'),
    JSON.stringify({ deployedFormatVersion: 1, environments: { prod: Object.fromEntries(CROSSING_SERVICES.map((service) => [service, 'v1'])) } }),
  );
  return {
    root,
    config: join(root, 'flowatlas.config.json'),
    git,
    swap,
    reset: () => CROSSING_SERVICES.forEach((service) => git(service, 'checkout', '-q', '--', '.')),
    remove: () => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
};

type Swap = Crossings['swap'];

/** The side that gives the service or publishes the event changes, and the other end is as it was. */
export const GIVER_EDITS = {
  'an event field renamed': (swap: Swap) => swap(SERVICE, "'STOCK_LOW', sku,", "'STOCK_LOW', itemCode: sku,"),
  'an event field removed': (swap: Swap) => swap(SERVICE, "'STOCK_LOW', sku,", "'STOCK_LOW',"),
  'a body field renamed': (swap: Swap) => {
    swap(CONTROLLER, '  reason: string;', '  why: string;');
    swap(CONTROLLER, 'body.reason', 'body.why');
  },
  'a body field newly required': (swap: Swap) => swap(CONTROLLER, '  reason: string;', '  reason: string;\n  by: string;'),
  'an answer field renamed': (swap: Swap) => {
    swap(CONTROLLER, '  left: number;', '  remaining: number;');
    swap(CONTROLLER, 'left: 1', 'remaining: 1');
  },
  'an answer field removed': (swap: Swap) => {
    swap(CONTROLLER, '  left: number;\n', '');
    swap(CONTROLLER, ', left: 1', '');
  },
} as const satisfies Record<string, (swap: Swap) => void>;

/** The side that takes it changes, before the other end does. */
export const TAKER_EDITS = {
  'an event field read by a new name': (swap: Swap) => {
    swap(ALERTS, '  sku?: string;', '  itemCode?: string;');
    swap(ALERTS, 'evt.sku', 'evt.itemCode');
  },
  'an event field newly required': (swap: Swap) => {
    swap(ALERTS, '  sku?: string;', '  sku?: string;\n  batch: string;');
    swap(ALERTS, 'evt.sku', 'evt.batch');
  },
  'a body field sent by a new name': (swap: Swap) => swap(CLIENT, 'archive`, { reason }', 'archive`, { why: reason }'),
  'an answer field read by a new name': (swap: Swap) => {
    swap(CLIENT, '  left: number;', '  remaining: number;');
    swap(CLIENT, 'data.left', 'data.remaining');
  },
} as const satisfies Record<string, (swap: Swap) => void>;

/** Changes nothing on the other end can feel. */
export const HARMLESS_EDITS = {
  'an event field added': (swap: Swap) => swap(SERVICE, "'STOCK_LOW', sku,", "'STOCK_LOW', shelf: 1, sku,"),
  'an optional body field added': (swap: Swap) => swap(CONTROLLER, '  reason: string;', '  reason: string;\n  by?: string;'),
  'an answer field added': (swap: Swap) => {
    swap(CONTROLLER, '  left: number;', '  left: number;\n  side: string;');
    swap(CONTROLLER, 'left: 1', "left: 1, side: ''");
  },
  'an event field no longer read': (swap: Swap) => swap(ALERTS, 'evt.sku', 'undefined'),
  'a line that touches no crossing': (swap: Swap) => swap(SERVICE, 'return id;', "console.log('found'); return id;"),
} as const satisfies Record<string, (swap: Swap) => void>;

/** A type that was read is not any more, so nothing says what its fields are now; each with the crossing it leaves open. */
export const UNREAD_EDITS = {
  'a body taken as any': [(swap: Swap) => swap(CONTROLLER, 'body: ArchiveBody', 'body: any'), 'PATCH /items/{id}/archive body'],
  'an answer given as any': [(swap: Swap) => swap(CONTROLLER, 'id: string): Shelf', 'id: string): any'), 'GET /items/{id}/shelf response'],
  'a body sent as anything': [(swap: Swap) => swap(CLIENT, 'archive`, { reason }', 'archive`, JSON.parse(reason)'), 'PATCH /items/{id}/archive body'],
} as const satisfies Record<string, readonly [(swap: Swap) => void, string]>;
