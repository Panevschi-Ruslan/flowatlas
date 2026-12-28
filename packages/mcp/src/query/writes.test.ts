import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { ProjectGraph } from '@flowatlas/core';
import { openGraphDb, writeGraphDb, type GraphDb, type LinkReport } from '@flowatlas/linker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writesOf } from './requests.js';

const FIXTURE = resolve(import.meta.dirname, '../../../../fixtures/multi-repo-tables-read-by-writes');
const jsonOf = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURE, name), 'utf8'));

describe('the tables a method writes (P406), where its statement reads others (R253)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'flowatlas-r253-'));
  let db: GraphDb;
  beforeAll(() => {
    writeGraphDb(jsonOf('expected.project-graph.json') as ProjectGraph, jsonOf('expected.link-report.json') as LinkReport, join(directory, 'graph.db'));
    db = openGraphDb(join(directory, 'graph.db'));
  });
  afterAll(() => {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    ['waiting', undefined],
    ['fill', ['archive']],
    ['refresh', ['archive']],
    ['refreshJoined', ['archive']],
    ['clearListed', ['archive']],
    ['merge', ['archive']],
    ['copy', ['archive_copy']],
    ['fillRecent', ['archive']],
    ['move', ['archive', 'archive_copy']],
    ['again', ['archive']],
    ['both', ['archive', 'archive_copy']],
  ])('%s writes %j', (method, writes) => {
    const node = db.node(`reports#src/archive/archive.service.ts:ArchiveService.${method}`);
    expect(node).toBeDefined();
    expect(writesOf(db, node).writes).toEqual(writes);
  });
});
