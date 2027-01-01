import { renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { verdictOf } from '@flowatlas/mcp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runCheck } from './check.js';
import { runDiff } from './diff.js';
import { CLIENT, CONTROLLER, makeCrossings, type Crossings } from './test-crossings.js';

/**
 * A call that sends one record and is read as another (R259). Both have the
 * text `object`, at one place, so what each is of is told apart by what it is
 * there, or nothing is compared and a break is `safe`.
 */
const quiet = { out(): void {}, err(): void {}, tty: false };
const TYPES = 'interface Note { text: string }\ninterface Reply { code: number }\n';
const LABEL = 'interface Label { name: string }\n';
const TAG = 'interface Tag { word: string }\n';
let project: Crossings;

beforeAll(async () => {
  project = makeCrossings('body-and-answer');
  project.swap(CONTROLLER, 'interface Shelf {', `${TYPES}\ninterface Shelf {`);
  project.swap(CONTROLLER, "  @Get(':id/shelf')", "  @Patch(':id/notes')\n  notes(@Param('id') id: string, @Body() body: Record<string, Note>): Record<string, Reply> {\n    return JSON.parse(JSON.stringify([id, body]));\n  }\n\n  @Get(':id/shelf')");
  project.swap(CLIENT, 'interface Shelf {', `${TYPES}\ninterface Shelf {`);
  project.swap(
    CLIENT,
    '  async shelf(',
    "  async notes(id: string, body: Record<string, Note>) {\n    const { data } = await firstValueFrom(this.http.patch<Record<string, Reply>>(`${this.config.get('CATALOG_API_URL')}/items/${id}/notes`, body));\n    return data;\n  }\n\n  async shelf(",
  );
  // A handler with two records: what the graph has of the route does not say which of its parameters is the body.
  project.swap(CONTROLLER, '  @Get(\':id/shelf\')', "  @Patch(':id/labels')\n  labels(@Query() query: Record<string, string>, @Body() body: Record<string, Label>): string {\n    return JSON.stringify([query, body]);\n  }\n\n  @Get(':id/shelf')");
  project.swap(CONTROLLER, 'interface Shelf {', `${LABEL}\ninterface Shelf {`);
  project.swap(CONTROLLER, "import { Body,", "import { Query, Body,");
  project.swap(CLIENT, 'interface Shelf {', `${LABEL}\ninterface Shelf {`);
  project.swap(
    CLIENT,
    '  async shelf(',
    "  async labels(id: string, body: Record<string, Label>) {\n    const { data } = await firstValueFrom(this.http.patch<string>(`${this.config.get('CATALOG_API_URL')}/items/${id}/labels`, body));\n    return data;\n  }\n\n  async shelf(",
  );
  // A call in a function inside another, which the graph names by the one around it, and nothing there says what it sends.
  project.swap(CONTROLLER, "  @Get(':id/shelf')", "  @Patch(':id/tags')\n  tags(@Body() body: Record<string, Tag>): string {\n    return JSON.stringify(body);\n  }\n\n  @Get(':id/shelf')");
  project.swap(CONTROLLER, 'interface Shelf {', `${TAG}\ninterface Shelf {`);
  project.swap(CLIENT, 'interface Shelf {', `${TAG}\ninterface Shelf {`);
  project.swap(CLIENT, '@Injectable()', "export function tagsOf(http: HttpService, config: ConfigService, id: string, body: Record<string, Tag>) {\n  function send() {\n    return http.patch<string>(`${config.get('CATALOG_API_URL')}/items/${id}/tags`, body);\n  }\n  return send();\n}\n\n@Injectable()");
  for (const service of ['catalog-api', 'storefront']) {
    project.git(service, 'commit', '-qam', 'notes');
    project.git(service, 'tag', '-f', 'v1');
  }
  await buildProject({ config: project.config });
}, 240_000);
beforeEach(() => project.reset());
afterAll(() => project.remove());

const judged = async (): Promise<[string, string[]]> => {
  const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
  return [verdictOf(report).verdict, report.contracts.new.map(({ direction, field }) => `${direction} ${field}`)];
};

describe('a call that sends one record and is read as another', { timeout: 240_000 }, () => {
  it('is what it was where neither changed', async () => {
    expect(await judged()).toEqual(['safe', []]);
  });

  it.each([
    ['what is sent', 'text: string', 'text: number', 'request *.text'],
    ['what it is read as', 'code: number', 'code: string', 'response *.code'],
  ])('is broken where %s changed at one end', async (_name, from, to, said) => {
    for (const file of [CLIENT, CONTROLLER]) {
      project.reset();
      project.swap(file, from, to);
      expect(await judged(), file).toEqual(['unsafe', [said]]);
    }
  });
});

describe.each([
  ['either of two records a handler takes', '/labels', LABEL],
  ['any record its file knows, at a call that nothing is said of', '/tags', TAG],
])('a body that may be %s', { timeout: 240_000 }, (_what, route, declared) => {
  /** The verdict, and the rows of the body: one, whoever says it. */
  const said = async (): Promise<[string, Array<[string, string | undefined]>]> => {
    const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
    const rows = (report.spec?.uncompared ?? []).filter(({ operation }) => operation.includes(route));
    return [verdictOf(report).verdict, rows.map(({ field, behind }) => [field, behind])];
  };
  const isOpen = (rows: ReadonlyArray<readonly [string, string | undefined]>): boolean => rows.some(([, behind]) => behind !== undefined);

  it('decides nothing where neither end is another than it was, in whatever file', async () => {
    const [verdict, rows] = await said();
    expect([verdict, isOpen(rows)]).toEqual(['safe', false]);
    // What runs is held against itself, and says once of the place that it was not compared.
    const { sections } = await runCheck({ config: project.config, env: ['prod'], environ: {} }, quiet);
    const { verdict: env, notes } = sections[0]!.report.verdict;
    expect([env, notes.filter((note) => note.includes(route)).map((note) => note.split(route).length - 1)]).toEqual(['deployable', [1]]);
    for (const file of [CLIENT, CONTROLLER]) project.swap(file, declared, `// What it is called.\n${declared}`);
    expect(await said()).toEqual([verdict, rows]);
    const renamed = join(project.root, 'storefront/src/items.client.ts');
    try {
      renameSync(join(project.root, CLIENT), renamed);
      for (const file of ['storefront/src/shop.controller.ts', 'storefront/src/app.module.ts']) project.swap(file, './catalog.client', './items.client');
      expect(await said()).toEqual([verdict, rows]);
    } finally {
      rmSync(renamed, { force: true });
    }
  });

  it.each([['the end that sends it', CLIENT], ['the end that takes it', CONTROLLER]])('is not known where one of them changed at %s', async (_name, file) => {
    project.swap(file, declared, declared.replace('string', 'number'));
    expect(await said()).toEqual(['unknown', [['body', 'several']]]);
  });
});
