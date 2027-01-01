/**
 * Everything `check --env` says of a row of `check-exit-codes.test.ts` beside
 * its reasons: the refusals, then the notes. A row that is not here says nothing.
 */
const ITEMS = 'src/items/items.service.ts';
const CONTROLLER = 'src/items/items.controller.ts';
const CLIENT = 'src/catalog.client.ts';

const published = (method: string, at: string): string => `\`catalog-api ${method}\` with \`alerts-bot StockAlerts.onStock\` (catalog-api ${at})`;
const SHELF = `\`storefront CatalogClient.shelf\` with \`catalog-api ItemsController.shelf\` (storefront ${CLIENT}:25)`;
const lost = (crossing: string, gap: string): string => `${crossing} was read in what runs and is not in what ships, and a new gap may be the place: ${gap}`;
const gone = (crossing: string): string => `1 crossing that runs is not in what ships, taken out or no longer read: ${crossing}`;
const inside = (gap: string): string => `1 new gap inside a service, which does not decide this answer though \`what_changed\` does not say \`safe\` past it: ${gap}`;
const unread = (gap: string): string => `1 new place where a request, a route or a channel is not read, with nothing that was read there before: ${gap}. It was not checked against what runs`;
const untyped = (at: string): string =>
  `the fields of 1 crossing were not compared, since no type was read there before this deploy either: ${at}. To have them compared, give the body, the answer or the event a declared type at both ends`;
const typeLost = (at: string, other: string): string => `the type of ${at} was read in what runs and is not in what ships, so its fields were not compared with ${other}`;
const BELOW = '1 new contract finding below error, in the document and not counted';

const cast = (at: string): string => `call-dynamic-receiver in catalog-api ${at}`;
const dynamic = (at: string): string => `channel-dynamic in catalog-api ${at}`;
const token = (at: string): string => `di-token-unknown in catalog-api ${at}`;
const take = (line: number): string => published('ItemsService.take', `${ITEMS}:${line}`);
const ARCHIVE = '`PATCH /items/{id}/archive body`';

export const TOLD: Readonly<Record<string, readonly string[]>> = {
  'a body field renamed': [BELOW],
  'an answer field renamed': [BELOW],
  'a body field sent by a new name': [BELOW],
  'an answer field read by a new name': [BELOW],
  'an answer field added': [BELOW],
  'a body taken as any': [typeLost(`${ARCHIVE} in catalog-api ${CONTROLLER}:32`, 'storefront')],
  'an answer given as any': [typeLost(`\`GET /items/{id}/shelf response\` in catalog-api ${CONTROLLER}:27`, 'storefront')],
  'a body sent as anything': [typeLost(`${ARCHIVE} in storefront ${CLIENT}:35`, 'catalog-api')],
  'a body the server no longer takes a required field of, still sent': [BELOW],
  'a body the server no longer takes an optional field of, still sent': [BELOW],
  'a comment beside a body nothing read before': [untyped(`${ARCHIVE} in catalog-api ${CONTROLLER}:33`)],
  'a comment beside the caller of such a body': [untyped(`${ARCHIVE} in catalog-api ${CONTROLLER}:32`)],
  'a body nothing read before, sent by a new name': [untyped(`${ARCHIVE} in catalog-api ${CONTROLLER}:32`)],
  'an event field removed that a consumer may hand on whole': [
    'what the other end does with 1 changed field is not known, now or before this deploy: `send stock_events payload.sku` in alerts-bot src/stock.alerts.ts:16. Read or send fields by name there to have them compared',
  ],
  'a field nothing sends, read by a consumer that read another such field before': [
    'nothing seen here sends 1 field that what ships reads, though something not seen may add it on the way: `send stock_events payload.batch` in alerts-bot src/stock.alerts.ts:16',
  ],

  'a new publish to a channel that is not read': [unread(dynamic(`${ITEMS}:20`))],
  'the only publish of a channel, its channel no longer read': [`not compared: ${lost(take(27), dynamic(`${ITEMS}:27`))}`],
  'one of two publishes of a channel, its channel no longer read': [lost(take(31), dynamic(`${ITEMS}:31`))],
  'one of two publishes of a channel, on a bus cast to any': [lost(take(31), cast(`${ITEMS}:31`))],
  'the same, and a field the consumer reads dropped with it': [lost(take(31), cast(`${ITEMS}:31`))],
  'one of two publishes of a channel, on a bus injected by a token': [lost(take(27), token(`${ITEMS}:8`))],
  'one of two publishes of a channel, its channel no longer read, in a renamed file': [lost(take(31), dynamic('src/items/stock.service.ts:31'))],
  'one of two publishes of a channel, on a bus cast to any, in a renamed file': [lost(take(31), cast('src/items/stock.service.ts:31'))],
  'one of two requests to a route, through a client cast to any': [lost(SHELF, `call-dynamic-receiver in storefront ${CLIENT}:25`)],
  'one of two publishes of a channel taken out': [gone(take(31))],
  'one of two publishes of a channel, no longer read and with no gap': [gone(take(31))],
  'one of two requests to a route taken out': [gone(SHELF)],
  'one of two publishes taken out, and a new gap in another file': [gone(take(31)), inside(token(`${CONTROLLER}:15`))],
  'one of two publishes taken out, and a new gap in the same file': [lost(take(31), token(`${ITEMS}:8`))],
  'a file renamed, everything in it still read, and a new gap in it': [inside(token('src/items/stock.service.ts:8'))],
  'lines that moved, and a new gap beside two publishes': [inside(token(`${ITEMS}:10`))],

  'the first consumer of a channel, and a new gap in the file that publishes': [inside(token(`${ITEMS}:8`))],
  'a publish nobody listens to taken out, and a new gap in its file': [inside(token(`${ITEMS}:8`))],

  'a class renamed, one of its two publishes on a bus cast to any': [lost(take(32), cast(`${ITEMS}:32`))],
  'a method renamed, its publish on a bus cast to any': [lost(take(31), cast(`${ITEMS}:31`))],
  'a method renamed, its publish on a bus cast to any, and another new method that publishes': [lost(take(31), cast(`${ITEMS}:35`))],
  'a method moved to another class in a new file, its publish on a bus cast to any': [lost(published('ItemsService.restock', `${ITEMS}:11`), cast('src/items/restocker.ts:9'))],
  'a publish no longer read and with no gap, while another method gains one to the same consumer': [gone(take(31))],
  'the same, on a bus cast to any': [lost(take(31), cast(`${ITEMS}:35`))],

  'functions of one name in two files, one of them publishing to a channel that is not read': [lost(published('send', 'src/items/a.ts:4'), dynamic('src/items/a.ts:4'))],
  'functions of one name in two files, the publish of one taken out': [gone(published('send', 'src/items/a.ts:4'))],
  'functions of one name in two files, the publish of the other one taken out': [gone(published('send', 'src/items/b.ts:4'))],

  'a publish moved into a method of its own, and a new gap in another method': [inside(cast(`${ITEMS}:23`))],
  'a publish moved back into one of the two methods that called for it': [gone(published('ItemsService.announce', `${ITEMS}:15`))],
  'a request moved into a method of its own, through a client cast to any': [lost(SHELF, `call-dynamic-receiver in storefront ${CLIENT}:29`)],
  'a publish taken out of a method that calls another which published before': [gone(take(33))],
  'the same, and the handler wrapped in a new one in the same deploy': [gone(take(33))],
  'the same with the publish on a bus cast to any': [lost(take(33), cast(`${ITEMS}:33`))],
  'a publish moved into a method of its own, on a bus cast to any': [lost(take(32), cast(`${ITEMS}:15`))],
  'a publish moved into a method of another class, on a bus cast to any': [lost(take(32), cast('src/items/announcer.ts:9'))],
  'a publish on a bus cast to any, in a method that now calls another which publishes': [lost(take(32), cast(`${ITEMS}:37`))],
  'a publish moved into a method of its own, to another channel': [gone(take(32))],
  'a publish taken out, and a new method that publishes and is not called': [gone(take(32))],
  'two publishes of one method, one moved into a method of its own and one taken out': [gone(take(32))],
  'a publish moved into a method of its own, and a method that published removed': [gone(published('ItemsService.restock', `${ITEMS}:11`))],
  'a file split in two, the channel of what moved no longer read': [lost(published('sendAgain', 'src/items/a.ts:7'), dynamic('src/items/b.ts:4'))],

  'an arrow handler that publishes, on a bus cast to any': [lost(published('ItemsService.refill', `${ITEMS}:11`), cast(`${ITEMS}:11`))],
  'two publishes on one line, one of them on a bus cast to any': [lost(take(27), cast(`${ITEMS}:27`))],
  'two publishes on one line, one of them taken out': [gone(take(27))],
  'two publishes in one method, the second excused, the first on a bus cast to any': [lost(take(27), cast(`${ITEMS}:27`))],
  'the same, a line further down': [lost(take(27), cast(`${ITEMS}:28`))],
  'two publishes in one method, the second excused and on a bus cast to any': [inside(cast(`${ITEMS}:28`))],

  'one of two publishes on a bus cast to any, in a repository with other such calls': [lost(take(31), cast(ITEMS))],
  'the same, while one of the other calls goes': [lost(take(31), cast(ITEMS))],
  'one of two publishes taken out, in a repository with other such calls': [gone(take(31))],

  'a feature removed together with its consumer': [gone(take(27))],
  'a class and a consumer renamed, a publish taken out and lines moved, at once': [gone(published('ItemsService.announce', `${ITEMS}:19`))],
  'the same, and another publish on a bus cast to any': [lost(take(36), cast('src/items/stock.service.ts:36')), gone(published('ItemsService.announce', `${ITEMS}:19`))],

  'a new request to an address that is not read': [unread(`dynamic-http-url in storefront ${CLIENT}:30`)],
  'a new request whose body is not read': [untyped(`\`POST /items/{id}/take body\` in storefront ${CLIENT}:30`)],
  'a request, its address no longer read': [`not compared: ${lost(SHELF, `dynamic-http-url in storefront ${CLIENT}:25`)}`],
  'a new route whose path is not read': [unread(`route-path-dynamic in catalog-api ${CONTROLLER}:22`)],
  'a route somebody calls, its path no longer read': [`not compared: ${lost(SHELF, `route-path-dynamic in catalog-api ${CONTROLLER}:27`)}`],
  'a new gap inside a service': [inside(token(`${ITEMS}:8`))],
};
