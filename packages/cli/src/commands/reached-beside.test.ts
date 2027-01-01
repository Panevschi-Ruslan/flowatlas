import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { GraphEdge, GraphNode, LoadedConfig, ProjectGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import type { BuildAtRefResult } from '../git/build-at-ref.js';
import { besideNamed, readBeside, type BesideAtRef, type BesideInput } from './reached-beside.js';

/** What `check-change.test.ts` asks of real services, asked here of graphs written by hand: what joins two of them, and what does not. */

const root = mkdtempSync(join(tmpdir(), 'flowatlas-reached-beside-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const SERVICES = ['api', 'web', 'jobs'];
const written = (file: string, text: string): void => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
for (const name of SERVICES) for (const file of ['a.ts', 'b.ts']) written(`${name}/src/${file}`, 'export {};\n');

const node = (id: string, type: GraphNode['type'], repo: string, file?: string): GraphNode => ({ id, type, label: id, repo, ...(file === undefined ? {} : { file }) });
const edge = (from: string, to: string, type: GraphEdge['type']): GraphEdge => ({ from, to, type, confidence: 'static' });
const REPOS = SERVICES.map((name) => node(`repo:${name}`, 'repo', name));
const graphOf = (nodes: GraphNode[], edges: GraphEdge[]): ProjectGraph => ({ schemaVersion: 1, builtAt: '', services: [], nodes: [...REPOS, ...nodes], edges, types: {}, unresolved: [] }) as unknown as ProjectGraph;

interface Over {
  moved?: string[];
  base?: string;
  uncompared?: string[];
  reads?: Record<string, string[]>;
  takes?: Record<string, string[]>;
  webAt?: string;
  /** Those a package came in for since the build. */
  installed?: string[];
  /** Those with nothing changed in their own folder. */
  wider?: string[];
  /** The others at the ref, where they are not as in the graph. */
  atRef?: BesideAtRef;
}

/** Those the last question read at the ref. */
let askedAtRef: readonly string[] = [];

/** Asked about `api`, with `src/a.ts` of each of the others changed: which are joined to it, one that only may be with a `?`. */
const joined = async (graph: ProjectGraph, over: Over = {}): Promise<string[]> => {
  askedAtRef = [];
  const side = { graph, repoGraphs: {}, uncompared: over.uncompared ?? [] } as unknown as BuildAtRefResult;
  const files = ['src/a.ts', 'src/b.ts'];
  const record = Object.fromEntries(SERVICES.map((name) => [name, { files: Object.fromEntries(files.map((file) => [file, 'h'])) }]));
  const found = await besideNamed({
    loaded: { rootDir: root, configPath: join(root, 'flowatlas.config.json'), outputDir: join(root, '.flowatlas'), config: { services: SERVICES.map((name) => ({ name, repo: name === 'web' ? (over.webAt ?? name) : name, type: 'nestjs' })), sharedPackages: [] }, repoDir: ({ repo }: { repo: string }) => join(root, repo) } as unknown as LoadedConfig,
    base: over.base,
    named: ['api'],
    beside: ['web', 'jobs'],
    wider: over.wider ?? [],
    since: {
      files: new Map(SERVICES.map((name) => [name, files])),
      installed: new Map((over.installed ?? []).map((name) => [name, { isAlone: false, files: {} }])),
      reached: new Map(SERVICES.map((name) => {
        // Outside its folder: what it `reads` there changed too, and what it `takes` did not.
        const [reads, takes] = [over.reads, over.takes].map((files) => (files?.[name] ?? []).map((file) => join(root, file))) as [string[], string[]];
        const own = name === 'api' ? (over.moved ?? []) : over.wider?.includes(name) === true ? [] : ['src/a.ts'];
        return [name, { beside: [...reads, ...takes], moved: [...own.map((file) => join(root, name, file)), ...reads], outside: {} }];
      })),
    } as unknown as BesideInput['since'],
    built: { graph, repoGraphs: {}, builtFrom: record } as unknown as BesideInput['built'],
    sides: { head: side, base: side },
    atRef: async (names) => {
      askedAtRef = names;
      return over.atRef ?? { graph, unread: [] };
    },
  });
  return [...found.joined, ...found.unsure.map((name) => `${name}?`)];
};

describe('which services that changed are joined to the one asked about', () => {
  const change = node('api#a', 'method', 'api', 'src/a.ts');
  const alone = graphOf([change], []);

  it('goes along the calls and against them, through a third service too', async () => {
    const [route, client, job] = [node('api#route', 'entry', 'api', 'src/b.ts'), node('web#call', 'http_out', 'web', 'src/b.ts'), node('jobs#run', 'method', 'jobs', 'src/b.ts')];
    expect(await joined(graphOf([route, client], [edge('web#call', 'api#route', 'http_calls')]))).toEqual(['web']);
    expect(await joined(graphOf([change, client, job], [edge('api#a', 'web#call', 'calls'), edge('web#call', 'jobs#run', 'http_calls')]))).toEqual(['web', 'jobs']);
  });

  it('is the same whatever changed in the named one, and where nothing did', async () => {
    const calls = graphOf([change, node('api#route', 'entry', 'api', 'src/b.ts'), node('web#call', 'http_out', 'web', 'src/b.ts')], [edge('web#call', 'api#route', 'http_calls')]);
    for (const moved of [[], ['src/a.ts'], ['src/b.ts'], ['src/none.ts']]) {
      expect(await joined(calls, { moved }), moved.join()).toEqual(['web']);
      expect(await joined(alone, { moved }), moved.join()).toEqual([]);
      expect(await joined(alone, { moved, takes: { web: ['api/shapes/order.ts'] } }), moved.join()).toEqual(['web']);
    }
  });

  it('does not count one that was read again for something outside its folder it takes nothing from', async () => {
    const [route, ...calls] = [node('api#route', 'entry', 'api', 'src/b.ts'), node('web#call', 'http_out', 'web', 'src/b.ts'), node('jobs#call', 'http_out', 'jobs', 'src/b.ts')];
    const graph = graphOf([route as GraphNode, ...calls], calls.map(({ id }) => edge(id, 'api#route', 'http_calls')));
    expect(await joined(graph)).toEqual(['web', 'jobs']);
    expect(await joined(graph, { wider: ['web', 'jobs'], reads: { web: ['libs/order.ts'] } })).toEqual(['web']);
  });

  it('does not join two services by what both use, or by a service both call', async () => {
    const [table, other, theirs] = [node('table:orders', 'table', 'web'), node('web#b', 'method', 'web', 'src/b.ts'), node('jobs#run', 'method', 'jobs', 'src/b.ts')];
    expect(await joined(graphOf([change, other, table], [edge('api#a', 'table:orders', 'queries'), edge('web#b', 'table:orders', 'queries')]))).toEqual([]);
    expect(await joined(graphOf([change, other, theirs], [edge('api#a', 'jobs#run', 'calls'), edge('web#b', 'jobs#run', 'calls')]))).toEqual(['jobs']);
  });

  it('joins two services by a file of the one the other imports, and by one both do only where it changed', async () => {
    expect(await joined(alone, { takes: { web: ['api/shapes/order.ts'] } })).toEqual(['web']);
    expect(await joined(alone, { takes: { api: ['jobs/shapes/order.ts'] } })).toEqual(['jobs']);
    expect(await joined(alone, { takes: { web: ['jobs/shapes/order.ts'] } })).toEqual([]);
    expect(await joined(alone, { takes: { api: ['libs/order.ts'], web: ['libs/order.ts'] } })).toEqual([]);
    expect(await joined(alone, { takes: { api: ['libs/order.ts'] }, reads: { web: ['libs/order.ts'] } })).toEqual(['web']);
    // With a ref, and no commit to ask what changed since, any file may have.
    expect(await joined(alone, { base: 'main', takes: { api: ['libs/order.ts'], jobs: ['libs/order.ts'] } })).toEqual(['jobs']);
  });

  it('joins two Python services by a module of the one that the other imports, which no reading writes down', async () => {
    written('api/shop/orders.py', '');
    // Where a name that is not relative leads is not known.
    for (const [text, found] of [['from shop.orders import Order\n', ['web?']], ['from ...api.shop import orders\n', ['web']], ['import json\n', []]] as const) {
      written('web/app/main.py', text);
      expect(await joined(alone, { takes: { api: ['api/shop/orders.py'], web: ['web/app/main.py'] } }), text).toEqual(found);
    }
    // One of neither that both import joins them where it changed.
    written('api/shop/bill.py', 'from common.money import Money\n');
    written('common/money.py', '');
    const both = { api: ['api/shop/bill.py'], web: ['common/money.py'] };
    expect(await joined(alone, { takes: { api: both.api }, reads: { web: both.web } })).toEqual(['web?']);
    expect(await joined(alone, { takes: both })).toEqual([]);
  });

  it('with a ref looks there for what joined one that nothing joins now, whichever of the two lost its end', async () => {
    const base = 'main';
    const [call, route] = [node('api#call', 'http_out', 'api', 'src/a.ts'), node('api#route', 'entry', 'api', 'src/b.ts')];
    const [webCall, webRoute, webRun] = [node('web#call', 'http_out', 'web', 'src/b.ts'), node('web#route', 'entry', 'web', 'src/b.ts'), node('web#run', 'method', 'web', 'src/b.ts')];
    const channel = node('channel:orders', 'channel', 'api');
    const then: Array<[string, ProjectGraph]> = [
      ['a call of it', graphOf([change, call, webRoute], [edge('api#call', 'web#route', 'http_calls')])],
      ['a call to it', graphOf([change, route, webCall], [edge('web#call', 'api#route', 'http_calls')])],
      ['a channel it publishes to', graphOf([change, channel, webRun], [edge('api#a', 'channel:orders', 'emits'), edge('channel:orders', 'web#run', 'consumes')])],
      ['a channel it listens to', graphOf([change, channel, webRun], [edge('web#run', 'channel:orders', 'emits'), edge('channel:orders', 'api#a', 'consumes')])],
    ];
    for (const [what, graph] of then) {
      expect(await joined(alone, { base, atRef: { graph, unread: [] } }), what).toEqual(['web']);
      expect(askedAtRef, what).toEqual(['web', 'jobs']);
      expect(await joined(alone, { base, atRef: { graph, unread: ['web', 'jobs'] } }), what).toEqual(['web', 'jobs?']);
      // One that is joined now is not read there.
      expect(await joined(graph, { base }), what).toEqual(['web']);
      expect(askedAtRef, what).toEqual(['jobs']);
    }
    expect(await joined(alone, { base })).toEqual([]);
    // Without one the built graph says what each was joined to then.
    expect(await joined(alone, { atRef: { graph: then[0]?.[1] as ProjectGraph, unread: ['jobs'] } })).toEqual([]);
    expect(askedAtRef).toEqual([]);
  });

  it('says that one may be where any service got a package since the build, which may have hidden what joined the two (R265)', async () => {
    const graph = graphOf([change, node('web#a', 'method', 'web', 'src/a.ts'), node('jobs#a', 'method', 'jobs', 'src/a.ts')], []);
    expect(await joined(graph)).toEqual([]);
    expect(await joined(graph, { installed: ['api'] })).toEqual(['web?', 'jobs?']);
    expect(await joined(graph, { installed: ['web'] })).toEqual(['web?', 'jobs?']);
    // One that is neither: the way from the one to the other may go through it.
    expect(await joined(graph, { installed: ['between'] })).toEqual(['web?', 'jobs?']);
    // With a ref both sides are read with what is installed now.
    expect(await joined(graph, { installed: ['api', 'web'], base: 'HEAD' })).toEqual([]);
  });

  it('says that one that could not be read may be, and a submodule that is not checked out', async () => {
    expect(await joined(alone, { uncompared: ['jobs'] })).toEqual(['jobs?']);
    expect(await joined({ ...alone, nodes: alone.nodes.filter(({ repo }) => repo !== 'jobs') })).toEqual(['jobs?']);
    mkdirSync(join(root, 'whole/gone'), { recursive: true });
    execFileSync('git', ['-C', join(root, 'whole'), 'init', '-q'], { stdio: 'pipe' });
    writeFileSync(join(root, 'whole/.gitmodules'), '[submodule "gone"]\n\tpath = gone\n\turl = ../gone\n');
    expect(await joined(alone, { webAt: 'whole/gone' })).toEqual(['web?']);
  });
});

describe('the others read at the ref', () => {
  /** What each is read as: at a commit, as it stands, not there yet, taken from the other side, or not at all. */
  const HOW: Record<string, 'there' | 'as it stands' | 'absent' | 'uncompared' | 'failed'> = { web: 'there', jobs: 'there', loose: 'as it stands', gone: 'absent', held: 'uncompared', broken: 'failed' };
  const base = { graph: graphOf([], []), repoGraphs: {}, sources: {}, uncompared: [] } as unknown as BuildAtRefResult;
  const asked: string[][] = [];
  const read = (names: string[]): Promise<BesideAtRef> => {
    asked.length = 0;
    return readBeside(names, base, async (some, onto) => {
      asked.push([...some]);
      if (some.some((name) => HOW[name] === 'failed')) throw new Error('could not read');
      const there = some.filter((name) => HOW[name] !== 'absent');
      return {
        ...onto,
        graph: { ...onto.graph, nodes: [...onto.graph.nodes, ...some.map((name) => node(`${name}#then`, 'method', name))] },
        repoGraphs: { ...onto.repoGraphs, ...Object.fromEntries(there.map((name) => [name, {}])) },
        sources: { ...onto.sources, ...Object.fromEntries(there.map((name) => [name, { sha: HOW[name] === 'as it stands' ? null : 'abc' }])) },
        uncompared: some.filter((name) => HOW[name] === 'uncompared'),
      } as unknown as BuildAtRefResult;
    });
  };
  const readIn = ({ graph }: BesideAtRef): string[] => graph.nodes.flatMap(({ id }) => (id.endsWith('#then') ? [id.slice(0, -5)] : []));

  it('are read together, and those nothing is known of there are told, not one that is new since', async () => {
    const found = await read(['web', 'loose', 'gone', 'held', 'jobs']);
    expect([asked.length, found.unread]).toEqual([1, ['loose', 'held']]);
    expect([await read([]), asked.length]).toEqual([{ graph: base.graph, unread: [] }, 0]);
  });

  it('are read one by one where one fails, so that the rest is known', async () => {
    const found = await read(['web', 'broken', 'jobs']);
    expect([readIn(found), found.unread]).toEqual([['web', 'jobs'], ['broken']]);
  });
});
