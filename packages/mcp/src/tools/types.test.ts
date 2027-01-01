import type { TypeEntry } from '@flowatlas/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFlowatlasServer } from '../server.js';
import { projectType, referencedIds } from './types.js';

/**
 * A type is shown with all that is known of it (R259): its text says `object`
 * of a record and three dots less of a tuple, and the entry has the rest.
 */
const ROOT = resolve(import.meta.dirname, '../../../..');

const connected = async (fixture: string): Promise<Client> => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = createFlowatlasServer({ configPath: join(ROOT, 'fixtures', fixture, 'flowatlas.config.json'), allTools: true });
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  return client;
};

let forms: Client;
let deep: Client;

const call = async (args: Record<string, unknown>, client = forms): Promise<any> => {
  const response = (await client.callTool({ name: 'get_type', arguments: { verbose: true, ...args } })) as { content: Array<{ text: string }> };
  return JSON.parse(response.content[0]!.text);
};

beforeAll(async () => {
  [forms, deep] = [await connected('nested-type-forms'), await connected('nest-types')];
});

afterAll(async () => {
  await forms.close();
  await deep.close();
});

describe('what get_type shows of a type', () => {
  it('is the record a field is, with the type in it', async () => {
    const answer = await call({ type: 'type:catalog#PriceMap' });
    expect(answer.type.fields).toEqual([
      { name: 'byCode', type: 'Record<string,type:catalog#Price>', optional: false },
      { name: 'lists', type: 'Record<string,type:catalog#Price[]>', optional: false },
    ]);
    expect(Object.keys(answer.nested)).toEqual(['type:catalog#Price']);
    expect(answer.complete).toBe(true);
  });

  it('is what stands under any key of an interface that names none', async () => {
    const answer = await call({ type: 'type:catalog#PriceIndex' });
    expect(answer.type.index).toBe('type:catalog#Price');
    expect(Object.keys(answer.nested)).toEqual(['type:catalog#Price']);
  });

  it('is the place of a tuple that repeats', async () => {
    const answer = await call({ type: 'type:catalog#PriceRow' });
    expect(answer.type.fields).toEqual([
      { name: 'row', type: '[type:catalog#Price,...type:catalog#Price[]]', optional: false },
      { name: 'last', type: '[...string[],type:catalog#Price]', optional: false },
    ]);
  });
});

describe('a type whose reading ends in it', () => {
  it('is not complete, and the place is named', async () => {
    const answer = await call({ type: 'type:nest-types#L0' }, deep);
    expect(answer.complete).toBe(false);
    expect(answer.left).toEqual([expect.stringMatching(/^inline\.a\.b: more is declared there/)]);
  });

  const entry: TypeEntry = { name: 'Order', kind: 'object', declaredIn: 'orders#src/a.ts', structuralHash: 'x', fields: [{ name: 'by', type: 'object', optional: false }], meta: { known: { fields: { by: 'Record<string,type:orders#Line>' }, index: 'type:orders#Any' }, declKind: 'interface' } };

  it('names what it leads to by what is known, and shows the rest of its meta alone', () => {
    expect(referencedIds(entry)).toEqual(['type:orders#Any', 'type:orders#Line']);
    expect(projectType(entry, 2)).toMatchObject({ index: 'type:orders#Any', structuralHash: 'x', meta: { declKind: 'interface' } });
    expect(projectType(entry, 2).meta).toEqual({ declKind: 'interface' });
  });
});
