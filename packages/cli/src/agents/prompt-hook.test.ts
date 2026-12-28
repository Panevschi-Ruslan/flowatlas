import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { GraphEdge, GraphNode } from '@flowatlas/core';
import { createFlowatlasServer } from '@flowatlas/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { isWhole, MAX_ASKS, renderCards, saysNothing } from './card-render.js';
import { promptHookCommand, withoutPromptHook, withPromptHook, withSearchHook } from '../commands/agents.js';
import { cardNamesOf, readCardNamesAt, routeKey, type CardIndex } from './card-names.js';
import { ageSaid, callSaid, CARDS_SEEN_FILE, channelShape, CONTRACT, MAX_CARD_CHARS, MAX_WHOLE_CARD_CHARS, planCards, type CardCall, type PlannedCard, calledAt, promptCard, promptHookOutput, ruledOut, runPromptHook } from './prompt-hook.js';

/**
 * Prompt cards (P386): the matching against a hand-made index, and the whole
 * hook against the built `prompt-cards` fixture, copied so the session file it
 * writes stays out of the fixture.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const BUILT = join(ROOT, 'fixtures', 'prompt-cards', '.flowatlas');
const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-cards-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const INDEX: CardIndex = {
  cardNamesFormatVersion: 1,
  builtAt: '2026-01-01T00:00:00.000Z',
  services: [
    { name: 'shop-api', folder: 'api' },
    { name: 'stock-api', folder: 'stock' },
  ],
  names: [
    { text: '/api/orders/:param', kind: 'route', id: 'route-get', service: 'shop-api', verb: 'GET' },
    { text: '/api/orders/:param', kind: 'route', id: 'route-delete', service: 'shop-api', verb: 'DELETE' },
    { text: 'OrdersController.findOne', kind: 'handler', id: 'shop-handler', service: 'shop-api' },
    { text: 'OrdersController.findOne', kind: 'handler', id: 'stock-handler', service: 'stock-api' },
    { text: 'OrdersApi.cancel', kind: 'client', id: 'client', service: 'web' },
    { text: 'fetchOrders', kind: 'method', id: 'plain-function', service: 'web' },
    { text: 'audit', kind: 'channel', id: 'channel:audit', service: null },
    { text: 'shop:${…}:orders', kind: 'channel', id: 'channel:shop', service: null },
    { text: 'ORDER_PAID', kind: 'type', id: 'type-paid', service: null },
    { text: 'PAID', kind: 'type', id: 'type-short', service: null },
  ],
};

const keysOf = (prompt: string, seen?: Set<string>): string[] => planCards(prompt, INDEX, seen).cards.map((card) => card.key);

describe('which names a prompt card answers for (P386)', () => {
  it('reads a route said aloud whatever its parameters are called, and a bare path as every verb of it', () => {
    expect(keysOf('who calls GET /api/orders/{orderId}?')).toEqual(['route-get']);
    expect(keysOf('who calls `DELETE /api/orders/:id`')).toEqual(['route-delete']);
    expect(keysOf('is /api/orders/${id} used?')).toEqual(['route-get', 'route-delete']);
    expect(keysOf('POST /api/orders/:id')).toEqual([]);
    expect(keysOf('look at /api/orders')).toEqual([]);
    expect(routeKey('/api/orders/[id]/<line>/')).toBe('/api/orders/:param/:param');
  });

  it('takes Class.method and spelled names in prose, plain words only in backticks', () => {
    expect(keysOf('what does OrdersApi.cancel() send, and who takes ORDER_PAID or shop:${…}:orders?')).toEqual(['client', 'type-paid', 'channel:shop']);
    expect(keysOf('who reads the audit channel when PAID or fetchOrders runs')).toEqual([]);
    expect(keysOf('who reads `audit`, `PAID` and `fetchOrders()`')).toEqual(['channel:audit', 'type-short', 'plain-function']);
    expect(keysOf('OrdersApi.cancelled and XOrdersApi.cancel')).toEqual([]);
  });

  it('lets a service named in the prompt, by name or folder, pick among names several services hold', () => {
    expect(keysOf('change OrdersController.findOne')).toEqual(['shop-handler', 'stock-handler']);
    expect(keysOf('change OrdersController.findOne in stock-api')).toEqual(['stock-handler']);
    expect(keysOf('change OrdersController.findOne in the stock folder')).toEqual(['stock-handler']);
  });

  it('asks what nothing uses in a service only when nothing in it is named', () => {
    expect(planCards('what in shop-api is unused?', INDEX).cards).toEqual([{ key: 'dead:shop-api', calls: [{ tool: 'dead', args: { service: 'shop-api' } }] }]);
    // A name said beside the words is asked of itself (R225).
    expect(keysOf('is OrdersApi.cancel in shop-api dead?')).toEqual(['dead:client']);
    expect(keysOf('tell me about shop-api')).toEqual([]);
    // A folder that is a plain word is prose unless backticked.
    expect(keysOf('is the stock app still used?')).toEqual([]);
    expect(keysOf('is `stock` still used?')).toEqual(['dead:stock-api']);
  });

  it('asks what nothing uses in one service, said in any of the words for it, for the kinds the prompt names (P418)', () => {
    const SERVICES: CardIndex = { ...INDEX, services: [...INDEX.services, { name: 'catalog', folder: 'catalog' }, { name: 'billing', folder: 'billing' }] };
    const plan = (prompt: string) => planCards(prompt, SERVICES).cards;
    for (const asked of [
      'Which HTTP routes of the catalog service does nothing in this project call? List each as METHOD /path.',
      'what in the catalog service is unused?',
      'which routes of the catalog repo are never called?',
      'which endpoints of `catalog` are not called by anything?',
      "which routes of the catalog service aren't used?",
      'which routes of the `catalog` service have no callers?',
      'is anything in the catalog service safe to remove?',
      'which routes of the catalog service are dead?',
      'which routes of the catalog service does no code call?',
      'which routes of the catalog service are uncalled or orphaned?',
      "which of the catalog's repo routes isn't hit by any client?",
    ]) {
      expect(plan(asked).map((card) => card.key), asked).toEqual([asked.includes('routes') || asked.includes('endpoints') ? 'dead:catalog:entries' : 'dead:catalog']);
    }
    expect(plan('which routes of the catalog service does nothing call?')[0]!.calls).toEqual([{ tool: 'dead', args: { service: 'catalog', kind: 'entries' } }]);
    expect(plan('what in the catalog service is unused?')[0]!.calls).toEqual([{ tool: 'dead', args: { service: 'catalog' } }]);
    // Each kind named, in dead's order; a placeholder in capitals (`METHOD /path`) is not a kind.
    expect(plan('which events and Methods of the catalog service are unused? Give METHOD /path')[0]!.calls.map((call) => call.args['kind'])).toEqual(['channels', 'methods']);
    expect(plan('which classes in the catalog service are unused')[0]!.calls.map((call) => call.args['kind'])).toEqual(['providers']);
  });

  it('gives no service card for two services, none, a plain word, a route or a method, or without the words (P418)', () => {
    const SERVICES: CardIndex = { ...INDEX, services: [...INDEX.services, { name: 'catalog', folder: 'catalog' }, { name: 'billing', folder: 'billing' }] };
    const keys = (prompt: string): string[] => planCards(prompt, SERVICES).cards.map((card) => card.key);
    expect(keys('which routes of the catalog service does the billing service never call?')).toEqual([]);
    expect(keys('which routes of `catalog` does `shop-api` never call?')).toEqual([]);
    expect(keys('which routes does nothing in this project call?')).toEqual([]);
    expect(keys('is the catalog still used?')).toEqual([]);
    expect(keys('what does the catalog service do?')).toEqual([]);
    // One route or method: dead on it (R225), or none, never the service's.
    expect(keys('is GET /api/orders/:id in shop-api dead?')).toEqual(['dead:route-get']);
    expect(keys('is CatalogController.archive in the catalog service dead?')).toEqual([]);
    // A file or a runtime written like a member is not one.
    expect(keys('which routes of the catalog service, a Node.js app, are never called?')).toEqual(['dead:catalog:entries']);
    expect(keys('which routes of the catalog service, started by Main.py, are never called?')).toEqual(['dead:catalog:entries']);
  });

  it('asks dead of each class, method or route a prompt names when it asks what nothing uses, channels and types keeping their cards (R225)', () => {
    const plan = (prompt: string) => planCards(prompt, INDEX).cards;
    const asked = 'Which HTTP routes declared by `OrdersApi.cancel` and `OrdersController.findOne` in shop-api does no code in this project (all its repositories) send a request to?';
    expect(plan(asked)).toEqual([
      { key: 'dead:client', calls: [{ tool: 'dead', args: { id: 'client' } }] },
      { key: 'dead:shop-handler', calls: [{ tool: 'dead', args: { id: 'shop-handler' } }] },
    ]);
    expect(keysOf('which of GET /api/orders/:id and fetchOrders() are never called?')).toEqual(['dead:route-get']);
    expect(keysOf('is `fetchOrders` unused, and who takes ORDER_PAID?')).toEqual(['dead:plain-function', 'type-paid']);
    // Without the words, no dead: here the callers asked of (R230).
    expect(keysOf('who calls `OrdersApi.cancel`?')).toEqual(['who_calls:client']);
  });

  it('answers at most three names, each once per session, and holds the rest back', () => {
    const plan = planCards('GET /api/orders/:id, OrdersApi.cancel, ORDER_PAID and shop:${…}:orders', INDEX);
    expect(plan.cards.map((card) => card.key)).toEqual(['route-get', 'client', 'type-paid']);
    expect(plan.more.map((card) => card.key)).toEqual(['channel:shop']);
    expect(keysOf('GET /api/orders/:id and ORDER_PAID', new Set(['route-get']))).toEqual(['type-paid']);
  });

  it('picks the tool by what the name is', () => {
    const tools = (prompt: string): string[] => planCards(prompt, INDEX).cards.flatMap((card) => card.calls.map((call) => call.tool));
    expect(tools('GET /api/orders/:id')).toEqual(['who_calls']);
    expect(tools('OrdersController.findOne in shop-api')).toEqual(['impact']);
    expect(tools('OrdersApi.cancel')).toEqual(['find_symbol']);
    expect(tools('ORDER_PAID')).toEqual(['who_emits', 'who_consumes']);
  });

  it('asks find_symbol about a client class in backticks, beside anything else spelled alike, a named service picking (P424)', () => {
    const index: CardIndex = {
      ...INDEX,
      names: [
        ...INDEX.names,
        { text: 'OrdersApi', kind: 'client', id: 'web#b.ts:OrdersApi', service: 'web' },
        { text: 'OrdersApi', kind: 'method', id: 'api#c.ts:OrdersApi', service: 'shop-api' },
      ],
    };
    const plan = (prompt: string): Array<[string, string]> => planCards(prompt, index).cards.flatMap((card) => card.calls.map((call): [string, string] => [card.key, call.tool]));
    expect(plan('who answers what `OrdersApi` sends?')).toEqual([
      ['web#b.ts:OrdersApi', 'find_symbol'],
      ['api#c.ts:OrdersApi', 'impact'],
    ]);
    expect(plan('who answers what `OrdersApi` in shop-api sends?')).toEqual([['api#c.ts:OrdersApi', 'impact']]);
    expect(plan('who answers what OrdersApi sends?')).toEqual([]);
    expect(plan('who answers what `OrdersApi` and OrdersApi.cancel send?')).toEqual([
      ['web#b.ts:OrdersApi', 'find_symbol'],
      ['api#c.ts:OrdersApi', 'impact'],
      ['client', 'find_symbol'],
    ]);
  });

  it('marks a class named beside one of its methods to yield to the method’s card, and no other card (P426)', () => {
    const index: CardIndex = {
      ...INDEX,
      names: [
        ...INDEX.names,
        { text: 'OrdersService', kind: 'client', id: 'api#s.ts:OrdersService', service: 'shop-api' },
        { text: 'OrdersService.cancel', kind: 'method', id: 'api#s.ts:OrdersService.cancel', service: 'shop-api' },
        { text: 'OrdersServiceBase.run', kind: 'method', id: 'api#s.ts:OrdersServiceBase.run', service: 'shop-api' },
      ],
    };
    const plan = (prompt: string): Array<[string, string[] | undefined]> => planCards(prompt, index).cards.map((card) => [card.key, card.yieldsTo]);
    expect(plan('which methods of `OrdersService` write?')).toEqual([['api#s.ts:OrdersService', undefined]]);
    expect(plan('does `OrdersService.cancel` write, and what else does `OrdersService` hold?')).toEqual([
      ['api#s.ts:OrdersService.cancel', undefined],
      ['api#s.ts:OrdersService', ['api#s.ts:OrdersService.cancel']],
    ]);
    // A class whose name another class's begins with is not its member.
    expect(plan('`OrdersService` and OrdersServiceBase.run')).toEqual([
      ['api#s.ts:OrdersService', undefined],
      ['api#s.ts:OrdersServiceBase.run', undefined],
    ]);
  });

  describe('a question about what crosses a boundary (P429)', () => {
    const route = 'entry:stock-api:http:POST:/orders/:param/hold';
    const index: CardIndex = {
      ...INDEX,
      names: [
        ...INDEX.names,
        { text: '/orders/:param/hold', kind: 'route', id: route, service: 'stock-api', verb: 'POST' },
        { text: 'StockApi.hold', kind: 'client', id: 'web#s.ts:StockApi.hold', service: 'web', requests: [route] },
        { text: 'StockApi.both', kind: 'client', id: 'web#s.ts:StockApi.both', service: 'web', requests: [route, 'route-get'] },
        { text: 'StockApi.other', kind: 'client', id: 'web#s.ts:StockApi.other', service: 'web', requests: ['route-get'] },
        { text: 'StockApi', kind: 'client', id: 'web#s.ts:StockApi', service: 'web' },
      ],
    };
    const plan = (prompt: string) => planCards(prompt, index).cards.map((card) => ({ key: card.key, calls: card.calls.map(callSaid), instead: card.instead?.map((other) => other.key) }));

    it('gives a route and the caller whose request lands on it the comparison of the two, standing in for both cards', () => {
      expect(plan('The web’s `StockApi.hold` sends a request body to `POST /orders/:orderId/hold`. Does the handler read every field it sends, under the same name?')).toEqual([
        { key: `contract:web#s.ts:StockApi.hold->${route}`, calls: [`check_contract({from: "web#s.ts:StockApi.hold", to: "${route}"})`], instead: ['web#s.ts:StockApi.hold', route] },
      ]);
      // The same route asked who calls it keeps who_calls; the caller asked where it lands keeps find_symbol.
      expect(plan('Who calls `POST /orders/:orderId/hold`?')).toEqual([{ key: route, calls: [`who_calls({symbol: "${route}"})`], instead: undefined }]);
      expect(plan('Where does StockApi.hold send its request?').map((card) => card.calls)).toEqual([['find_symbol({query: "web#s.ts:StockApi.hold"})']]);
    });

    it('gives a route alone its own answer, and a caller alone the comparison with the one route it lands on', () => {
      expect(plan('Does every caller of POST /orders/:id/hold send the payload its handler expects?')).toEqual([
        { key: `contract:${route}`, calls: [`check_contract({to: "${route}"})`], instead: [route] },
      ]);
      expect(plan('Does StockApi.hold send the fields its route reads?').map((card) => card.calls)).toEqual([[`check_contract({from: "web#s.ts:StockApi.hold", to: "${route}"})`]]);
      // A caller landing on two routes, none named: no route is guessed at.
      expect(plan('Does StockApi.both send the fields its route reads?').map((card) => card.calls)).toEqual([['find_symbol({query: "web#s.ts:StockApi.both"})']]);
      // A caller whose request lands elsewhere stays beside the route's answer; an index without `requests` tries the pair.
      expect(plan('Does StockApi.other or StockApi.both send the DTO POST /orders/:id/hold reads?').map((card) => card.key)).toEqual(['web#s.ts:StockApi.other', `contract:web#s.ts:StockApi.both->${route}`]);
      expect(plan('Do the field names OrdersApi.cancel sends match what DELETE /api/orders/:id reads?').map((card) => card.calls)).toEqual([['check_contract({from: "client", to: "route-delete"})']]);
    });

    it('gives a channel or a message type check_contract on it in place of who_emits and who_consumes', () => {
      expect(plan('Does every handler of ORDER_PAID read the fields its publisher sends?')).toEqual([
        { key: 'contract:type-paid', calls: ['check_contract({channel: "type-paid"})'], instead: ['type-paid'] },
      ]);
      expect(plan('which code handles ORDER_PAID?').map((card) => card.calls)).toEqual([['who_emits({channel: "type-paid"})', 'who_consumes({channel: "type-paid"})']]);
    });

    it('leaves out a card the session already holds from what the contract card stands in for, and counts the contract card as one name', () => {
      const card = planCards('Does `StockApi.hold` send the body `POST /orders/:id/hold` reads?', index, new Set([route])).cards[0]!;
      expect(card.instead?.map((other) => other.key)).toEqual(['web#s.ts:StockApi.hold']);
      const many = planCards('Do StockApi.hold, POST /orders/:id/hold, ORDER_PAID and shop:${…}:orders agree on the payload fields each sends and reads?', index);
      expect(many.cards.map((each) => each.key)).toEqual([`contract:web#s.ts:StockApi.hold->${route}`, 'contract:type-paid', 'contract:channel:shop']);
      expect(many.more).toEqual([]);
    });

    it('fires on the words for what crosses, and on none of the bench’s other questions', () => {
      for (const asked of [
        'Does the handler read every field the gateway sends, under the same name?',
        'is the request body what the route expects',
        'does the response shape match what the screen reads of the answer',
        'which fields does it send that the route never reads',
        'is the contract kept',
        'a renamed field',
        'is there a mismatch',
      ]) {
        expect(CONTRACT.test(asked), asked).toBe(true);
      }
      const yaml = readFileSync(join(ROOT, 'scripts', 'bench-agent', 'questions.yaml'), 'utf8');
      const prompts = [...yaml.matchAll(/^ {4}kind: (\S+)$[\s\S]*?^ {4}prompt: (.+)$/gm)].map((match) => [match[1]!, match[2]!] as const);
      expect(prompts.length).toBeGreaterThan(30);
      for (const [kind, prompt] of prompts) expect(CONTRACT.test(prompt), prompt).toBe(kind === 'contract' || (kind === 'find-the-bug' && prompt.includes('request body')));
    });
  });

  it('says the graph’s age as a person does', () => {
    const built = Date.parse(INDEX.builtAt);
    expect(ageSaid(INDEX.builtAt, built + 30_000)).toBe('just now');
    expect(ageSaid(INDEX.builtAt, built + 60_000)).toBe('1 minute ago');
    expect(ageSaid(INDEX.builtAt, built + 3 * 3_600_000)).toBe('3 hours ago');
    expect(ageSaid(INDEX.builtAt, built + 5 * 86_400_000)).toBe('5 days ago');
  });
});

describe('the names a prompt asks about, of all it spells (R229)', () => {
  const TENANT = 'channel:tenant:${…}:events';
  const index: CardIndex = {
    cardNamesFormatVersion: 1,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [{ name: 'shop-api', folder: 'api' }],
    names: [
      { text: '/api/stores', kind: 'route', id: 'stores', service: 'shop-api', verb: 'GET' },
      { text: '/api/stores/:param', kind: 'route', id: 'store', service: 'shop-api', verb: 'GET' },
      { text: '/api/stores/nearby', kind: 'route', id: 'nearby', service: 'shop-api', verb: 'GET' },
      { text: 'tenant:${…}:events', kind: 'channel', id: TENANT, service: null },
      { text: 'alerts', kind: 'channel', id: 'channel:alerts', service: null },
      { text: 'jobs:*:done', kind: 'channel', id: 'channel:jobs:*:done', service: null },
      { text: 'DESK_CALL', kind: 'type', id: `${TENANT}#DESK_CALL`, service: null },
      { text: 'DESK_CALL', kind: 'type', id: 'channel:alerts#DESK_CALL', service: null },
      { text: 'DeskService.callDesk', kind: 'method', id: 'call-desk', service: 'shop-api', sends: ['channel:alerts#DESK_CALL'] },
    ],
  };
  const keys = (prompt: string): string[] => planCards(prompt, index).cards.map((card) => card.key);

  it('gives no card to a route the sentence rules out', () => {
    expect(keys('Which functions send requests to `GET /api/stores`? Only that exact route, not `/api/stores/:storeId` or `/api/stores/nearby`.')).toEqual(['stores']);
    expect(keys('Who calls `GET /api/stores/:id`, other than `GET /api/stores`?')).toEqual(['store']);
    // A verb between "not" and the name: the name is asked about.
    expect(keys('Which methods do not call `GET /api/stores`?')).toEqual(['stores']);
    expect(ruledOut('Only that route, not `/a` or `/b`.', 'Only that route, not `/a` or '.length)).toBe(true);
    expect(ruledOut('Which do not call `/a`?', 'Which do not call '.length)).toBe(false);
  });

  it('reads a channel said with a part left open as the graph spells it', () => {
    expect(channelShape('tenant:<id>:events')).toBe('tenant:*:events');
    expect(channelShape('tenant:${…}:events')).toBe('tenant:*:events');
    expect(channelShape('orders.{region}.paid')).toBe('orders.*.paid');
    expect(keys('Who publishes on `tenant:<id>:events`?')).toEqual([TENANT]);
    expect(keys('Who publishes on `tenant:*:events`?')).toEqual([TENANT]);
    // A pattern the graph spells with `*`, said with the part named.
    expect(keys('Who consumes `jobs:<id>:done`?')).toEqual(['channel:jobs:*:done']);
  });

  it('answers a type carried on several channels on the channel the prompt names, the channel giving way to it', () => {
    const plan = planCards('When `DESK_CALL` is published on `tenant:<id>:events`, which files react to it?', index).cards;
    expect(plan.map((card) => card.key)).toEqual([`${TENANT}#DESK_CALL`, TENANT]);
    expect(plan[1]!.yieldsTo).toEqual([`${TENANT}#DESK_CALL`]);
  });

  it('or on the channels a publisher it names sends the type on, and on every channel where it names neither', () => {
    expect(keys('`DeskService.callDesk` publishes `DESK_CALL`; which files react to it?')).toEqual(['call-desk', 'channel:alerts#DESK_CALL']);
    expect(keys('Which files react to `DESK_CALL`?')).toEqual([`${TENANT}#DESK_CALL`, 'channel:alerts#DESK_CALL']);
  });

  it('compares the type on a contract question in place of the publisher’s card and the channel’s whole', () => {
    const plan = planCards('Does the payload `DeskService.callDesk` publishes as `DESK_CALL` carry every field its handlers need, under the same name?', index).cards;
    expect(plan.map((card) => card.key)).toEqual(['contract:channel:alerts#DESK_CALL']);
    expect(plan[0]!.instead!.map((card) => card.key)).toEqual(['call-desk', 'channel:alerts#DESK_CALL']);
    const onChannel = planCards('Does every `DESK_CALL` on `alerts` carry the fields its handlers read, under the same name?', index).cards;
    expect(onChannel.map((card) => card.key)).toEqual(['contract:channel:alerts#DESK_CALL']);
  });
});

describe('a question’s callers and its field (R230, R231)', () => {
  const index: CardIndex = {
    cardNamesFormatVersion: 1,
    builtAt: '2026-01-01T00:00:00.000Z',
    services: [{ name: 'desk-bot', folder: 'bot' }],
    names: [
      { text: 'DeskBot', kind: 'client', id: 'desk-bot#a.ts:DeskBot', service: 'desk-bot' },
      { text: 'OrdersApi.list', kind: 'client', id: 'desk-bot#b.ts:OrdersApi.list', service: 'desk-bot', requests: ['entry:shop:http:GET:/orders'] },
      { text: 'Ledger.close', kind: 'method', id: 'desk-bot#c.ts:Ledger.close', service: 'desk-bot' },
      { text: 'PARCEL_READY', kind: 'type', id: 'channel:status#PARCEL_READY', service: null },
    ],
  };
  const plan = (prompt: string): PlannedCard[] => planCards(prompt, index).cards;

  it('asks who_calls of the method a question asks the callers of, the class owning the callers giving way to it', () => {
    const cards = plan('In the desk bot, which methods of `DeskBot` call `OrdersApi.list`? Give each as Class.method.');
    expect(cards.map((card) => [card.key, card.calls.map((call) => call.tool), card.yieldsTo])).toEqual([
      ['desk-bot#a.ts:DeskBot', ['find_symbol'], ['who_calls:desk-bot#b.ts:OrdersApi.list']],
      ['who_calls:desk-bot#b.ts:OrdersApi.list', ['who_calls'], undefined],
    ]);
    expect(plan('Who invokes the method `Ledger.close`?')[0]!.calls).toEqual([{ tool: 'who_calls', args: { symbol: 'desk-bot#c.ts:Ledger.close' } }]);
    // What a method calls, what it reaches, or what nothing calls: its own card.
    expect(plan('What does `Ledger.close` call?')[0]!.calls[0]!.tool).toBe('impact');
    expect(plan('What breaks if `Ledger.close` changes?')[0]!.calls[0]!.tool).toBe('impact');
    // A question about something else, the call in a clause of it.
    expect(plan('What happens when the bot calls `Ledger.close` twice?')[0]!.calls[0]!.tool).toBe('impact');
    expect(plan('What breaks if the bot stops using `Ledger.close`?')[0]!.calls[0]!.tool).toBe('impact');
    expect(plan('Which of these, if any, call `Ledger.close`?')[0]!.calls[0]!.tool).toBe('who_calls');
    // A session told what the method reaches is still told who calls it.
    expect(planCards('Who calls `Ledger.close`?', index, new Set(['desk-bot#c.ts:Ledger.close'])).cards.map((card) => card.key)).toEqual([
      'who_calls:desk-bot#c.ts:Ledger.close',
    ]);
    expect(plan('Does nothing call `Ledger.close`?')[0]!.calls[0]!.tool).toBe('dead');
    expect(calledAt('which methods call `X`', 'which methods call '.length)).toBe(true);
    expect(calledAt('`X` calls the store', 0)).toBe(false);
  });

  it('asks the answers on a channel, a type or a contract about the one field the prompt names', () => {
    const cards = plan('`Packing.markReady` publishes a `PARCEL_READY` frame with a `boxLabel` field. Which methods read `boxLabel` from that event?');
    expect(cards[0]!.calls).toEqual([
      { tool: 'who_emits', args: { channel: 'channel:status#PARCEL_READY', field: 'boxLabel' } },
      { tool: 'who_consumes', args: { channel: 'channel:status#PARCEL_READY', field: 'boxLabel' } },
    ]);
    const contract = plan('Does every `PARCEL_READY` carry the `box.id` field its handlers read, under the same name?');
    expect(contract[0]!.calls).toEqual([{ tool: 'check_contract', args: { channel: 'channel:status#PARCEL_READY', field: 'box.id' } }]);
    expect(contract[0]!.instead![0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY', field: 'box.id' });
    // Two fields, or a word with no field beside it: no field.
    expect(plan('Which handlers of `PARCEL_READY` read `boxLabel` or the `boxId` field?')[0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY' });
    expect(plan('Which handlers of `PARCEL_READY` run `fastly`?')[0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY' });
    // A dotted name after a verb may be a channel the index does not hold; a method's own name, or its output, is code.
    expect(plan('Which handlers of `PARCEL_READY` also send `orders.updated`?')[0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY' });
    expect(plan('Which handler of `PARCEL_READY` receives `close`?')[0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY' });
    expect(plan('Which handler of `PARCEL_READY` receives `listAll` output?')[0]!.calls[0]!.args).toEqual({ channel: 'channel:status#PARCEL_READY' });
    // A session told the type's answer without the field is still told this one.
    const asked = 'Which methods read the `boxLabel` field of `PARCEL_READY`?';
    expect(planCards(asked, index, new Set(['channel:status#PARCEL_READY'])).cards.map((card) => card.key)).toEqual(['channel:status#PARCEL_READY|field:boxLabel']);
    // A method's card takes no field.
    expect(plan('Which methods call `Ledger.close` and read its `total` field?')[0]!.calls[0]!.args).toEqual({ symbol: 'desk-bot#c.ts:Ledger.close' });
  });
});

describe('the name index build writes (P386)', () => {
  it('marks a route’s handler, a method requesting another repository’s route, message types and channels', () => {
    const node = (id: string, type: GraphNode['type'], label: string, repo: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, type, label, repo, ...extra }) as GraphNode;
    const nodes = [
      node('entry:api:http:GET:/orders/:param', 'entry', 'GET /orders/:param', 'api', { kind: 'http', meta: { method: 'GET', path: '/orders/:param' } }),
      node('api#a.ts:OrdersController.one', 'method', 'OrdersController.one', 'api'),
      node('ui_api_call:web#b.ts:3', 'ui_api_call', 'GET /orders/:param', 'web'),
      node('web#b.ts:OrdersApi.one', 'method', 'OrdersApi.one', 'web'),
      node('web#b.ts:OrdersPage.show', 'method', 'OrdersPage.show', 'web'),
      node('channel:shop', 'channel', 'shop', ''),
      node('channel:shop#PAID', 'channel', 'shop#PAID', '', { kind: 'message_type', meta: { messageType: 'PAID', channel: 'channel:shop' } }),
    ];
    const edges: GraphEdge[] = [
      { from: 'entry:api:http:GET:/orders/:param', to: 'api#a.ts:OrdersController.one', type: 'handles' },
      { from: 'ui_api_call:web#b.ts:3', to: 'entry:api:http:GET:/orders/:param', type: 'hits' },
      { from: 'web#b.ts:OrdersApi.one', to: 'ui_api_call:web#b.ts:3', type: 'calls' },
      { from: 'web#b.ts:OrdersPage.show', to: 'web#b.ts:OrdersApi.one', type: 'calls' },
    ] as GraphEdge[];
    const index = cardNamesOf({ nodes, edges, builtAt: INDEX.builtAt }, { api: '/p/api', web: '/p/front' });
    expect(index.services).toEqual([
      { name: 'api', folder: 'api' },
      { name: 'web', folder: 'front' },
    ]);
    expect(index.names.map((name) => [name.kind, name.text])).toEqual([
      ['route', '/orders/:param'],
      ['client', 'OrdersApi.one'],
      ['handler', 'OrdersController.one'],
      ['method', 'OrdersPage.show'],
      ['type', 'PAID'],
      ['channel', 'shop'],
    ]);
  });

  it('says what a method publishes to, itself or through its own code, never another repository’s (R229)', () => {
    const node = (id: string, type: GraphNode['type'], label: string, repo: string): GraphNode => ({ id, type, label, repo }) as GraphNode;
    const nodes = [
      node('api#a.ts:DeskService.callDesk', 'method', 'DeskService.callDesk', 'api'),
      node('api#a.ts:DeskService.publish', 'method', 'DeskService.publish', 'api'),
      node('producer:api#a.ts:9:5', 'producer', 'event alerts', 'api'),
      node('api#b.ts:DeskService.quiet', 'method', 'DeskService.quiet', 'api'),
      node('web#c.ts:Remote.send', 'method', 'Remote.send', 'web'),
      node('producer:web#c.ts:4:3', 'producer', 'event audit', 'web'),
    ];
    const edges = [
      { from: 'api#a.ts:DeskService.callDesk', to: 'api#a.ts:DeskService.publish', type: 'calls' },
      { from: 'api#a.ts:DeskService.publish', to: 'producer:api#a.ts:9:5', type: 'calls' },
      { from: 'producer:api#a.ts:9:5', to: 'channel:alerts#DESK_CALL', type: 'emits' },
      { from: 'producer:api#a.ts:9:5', to: 'channel:alerts', type: 'emits' },
      { from: 'api#b.ts:DeskService.quiet', to: 'web#c.ts:Remote.send', type: 'calls' },
      { from: 'web#c.ts:Remote.send', to: 'producer:web#c.ts:4:3', type: 'calls' },
      { from: 'producer:web#c.ts:4:3', to: 'channel:audit', type: 'emits' },
    ] as GraphEdge[];
    const index = cardNamesOf({ nodes, edges, builtAt: INDEX.builtAt }, { api: '/p/api', web: '/p/web' });
    const sends = Object.fromEntries(index.names.filter((name) => name.kind === 'method').map((name) => [name.text, name.sends]));
    expect(sends).toEqual({
      'DeskService.callDesk': ['channel:alerts', 'channel:alerts#DESK_CALL'],
      'DeskService.publish': ['channel:alerts', 'channel:alerts#DESK_CALL'],
      'DeskService.quiet': undefined,
      'Remote.send': ['channel:audit'],
    });
  });

  it('names every class the graph draws with methods by its own id, as find_symbol answers it: a client, a component, a controller (P424, P426)', () => {
    const node = (id: string, type: GraphNode['type'], label: string, repo: string, extra: Partial<GraphNode> = {}): GraphNode => ({ id, type, label, repo, ...extra }) as GraphNode;
    const nodes = [
      node('entry:api:http:GET:/orders/:param', 'entry', 'GET /orders/:param', 'api', { kind: 'http', meta: { method: 'GET', path: '/orders/:param' } }),
      node('api#a.ts:OrdersController', 'provider', 'OrdersController', 'api'),
      node('api#a.ts:OrdersController.one', 'method', 'OrdersController.one', 'api'),
      node('ui_api_call:web#b.ts:3', 'ui_api_call', 'GET /orders/:param', 'web'),
      node('web#b.ts:OrdersApi', 'provider', 'OrdersApi', 'web', { kind: 'injectable' }),
      node('web#b.ts:OrdersApi.one', 'method', 'OrdersApi.one', 'web'),
      node('web#b.ts:OrdersApi.format', 'method', 'OrdersApi.format', 'web'),
      node('web#c.ts:OrdersPage', 'ui_component', 'OrdersPage', 'web'),
      node('web#c.ts:OrdersPage.show', 'method', 'OrdersPage.show', 'web'),
      // A gateway's controller handling a route and sending it on: its method a handler, its class a class.
      node('entry:gw:http:GET:/orders/:param', 'entry', 'GET /orders/:param', 'gw', { kind: 'http', meta: { method: 'GET', path: '/orders/:param' } }),
      node('gw#d.ts:ProxyController', 'provider', 'ProxyController', 'gw'),
      node('gw#d.ts:ProxyController.one', 'method', 'ProxyController.one', 'gw'),
      node('http_out:gw#d.ts:9', 'http_out', 'GET /orders/:param', 'gw'),
      // A class with no method the graph holds; a method whose class has no node; one whose node is labelled otherwise.
      node('api#e.ts:EmptyHolder', 'provider', 'EmptyHolder', 'api'),
      node('api#f.ts:Unseen.run', 'method', 'Unseen.run', 'api'),
      node('api#g.ts:Renamed', 'provider', 'Other', 'api'),
      node('api#g.ts:Renamed.run', 'method', 'Renamed.run', 'api'),
    ];
    const edges: GraphEdge[] = [
      { from: 'entry:api:http:GET:/orders/:param', to: 'api#a.ts:OrdersController.one', type: 'handles' },
      { from: 'ui_api_call:web#b.ts:3', to: 'entry:api:http:GET:/orders/:param', type: 'hits' },
      { from: 'web#b.ts:OrdersApi.one', to: 'ui_api_call:web#b.ts:3', type: 'calls' },
      { from: 'web#c.ts:OrdersPage.show', to: 'web#b.ts:OrdersApi.one', type: 'calls' },
      { from: 'entry:gw:http:GET:/orders/:param', to: 'gw#d.ts:ProxyController.one', type: 'handles' },
      { from: 'gw#d.ts:ProxyController.one', to: 'entry:api:http:GET:/orders/:param', type: 'http_calls' },
    ] as GraphEdge[];
    const index = cardNamesOf({ nodes, edges, builtAt: INDEX.builtAt }, { api: '/p/api', web: '/p/web', gw: '/p/gw' });
    expect(index.names.filter((name) => name.kind === 'client').map((name) => [name.text, name.id, name.service])).toEqual([
      ['OrdersApi', 'web#b.ts:OrdersApi', 'web'],
      ['OrdersApi.one', 'web#b.ts:OrdersApi.one', 'web'],
      ['OrdersController', 'api#a.ts:OrdersController', 'api'],
      ['OrdersPage', 'web#c.ts:OrdersPage', 'web'],
      ['ProxyController', 'gw#d.ts:ProxyController', 'gw'],
    ]);
    expect(index.names.find((name) => name.text === 'ProxyController.one')?.kind).toBe('handler');
    // Where a method's requests land, by route (P429); none on a class or a handler.
    expect(index.names.filter((name) => name.requests !== undefined).map((name) => [name.text, name.requests])).toEqual([['OrdersApi.one', ['entry:api:http:GET:/orders/:param']]]);
    for (const text of ['EmptyHolder', 'Unseen', 'Renamed', 'Other']) expect(index.names.map((name) => name.text)).not.toContain(text);
    // An older hook reads the file as it is: no new kind (it asks find_symbol about a `client`), no new format.
    expect(index.cardNamesFormatVersion).toBe(1);
  });
});

/** The built fixture's graph and index, copied into a directory of their own. */
const copyOfFixture = (name: string): string => {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  for (const file of ['graph.db', 'card-names.json', 'freshness.json']) if (existsSync(join(BUILT, file))) cpSync(join(BUILT, file), join(dir, file));
  return join(dir, 'card-names.json');
};

/** What the graph server's tool answers beside a copied index, as an agent calling it gets it. */
const toolSays = async (cards: string, tool: string, args: Record<string, unknown>): Promise<string> => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ dbPath: join(cards, '..', 'graph.db'), toolsPollMs: 0 });
  const client = new Client({ name: 'test', version: '0' });
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    const response = await client.callTool({ name: tool, arguments: args });
    return (response.content as Array<{ text?: string }>).map((part) => part.text ?? '').join('');
  } finally {
    await client.close();
    await server.close();
  }
};

/** A call as a card writes it above its answer. */
const callLine = (call: CardCall): string => callSaid(call);

/** The room an answer takes in a card's body: its call, the answer and the line's end. */
const lineOf = (call: CardCall, answer: string): number => callLine(call).length + 2 + answer.length + 1;

/** What `dead` answers beside a copied index. */
const deadSays = (cards: string, args: Record<string, unknown>): Promise<string> => toolSays(cards, 'dead', args);

describe('the card a prompt gets, from the built fixture (P386)', () => {
  it('holds the tool’s own compact answer under the graph’s age, within the size', async () => {
    const cards = copyOfFixture('answer');
    const index = readCardNamesAt(cards)!;
    const card = await promptCard('Who calls GET /api/orders/{orderId}?', cards, { now: Date.parse(index.builtAt) + 120_000 });
    expect(card.text).toMatch(/^flowatlas, from the graph of every repository \(built 2 minutes ago\)/);
    // The tool's compact answer, settled where it is whole (P403).
    expect(card.text).toContain('who_calls({symbol: "entry:shop-api:http:GET:/api/orders/:param"}):\n{"settled":"1 way in reaches it, all listed","target":');
    expect(card.text).toContain('"entry:shop-web:screen:/orders"');
    expect(card.keys).toEqual(['entry:shop-api:http:GET:/api/orders/:param']);
    expect(card.text!.length).toBeLessThanOrEqual(MAX_CARD_CHARS);
  });

  it('keeps a method’s card only where its answer reaches another repository', async () => {
    const cards = copyOfFixture('crossing');
    expect((await promptCard('what reaches Mails.cancelled?', cards)).keys).toEqual(['mailer#src/mail/mails.service.ts:Mails.cancelled']);
    expect((await promptCard('tidy up OrdersPageComponent.cancel', cards)).text).toBeUndefined();
  });

  it('fits many names in the size, naming by its call an answer that does not fit and the names past three', async () => {
    const cards = copyOfFixture('many');
    const card = await promptCard('compare GET /api/orders/:id, POST /api/orders/:id/cancel, OrdersApiService.getOrder and ORDER_CANCELLED', cards);
    expect(card.text!.length).toBeLessThanOrEqual(MAX_CARD_CHARS);
    expect(card.text).toContain('Also named here, not answered: who_emits({channel: "channel:shop:${…}:orders#ORDER_CANCELLED"})');
  });

  it('holds dead’s own answer for the one service a prompt asks what nothing calls in, said whole (P418)', async () => {
    const cards = copyOfFixture('dead');
    const card = await promptCard('Which routes of the shop-api service does nothing in this project call?', cards);
    expect(card.keys).toEqual(['dead:shop-api:entries']);
    const [line, answer] = card.text!.split('\n').slice(1);
    expect(line).toBe('dead({service: "shop-api", kind: "entries"}):');
    expect(answer).toBe(await deadSays(cards, { service: 'shop-api', kind: 'entries' }));
    const said = JSON.parse(answer!) as { rows: Array<{ id: string; verdict: string }>; total: number; complete: boolean };
    expect(said.rows.map((row) => [row.id, row.verdict])).toEqual([
      ['entry:shop-api:http:GET:/api/reports/:param', 'dead'],
      ['entry:shop-api:http:GET:/api/reports/daily', 'dead'],
      ['entry:shop-api:http:GET:/api/reports/weekly', 'dead'],
      ['entry:shop-api:http:POST:/api/reports/:param/export', 'dead'],
    ]);
    expect(said.complete).toBe(true);
    expect(card.text!.length).toBeLessThanOrEqual(MAX_CARD_CHARS);
  });

  it('says where every request of a client class named in backticks lands: find_symbol’s own answer on the class (P424)', async () => {
    const cards = copyOfFixture('client-class');
    const id = 'shop-web#src/app/orders-api.service.ts:OrdersApiService';
    const card = await promptCard('Which service answers the requests `OrdersApiService` sends?', cards);
    expect(card.keys).toEqual([id]);
    const [line, answer] = card.text!.split('\n').slice(1);
    expect(line).toBe(`find_symbol({query: "${id}"}):`);
    expect(answer).toBe(await toolSays(cards, 'find_symbol', { query: id }));
    const said = JSON.parse(answer!) as { matches: Array<{ id: string; requests?: Array<{ route: string }> }>; complete: boolean };
    expect(said.matches.flatMap((match) => (match.requests ?? []).map((request) => [match.id.split(':').at(-1), request.route]))).toEqual([
      ['OrdersApiService.getOrder', 'entry:shop-api:http:GET:/api/orders/:param'],
      ['OrdersApiService.cancelOrder', 'entry:shop-api:http:POST:/api/orders/:param/cancel'],
      ['OrdersApiService.reservedStock', 'entry:stock-api:http:GET:/orders/:param/reserved'],
    ]);
    expect(said.complete).toBe(true);
    expect(card.text!.length).toBeLessThanOrEqual(MAX_CARD_CHARS);
    // A plain word only in backticks, as every other name.
    expect((await promptCard('Which service answers the requests OrdersApiService sends?', cards)).text).toBeUndefined();
  });

  it('gives a plain class named in backticks find_symbol’s own answer on the class: each method’s row (P426)', async () => {
    const cards = copyOfFixture('plain-class');
    const id = 'shop-api#src/orders/orders.service.ts:OrdersService';
    const card = await promptCard('In shop-api, which methods of `OrdersService` do the routes reach?', cards);
    expect(card.keys).toEqual([id]);
    const [line, answer, ...rest] = card.text!.split('\n').slice(1);
    expect(line).toBe(`find_symbol({query: "${id}"}):`);
    expect(answer).toBe(await toolSays(cards, 'find_symbol', { query: id }));
    expect(rest).toEqual([]);
    const said = JSON.parse(answer!) as { matches: Array<{ id: string; from?: string }>; complete: boolean };
    expect(said.matches.map((match) => [match.id.split(':').at(-1), match.from])).toEqual([
      ['OrdersService', 'GET /api/orders/:param'],
      ['OrdersService.cancel', 'POST /api/orders/:param/cancel'],
      ['OrdersService.findOne', 'GET /api/orders/:param'],
    ]);
    expect(said.complete).toBe(true);
    expect(card.text!.length).toBeLessThanOrEqual(MAX_CARD_CHARS);
    expect((await promptCard('In shop-api, which methods of OrdersService do the routes reach?', cards)).text).toBeUndefined();
  });

  it('gives a prompt naming a class and one of its methods the method’s card only, the class’s where the method has none (P426)', async () => {
    const cards = copyOfFixture('class-and-method');
    expect((await promptCard("where does OrdersApiService.cancelOrder's request land?", cards)).calls).toEqual([
      'find_symbol({query: "shop-web#src/app/orders-api.service.ts:OrdersApiService.cancelOrder"})',
    ]);
    expect((await promptCard('where do `OrdersApiService` and `OrdersApiService.cancelOrder` send?', cards)).calls).toEqual([
      'find_symbol({query: "shop-web#src/app/orders-api.service.ts:OrdersApiService.cancelOrder"})',
    ]);
    const both = await promptCard('What breaks if I change `OrdersService.cancel`, and what else is in `OrdersService`?', cards);
    expect(both.calls).toEqual(['impact({symbol: "shop-api#src/orders/orders.service.ts:OrdersService.cancel"})']);
    expect(both.keys).toEqual(['shop-api#src/orders/orders.service.ts:OrdersService.cancel']);
    // A method reached only inside its repository has no card of its own: the class's is kept.
    expect((await promptCard('tidy up `OrdersPageComponent` and OrdersPageComponent.cancel', cards)).calls).toEqual([
      'find_symbol({query: "shop-web#src/app/orders-page.component.ts:OrdersPageComponent"})',
    ]);
  });

  describe('a question about what crosses a boundary (P429)', () => {
    const caller = 'shop-web#src/app/stock-api.service.ts:StockApiService.holdStock';
    const route = 'entry:stock-api:http:POST:/orders/:param/hold';

    it('holds check_contract’s own answer on the caller and the route, the renamed field in it, and no who_calls or find_symbol card', async () => {
      const cards = copyOfFixture('contract');
      const card = await promptCard("shop-web's `StockApiService.holdStock` sends a request body to `POST /orders/:orderId/hold` of stock-api. Does the handler read every field it sends, under the same name?", cards);
      const args = { from: caller, to: route };
      expect(card.calls).toEqual([callSaid({ tool: 'check_contract', args })]);
      expect(card.keys).toEqual([`contract:${caller}->${route}`]);
      const [line, answer, ...rest] = card.text!.split('\n').slice(1);
      expect(line).toBe(`${callSaid({ tool: 'check_contract', args })}:`);
      expect(answer).toBe(await toolSays(cards, 'check_contract', args));
      expect(rest).toEqual([]);
      const said = JSON.parse(answer!) as { fields: { missing: Array<{ field: string }>; unused: Array<{ field: string }> } };
      expect(said.fields.missing.map((one) => one.field)).toEqual(['quantity']);
      expect(said.fields.unused.map((one) => one.field)).toEqual(['qty']);
      // The class named beside its method yields to the contract card standing in for the method's.
      expect((await promptCard('Do `StockApiService` and `StockApiService.holdStock` send the fields `POST /orders/:id/hold` reads?', cards)).calls).toEqual(card.calls);
      // The same route asked who calls it keeps who_calls.
      expect((await promptCard('Who calls POST /orders/:orderId/hold?', cards)).calls).toEqual([`who_calls({symbol: "${route}"})`]);
    });

    it('holds the route’s own answer where no caller is named, so it is whatever the server answers on the route', async () => {
      const cards = copyOfFixture('contract-route');
      const entry = 'entry:shop-api:http:POST:/api/orders/:param/cancel';
      const card = await promptCard('Does every caller of POST /api/orders/:orderId/cancel send the body fields its handler reads?', cards);
      expect(card.text!.split('\n').slice(1)).toEqual([`check_contract({to: "${entry}"}):`, await toolSays(cards, 'check_contract', { to: entry })]);
    });

    it('holds check_contract on a message type in place of who_emits and who_consumes', async () => {
      const cards = copyOfFixture('contract-type');
      const type = 'channel:shop:${…}:orders#ORDER_CANCELLED';
      const card = await promptCard('Does every handler of ORDER_CANCELLED read the fields its publisher sends?', cards);
      expect(card.text!.split('\n').slice(1)).toEqual([`check_contract({channel: "${type}"}):`, await toolSays(cards, 'check_contract', { channel: type })]);
    });

    it('makes the cards a contract card stands in for where its call fails or says nothing', async () => {
      const cards = copyOfFixture('contract-fails');
      const db = join(cards, '..', 'graph.db');
      const who = { tool: 'who_calls', args: { symbol: route } };
      const failing = { key: 'contract:x', calls: [{ tool: 'check_contract', args: { from: 'shop-web#nothing.ts:Nothing.run', to: route } }], instead: [{ key: route, calls: [who] }] };
      const rendered = await renderCards(db, [failing], [], MAX_CARD_CHARS);
      expect(rendered.calls).toEqual([callSaid(who)]);
      expect(rendered.keys).toEqual([route]);
      expect(saysNothing('{"error":"no call"}')).toBe(true);
      expect(saysNothing('{"entry":"e","reads":[],"callers":0,"complete":true}')).toBe(true);
      expect(saysNothing('{"entry":"e","reads":[],"callers":2,"complete":true}')).toBe(false);
      expect(saysNothing(await toolSays(cards, 'check_contract', { to: route }))).toBe(false);
    });
  });

  it('cuts a service’s rows the card has no room for to the first ones, the count and the call for the rest (P418)', async () => {
    const cards = copyOfFixture('dead-cut');
    const call = { tool: 'dead', args: { service: 'shop-api', kind: 'entries' } };
    const whole = await deadSays(cards, call.args);
    const two = await deadSays(cards, { ...call.args, detail: 0, maxNodes: 2 });
    const room = lineOf(call, two) + 20;
    const rendered = await renderCards(join(cards, '..', 'graph.db'), [{ key: 'dead:shop-api:entries', calls: [call] }], [], room);
    expect(rendered.body!.length).toBeLessThanOrEqual(room);
    expect(rendered.body!.length).toBeLessThan(whole.length);
    const said = JSON.parse(rendered.body!.split('\n')[1]!) as { rows: unknown[]; total: number; complete: boolean; left: string[]; next: string[] };
    expect(said.rows).toHaveLength(2);
    expect(said.total).toBe(4);
    expect(said.complete).toBe(false);
    expect(said.left).toEqual(['page: 2 more rows from offset 2']);
    expect(said.next[0]).toBe('dead({service: "shop-api", kind: "entries", maxNodes: 2, offset: 2})');
  });

  describe('a card’s size (P421)', () => {
    const call = { tool: 'dead', args: { service: 'shop-api', kind: 'entries' } };
    const card = { key: 'dead:shop-api:entries', calls: [call] };
    const route = { tool: 'who_calls', args: { symbol: 'entry:shop-api:http:GET:/api/orders/:param' } };
    const routeCard = { key: route.args.symbol, calls: [route] };
    const dbOf = (cards: string): string => join(cards, '..', 'graph.db');
    /** The tool calls the server is asked while `run` runs. */
    const asking = async <T>(run: () => Promise<T>): Promise<{ result: T; asks: string[] }> => {
      const spy = vi.spyOn(Client.prototype, 'callTool');
      try {
        const result = await run();
        return { result, asks: spy.mock.calls.map(([params]) => params.name) };
      } finally {
        spy.mockRestore();
      }
    };

    it('holds a whole answer past the card’s room, up to the room for a whole answer', async () => {
      const cards = copyOfFixture('whole');
      const whole = await deadSays(cards, call.args);
      const room = lineOf(call, whole) - 100;
      const rendered = await renderCards(dbOf(cards), [card], [], room, lineOf(call, whole));
      expect(rendered.body).toBe(`${callLine(call)}:\n${whole}`);
      expect((JSON.parse(whole) as { complete: boolean }).complete).toBe(true);
      expect(rendered.calls).toEqual([callLine(call)]);
      // Within the card's own room it is cut.
      const cut = await renderCards(dbOf(cards), [card], [], room);
      expect(cut.body!.length).toBeLessThanOrEqual(room);
      expect((JSON.parse(cut.body!.split('\n')[1]!) as { complete: boolean }).complete).toBe(false);
    });

    it('cuts an answer past the room for a whole one to the most rows that fit, with the total, what is left and the call for it', async () => {
      const cards = copyOfFixture('most-rows');
      const whole = await deadSays(cards, call.args);
      const three = await deadSays(cards, { ...call.args, detail: 0, maxNodes: 3 });
      const room = lineOf(call, three) + 10;
      expect(lineOf(call, whole)).toBeGreaterThan(room);
      const { result: rendered, asks } = await asking(() => renderCards(dbOf(cards), [card], [], room, lineOf(call, whole) - 1));
      expect(rendered.body).toBe(`${callLine(call)}:\n${three}`);
      const said = JSON.parse(three) as { rows: unknown[]; total: number; complete: boolean; left: string[]; next: string[] };
      expect(said.rows).toHaveLength(3);
      expect(said.total).toBe(4);
      expect(said.complete).toBe(false);
      expect(said.left).toEqual(['page: 1 more rows from offset 3']);
      expect(said.next[0]).toBe('dead({service: "shop-api", kind: "entries", maxNodes: 3, offset: 3})');
      // Whole, ids only, three rows: the rows estimated from the sizes seen, not tried one by one.
      expect(asks).toHaveLength(3);
    });

    it(`asks one call at most ${MAX_ASKS} times, and names it by its call where no size fits`, async () => {
      const cards = copyOfFixture('bounded');
      const { result: rendered, asks } = await asking(() => renderCards(dbOf(cards), [card], [], 120, 160));
      expect(asks.length).toBeLessThanOrEqual(MAX_ASKS);
      expect(rendered.body).toMatch(/^dead\(\{service: "shop-api", kind: "entries"\}\): \d+ characters, more than this note has room for; call it\.$/);
      expect(rendered.calls).toEqual([]);
      expect(rendered.keys).toEqual([]);
    });

    it('shares the room between cards: a whole answer takes only its own room past the card’s, never another card’s', async () => {
      const cards = copyOfFixture('shared');
      const whole = await deadSays(cards, call.args);
      const routeWhole = await toolSays(cards, 'who_calls', route.args);
      // Room for neither whole: each is cut within the card's room.
      const room = lineOf(call, whole) + lineOf(route, routeWhole) - 300;
      const plain = await renderCards(dbOf(cards), [card, routeCard], [], room);
      const [, , routeHeader, routeSaid] = plain.body!.split('\n');
      expect(routeHeader).toBe(`${callLine(route)}:`);
      expect(plain.body!.length).toBeLessThanOrEqual(room);

      // With room for the whole answer, it is whole and the other card says what it said within the card's room.
      const wholeRoom = room + 600;
      const rendered = await renderCards(dbOf(cards), [card, routeCard], [], room, wholeRoom);
      const lines = rendered.body!.split('\n');
      expect(lines[1]).toBe(whole);
      expect(lines.slice(2, 4)).toEqual([routeHeader, routeSaid]);
      expect(rendered.body!.length).toBeLessThanOrEqual(wholeRoom);

      // Without room for it whole beside the other card, both are as within the card's room.
      const tight = await renderCards(dbOf(cards), [card, routeCard], [], room, lineOf(call, whole) + lineOf(route, routeSaid!) - 1);
      expect(tight.body).toBe(plain.body);
    });

    it('leaves an answer cut to ids only, still whole, as it is', async () => {
      const cards = copyOfFixture('ids-only');
      const routeWhole = await toolSays(cards, 'who_calls', route.args);
      const ids = await toolSays(cards, 'who_calls', { ...route.args, detail: 0 });
      expect((JSON.parse(ids) as { complete: boolean }).complete).toBe(true);
      const rendered = await renderCards(dbOf(cards), [routeCard], [], lineOf(route, routeWhole) - 50, MAX_WHOLE_CARD_CHARS);
      expect(rendered.body).toBe(`${callLine(route)}:\n${ids}`);
    });

    it('puts back an answer as its call gives it, though it says what it could not read, where the room for a whole one holds it (R229)', async () => {
      const cards = copyOfFixture('own-answer');
      const asked = { tool: 'who_calls', args: { symbol: 'entry:stock-api:http:POST:/orders/:param/hold' } };
      const own = await toolSays(cards, 'who_calls', asked.args);
      expect(isWhole(own)).toBe(false);
      const room = lineOf(asked, own) - 100;
      const rendered = await renderCards(dbOf(cards), [{ key: asked.args.symbol, calls: [asked] }], [], room, lineOf(asked, own));
      expect(rendered.body).toBe(`${callLine(asked)}:\n${own}`);
      // Without the room it is cut as before.
      const cut = await renderCards(dbOf(cards), [{ key: asked.args.symbol, calls: [asked] }], [], room);
      expect(cut.body!.length).toBeLessThanOrEqual(room);
    });

    it('is the hook’s room for a whole answer, past the card’s', () => {
      expect(MAX_WHOLE_CARD_CHARS).toBeGreaterThan(MAX_CARD_CHARS);
    });
  });

  it('runs as a hook: a card once per session, the prompt never written, silence for the rest', async () => {
    const cards = copyOfFixture('hook');
    const outputs: string[] = [];
    const run = (prompt: unknown, session = 's1', argv = ['--cards', cards]): Promise<void> =>
      runPromptHook(argv, {
        stdin: async () => JSON.stringify({ session_id: session, prompt, cwd: scratch }),
        write: async (text) => void outputs.push(text),
        env: {},
      });
    const prompt = 'which code handles ORDER_CANCELLED? secret-words-here';
    await run(prompt);
    expect(outputs).toHaveLength(1);
    const said = JSON.parse(outputs[0]!) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } };
    expect(said.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit');
    expect(said.hookSpecificOutput.additionalContext).toContain('who_consumes({channel: "channel:shop:${…}:orders#ORDER_CANCELLED"})');
    await run(prompt);
    expect(outputs).toHaveLength(1);
    await run(prompt, 's2');
    expect(outputs).toHaveLength(2);
    const seen = readFileSync(join(scratch, 'hook', CARDS_SEEN_FILE), 'utf8');
    expect(seen).toContain('channel:shop:${…}:orders#ORDER_CANCELLED');
    expect(seen).not.toContain('secret-words-here');
    // Nothing named, no index, a broken call: silence.
    await run('write a haiku about orders', 's3');
    await run(prompt, 's4', ['--cards', join(scratch, 'nowhere', 'card-names.json')]);
    await run(42, 's5');
    await runPromptHook(['--cards', cards], { stdin: async () => 'not json', write: async (text) => void outputs.push(text), env: {} });
    expect(outputs).toHaveLength(2);
  });

  it('writes what Claude Code reads from a UserPromptSubmit hook', () => {
    expect(JSON.parse(promptHookOutput('x'))).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'x' } });
  });
});

describe('installing the prompt hook (P386)', () => {
  it('goes beside every other prompt hook with no matcher, and comes out alone', () => {
    const theirs = { hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } };
    const command = promptHookCommand('/p/web', '/p/.flowatlas/card-names.json', false);
    expect(command).toMatch(/prompt-hook\.js" --cards "\/p\/\.flowatlas\/card-names\.json"$/);
    expect(promptHookCommand('/p/web', '/p/.flowatlas/card-names.json', true)).toBe('flowatlas agents prompt-hook --cards "../.flowatlas/card-names.json"');
    const both = withPromptHook(withSearchHook(theirs, 'node search-hook.js --names x'), command);
    expect(both.hooks?.UserPromptSubmit).toEqual([...theirs.hooks.UserPromptSubmit, { hooks: [{ type: 'command', command, timeout: 10 }] }]);
    expect(withPromptHook(both, command).hooks?.UserPromptSubmit).toHaveLength(2);
    expect(withoutPromptHook(withPromptHook(theirs, command))).toEqual(theirs);
    expect(withoutPromptHook(withPromptHook({ model: 'x' }, command))).toEqual({ model: 'x' });
  });

  it('is written by --hook and left out, or taken out, by --no-prompt-cards', async () => {
    const { installAgents, agentsStatus, removeAgents } = await import('../commands/agents.js');
    const root = join(scratch, 'project');
    mkdirSync(join(root, 'web'), { recursive: true });
    writeFileSync(join(root, 'flowatlas.config.json'), JSON.stringify({ services: [{ name: 'web', repo: './web', type: 'angular' }] }));
    const config = join(root, 'flowatlas.config.json');
    const settings = join(root, 'web', '.claude', 'settings.local.json');
    installAgents({ config, hook: true });
    const written = JSON.parse(readFileSync(settings, 'utf8'));
    expect(written.hooks.UserPromptSubmit[0].hooks[0].command).toMatch(/prompt-hook\.js" --cards ".*card-names\.json"$/);
    // The search hook and the edit hook (P387) after a tool call, the prompt hook before a turn.
    expect(written.hooks.PostToolUse).toHaveLength(2);
    installAgents({ config, hook: true, promptCards: false });
    expect(JSON.parse(readFileSync(settings, 'utf8')).hooks.UserPromptSubmit).toBeUndefined();
    installAgents({ config, hook: true });
    expect(agentsStatus({ config }).changes.some((change) => change.file === settings && change.state === 'installed')).toBe(true);
    removeAgents({ config });
    expect(existsSync(settings)).toBe(false);
  });
});
