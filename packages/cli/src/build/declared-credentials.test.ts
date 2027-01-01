import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DOCUMENT_KINDS, documentReader } from '@flowatlas/linker';
import { afterAll, describe, expect, it } from 'vitest';
import { buildProject } from '../commands/build.js';
import { runPublish } from '../commands/team.js';
import { openBundle } from '../team/bundle.js';
import { readDeclaredService } from './declared.js';

/**
 * A service a document declares has no builder behind its graph, so what
 * takes a password out of an address there is not what does it for a
 * repository read (R247). One document of every kind, each with an address
 * wherever its format takes text: a kind added later fails here until it has
 * one too.
 */
const ADDRESS = 'https://user-document:secret-document@api.example.test/v1';
const SECRET = /user-document|secret-document/;

const DOCUMENTS: Record<string, ReadonlyArray<{ readonly file: string; readonly text: string }>> = {
  openapi: [
    {
      file: 'orders.openapi.json',
      text: JSON.stringify({
        openapi: '3.0.0',
        info: { title: ADDRESS, version: ADDRESS, description: ADDRESS },
        servers: [{ url: ADDRESS }],
        paths: {
          '/orders': {
            get: {
              operationId: 'listOrders',
              summary: `Lists what ${ADDRESS} holds`,
              description: ADDRESS,
              responses: { 200: { description: ADDRESS, content: { 'application/json': { schema: { type: 'object', properties: { base: { type: 'string', enum: [ADDRESS], example: ADDRESS } } } } } } },
            },
          },
        },
      }),
    },
  ],
  asyncapi: [
    {
      file: 'orders.asyncapi.json',
      text: JSON.stringify({
        asyncapi: '3.0.0',
        info: { title: 'orders', version: ADDRESS, description: ADDRESS },
        servers: { main: { host: 'user-document:secret-document@broker.example.test', protocol: 'amqp' } },
        channels: { placed: { address: `${ADDRESS}/placed`, messages: { placed: { payload: { type: 'object', properties: { base: { type: 'string', enum: [ADDRESS] } } } } } } },
        operations: { send: { action: 'send', channel: { $ref: '#/channels/placed' }, summary: `Sent to ${ADDRESS}` } },
      }),
    },
  ],
  graphql: [
    {
      file: 'orders.graphql',
      text: `"""Asked at ${ADDRESS}"""\ntype Query {\n  "of ${ADDRESS}"\n  orders(base: String = "${ADDRESS}"): [Order!]! @deprecated(reason: "${ADDRESS}")\n}\n# ${ADDRESS}\ntype Order { id: ID! }\n`,
    },
    {
      file: 'orders.introspection.json',
      text: JSON.stringify({
        data: {
          __schema: {
            description: ADDRESS,
            queryType: { name: 'Query' },
            types: [
              {
                kind: 'OBJECT',
                name: 'Query',
                description: ADDRESS,
                interfaces: [],
                fields: [{ name: 'orders', description: ADDRESS, args: [{ name: 'base', type: { kind: 'SCALAR', name: 'String' }, defaultValue: `"${ADDRESS}"` }], type: { kind: 'SCALAR', name: 'String' }, isDeprecated: true, deprecationReason: ADDRESS }],
              },
              { kind: 'SCALAR', name: 'String' },
            ],
            directives: [],
          },
        },
      }),
    },
  ],
  protobuf: [
    {
      file: 'orders.proto',
      text: `// Asked at ${ADDRESS}\nsyntax = "proto3";\npackage shop;\noption java_package = "${ADDRESS}";\nservice Orders {\n  // ${ADDRESS}\n  rpc List (ListRequest) returns (ListReply) {}\n}\nmessage ListRequest { string base = 1; }\nmessage ListReply { string id = 1; }\n`,
    },
  ],
};

const root = mkdtempSync(join(tmpdir(), 'flowatlas-declared-'));
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const services = Object.entries(DOCUMENTS).flatMap(([kind, documents]) => documents.map(({ file }) => ({ name: file.replaceAll('.', '-'), document: { kind, path: `./contracts/${file}` } })));
const config = join(root, 'flowatlas.config.json');
mkdirSync(join(root, 'contracts'), { recursive: true });
for (const { file, text } of Object.values(DOCUMENTS).flat()) writeFileSync(join(root, 'contracts', file), text);
writeFileSync(config, JSON.stringify({ services }));

describe('a password in an address a document writes (R247)', () => {
  it('is in no graph of a declared service, whatever the kind of document', async () => {
    expect(Object.keys(DOCUMENTS).sort()).toEqual([...DOCUMENT_KINDS]);
    for (const service of services) {
      const { graph, declared } = await readDeclaredService({ service: service as never, rootDir: root });
      expect([service.name, declared > 0]).toEqual([service.name, true]);
      expect([service.name, SECRET.exec(JSON.stringify(graph))]).toEqual([service.name, null]);
    }
    // The readers alone keep it: what is asked above is not asked of nothing.
    for (const kind of ['openapi', 'asyncapi']) {
      const { file, text } = DOCUMENTS[kind]![0]!;
      expect(JSON.stringify(documentReader(kind)(JSON.parse(text), { service: 'orders', documentPath: file }).graph)).toMatch(SECRET);
    }
  });

  it('is in no file a build of them writes, and in none of the bundle published', async () => {
    const { outputDir } = await buildProject({ config, builtAt: '2026-01-01T00:00:00.000Z' });
    const written = readdirSync(outputDir, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(outputDir, name)).isFile());
    expect(written.filter((name) => name.endsWith('graph.json')).length).toBe(services.length + 1);
    expect(written.filter((name) => SECRET.test(readFileSync(join(outputDir, name), 'latin1')))).toEqual([]);

    // A bundle is compressed, so it is opened and each file in it read.
    const { path } = runPublish({ config }, { out: () => {}, err: () => {} });
    const { files } = openBundle(readFileSync(path));
    expect(files.map((file) => file.name)).toEqual(expect.arrayContaining(['graph.db', 'project-graph.json', ...services.map(({ name }) => `services/${name}.graph.json`)]));
    expect(files.filter((file) => SECRET.test(file.data.toString('latin1'))).map((file) => relative(root, file.name))).toEqual([]);
  });

  it('is left out where it is a broker\'s, with a slash in it before a bare host', async () => {
    const broker = 'amqp://user-document:secret-docu/ment@broker';
    const file = 'broker.asyncapi.json';
    writeFileSync(
      join(root, 'contracts', file),
      JSON.stringify({
        asyncapi: '3.0.0',
        info: { title: 'broker', version: '1' },
        channels: { placed: { address: `${broker}/placed`, messages: { placed: { payload: { type: 'object', properties: { base: { type: 'string', enum: [broker] } } } } } } },
        operations: { send: { action: 'send', channel: { $ref: '#/channels/placed' }, summary: `Sent to ${broker}` } },
      }),
    );
    const { graph, declared } = await readDeclaredService({ service: { name: 'broker', document: { kind: 'asyncapi', path: `./contracts/${file}` } } as never, rootDir: root });
    expect(declared).toBeGreaterThan(0);
    expect(JSON.stringify(graph)).not.toMatch(/user-document|secret-docu|ment@broker/);
  });

  it('is not repeated in what is said of a document that cannot be read', async () => {
    writeFileSync(join(root, 'contracts', 'broken.json'), `{"url": "${ADDRESS}" oops`);
    const service = { name: 'broken', document: { kind: 'openapi', path: './contracts/broken.json' } };
    await expect(readDeclaredService({ service: service as never, rootDir: root })).rejects.toThrow(/contracts\/broken\.json could not be read: (?!.*secret-document)/s);
  });
});
