import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { checkContracts, type ContractReport } from '@flowatlas/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { runContracts } from '../commands/contracts.js';
import type { QueryIo } from '../query/answer.js';

/**
 * Generics from the source to the answer (R239): `fixtures/open-spreads` is
 * built, and compared as `flowatlas contracts` does it, out of the database,
 * which holds less than the graph it is written from.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-generics-'));
const config = join(scratch, 'open-spreads', 'flowatlas.config.json');

const silent: QueryIo = { out: () => undefined, err: () => undefined };

let fromGraph: ContractReport;
let fromDatabase: ContractReport;

beforeAll(async () => {
  cpSync(join(ROOT, 'fixtures', 'open-spreads'), join(scratch, 'open-spreads'), {
    recursive: true,
    filter: (from) => !from.split(sep).includes('.flowatlas'),
  });
  const built = await buildProject({ config, builtAt: '2026-01-01T00:00:00.000Z' });
  fromGraph = checkContracts(built.project);
  fromDatabase = runContracts({ config, format: 'json' }, silent).report;
}, 240_000);

afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** What is said of the body one route is sent: its findings, and the rules that left something out. */
const said = (report: ContractReport, route: string): { found: string[]; rules: string[] } => {
  const rows = report.edges.filter(({ edge, direction }) => direction === 'request' && edge.to.endsWith(`:/${route}`));
  expect(rows, route).toHaveLength(1);
  return {
    found: [...new Set((rows[0]?.findings ?? []).map(({ severity, kind, field }) => `${severity} ${kind} ${field}`))].sort(),
    rules: rows[0]?.rulesApplied ?? [],
  };
};

const wrong = (...fields: string[]): string[] => fields.map((field) => `error type_mismatch ${field}`);

describe('a generic whose argument has a way to go', () => {
  it.each<[string, string, string[], string[]?]>([
    ['parameters in another order than those of what is extended', 'swapped-good', []],
    ['the same, wrong', 'swapped-bad', wrong('count', 'name')],
    ['parameters in another order in a field', 'turned-good', []],
    ['the same, wrong', 'turned-bad', wrong('item.count', 'item.name')],
    ['a default that is another parameter', 'default-good', []],
    ['the same, wrong', 'default-bad', wrong('name', 'note')],
    ['a method with a parameter of the same name', 'shadow-good', []],
    ['the same, wrong', 'shadow-bad', wrong('name')],
    ['another name for it', 'alias-good', []],
    ['the same, wrong', 'alias-bad', wrong('name')],
    ['another name for it with its argument', 'alias-number', wrong('name')],
    ['an interface that extends it with an argument', 'sub-good', []],
    ['the same, wrong', 'sub-bad', wrong('name')],
    ['a choice of two of them, one wrong', 'either-bad', wrong('name')],
    ['a choice for an argument, one wrong', 'mixed-bad', wrong('name')],
    ['a record of it', 'record-good', []],
    ['a record of it, wrong', 'record-bad', wrong('counts.*')],
    ['one of a package that was not read', 'package', [], ['type-missing:.']],
  ])('%s: harder/%s', (_form, route, found, rules = []) => {
    expect(said(fromDatabase, `harder/${route}`)).toEqual({ found, rules });
    expect(said(fromGraph, `harder/${route}`)).toEqual({ found, rules });
  });
});

describe('a generic with nothing put in for its parameter', () => {
  // The database keeps which names are parameters (R244), so both say the same.
  it('is no mismatch, and is said to be compared in part', () => {
    expect(said(fromDatabase, 'filled/box-unfilled')).toEqual({ found: [], rules: ['type-parameter-skip:name'] });
    expect(said(fromGraph, 'filled/box-unfilled')).toEqual({ found: [], rules: ['type-parameter-skip:name'] });
  });

  it('gives every crossing the same answer from the database as from the graph', () => {
    expect(fromDatabase.edges).toEqual(fromGraph.edges);
  });

  it('is none to either where the parameter stands by itself', () => {
    expect(said(fromDatabase, 'generic/inside')).toEqual({ found: [], rules: ['type-parameter-skip:item'] });
  });
});
