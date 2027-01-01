import { ANSWER_READ_META, type FieldRead } from '@flowatlas/core';
import type { GraphDb } from '@flowatlas/linker';
import { afterAll, describe, expect, it } from 'vitest';
import { buildTestDb, edge, entry, node, removeTestDbs } from '../test-graph.js';
import { answerFindingsOf } from '../tools/findings.js';
import { answerOf } from './answer-fields.js';

/** Every read a client makes of a field that is not returned counts, not the first alone (R243). */
const CALL = 'ui_api_call:shop-web#src/api.ts:3:10';
const OTHER = 'ui_api_call:shop-web#src/api.ts:9:10';
const ROUTE = 'entry:orders:http:GET:/orders';
const PAGE = 'shop-web#src/page.ts:page';
const CARD = 'shop-web#src/card.ts:card';
const HANDLER = 'orders#src/orders.ts:Orders.one';

afterAll(() => removeTestDbs());

/** A route that answers `{ id }`, and what each request into it reads of that. */
const read = (byCall: Record<string, FieldRead[]>): GraphDb =>
  buildTestDb({
    nodes: [
      ...Object.entries(byCall).map(([call, reads]) => node(call, { repo: 'shop-web', type: 'ui_api_call', label: 'GET /orders', meta: { [ANSWER_READ_META]: reads } })),
      node(PAGE, { repo: 'shop-web', file: 'src/page.ts', label: 'page' }),
      node(CARD, { repo: 'shop-web', file: 'src/card.ts', label: 'card' }),
      node(HANDLER),
      entry(ROUTE, { label: 'GET /orders', meta: { method: 'GET', path: '/orders' } }),
    ],
    edges: [...Object.keys(byCall).map((call) => edge(call, ROUTE, { type: 'hits' })), edge(ROUTE, HANDLER, { type: 'handles', returns: '{id:string}' })],
  });

const bare = (line: number, more: Partial<FieldRead> = {}): FieldRead => ({ field: 'note', in: PAGE, line, ...more });
const checked = (line: number): FieldRead => bare(line, { guarded: true });
const listed = (db: GraphDb): string[] => answerFindingsOf(db).rows.map(({ precision, loc }) => `${precision} ${loc}`);

describe('a field a client reads more than once and no route returns (R243)', () => {
  it('is listed where the first read is checked and a later one is not, at the later one', () => {
    const db = read({ [CALL]: [checked(3), bare(4)] });
    expect(answerOf(db, ROUTE, undefined)?.answer.missing).toEqual([{ field: 'note', id: PAGE, line: 4 }]);
    expect(listed(db)).toEqual(['high src/page.ts:4']);
  });

  it('is listed where another function reads it with no check', () => {
    expect(listed(read({ [CALL]: [checked(3), bare(8, { in: CARD })] }))).toEqual(['high src/card.ts:8']);
  });

  it('is listed where a part of it is read with no check', () => {
    expect(listed(read({ [CALL]: [checked(3), bare(5, { field: 'note.text' })] }))).toEqual(['high src/page.ts:5']);
  });

  it('is held back where every read is checked', () => {
    const db = read({ [CALL]: [checked(3), checked(4)] });
    expect(listed(db)).toEqual([]);
    expect(answerFindingsOf(db).heldBack?.count).toBe(1);
  });

  it('is judged request by request', () => {
    const db = read({ [CALL]: [checked(3)], [OTHER]: [bare(8, { in: CARD })] });
    expect(answerOf(db, ROUTE, undefined)?.answer.missing).toEqual([
      { field: 'note', id: PAGE, line: 3, guarded: true },
      { field: 'note', id: CARD, line: 8 },
    ]);
  });

  it('is listed at medium where each unchecked read may be checked in a way not read', () => {
    const maybe = read({ [CALL]: [checked(3), bare(4, { maybeChecked: true })] });
    expect(listed(maybe)).toEqual(['medium src/page.ts:4']);
    expect(answerFindingsOf(maybe).rows[0]?.message).toContain('it may be checked for in a way that was not read');
    expect(listed(read({ [CALL]: [bare(4, { maybeChecked: true }), bare(6)] }))).toEqual(['high src/page.ts:6']);
  });
});
