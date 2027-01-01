import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { excusedBoundaries } from '@flowatlas/contracts';
import type { ProjectGraph } from '@flowatlas/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TOLD } from './check-exit-codes.told.js';
import { runCheck } from './check.js';
import { runDiff } from './diff.js';
import { ALERTS, CLIENT, CONTROLLER, CROSSING_SERVICES, GIVER_EDITS, HARMLESS_EDITS, makeCrossings, SERVICE, TAKER_EDITS, UNREAD_EDITS, type Crossings } from './test-crossings.js';

/**
 * What a pipeline sees of `check --env`, beside what it saw of 0.8.1 (R241).
 *
 * The `was` column was read off the 0.8.1 command itself, run on these same
 * rows, and none of it from code. To read it again, name that command's
 * `bin/flowatlas.js` in FLOWATLAS_EARLIER_CLI: every row then runs both.
 */
const EARLIER = process.env['FLOWATLAS_EARLIER_CLI'];
const CLI = resolve(import.meta.dirname, '../../bin/flowatlas.js');

type Swap = Crossings['swap'];
interface Row {
  was: number;
  now: number;
  edit: (swap: Swap) => void;
  /** What the environment runs already, committed before the edit. */
  deployed?: (swap: Swap) => void;
  /** Whether the service's file goes by another name after the edit. */
  rename?: true;
  /** The services the environment runs, every one without it. */
  runs?: string[];
  /** The services named as shipping, where one of them does not run yet. */
  ships?: string[];
  /** Words on the line of a publish that `contracts.ignoreEdges` excuses, before the edit and after. */
  excuse?: string;
  /** What the answer says of it, the point of the row; the whole of it is in `check-exit-codes.told.ts`. */
  says?: RegExp;
}

const EVENT = "await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining });";
const REQUEST = "`${this.config.get('CATALOG_API_URL')}/items/${id}/shelf`";
const takenAsAny = UNREAD_EDITS['a body taken as any'][0];
const comment = (file: string, before: string) => (swap: Swap) => swap(file, before, `/** Said differently. */\n${before}`);
const isOptional = (swap: Swap): void => swap(CONTROLLER, '  reason: string;', '  reason?: string;');
const sendsTwo = (swap: Swap): void => {
  swap(CONTROLLER, '  reason: string;', '  reason: string;\n  by?: string;');
  swap(CLIENT, 'archive`, { reason }', "archive`, { reason, by: 'shop' }");
};
const sendsOne = (swap: Swap): void => swap(CLIENT, 'archive`, { reason, by:', 'archive`, { by:');
const secondPublish =(swap: Swap): void => swap(SERVICE, '  async list()', "  async restock(sku: string): Promise<void> {\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 0 });\n  }\n\n  async list()");
const channelUnread = (swap: Swap): void => swap(SERVICE, EVENT, EVENT.replace("'stock_events'", 'sku.trim()'));
const busUntyped = (swap: Swap): void => swap(SERVICE, EVENT, EVENT.replace('this.bus.publish', '(this.bus as any).publish'));
const publishTakenOut = (swap: Swap): void => swap(SERVICE, `if (remaining < 5) ${EVENT}`, '');
const publishInController = (swap: Swap): void => {
  swap(CONTROLLER, 'constructor(private readonly items: ItemsService)', 'constructor(private readonly items: ItemsService, private readonly bus: EventBus)');
  swap(CONTROLLER, "import { ItemsService } from './items.service';", "import { ItemsService } from './items.service';\nimport { EventBus } from '../bus/event-bus';");
  swap(CONTROLLER, '    return this.items.list();', "    void this.bus.publish('stock_events', { type: 'STOCK_LOW', sku: 'all', remaining: 0 });\n    return this.items.list();");
};
const SHELF_CALL = `    const response = await firstValueFrom(this.http.get<Shelf>(${REQUEST}));\n    return response.data.left;\n`;
const secondRequest = (swap: Swap): void => swap(CLIENT, '  async item(', `  async shelfAgain(id: string): Promise<number> {\n${SHELF_CALL}  }\n\n  async item(`);
const innerGap = (swap: Swap): void => {
  swap(SERVICE, 'constructor(private readonly bus: EventBus)', "constructor(private readonly bus: EventBus, @Inject('LEDGER') private readonly ledger: { add(id: string): void })");
  swap(SERVICE, 'import { Injectable }', 'import { Inject, Injectable }');
  swap(SERVICE, '    this.stock.delete(id);', '    this.stock.delete(id);\n    this.ledger.add(id);');
};
const LOST = /was read in what runs and is not in what ships, and a new gap may be the place: /;
const PUBLISH_GONE = /1 crossing that runs is not in what ships, taken out or no longer read: `catalog-api ItemsService\.take` with `alerts-bot StockAlerts\.onStock` \(catalog-api src\/items\/items\.service\.ts:\d+\)/;
const publishHidden = (swap: Swap): void =>
  swap(SERVICE, `if (remaining < 5) ${EVENT}`, "const { bus } = this as unknown as { bus: Record<string, (channel: string, message: unknown) => void> };\n    for (const send of Object.values(bus)) send('stock_events', { type: 'STOCK_LOW', sku, remaining });");
/** A method that publishes, before the one it is put in place of. */
const publishingMethod = (name: string, before = '  async list()'): string =>
  `  async ${name}(sku: string): Promise<void> {\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 1 });\n  }\n\n${before}`;
const twoPublishesAndAGap = (swap: Swap): void => {
  secondPublish(swap);
  swap(SERVICE, '    this.stock.set(sku, remaining);', '    this.stock.set(sku, remaining);\n    (this.stock as any).note(sku);');
};
/** Every place of a name, in the service that publishes. */
const everywhere = (from: string, to: string): void => {
  for (const file of [SERVICE, CONTROLLER, 'catalog-api/src/app.module.ts']) {
    const path = join(project.root, file);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll(from, to));
  }
};
const takeRenamed = (): void => {
  project.swap(SERVICE, 'async take(', 'async withdraw(');
  project.swap(CONTROLLER, 'this.items.take(', 'this.items.withdraw(');
};
const classRenamed = (): void => everywhere('ItemsService', 'StockService');
const RESTOCK = "  async restock(sku: string): Promise<void> {\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 0 });\n  }\n\n";
/** A file beside the service, of the same repository. */
const write = (name: string, text: string): void => writeFileSync(join(project.root, 'catalog-api/src/items', name), text);
const restockMoved = (call: string) => (swap: Swap): void => {
  swap(SERVICE, RESTOCK, '');
  write('restocker.ts', `import { Injectable } from '@nestjs/common';\nimport { EventBus } from '../bus/event-bus';\n\n@Injectable()\nexport class Restocker {\n  constructor(private readonly bus: EventBus) {}\n\n${RESTOCK.replace('this.bus.publish', call)}}\n`);
  swap('catalog-api/src/app.module.ts', 'providers: [ItemsService,', 'providers: [ItemsService, Restocker,');
  swap('catalog-api/src/app.module.ts', "import { ItemsService }", "import { Restocker } from './items/restocker';\nimport { ItemsService }");
};
const sending = (name: string, channel: string, isFirst = true): string =>
  `${isFirst ? "import type { EventBus } from '../bus/event-bus';\n\n" : ''}export const ${name} = async (bus: EventBus, sku: string): Promise<void> => {\n  await bus.publish(${channel}, { type: 'STOCK_LOW', sku, remaining: 0 });\n};\n`;
const arrowPublish = (swap: Swap): void => swap(SERVICE, '  async list()', "  refill = async (sku: string): Promise<void> => {\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 0 });\n  };\n\n  async list()");
const ONE_OF_TWO = "this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 1 })";
const twoOnALine = (swap: Swap): void => swap(SERVICE, `if (remaining < 5) ${EVENT}`, `if (remaining < 5) await Promise.all([${ONE_OF_TWO}, this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 2 })]);`);
const twoInAMethod = (swap: Swap): void => swap(SERVICE, EVENT, `${EVENT}\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku: 'again', remaining });`);
const castsElsewhere = (swap: Swap): void => {
  secondPublish(swap);
  swap(CONTROLLER, '    return this.items.list();', ['one', 'two', 'three', 'four'].map((name) => `    (this.items as any).${name}();\n`).join('') + '    return this.items.list();');
};
/** What `take` does in place of its publish. */
const instead = (statement: string) => (swap: Swap): void => swap(SERVICE, `if (remaining < 5) ${EVENT}`, statement === '' ? '' : `if (remaining < 5) ${statement}`);
const helper = (name: string, body: string): string => `  private async ${name}(sku: string, remaining: number): Promise<void> {\n    ${body}\n  }\n\n`;
const withHelper = (name: string, body: string) => (swap: Swap): void => swap(SERVICE, '  async list()', `${helper(name, body)}  async list()`);
const announced = (body = EVENT) => (swap: Swap): void => {
  instead('await this.announce(sku, remaining);')(swap);
  withHelper('announce', body)(swap);
};
const CAST = EVENT.replace('this.bus.publish', '(this.bus as any).publish');
const NOTED = '    (this.stock as any).note(sku);\n';
const both = (...edits: Array<(swap: Swap) => void>) => (swap: Swap): void => edits.forEach((edit) => edit(swap));
/** The helper in a class of its own, of another file. */
const announcedElsewhere = (body: string) => (swap: Swap): void => {
  instead('await this.announcer.announce(sku, remaining);')(swap);
  write('announcer.ts', `import { Injectable } from '@nestjs/common';\nimport { EventBus } from '../bus/event-bus';\n\n@Injectable()\nexport class Announcer {\n  constructor(private readonly bus: EventBus) {}\n\n${helper('announce', body).replace('private ', '')}}\n`);
  swap(SERVICE, 'constructor(private readonly bus: EventBus)', 'constructor(private readonly bus: EventBus, private readonly announcer: Announcer)');
  swap(SERVICE, "import { EventBus }", "import { Announcer } from './announcer';\nimport { EventBus }");
  swap('catalog-api/src/app.module.ts', 'providers: [ItemsService,', 'providers: [ItemsService, Announcer,');
  swap('catalog-api/src/app.module.ts', "import { ItemsService }", "import { Announcer } from './items/announcer';\nimport { ItemsService }");
};
/** `take` calls `restock`, which publishes, beside its own publish. */
const callsRestock = (swap: Swap): void => {
  twoPublishesAndAGap(swap);
  swap(SERVICE, '    this.stock.set(sku, remaining);', '    this.stock.set(sku, remaining);\n    if (remaining < 0) await this.restock(sku);');
};
const READ_SHELF = `  private async readShelf(id: string): Promise<number> {\n${SHELF_CALL}  }\n\n`;
const shelfExtracted = (get = 'this.http.get') => (swap: Swap): void => swap(CLIENT, `  async shelf(id: string): Promise<number> {\n${SHELF_CALL}  }\n\n`, `  async shelf(id: string): Promise<number> {\n    return this.readShelf(id);\n  }\n\n${READ_SHELF.replace('this.http.get', get)}`);
const HANDLER = "  @Consumes('stock_events')\n  onStock(evt: StockEvent): void {";
const HANDED = "  @Consumes('stock_events')\n  handle(evt: StockEvent): void {\n    this.onStock(evt);\n  }\n\n  onStock(evt: StockEvent): void {";
const handlerWrapped = (swap: Swap): void => swap(ALERTS, HANDLER, HANDED);
const NO_ALERTS = ['catalog-api', 'storefront'];
/** The file of the service under another name, as `git mv` leaves it. */
const RENAMED = SERVICE.replace('items.service', 'stock.service');

const same = (edits: Record<string, (swap: Swap) => void>, codes: (name: string) => readonly [number, number]): Record<string, Row> =>
  Object.fromEntries(Object.entries(edits).map(([name, edit]) => [name, { was: codes(name)[0], now: codes(name)[1], edit }]));

const ROWS: Record<string, Row> = {
  // An event was never compared field by field; a body and an answer were, by their contract.
  ...same(GIVER_EDITS, (name) => (name.startsWith('an event') ? [0, 1] : [1, 1])),
  ...same(TAKER_EDITS, (name) => (name.startsWith('an event') ? [0, 1] : [1, 1])),
  ...same(HARMLESS_EDITS, () => [0, 0]),
  ...same(Object.fromEntries(Object.entries(UNREAD_EDITS).map(([name, [edit]]) => [name, edit])), () => [0, 2]),

  'a body the server no longer takes a required field of, still sent': {
    was: 0,
    now: 0,
    edit: (swap) => {
      swap(CONTROLLER, '  reason: string;', '');
      swap(CONTROLLER, 'body.reason', "''");
    },
  },
  'a body the server no longer takes an optional field of, still sent': {
    was: 0,
    now: 0,
    deployed: isOptional,
    edit: (swap) => {
      swap(CONTROLLER, '  reason?: string;', '');
      swap(CONTROLLER, 'body.reason', "''");
    },
  },
  'a body field the server requires, no longer sent': { was: 1, now: 1, deployed: sendsTwo, edit: sendsOne, says: /reason/ },
  'a body field the server does not require, no longer sent': {
    was: 0,
    now: 0,
    deployed: (swap) => {
      sendsTwo(swap);
      isOptional(swap);
    },
    edit: sendsOne,
  },
  'a body sent as an empty object': { was: 0, now: 1, edit: (swap) => swap(CLIENT, 'archive`, { reason }', 'archive`, {}'), says: /reason/ },

  'a comment beside a body nothing read before': { was: 0, now: 0, deployed: takenAsAny, edit: comment(CONTROLLER, 'interface ArchiveBody {'), says: /the fields of 1 crossing were not compared.*`PATCH \/items\/\{id\}\/archive body` in catalog-api src\/items\/items\.controller\.ts:\d+\. To have them compared/ },
  'a comment beside the caller of such a body': { was: 0, now: 0, deployed: takenAsAny, edit: comment(CLIENT, '@Injectable()'), says: /the fields of 1 crossing were not compared/ },
  'a body nothing read before, sent by a new name': { was: 0, now: 0, deployed: takenAsAny, edit: TAKER_EDITS['a body field sent by a new name'], says: /the fields of 1 crossing were not compared/ },
  'a body typed for the first time': { was: 0, now: 0, deployed: takenAsAny, edit: (swap) => swap(CONTROLLER, 'body: any', 'body: ArchiveBody') },
  'an event field removed that a consumer may hand on whole': {
    was: 0,
    now: 0,
    deployed: (swap) => swap(ALERTS, 'evt.sku', 'JSON.stringify(evt)'),
    edit: GIVER_EDITS['an event field removed'],
    says: /what the other end does with 1 changed field is not known, now or before this deploy: `[^`]*sku` in alerts-bot src\/stock\.alerts\.ts:\d+\. Read or send/,
  },

  'a field nothing sends, read by a consumer that read another such field before': {
    was: 0,
    now: 0,
    deployed: TAKER_EDITS['an event field read by a new name'],
    edit: (swap) => swap(ALERTS, 'evt.itemCode', "`${evt.itemCode} ${(evt as unknown as { batch: string }).batch}`"),
    says: /nothing seen here sends 1 field that what ships reads, though something not seen may add it on the way: `[^`]*batch` in alerts-bot/,
  },

  'a new publish to a channel that is not read': {
    was: 0,
    now: 0,
    edit: (swap) => swap(SERVICE, '    this.stock.delete(id);', "    this.stock.delete(id);\n    await this.bus.publish(id.trim(), { type: 'GONE' });"),
    says: /1 new place where a request, a route or a channel is not read, with nothing that was read there before: .*src\/items\/items\.service\.ts:\d+/,
  },
  'the only publish of a channel, its channel no longer read': { was: 1, now: 1, edit: channelUnread },
  'one of two publishes of a channel, its channel no longer read': { was: 0, now: 2, deployed: secondPublish, edit: channelUnread, says: LOST },
  'one of two publishes of a channel, on a bus cast to any': { was: 0, now: 2, deployed: secondPublish, edit: busUntyped, says: LOST },
  'the same, and a field the consumer reads dropped with it': {
    was: 0,
    now: 2,
    deployed: secondPublish,
    edit: (swap) => {
      busUntyped(swap);
      swap(SERVICE, "type: 'STOCK_LOW', sku, remaining }", "type: 'STOCK_LOW', remaining }");
    },
    says: LOST,
  },
  'one of two publishes of a channel, on a bus injected by a token': {
    was: 0,
    now: 2,
    deployed: publishInController,
    edit: (swap) => {
      swap(SERVICE, 'private readonly bus: EventBus', "@Inject('BUS') private readonly bus: { publish(channel: string, message: unknown): Promise<void> }");
      swap(SERVICE, 'import { Injectable }', 'import { Inject, Injectable }');
    },
    says: LOST,
  },
  'one of two publishes of a channel, its channel no longer read, in a renamed file': { was: 0, now: 2, deployed: secondPublish, edit: channelUnread, rename: true, says: LOST },
  'one of two publishes of a channel, on a bus cast to any, in a renamed file': { was: 0, now: 2, deployed: secondPublish, edit: busUntyped, rename: true, says: LOST },
  'one of two requests to a route, through a client cast to any': {
    was: 0,
    now: 2,
    deployed: secondRequest,
    edit: (swap) => swap(CLIENT, `this.http.get<Shelf>(${REQUEST})`, `(this.http as any).get(${REQUEST})`),
    says: LOST,
  },
  // Named by the join each loses, and so not listed again.
  'the only publish of a channel taken out': { was: 1, now: 1, edit: publishTakenOut },
  'a route somebody calls taken out': { was: 1, now: 1, edit: (swap) => swap(CONTROLLER, "  @Get(':id/shelf')\n", '') },
  'one of two publishes of a channel taken out':{ was: 0, now: 0, deployed: secondPublish, edit: publishTakenOut, says: PUBLISH_GONE },
  'one of two publishes of a channel, no longer read and with no gap': {
    was: 0,
    now: 0,
    deployed: secondPublish,
    edit: publishHidden,
    says: PUBLISH_GONE,
  },
  'one of two requests to a route taken out': {
    was: 0,
    now: 0,
    deployed: secondRequest,
    edit: (swap) => swap(CLIENT, SHELF_CALL, '    return Number(id);\n'),
    says: /1 crossing that runs is not in what ships.*: `storefront CatalogClient\.\w+` with `catalog-api ItemsController\.shelf`/,
  },
  'one of two publishes taken out, and a new gap in another file': {
    was: 0,
    now: 0,
    deployed: secondPublish,
    edit: (swap) => {
      publishTakenOut(swap);
      swap(CONTROLLER, 'constructor(private readonly items: ItemsService)', "constructor(private readonly items: ItemsService, @Inject('LEDGER') private readonly ledger: { add(id: string): void })");
      swap(CONTROLLER, 'import { Body,', 'import { Body, Inject,');
      swap(CONTROLLER, '    return this.items.list();', "    this.ledger.add('all');\n    return this.items.list();");
    },
    says: PUBLISH_GONE,
  },
  // Not told apart from a publish that is no longer read: the gap is where it was.
  'one of two publishes taken out, and a new gap in the same file': {
    was: 0,
    now: 2,
    deployed: secondPublish,
    edit: (swap) => {
      publishTakenOut(swap);
      innerGap(swap);
    },
    says: LOST,
  },
  'a file renamed, everything in it still read': { was: 0, now: 0, deployed: secondPublish, edit: () => {}, rename: true },
  'a file renamed, everything in it still read, and a new gap in it': { was: 0, now: 0, deployed: secondPublish, edit: innerGap, rename: true, says: /new gaps? inside a service/ },
  'a method renamed, its publish still read': {
    was: 0,
    now: 0,
    deployed: secondPublish,
    edit: (swap) => swap(SERVICE, 'async restock(', 'async refill('),
  },
  'the method of a consumer renamed': { was: 0, now: 0, edit: (swap) => swap(ALERTS, 'onStock(', 'onStockLow(') },
  'the method of a request renamed': { was: 0, now: 0, deployed: secondRequest, edit: (swap) => swap(CLIENT, 'async shelfAgain(', 'async shelfOnceMore(') },
  'lines that moved': { was: 0, now: 0, deployed: secondPublish, edit: (swap) => swap(SERVICE, '@Injectable()', '// One.\n// Two.\n@Injectable()') },
  'lines that moved, and a new gap beside two publishes': {
    was: 0,
    now: 0,
    deployed: secondPublish,
    edit: (swap) => {
      swap(SERVICE, '@Injectable()', '// One.\n// Two.\n@Injectable()');
      innerGap(swap);
    },
    says: /new gaps? inside a service/,
  },
  // A crossing has two ends: a channel with one is not one, whatever comes or goes there.
  'the first consumer of a channel': { was: 0, now: 0, edit: () => {}, runs: NO_ALERTS, ships: ['alerts-bot'] },
  'the first consumer of a channel, and a new gap in the file that publishes': { was: 0, now: 0, edit: innerGap, runs: NO_ALERTS, ships: ['catalog-api', 'alerts-bot'] },
  'a publish nobody listens to taken out, and a new gap in its file': {
    was: 0,
    now: 0,
    edit: (swap) => {
      publishTakenOut(swap);
      innerGap(swap);
    },
    runs: NO_ALERTS,
  },
  'the method of a consumer renamed, on a channel with no known producer': { was: 1, now: 1, deployed: publishTakenOut, edit: (swap) => swap(ALERTS, 'onStock(', 'onStockLow(') },

  // One end under another name is the crossing it was, and a gap in it the gap it was.
  'a method renamed that holds an old gap': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: takeRenamed },
  'a class renamed that holds an old gap': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: classRenamed },
  'a class and its file renamed, holding an old gap': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: classRenamed, rename: true },
  'a class renamed, one of its two publishes on a bus cast to any': {
    was: 0,
    now: 2,
    deployed: twoPublishesAndAGap,
    edit: (swap) => {
      busUntyped(swap);
      classRenamed();
    },
  },
  'a method renamed, its publish on a bus cast to any': {
    was: 0,
    now: 2,
    deployed: secondPublish,
    edit: (swap) => {
      busUntyped(swap);
      takeRenamed();
    },
  },
  'a method renamed, its publish on a bus cast to any, and another new method that publishes': {
    was: 0,
    now: 2,
    deployed: secondPublish,
    edit: (swap) => {
      busUntyped(swap);
      takeRenamed();
      swap(SERVICE, '  async list()', publishingMethod('announce'));
    },
  },
  'both ends of a crossing renamed at once': {
    was: 0,
    now: 0,
    deployed: twoPublishesAndAGap,
    edit: (swap) => {
      takeRenamed();
      swap(ALERTS, 'onStock(', 'onStockLow(');
    },
  },
  'a method moved to another class, in a new file': { was: 0, now: 0, deployed: secondPublish, edit: restockMoved('this.bus.publish') },
  'a method moved to another class in a new file, its publish on a bus cast to any': { was: 0, now: 2, deployed: secondPublish, edit: restockMoved('(this.bus as any).publish') },
  'a publish no longer read and with no gap, while another method gains one to the same consumer': {
    was: 0,
    now: 0,
    deployed: secondPublish,
    edit: (swap) => {
      publishHidden(swap);
      swap(SERVICE, '  async list()', publishingMethod('announce'));
    },
  },

  'the same, on a bus cast to any': {
    was: 0,
    now: 2,
    deployed: secondPublish,
    edit: (swap) => {
      busUntyped(swap);
      swap(SERVICE, '  async list()', publishingMethod('announce'));
    },
  },

  // Functions of one name in two files are two.
  'functions of one name in two files, one of them publishing to a channel that is not read': {
    was: 0,
    now: 2,
    deployed: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('send', "'stock_events'"));
    },
    edit: () => write('a.ts', sending('send', 'sku.trim()')),
  },
  'functions of one name in two files, the publish of one taken out': {
    was: 0,
    now: 0,
    deployed: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('send', "'stock_events'"));
    },
    edit: () => write('a.ts', 'export const send = (): string => "";\n'),
  },
  'functions of one name in two files, the publish of the other one taken out': {
    was: 0,
    now: 0,
    deployed: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('send', "'stock_events'"));
    },
    edit: () => write('b.ts', 'export const send = (): string => "";\n'),
  },

  // A crossing that a method hands over to one it calls is still there, and one it called takes nobody's place.
  'a publish moved into a method of its own': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: announced() },
  'a publish moved into a method of its own, with the old gap of its method': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(announced(`(this.stock as any).note(sku);\n    ${EVENT}`), (swap) => swap(SERVICE, `    this.stock.set(sku, remaining);\n${NOTED}`, '    this.stock.set(sku, remaining);\n')) },
  'a publish moved into a method of its own, and a new gap in another method': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(announced(), (swap) => swap(SERVICE, '    return id;', '    (this.stock as any).peek(id);\n    return id;')) },
  'two publishes merged into one method that both call': {
    was: 0,
    now: 0,
    deployed: twoPublishesAndAGap,
    edit: both((swap) => swap(SERVICE, RESTOCK, '  async restock(sku: string): Promise<void> {\n    await this.announce(sku, 0);\n  }\n\n'), announced()),
  },
  'a publish moved into a method of another class': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: announcedElsewhere(EVENT) },
  'a publish moved two calls down': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(instead('await this.notice(sku, remaining);'), withHelper('notice', 'await this.announce(sku, remaining);'), withHelper('announce', EVENT)) },
  'a publish moved back into the method that called for it': {
    was: 0,
    now: 0,
    deployed: both(twoPublishesAndAGap, announced()),
    edit: (swap) => {
      swap(SERVICE, helper('announce', EVENT), '');
      swap(SERVICE, 'await this.announce(sku, remaining);', EVENT);
    },
  },
  'a publish moved back into one of the two methods that called for it': {
    was: 0,
    now: 0,
    deployed: both(twoPublishesAndAGap, announced(), (swap) => swap(SERVICE, '    return id;', '    await this.announce(id, 0);\n    return id;')),
    edit: (swap) => {
      swap(SERVICE, helper('announce', EVENT), '');
      swap(SERVICE, '    await this.announce(id, 0);\n', '');
      swap(SERVICE, 'await this.announce(sku, remaining);', EVENT);
    },
  },
  'a request moved into a method of its own': { was: 0, now: 0, deployed: secondRequest, edit: shelfExtracted() },
  'a request moved into a method of its own, through a client cast to any': { was: 0, now: 2, deployed: secondRequest, edit: shelfExtracted('(this.http as any).get') },
  'a consumer that hands on to the method that was it': { was: 0, now: 0, edit: (swap) => swap(ALERTS, HANDLER, HANDED) },
  'a consumer left out, the method it handed on to in its place': { was: 0, now: 0, deployed: (swap) => swap(ALERTS, HANDLER, HANDED), edit: (swap) => swap(ALERTS, HANDED, HANDLER) },

  'a publish taken out of a method that calls another which published before': { was: 0, now: 0, deployed: callsRestock, edit: publishTakenOut },
  'the same, and the handler wrapped in a new one in the same deploy': { was: 0, now: 0, deployed: callsRestock, edit: both(publishTakenOut, handlerWrapped) },
  'the same with the publish on a bus cast to any': { was: 0, now: 2, deployed: callsRestock, edit: both(busUntyped, handlerWrapped) },
  'a publish moved into a method of its own, and the handler wrapped in a new one': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(announced(), handlerWrapped) },
  'a publish moved into a method of its own, on a bus cast to any': { was: 0, now: 2, deployed: twoPublishesAndAGap, edit: announced(CAST) },
  'a publish moved into a method of another class, on a bus cast to any': { was: 0, now: 2, deployed: twoPublishesAndAGap, edit: announcedElsewhere(CAST) },
  'a publish on a bus cast to any, in a method that now calls another which publishes': {
    was: 0,
    now: 2,
    deployed: twoPublishesAndAGap,
    edit: both(busUntyped, withHelper('announce', EVENT), (swap) => swap(SERVICE, NOTED, `${NOTED}    await this.announce(sku, remaining);\n`)),
  },
  'a publish moved into a method of its own, to another channel': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: announced(EVENT.replace('stock_events', 'shelf_events')) },
  'a publish taken out, and a new method that publishes and is not called': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(publishTakenOut, withHelper('announce', EVENT)) },
  'two publishes of one method, one moved into a method of its own and one taken out': {
    was: 0,
    now: 0,
    deployed: both(secondPublish, twoInAMethod),
    edit: both((swap) => swap(SERVICE, "\n    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku: 'again', remaining });", ''), announced()),
  },
  'a publish moved into a method of its own, and a method that published removed': { was: 0, now: 0, deployed: twoPublishesAndAGap, edit: both(announced(), (swap) => swap(SERVICE, RESTOCK, '')) },

  'functions of one name in two files, one of them renamed': {
    was: 0,
    now: 0,
    deployed: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('send', "'stock_events'"));
    },
    edit: () => write('a.ts', sending('post', "'stock_events'")),
  },
  'a file split in two': {
    was: 0,
    now: 0,
    deployed: () => write('a.ts', sending('send', "'stock_events'") + sending('sendAgain', "'stock_events'", false)),
    edit: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('sendAgain', "'stock_events'"));
    },
  },
  'a file split in two, the channel of what moved no longer read': {
    was: 0,
    now: 2,
    deployed: () => write('a.ts', sending('send', "'stock_events'") + sending('sendAgain', "'stock_events'", false)),
    edit: () => {
      write('a.ts', sending('send', "'stock_events'"));
      write('b.ts', sending('sendAgain', 'sku.trim()'));
    },
  },

  'an arrow handler that publishes renamed': { was: 0, now: 0, deployed: arrowPublish, edit: (swap) => swap(SERVICE, 'refill = async', 'topUp = async') },
  'an arrow handler that publishes, on a bus cast to any': { was: 0, now: 2, deployed: arrowPublish, edit: (swap) => swap(SERVICE, 'await this.bus.publish', 'await (this.bus as any).publish') },

  'two publishes on one line, moved': { was: 0, now: 0, deployed: twoOnALine, edit: (swap) => swap(SERVICE, '@Injectable()', '// One.\n@Injectable()') },
  'two publishes on one line, one of them on a bus cast to any': { was: 0, now: 2, deployed: twoOnALine, edit: (swap) => swap(SERVICE, "[this.bus.publish('stock_events'", "[(this.bus as any).publish('stock_events'") },
  'two publishes on one line, one of them taken out': { was: 0, now: 0, deployed: twoOnALine, edit: (swap) => swap(SERVICE, `[${ONE_OF_TWO}, `, '[') },

  // The second of the two is excused, and never stands for the first.
  'two publishes in one method, the second excused, the first on a bus cast to any': { was: 0, now: 2, deployed: twoInAMethod, excuse: "sku: 'again'", edit: busUntyped },
  'the same, a line further down': {
    was: 0,
    now: 2,
    deployed: twoInAMethod,
    excuse: "sku: 'again'",
    edit: (swap) => {
      busUntyped(swap);
      swap(SERVICE, '@Injectable()', '// One.\n@Injectable()');
    },
  },
  'two publishes in one method, the second excused and on a bus cast to any': {
    was: 0,
    now: 0,
    deployed: twoInAMethod,
    excuse: "sku: 'again'",
    edit: (swap) => swap(SERVICE, "this.bus.publish('stock_events', { type: 'STOCK_LOW', sku: 'again'", "(this.bus as any).publish('stock_events', { type: 'STOCK_LOW', sku: 'again'"),
  },

  // The reader folds the calls it cannot follow into one row for a repository, under the first of its files.
  'one of two publishes on a bus cast to any, in a repository with other such calls': { was: 0, now: 2, deployed: castsElsewhere, edit: busUntyped },
  'the same, while one of the other calls goes': {
    was: 0,
    now: 2,
    deployed: castsElsewhere,
    edit: (swap) => {
      busUntyped(swap);
      swap(CONTROLLER, '    (this.items as any).one();\n', '');
    },
  },
  'one of two publishes taken out, in a repository with other such calls': { was: 0, now: 0, deployed: castsElsewhere, edit: publishTakenOut },

  'a feature removed together with its consumer': {
    was: 0,
    now: 0,
    edit: (swap) => {
      publishTakenOut(swap);
      swap(ALERTS, "  @Consumes('stock_events')\n", '');
    },
  },
  'a class and a consumer renamed, a publish taken out and lines moved, at once': {
    was: 0,
    now: 0,
    deployed: (swap) => {
      twoPublishesAndAGap(swap);
      swap(SERVICE, '  async findOne(', publishingMethod('announce', '  async findOne('));
    },
    edit: (swap) => {
      swap(SERVICE, "    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 1 });\n", '');
      swap(SERVICE, '@Injectable()', '// One.\n@Injectable()');
      swap(ALERTS, 'onStock(', 'onStockLow(');
      classRenamed();
    },
    rename: true,
  },
  'the same, and another publish on a bus cast to any': {
    was: 0,
    now: 2,
    deployed: (swap) => {
      twoPublishesAndAGap(swap);
      swap(SERVICE, '  async findOne(', publishingMethod('announce', '  async findOne('));
    },
    edit: (swap) => {
      busUntyped(swap);
      swap(SERVICE, "    await this.bus.publish('stock_events', { type: 'STOCK_LOW', sku, remaining: 1 });\n", '');
      swap(SERVICE, '@Injectable()', '// One.\n@Injectable()');
      swap(ALERTS, 'onStock(', 'onStockLow(');
      classRenamed();
    },
    rename: true,
  },
  'a new request to an address that is not read': {
    was: 0,
    now: 0,
    edit: (swap) => swap(CLIENT, '  async item(', '  async any(url: string): Promise<void> {\n    await firstValueFrom(this.http.get<string>(url));\n  }\n\n  async item('),
    says: /1 new place where a request/,
  },
  'a new request whose body is not read': {
    was: 0,
    now: 0,
    edit: (swap) => swap(CLIENT, '  async item(', "  async take(id: string, text: string): Promise<void> {\n    await firstValueFrom(this.http.post(`${this.config.get('CATALOG_API_URL')}/items/${id}/take`, JSON.parse(text)));\n  }\n\n  async item("),
    says: /the fields of 1 crossing were not compared.*take body/,
  },
  'a request, its address no longer read':{ was: 1, now: 1, edit: (swap) => swap(CLIENT, REQUEST, 'id') },
  'a new request to a route nothing deployed serves': {
    was: 1,
    now: 1,
    edit: (swap) => swap(CLIENT, '  async item(', "  async gone(): Promise<void> {\n    await firstValueFrom(this.http.get<string>(`${this.config.get('CATALOG_API_URL')}/no-such-route`));\n  }\n\n  async item("),
  },
  'a new route whose path is not read': {
    was: 0,
    now: 0,
    edit: (swap) => swap(CONTROLLER, "  @Get(':id')", "  @Get(process.env['EXTRA_PATH'] as string)\n  extra(): void {}\n\n  @Get(':id')"),
  },
  'a route somebody calls, its path no longer read': { was: 1, now: 1, edit: (swap) => swap(CONTROLLER, "@Get(':id/shelf')", "@Get(process.env['SHELF_PATH'] as string)") },
  'a new gap inside a service': {
    was: 0,
    now: 0,
    edit: innerGap,
    says: /new gaps? inside a service, which do(?:es)? not decide this answer/,
  },
};

let project: Crossings;
let pins: string[] = [];
const quiet = { out(): void {}, err(): void {}, tty: false };
const config = (): { contracts?: unknown } => JSON.parse(readFileSync(project.config, 'utf8')) as { contracts?: unknown };
const ignoring = (ignoreEdges: string[]): void => writeFileSync(project.config, JSON.stringify({ ...config(), contracts: { ignoreEdges } }));
const commitAll = (): void =>
  CROSSING_SERVICES.forEach((service) => {
    project.git(service, 'add', '-A');
    project.git(service, 'commit', '-qm', 'deployed', '--allow-empty');
  });
/** The key `contracts.ignoreEdges` takes for the publish on the line that holds these words. */
const keyAt = (words: string): string => {
  const lines = readFileSync(join(project.root, SERVICE), 'utf8').split('\n');
  const at = lines.findIndex((line) => line.includes(words));
  const call = Math.max(lines[at]!.indexOf('(this.bus'), lines[at]!.indexOf('this.bus'));
  return `producer:catalog-api#src/items/items.service.ts:${at + 1}:${call + 1}|emits|consumer:alerts-bot#src/stock.alerts.ts:StockAlerts.onStock`;
};
/** What the answer says of the pins it was given, in every row alike. */
const ABOUT_PINS = /^\S+: HEAD from --pin, in place of v1|is not deployed here yet: read on the candidate side only$/;

/** What 0.8.1 exits with on the same project, where it is here to ask. */
const earlier = (args: readonly string[], was: number): number => {
  if (EARLIER === undefined) return was;
  return spawnSync(process.execPath, [EARLIER, ...args, '--config', project.config], { cwd: project.root, encoding: 'utf8' }).status ?? -1;
};
const flags = (name: string, values: readonly string[]): string[] => values.flatMap((value) => [name, value]);

beforeAll(() => {
  project = makeCrossings('check-exit-codes');
}, 60_000);
afterEach(() => {
  pins = [];
  CROSSING_SERVICES.forEach((service) => project.git(service, 'reset', '-q', '--hard', 'v1'));
  project.git('catalog-api', 'clean', '-fdq');
  const { contracts: _excused, ...rest } = config();
  writeFileSync(project.config, JSON.stringify(rest));
});
afterAll(() => project.remove());

describe('the exit code of check --env, 0.8.1 and now', { timeout: 120_000 }, () => {
  it.each(Object.entries(ROWS).map(([name, row]) => [name, row.was, row.now, row] as const))('%s: %i, now %i', async (name, was, now, row) => {
    if (row.deployed !== undefined) {
      row.deployed(project.swap);
      commitAll();
    }
    if (row.deployed !== undefined || row.runs !== undefined) pins = (row.runs ?? CROSSING_SERVICES).map((service) => `${service}=HEAD`);
    const excused = row.excuse === undefined ? [] : [keyAt(row.excuse)];
    row.edit(project.swap);
    if (row.excuse !== undefined) ignoring([...excused, keyAt(row.excuse)]);
    if (row.rename === true) {
      renameSync(join(project.root, SERVICE), join(project.root, RENAMED));
      for (const file of [CONTROLLER, 'catalog-api/src/app.module.ts']) project.swap(file, '/items.service', '/stock.service');
    }
    const env = row.runs === undefined ? 'prod' : 'stage';
    const ships = row.ships === undefined ? {} : { service: row.ships };
    expect(earlier(['check', '--env', env, '--no-cache', ...flags('--pin', pins), ...flags('--service', row.ships ?? [])], was)).toBe(was);
    const run = await runCheck({ config: project.config, env: [env], environ: {}, pin: pins, ...ships }, quiet);
    const { undecided, notes } = run.sections[0]!.report.verdict;
    const told = [...undecided.map((refusal) => refusal.message), ...notes].filter((note) => !ABOUT_PINS.test(note));
    // All of it, so that a note too many is seen as well as one too few.
    expect([run.exitCode, told]).toEqual([now, TOLD[name] ?? []]);
    expect(run.text).toMatch(row.says ?? /./);
  });
});

describe('the exit code of a --head, 0.8.1 and now', { timeout: 120_000 }, () => {
  const PINNED = ['catalog-api=v1', 'storefront=v1'];
  const onBranch = (edit: (swap: Swap) => void): void => {
    project.git('alerts-bot', 'checkout', '-q', '-B', 'feature');
    edit(project.swap);
    project.git('alerts-bot', 'commit', '-qam', 'feature', '--allow-empty');
    project.git('alerts-bot', 'checkout', '-q', 'main');
  };
  const checkHead = async (head: string, was: number): Promise<{ exit: number; text: string }> => {
    expect(earlier(['check', '--env', 'stage', '--head', head, '--no-cache', ...flags('--pin', PINNED)], was)).toBe(was);
    const run = await runCheck({ config: project.config, env: ['stage'], environ: {}, pin: PINNED, head }, quiet);
    return { exit: run.exitCode, text: run.text };
  };

  it('no service has: 0, now 2', async () => {
    const { exit, text } = await checkHead('no-such-branch', 0);
    expect(exit).toBe(2);
    expect(text).toContain('--head no-such-branch does not resolve in any service: catalog-api, storefront, alerts-bot');
  });

  it('only a service that is not deployed has: 0, now 0, as its first deployment', async () => {
    onBranch(() => {});
    const { exit, text } = await checkHead('feature', 0);
    expect(exit).toBe(0);
    expect(text).toContain('no service that runs here has feature; alerts-bot, which is not deployed here yet, has: a first deployment');
    expect(text).toMatch(/moving: .*alerts-bot/);
  });

  it('only a service that is not deployed has, and it reads what nothing sends: 0, now 0 with a note, as nothing that runs loses it', async () => {
    onBranch(TAKER_EDITS['an event field newly required']);
    const { exit, text } = await checkHead('feature', 0);
    expect(exit).toBe(0);
    expect(text).toMatch(/nothing that runs sends 1 field read by a service that takes the message or the answer for the first time: `send stock_events payload\.batch` in alerts-bot src\/stock\.alerts\.ts:\d+\. Deploy what sends it first/);
    expect(text).not.toMatch(/is not known|by name/);
  });

  it('no service has, asked of diff --env: 0, now 2', async () => {
    expect(earlier(['diff', '--env', 'prod', 'no-such-branch', '--no-cache'], 0)).toBe(0);
    await expect(runDiff('no-such-branch', undefined, { config: project.config, env: 'prod', environ: {} }, quiet)).rejects.toMatchObject({ code: 2 });
  });
});

describe('a boundary that is excused decides nothing', { timeout: 120_000 }, () => {
  let keys: string[] = [];
  /** The keys `contracts.ignoreEdges` takes, as the contracts of the same project name them. */
  const keysOf = (type: string, end: string): string[] => keys.filter((key) => key.split('|')[1] === type && key.includes(end));

  beforeAll(() => {
    execFileSync(process.execPath, [CLI, 'build', '--config', project.config], { cwd: project.root, stdio: 'pipe' });
    const graph = JSON.parse(readFileSync(join(project.root, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph;
    keys = [...new Set(excusedBoundaries(graph).map(({ exchange }) => exchange.edgeKey))];
  }, 60_000);

  const EXCUSED: ReadonlyArray<readonly [name: string, edit: (swap: Swap) => void, type: string, end: string, unexcused: number]> = [
    ['an event field renamed', GIVER_EDITS['an event field renamed'], 'emits', 'alerts-bot', 1],
    ['an event field newly required', TAKER_EDITS['an event field newly required'], 'emits', 'alerts-bot', 1],
    ['a body field renamed', GIVER_EDITS['a body field renamed'], 'http_calls', 'archive', 1],
    ['a body taken as any', UNREAD_EDITS['a body taken as any'][0], 'http_calls', 'archive', 2],
    ['an answer given as any', UNREAD_EDITS['an answer given as any'][0], 'http_calls', 'shelf', 2],
    ['a body sent as anything', UNREAD_EDITS['a body sent as anything'][0], 'http_calls', 'archive', 2],
  ];
  it.each(EXCUSED)('%s', async (_name, edit, type, end, unexcused) => {
    edit(project.swap);
    const exit = async (): Promise<number> => (await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet)).exitCode;
    const mine = keysOf(type, end);
    expect(mine).toHaveLength(1);
    // Another boundary excused changes nothing of this one.
    ignoring(keys.filter((key) => !mine.includes(key)));
    expect(await exit()).toBe(unexcused);
    ignoring(mine);
    expect(await exit()).toBe(0);
  });
});
