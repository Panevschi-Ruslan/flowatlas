import { Project, SyntaxKind, type CallExpression } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { quotedWithoutValues, quoteOfQuery, quoteOfRequest, withoutMarks } from './quoted-values.js';
import { AS_CODE, AS_PROSE, keptBefore, keptValuesBefore, pairedWithToday, saidBefore, shownWithoutValues } from './values-kept-before.js';

/** The same text as an earlier version kept it. */
const asBefore = (code: string): string => code.slice(0, 60);

const callIn = (code: string): CallExpression =>
  new Project({ useInMemoryFileSystem: true }).createSourceFile('a.ts', `${code};`).getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression);

const onOneLine = (code: string): string => code.replace(/\s+/g, ' ').trim();

describe('a text of an earlier version, which kept the values (R264)', () => {
  it.each(['', 'Orders.place -> '])('is the same row where the value is, and another where it is not: %s', (named) => {
    for (const code of ["nameFor('hunter2')", "open({ password: 'hunter2', size: 5 }).topic", "['orders', key('hunter2')]"]) {
      const now = `${named}${quotedWithoutValues(code)}`;
      expect(saidBefore(`${named}${code}`, now)).toBe(true);
      expect(saidBefore(now, now)).toBe(true);
      expect(saidBefore(`${named}${code.replace('hunter2', 'hunter3')}`, now)).toBe(false);
      expect(shownWithoutValues(`${named}${code}`)).toBe(withoutMarks(now));
    }
    expect(saidBefore(`${named}nameFor(key)`, `${named}other(key)`)).toBe(false);
  });

  it('is another where what follows it can be seen, however long it is', () => {
    const accepted = "nameFor(aLongArgumentName, 'hunter2', region, place, shelfs)";
    expect(accepted).toHaveLength(60);
    expect(saidBefore(accepted, quotedWithoutValues(`${accepted}.other`, 80))).toBe(false);
    expect(saidBefore('topicsByRegion[region] ?? fallback.topic', "topicsByRegion[region] ?? fallback.topic + nameFor('eu')")).toBe(false);
  });

  it('is the same where that one was cut, which had not every value, or half of one', () => {
    for (const code of [`open({ host: 'stock', password: '${'hunter2'.repeat(9)}' }).topic`, `client.from(region, size, place, shelf, '${'long'.repeat(5)}').named('orders').topicOf(key)`]) {
      expect(saidBefore(`Orders.place -> ${asBefore(code)}`, `Orders.place -> ${quotedWithoutValues(code)}`)).toBe(true);
      expect(saidBefore(`Orders.place -> ${asBefore(code)}`, `Orders.drop -> ${quotedWithoutValues(code)}`)).toBe(false);
    }
  });

  it('is another where it was cut behind a value that stood whole, and that one changed', () => {
    const code = `nameFor('hunter2').topicOf(${'region, '.repeat(6)}key)`;
    const now = quotedWithoutValues(code);
    expect(asBefore(code)).not.toBe(code);
    expect(saidBefore(asBefore(code), now)).toBe(true);
    expect(saidBefore(asBefore(code.replace('hunter2', 'hunter3')), now)).toBe(false);
    // Where a second one was cut in half, the one mark of both says nothing of the first.
    const two = (first: string): string => `nameFor('${first}', '${'long'.repeat(20)}')`;
    expect(saidBefore(asBefore(two('orders')), quotedWithoutValues(two('orders')))).toBe(true);
    expect(saidBefore(asBefore(two('refunds')), quotedWithoutValues(two('orders')))).toBe(true);
    expect(saidBefore(asBefore(two('orders')).replace('nameFor', 'other'), quotedWithoutValues(two('orders')))).toBe(false);
  });

  it('is the same wherever the cut falls: before a value, in its quotes and behind it', () => {
    for (const value of ['', 'a', 'longer value']) {
      for (let length = 0; length < 60; length += 1) {
        const code = `start({ ${'k'.repeat(length)}: at['one'] ?? '${value}', n: 5, last: 'two' })`;
        expect([length, value, saidBefore(asBefore(code), quotedWithoutValues(code))]).toEqual([length, value, true]);
      }
    }
  });

  it('knows one that was cut by what it leaves open, or ends in, and by nothing else', () => {
    for (const code of [
      "[a.b(key, 'hunter2', region, place).topic, orders, refund, stock, prices]",
      "(open(key, 'hunter2', region, place, shelf).topic ?? 'orders').from('stock')",
      "open(key, 'hunter2', region, place, sh).topic ?? 'orders and refunds'",
      "open(key, 'hunter2', region, place, shelf, area123).topic + fallback",
    ]) {
      expect([code, saidBefore(asBefore(code), quotedWithoutValues(code))]).toEqual([code, true]);
    }
    const looksWhole = "open(key, 'hunter2', region, place, shelf, area12).topicOfTheOrders";
    expect(saidBefore(asBefore(looksWhole), quotedWithoutValues(looksWhole))).toBe(false);
  });

  it('is the same of a request over several lines, which a key has on one', () => {
    const code = "fetch(\n      `/orders/${id}`,\n      {\n        method: 'POST',\n        headers: { 'x-api-key': 'hunter2' },\n        body: JSON.stringify(order),\n      },\n    )";
    const now = onOneLine(quoteOfRequest(callIn(code)));
    expect(saidBefore(onOneLine(code.slice(0, 80)), now)).toBe(true);
    expect(saidBefore(onOneLine(code.slice(0, 80)).replace('orders', 'refunds'), now)).toBe(false);
  });

  it('is the same for a request, a query and the id of a name read in part', () => {
    const call = "fetch('/orders/' + idFor('hunter2'), { token: 'hunter2' })";
    const request = quoteOfRequest(callIn(call));
    expect(saidBefore(call, request)).toBe(true);
    expect(saidBefore(call.replace("idFor('hunter2')", "idFor('hunter3')"), request)).toBe(false);
    const query = `Orders.all -> ${quoteOfQuery(callIn("open('hunter2').table('orders').find()"))}`;
    expect(saidBefore("Orders.all -> open('hunter2').table('orders').find", query)).toBe(true);
    expect(saidBefore("Orders.all -> open('hunter3').table('orders').find", query)).toBe(false);
    const id = (part: string): string => `entry:shop#mcp:tool:find{${part}}`;
    expect(saidBefore(id("nameFor('hunter2')"), id(quotedWithoutValues("nameFor('hunter2')", 40)))).toBe(true);
    expect(saidBefore(id("nameFor('hunter2')").replace('find', 'drop'), id(quotedWithoutValues("nameFor('hunter2')", 40)))).toBe(false);
  });

  it('is asked of all that was kept', () => {
    const [before, now] = ["open('hunter2')", quotedWithoutValues("open('hunter2')")];
    expect(keptBefore({ receiver: before, at: [{ why: before }, 1] }, { at: [{ why: now }, 1], receiver: now })).toBe(true);
    for (const other of [{ receiver: before }, { receiver: before, at: [1, { why: before }] }, { receiver: before, at: { 0: { why: before }, 1: 1 } }, { receiver: "open('hunter3')", at: [{ why: before }, 1] }, null, before]) {
      expect(keptBefore(other, { at: [{ why: now }, 1], receiver: now })).toBe(false);
    }
  });

  it('is found in a sentence, with an apostrophe in it', () => {
    const said = (code: string): string => `The queue's name is ${code}, and it isn't read.`;
    const now = said(quotedWithoutValues("open('hunter2').topic"));
    expect(saidBefore(said("open('hunter2').topic"), now)).toBe(true);
    expect(saidBefore(said("open('hunter3').topic"), now)).toBe(false);
    expect(saidBefore(said("shut('hunter2').topic"), now)).toBe(false);
  });
});

describe('texts of an earlier version beside those of today', () => {
  it('are paired one for one, those that are equal first', () => {
    const long = `open(region, { of: 'hunter2', at: '${'long '.repeat(20)}' })`;
    const today = [quotedWithoutValues(long), quotedWithoutValues("nameFor('hunter2')"), quotedWithoutValues("nameFor('hunter3')")];
    expect(pairedWithToday(["nameFor('hunter3')", asBefore(long), asBefore(long), "nameFor('other')"], today, AS_CODE)).toEqual([today[2], today[0], undefined, undefined]);
    // One that is equal is never taken by one that was cut.
    expect(pairedWithToday(['open(regi', 'open(region)'], ['open(region)'], AS_CODE)).toEqual([undefined, 'open(region)']);
  });

  it('are paired by thousands without each being held against each', () => {
    const codes = Array.from({ length: 5000 }, (_, i) => `open({ of: region${i}, key: 'hunter${i}', at: '${'long '.repeat(9)}' }).topic`);
    const started = performance.now();
    const pairs = pairedWithToday(codes.map(asBefore), codes.map((code) => quotedWithoutValues(code)), AS_CODE);
    expect(pairs.filter((each) => each === undefined)).toEqual([]);
    pairedWithToday(codes.map((code) => `rule|a|${code}|b`), codes.map((code) => `rule|a|${quotedWithoutValues(code, 200)}|b`), AS_PROSE);
    // Under a second where nothing else runs. Held against each other they take minutes.
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});

describe('which services of a base an earlier version wrote', () => {
  const services = (said: Record<string, boolean>) => ({ services: Object.entries(said).map(([name, isLeftOut]) => ({ name, ...(isLeftOut ? { valuesLeftOut: true as const } : {}) })) });
  it.each([
    ['none where both leave them out', { shop: true }, { shop: true }, false, false],
    ['none where neither does', { shop: false }, { shop: false }, false, false],
    ['the one that says nothing, and what is of no service', { shop: false, orders: true }, { shop: true, orders: true }, true, true],
    ['another than the one that is asked about', { shop: true, orders: false }, { shop: true, orders: true }, false, true],
    ['none where only the head keeps them', { shop: true }, { shop: false }, false, false],
  ])('is %s', (_what, base, head, isShop, isNoService) => {
    const isKept = keptValuesBefore(services(base), services(head));
    expect([isKept('shop'), isKept(undefined), isKept('elsewhere')]).toEqual([isShop, isNoService, isNoService]);
  });
});
