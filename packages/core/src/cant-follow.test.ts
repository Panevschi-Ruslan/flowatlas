import { describe, expect, it } from 'vitest';
import { GraphBuilder } from './builder.js';
import { causeMeta, causeOfRow, groupCantFollow, HINTS_DIFFER, HINTS_DIFFER_UNLISTED, placeIdOf, type CantFollowRow } from './cant-follow.js';
import { wasMissed } from './model/graph.js';

const call = (file: string, line: number, cause: string, pkg?: string) => ({
  file,
  line,
  reason: 'call-dynamic-receiver',
  level: 'info' as const,
  symbol: `Orders.place -> x${line}.go`,
  ...causeMeta(pkg === undefined ? { cause } : { cause, package: pkg }),
});

describe('folding keeps why', () => {
  it('lists the causes of the places a folded row stands for, most first, a few places each', () => {
    const builder = new GraphBuilder({ repo: 'shop', generatedAt: 'fixed' });
    builder.addUnresolved(call('src/a.ts', 1, 'module-not-installed', '@shop/mailer'));
    builder.addUnresolved(call('src/a.ts', 2, 'dynamic-member'));
    for (let line = 3; line <= 7; line += 1) builder.addUnresolved(call('src/b.ts', line, 'module-not-installed', '@shop/mailer'));
    const [row] = builder.build().unresolved;
    expect(row?.sites).toBe(7);
    expect(row?.meta?.['cause']).toBeUndefined();
    const causes = row?.meta?.['causes'] as Array<{ cause: string; package?: string; sites: number; samples: unknown[] }>;
    expect(causes.map(({ cause, package: pkg, sites }) => [cause, pkg, sites])).toEqual([
      ['module-not-installed', '@shop/mailer', 6],
      ['dynamic-member', undefined, 1],
    ]);
    expect(causes[0]?.samples).toHaveLength(3);
    // Every place past the samples is in a file the samples already name.
    expect((causes[0] as { files?: string[] }).files).toBeUndefined();
  });

  it('names every other file the places of a cause are in, past its samples (P255)', () => {
    const builder = new GraphBuilder({ repo: 'shop', generatedAt: 'fixed' });
    for (const file of ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/e.ts', 'src/d.ts', 'src/a.ts', 'src/d.ts']) {
      builder.addUnresolved(call(file, 1 + file.length, 'module-not-installed', '@shop/mailer'));
    }
    const [row] = builder.build().unresolved;
    const [part] = row?.meta?.['causes'] as Array<{ samples: Array<{ file: string }>; files?: string[] }>;
    expect(part?.samples.map((sample) => sample.file)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
    expect(part?.files).toEqual(['src/d.ts', 'src/e.ts']);
  });

  it('adds nothing to a folded row whose places never said why', () => {
    const builder = new GraphBuilder({ repo: 'shop', generatedAt: 'fixed' });
    builder.addUnresolved({ file: 'src/a.ts', line: 1, reason: 'type-generic-uninstantiated', level: 'info' });
    builder.addUnresolved({ file: 'src/a.ts', line: 2, reason: 'type-generic-uninstantiated', level: 'info' });
    expect(builder.build().unresolved[0]?.meta).toBeUndefined();
  });
});

describe('the breakdown', () => {
  const rows: CantFollowRow[] = [
    {
      file: 'src/a.ts',
      line: 1,
      reason: 'call-dynamic-receiver',
      level: 'info',
      sites: 5,
      service: 'shop',
      meta: {
        causes: [
          { cause: 'module-not-installed', package: '@shop/mailer', sites: 4, samples: [{ file: 'src/a.ts', line: 1, symbol: 'Orders.place -> mail.send' }] },
          { cause: 'callback-param', sites: 1, samples: [{ file: 'src/a.ts', line: 9 }] },
        ],
      },
    },
    { file: 'src/b.ts', line: 3, reason: 'type-unresolved', service: 'shop', meta: { cause: 'module-not-installed', package: '@shop/mailer' } },
    { file: 'src/c.ts', line: 4, reason: 'type-unresolved', service: 'pay', meta: { cause: 'module-not-installed', package: '@shop/ledger' } },
    { file: 'src/d.ts', line: 5, reason: 'dynamic-table-name', service: 'pay' },
    // A finding (P81), never a step the reader could not follow.
    { file: 'src/e.ts', line: 6, reason: 'query-in-loop', level: 'info', service: 'pay' },
  ];

  it('counts what every other figure counts, and nothing at level nothing', () => {
    const found = groupCantFollow(rows);
    const missed = rows.filter(wasMissed);
    expect(found.total).toEqual({ rows: missed.length, sites: missed.reduce((sum, row) => sum + (row.sites ?? 1), 0) });
    expect(found.causes.reduce((sum, cause) => sum + cause.sites, 0)).toBe(found.total.sites);
  });

  it('groups by cause, then package, most places first', () => {
    const found = groupCantFollow(rows);
    expect(found.causes.map((cause) => [cause.label, cause.sites])).toEqual([
      ['module-not-installed', 6],
      ['callback-param', 1],
      ['dynamic-table-name', 1],
    ]);
    expect(found.causes[0]?.packages.map((pkg) => [pkg.package, pkg.sites])).toEqual([
      ['@shop/mailer', 5],
      ['@shop/ledger', 1],
    ]);
    expect(found.causes[0]?.reasons).toEqual(['call-dynamic-receiver', 'type-unresolved']);
    expect(found.packages.map((pkg) => [pkg.package, pkg.sites])).toEqual([
      ['@shop/mailer', 5],
      ['@shop/ledger', 1],
    ]);
  });

  it('labels a cause with its package when there is only one, and cuts what is past the top', () => {
    const found = groupCantFollow(rows, { top: 1, package: '@shop/ledger' });
    expect(found.causes.map((cause) => cause.label)).toEqual(['module-not-installed:@shop/ledger']);
    expect(groupCantFollow(rows, { top: 1 }).truncated).toEqual({ causes: 2, packages: 1 });
  });

  it('lists the causes from an offset, counting only those past the page as cut (P93)', () => {
    const page = groupCantFollow(rows, { top: 1, offset: 1 });
    expect(page.causes.map((cause) => cause.label)).toEqual(['callback-param']);
    expect(page.truncated?.causes).toBe(1);
    expect(groupCantFollow(rows, { top: 1, offset: 2 }).truncated?.causes).toBeUndefined();
    expect(groupCantFollow(rows, { offset: 9 }).causes).toEqual([]);
    expect(groupCantFollow(rows, { offset: 9 }).total).toEqual(groupCantFollow(rows).total);
  });

  it('narrows to a service and a cause', () => {
    expect(groupCantFollow(rows, { service: 'pay' }).total).toEqual({ rows: 2, sites: 2 });
    expect(groupCantFollow(rows, { cause: 'callback-param' }).total).toEqual({ rows: 1, sites: 1 });
  });

  describe('what to do, where the rows of a cause say it themselves', () => {
    const table = (line: number, hint?: string): CantFollowRow => ({ file: 'src/models.py', line, reason: 'dynamic-table-name', service: 'shop', ...(hint === undefined ? {} : { hint }) });
    const said = (...rows: CantFollowRow[]) => {
      const [cause] = groupCantFollow(rows).causes;
      return { hint: cause?.hint, places: cause?.packages.flatMap(({ samples }) => samples.map(({ hint }) => hint)) };
    };

    it('is said once where they agree', () => {
      expect(said(table(1, 'Name the table of Order.'))).toEqual({ hint: 'Name the table of Order.', places: [undefined] });
      expect(said(table(1, 'Name it.'), table(2, 'Name it.'))).toEqual({ hint: 'Name it.', places: [undefined, undefined] });
      expect(said(table(1), table(2))).toEqual({ hint: 'dynamic-table-name', places: [undefined, undefined] });
    });

    it('is said at each place where they do not, and none of them for the group', () => {
      expect(said(table(1, 'Name the table of Order.'), table(2, 'Name the table of Item.'), table(3))).toEqual({
        hint: HINTS_DIFFER,
        places: ['Name the table of Order.', 'Name the table of Item.', undefined],
      });
      // Nor is it said for one that says nothing.
      expect(said(table(1, 'Name the table of Order.'), table(2))).toEqual({ hint: HINTS_DIFFER, places: ['Name the table of Order.', undefined] });
      // One past the places that are listed counts too.
      expect(said(table(1, 'A.'), table(2, 'A.'), table(3, 'A.'), table(4, 'B.'))).toEqual({ hint: HINTS_DIFFER, places: ['A.', 'A.', 'A.'] });
    });

    it('promises no place a sentence of its own where none is listed', () => {
      const rows = [table(1, 'A.'), table(2, 'B.')];
      const hintsOf = (all: CantFollowRow[], samples = 3) => groupCantFollow(all, { samples }).causes.map(({ hint }) => hint);
      expect(hintsOf(rows, 1)).toEqual([HINTS_DIFFER]);
      expect(hintsOf(rows, 0)).toEqual([HINTS_DIFFER_UNLISTED]);
      // Nor where the rows stand for many and kept none of them.
      const folded = { meta: { causes: [{ cause: 'dynamic-table-name', sites: 4, samples: [] }] } };
      expect(hintsOf(rows.map((row) => ({ ...row, ...folded })))).toEqual([HINTS_DIFFER_UNLISTED]);
      // One sentence for all of them is said all the same.
      expect(hintsOf([table(1, 'A.'), table(2, 'A.')], 0)).toEqual(['A.']);
    });

    it('is the sentence of the catalogue where the cause has one', () => {
      const missing = (line: number, hint: string): CantFollowRow => ({ ...table(line, hint), reason: 'type-unresolved', meta: { cause: 'module-not-installed', package: '@shop/mailer' } });
      const found = said(missing(1, 'A.'), missing(2, 'B.'));
      expect(found.hint).toContain('@shop/mailer');
      expect(found.places).toEqual([undefined, undefined]);
    });

    it('is read within the service, the cause and the page asked for', () => {
      const rows = [table(1, 'A.'), { ...table(2, 'B.'), service: 'pay' }, { ...table(3, 'C.'), reason: 'sql-parse-failed' }];
      expect(groupCantFollow(rows, { service: 'pay' }).causes[0]?.hint).toBe('B.');
      expect(groupCantFollow(rows).causes.map(({ cause, hint }) => [cause, hint])).toEqual([['dynamic-table-name', HINTS_DIFFER], ['sql-parse-failed', 'C.']]);
    });
  });

  it('reads a reason that is one cause under another name as that cause', () => {
    expect(causeOfRow({ reason: 'call-through-token' })).toEqual({ cause: 'untyped-di-token' });
    expect(causeOfRow({ reason: 'route-unguarded' })).toEqual({ cause: 'route-unguarded' });
  });
});

describe('the node a place is in', () => {
  const ids = new Set(['shop#src/a.ts:Orders.place', 'shop#src/a.ts:handler']);
  const has = (id: string): boolean => ids.has(id);

  it('is the caller a call row names, and only when the graph holds it', () => {
    expect(placeIdOf({ service: 'shop', file: 'src/a.ts', line: 1, symbol: 'Orders.place -> mail.send' }, has)).toBe('shop#src/a.ts:Orders.place');
    expect(placeIdOf({ service: 'shop', file: 'src/a.ts', line: 1, symbol: 'handler@3 -> log.info' }, has)).toBe('shop#src/a.ts:handler');
    expect(placeIdOf({ service: 'shop', file: 'src/b.ts', line: 1, symbol: 'Orders.place -> mail.send' }, has)).toBeUndefined();
    expect(placeIdOf({ service: 'shop', file: 'src/a.ts', line: 1, symbol: 'Receipt' }, has)).toBeUndefined();
  });
});
