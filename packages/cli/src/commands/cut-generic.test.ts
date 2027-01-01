import { checkContracts, type ContractReport } from '@flowatlas/contracts';
import { createFlowatlasServer } from '@flowatlas/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { CLIENT, CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/**
 * An answer of a generic that ends by itself after more steps than are
 * followed (R259). Its two ends are never said to agree in what is behind
 * that, nor to differ.
 */
let project: Crossings;

const COUNTED = "interface Last {\n  id: string;\n}\ninterface Counted<T extends unknown[]> {\n  at: T['length'] extends 14 ? Last : null;\n  next: T['length'] extends 14 ? null : Counted<[...T, 0]>;\n}\n";
const ANSWER = ':GET:/items/:param/shelf';

type Edit = (swap: Crossings['swap']) => void;
const NOTHING: Edit = () => {};
const LAST: Edit = (swap) => swap(CONTROLLER, 'interface Last {\n  id: string;', 'interface Last {\n  id: number;');

beforeAll(() => {
  project = makeCrossings('cut-generic');
  for (const file of [CONTROLLER, CLIENT]) project.swap(file, 'interface Shelf {\n', `${COUNTED}interface Shelf {\n  counted: Counted<[]>;\n`);
  project.swap(CONTROLLER, '    return { row: id, left: 1 };', "    return { row: id, left: 1, counted: JSON.parse('{}') as Counted<[]> };");
  for (const service of ['catalog-api', 'storefront']) project.git(service, 'commit', '-qam', 'deep answers');
}, 60_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

const isAnswer = ({ edgeKey, direction }: { edgeKey: string; direction: string | null }): boolean => edgeKey.includes(ANSWER) && direction === 'response';

/** What `check_contract` answers of the answer's edge. */
const told = async (dbPath: string, edge: ContractReport['edges'][number]['edge']): Promise<string> => {
  const server = createFlowatlasServer({ dbPath, allTools: true, toolsPollMs: 0 });
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    const { content } = (await client.callTool({ name: 'check_contract', arguments: { verbose: true, from: edge.from, to: edge.to } })) as { content: Array<{ text: string }> };
    return content[0]!.text;
  } finally {
    await client.close();
    await server.close();
  }
};

describe('an answer that goes on further than it is read (R259)', { timeout: 240_000 }, () => {
  it.each([
    ['both ends are the same', NOTHING],
    ['what is behind it differs', LAST],
  ])('is compared as far as it was read where %s, and said to be', async (_name, edit) => {
    edit(project.swap);
    const { project: graph, dbPath } = await buildProject({ config: project.config });
    for (const depth of [3, 20]) {
      const [answer, ...others] = checkContracts(graph, { depth }).edges.filter(isAnswer);
      expect(others).toEqual([]);
      expect(answer!.findings).toEqual([]);
      expect(answer!.rulesApplied).toEqual([expect.stringMatching(/^unreadable-type:/)]);
    }
    const { edge } = checkContracts(graph).edges.find(isAnswer)!;
    const answered = JSON.parse(await told(dbPath, edge)) as { response: { status: string; note?: string } };
    expect(answered.response).toMatchObject({ status: 'unchecked', note: expect.stringContaining('was not read any further') });
  });
});
