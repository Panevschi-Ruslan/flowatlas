/**
 * A value handed to a call in the name of a channel (R264): in no file that is
 * written, and a change of it is still a change.
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { withoutMarks, type ProjectGraph } from '@flowatlas/core';
import { afterAll, describe, expect, it } from 'vitest';
import { newRepository } from '../git/test-submodules.js';
import { fingerprintOf, KEYS } from '../sarif/fingerprints.js';
import type { SarifLog } from '../sarif/types.js';
import { buildProject } from './build.js';
import { runCheckChange } from './check-change.js';
import { runDiff } from './diff.js';
import { runDoctorCommand } from './doctor.js';
import { REPORT_FORMATS, runReport } from './report.js';
import { runVisualise } from './visualise.js';

const FIXTURES = resolve(import.meta.dirname, '../../../../fixtures');
// Beside the fixtures, so a copy still resolves the type stubs hoisted there.
const scratch = mkdtempSync(join(FIXTURES, '.scratch-values-in-rows-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const quiet = { out(): void {}, err(): void {}, tty: false };
const NAMES = 'export declare const nameFor: (of: unknown, more?: unknown) => any;\n';
const NEST = "import { Controller } from '@nestjs/common';\nimport { nameFor } from './names';\n";

/** A service of each kind of row: where what it depends on is, its type, and its source with a value of its own at every place. */
const SERVICES: Readonly<Record<string, { readonly from: string; readonly type: string; readonly file: string; readonly source: string }>> = {
  redis: {
    from: 'one-name-two-transports/screens',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { Redis } from 'ioredis';
import { nameFor } from './names';
const redis = new Redis();
export const go = async (v: string): Promise<void> => {
  await redis.publish(nameFor({ password: 'hunter2-publish' }), v);
  await redis.publish(\`orders.\${nameFor('hunter2-part')}\`, v);
  await redis.publish(nameFor({ size: 7345001 }), v);
  await redis.subscribe(nameFor('hunter2-subscribe'));
  await redis.subscribe('quiet', nameFor('hunter2-beside'));
  await redis.psubscribe(\`shop.*.\${nameFor('hunter2-pattern')}\`);
};
redis.on('message', (_c, m) => void m);
`,
  },
  kafka: {
    from: 'one-name-two-transports/billing',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { Kafka } from 'kafkajs';
import { nameFor } from './names';
const kafka = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] });
const consumer = kafka.consumer({ groupId: 'billing' });
const producer = kafka.producer();
export const start = async (): Promise<void> => {
  await consumer.subscribe({ topics: ['quiet', nameFor('hunter2-topics')] });
  await consumer.subscribe({ topic: new RegExp(\`^orders\\\\.\${nameFor('hunter2-regex')}\`) });
  await consumer.run({ eachMessage: async ({ message }) => void message });
  await producer.send({ topic: nameFor('hunter2-send', 'x'), messages: [] });
};
`,
  },
  rabbit: {
    from: 'rabbit-services/billing',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { connect } from 'amqplib';
import { nameFor } from './names';
export const setUp = async (): Promise<void> => {
  const channel = await (await connect('amqp://localhost:5672')).createChannel();
  await channel.assertExchange('payments', 'direct');
  await channel.assertQueue('mails');
  await channel.bindQueue('mails', nameFor('hunter2-exchange'), 'mail.sent');
  await channel.bindQueue('mails', nameFor('hunter2-both'), nameFor('hunter2-both-key'));
  await channel.bindQueue('mails', 'payments', nameFor('hunter2-key'));
  await channel.bindQueue(nameFor('hunter2-queue'), 'payments', 'mail.sent');
  await channel.assertQueue('own');
  await channel.bindQueue('own', nameFor('hunter2-own-exchange'), 'own.sent');
  await channel.bindQueue('own', 'payments', nameFor('hunter2-own-key'));
  await channel.consume('own', (m) => void m);
  channel.publish(nameFor('hunter2-publish-exchange'), 'x', Buffer.from(''));
};
`,
  },
  mails: {
    from: 'rabbit-services/shop',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { connect } from 'amqplib';
export const listen = async (): Promise<void> => {
  const channel = await (await connect('amqp://localhost:5672')).createChannel();
  await channel.consume('mails', (m) => void m);
};
`,
  },
  decorators: {
    from: 'nest-kafka',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `${NEST}import { Module } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { ClientProxy, ClientsModule, EventPattern, MessagePattern } from '@nestjs/microservices';
@Controller()
export class Orders {
  constructor(@Inject('BUS') private readonly bus: ClientProxy) {}
  place(): void { this.bus.emit('placed', {}); }
  @EventPattern(['quiet', nameFor('hunter2-decorator')])
  onOrder(order: string): void { void order; }
  @MessagePattern(['asked', \`orders.\${nameFor('hunter2-asked')}\`])
  onAsked(order: string): void { void order; }
}
@Module({ imports: [ClientsModule.register([{ name: 'BUS', transport: nameFor('hunter2-transport') }])], controllers: [Orders] })
export class AppModule {}
`,
  },
  events: {
    from: 'nest-event-emitter/shop',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { nameFor } from './names';
export class Orders {
  constructor(private readonly bus: EventEmitter2) {}
  @OnEvent(nameFor('hunter2-on'))
  onOrder(): void {}
  place(): void { this.bus.emit(nameFor('hunter2-emit'), 1); }
}
`,
  },
  jobs: {
    from: 'nest-bullmq',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { nameFor } from './names';
@Processor(nameFor('hunter2-queue-name'))
export class Mails extends WorkerHost {
  constructor(@InjectQueue(nameFor('hunter2-injected')) private readonly mails: Queue) { super(); }
  async process(): Promise<void> { await this.mails.add(nameFor('hunter2-job'), {}); }
}
`,
  },
  gateway: {
    from: 'browser-socket-field/live',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server } from 'socket.io';
import { nameFor } from './names';
@WebSocketGateway({ namespace: nameFor('hunter2-namespace') })
export class Live {
  @WebSocketServer() server!: Server;
  @SubscribeMessage(nameFor('hunter2-message'))
  onLike(): void { this.server.emit(nameFor('hunter2-server'), 1); }
}
`,
  },
  react: {
    from: 'browser-socket-field/web',
    type: 'react',
    file: 'src/main.tsx',
    source: `import { io } from 'socket.io-client';
import { nameFor } from './names';
const socket = io('/live');
export const go = (): void => {
  socket.emit(nameFor('hunter2-react-emit'), 1);
  socket.on(nameFor('hunter2-react-on'), () => undefined);
};
io(nameFor('hunter2-react-address')).emit('liked', 1);
`,
  },
  angular: {
    from: 'socket-namespaces/web',
    type: 'angular',
    file: 'src/app/live.service.ts',
    source: `import { Injectable } from '@angular/core';
import { io, type Socket } from 'socket.io-client';
import { nameFor } from '../names';
@Injectable({ providedIn: 'root' })
export class LiveService {
  private readonly socket: Socket = io('/live');
  go(): void {
    this.socket.emit(nameFor('hunter2-angular-emit'), 1);
    this.socket.on(nameFor('hunter2-angular-on'), () => this.done());
  }
  done(): void {}
}
`,
  },
  python: {
    from: '',
    type: 'fastapi',
    file: 'main.py',
    source: `import redis
from names import name_for
client = redis.Redis()
def go(v):
    client.publish(name_for("hunter2-python"), v)
def listen():
    seen = client.pubsub()
    seen.subscribe(name_for("hunter2-python-on"))
    for message in seen.listen():
        print(message)
`,
  },
};

/** The same of the rows about anything else: a query, a request, a route, a way in, a call, a guard, a provider. */
const OTHERS: typeof SERVICES = {
  queries: {
    from: 'nest-knex',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { Inject, Injectable } from '@nestjs/common';
import { Knex } from 'knex';
import { nameFor } from './names';
@Injectable()
export class Orders {
  constructor(@Inject('KNEX') private readonly knex: Knex) {}
  async all(of: string): Promise<void> {
    await this.knex(nameFor('hunter2-table')).select('id');
    await this.knex.table(nameFor({ password: 'hunter2-of-table' })).insert({ id: 1 });
    await this.knex('orders').join(nameFor('hunter2-joined'), 'a', 'b').select('id');
    await this.knex.raw(nameFor('hunter2-sql'));
    await this.knex.raw(\`select * from \${nameFor('hunter2-in-sql')} where id = 1\`);
    await fetch(nameFor('hunter2-url'), { headers: { authorization: 'hunter2-header' } });
    await fetch('https://shop.example/' + nameFor('hunter2-path'), { method: 'POST', body: nameFor('hunter2-body') });
    await fetch(\`https://shop.example/orders/\${nameFor('hunter2-id')}/lines\`, { method: nameFor('hunter2-method') });
  }
}
`,
  },
  documents: {
    from: 'nest-mongo-tables/api',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { MongoClient, type Db } from 'mongodb';
import { nameFor } from './names';
export class Orders {
  constructor(private readonly db: Db) {}
  async all(): Promise<void> {
    await this.db.collection(nameFor('hunter2-collection')).find({ a: 1 }).toArray();
    await this.db.collection(nameFor('hunter2-pipeline')).aggregate([{ $lookup: { from: nameFor('hunter2-lookup'), localField: 'a', foreignField: 'b', as: 'c' } }]).toArray();
  }
}
`,
  },
  wiring: {
    from: 'nest-knex',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { Controller, Get, Inject, Injectable, Module, UseGuards, UseInterceptors } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { nameFor } from './names';
@Injectable()
export class Orders { find(): void {} }
@Controller('orders')
@UseGuards(nameFor('hunter2-guard'))
export class OrdersController {
  constructor(private readonly orders: Orders, @Inject(nameFor('hunter2-token')) private readonly other: any) {}
  @Get(nameFor('hunter2-route'))
  @UseInterceptors(nameFor('hunter2-interceptor'))
  one(): void {
    nameFor('hunter2-receiver').find();
    nameFor('hunter2-first').second('hunter2-handed').third();
    this.other[nameFor('hunter2-member')]();
    this.other.find('hunter2-argument');
  }
}
@Module({
  imports: [nameFor('hunter2-module'), nameFor({ secret: 'hunter2-options' }).forRoot('hunter2-root')],
  controllers: [OrdersController],
  providers: [Orders, nameFor('hunter2-provider'), { provide: nameFor('hunter2-provide'), useClass: nameFor('hunter2-class') }, { provide: 'MADE', useFactory: nameFor('hunter2-factory') }],
})
export class AppModule {}
export const bootstrap = async (): Promise<void> => {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix(nameFor('hunter2-prefix'));
  app.useGlobalGuards(nameFor('hunter2-global-guard'));
  app.useGlobalPipes(nameFor('hunter2-global-pipe'));
  app.useGlobalFilters(nameFor('hunter2-global-filter'));
  app.enableVersioning(nameFor('hunter2-versions'));
  await app.listen(nameFor('hunter2-port'));
};
`,
  },
  routes: {
    from: 'one-name-two-transports/orders',
    type: 'express',
    file: 'src/main.ts',
    source: `import express from 'express';
import { nameFor } from './names';
const app = express();
const router = express.Router();
app.get(nameFor('hunter2-express-route'), (_q, r) => { r.json({}); });
app.get('/orders/' + nameFor('hunter2-express-part'), (_q, r) => { r.json({}); });
router.post('/lines', nameFor('hunter2-express-handler'));
router.get('/lines', (_q, r) => { r.json({}); });
router.get('/stores', (_q, r) => { r.json({}); });
app.use(nameFor('hunter2-express-mount'), router);
app.use('/other', nameFor('hunter2-express-app'));
app.listen(nameFor('hunter2-express-port'));
`,
  },
  assistant: {
    from: 'start-functions-mcp-tools/assistant',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { nameFor } from './names';
const server = new McpServer({ name: 'shop', version: '1.0.0' });
server.registerTool(nameFor('hunter2-tool'), { description: 'x' }, async () => ({ content: [] }));
server.registerTool(\`find_\${nameFor('hunter2-tool-part')}\`, { description: 'x' }, async () => ({ content: [] }));
server.registerTool(\`find_\${nameFor('hunter2-tool-two')}\`, { description: 'x' }, async () => ({ content: [] }));
server.registerTool('stock', { description: 'x' }, nameFor('hunter2-tool-handler'));
`,
  },
  bot: {
    from: 'nest-telegraf',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { Telegraf } from 'telegraf';
import { nameFor } from './names';
export class Bot {
  private readonly bot = new Telegraf('hunter2-bot-token');
  setup(): void {
    this.bot.command(nameFor('hunter2-command'), (ctx) => this.list(ctx));
    this.bot.action(nameFor('hunter2-action'), (ctx) => this.list(ctx));
    this.bot.hears('orders', nameFor('hunter2-bot-handler'));
    this.bot.command('list', (ctx) => this.list(ctx));
    this.bot.launch();
  }
  list(ctx: any): void { void ctx; }
}
`,
  },
  catalog: {
    from: 'grpc-shared-contract/catalog',
    type: 'worker',
    file: 'src/main.ts',
    source: `import { Server } from '@grpc/grpc-js';
import { nameFor } from './names';
const server = new Server();
server.addService(nameFor('hunter2-service'), nameFor('hunter2-implementation'));
server.addService(nameFor({ password: 'hunter2-service-of' }).service, { getProduct: () => undefined });
export const getStore = (_call: unknown, done: (error: null, store: object) => void): void => done(null, {});
server.addService({ getStore: { path: '/shop.Stores/GetStore', requestStream: false, responseStream: false } }, { getStore });
`,
  },
  procedures: {
    from: 'trpc-join/api',
    type: 'nextjs',
    file: 'src/main.ts',
    source: `import { initTRPC } from '@trpc/server';
import { nameFor } from './names';
const t = initTRPC.create();
export const daily = () => 1;
export const appRouter = t.router({
  daily: t.procedure.query(daily),
  [nameFor('hunter2-procedure')]: t.procedure.query(() => 1),
  orders: nameFor('hunter2-router'),
  list: t.procedure.query(nameFor('hunter2-resolver')),
});
`,
  },
  asking: {
    from: 'trpc-join/web',
    type: 'react',
    file: 'src/main.tsx',
    source: `import { createTRPCReact } from '@trpc/react-query';
import { nameFor } from './names';
export const trpc = createTRPCReact<any>();
export function Orders() {
  const listed = trpc[nameFor('hunter2-asked-procedure')].list.useQuery();
  const load = async () => {
    await fetch(nameFor('hunter2-react-url'), { headers: { authorization: 'hunter2-react-header' } });
    await fetch('/orders/' + nameFor('hunter2-react-part'), { method: 'POST', body: nameFor('hunter2-react-body') });
    new EventSource(nameFor('hunter2-react-stream'));
    nameFor('hunter2-react-receiver').go();
  };
  return <button onClick={load}>{String(listed.data)}</button>;
}
`,
  },
  screens: {
    from: 'answers-that-end/web',
    type: 'react',
    file: 'src/main.tsx',
    source: `import { Link, Route, Routes, useNavigate } from 'react-router-dom';
import { nameFor } from './names';
const Orders = () => {
  const navigate = useNavigate();
  const go = () => navigate(nameFor('hunter2-navigate'));
  const open = () => navigate('/orders/' + nameFor('hunter2-navigate-part'));
  return (
    <>
      <button onClick={go}>go</button>
      <button onClick={open}>go</button>
      <Link to={nameFor('hunter2-link')}>go</Link>
    </>
  );
};
export const App = () => (
  <Routes>
    <Route path={nameFor('hunter2-screen')} element={<Orders />} />
    <Route path="/orders" element={<Orders />} />
  </Routes>
);
`,
  },
  graph: {
    from: 'graphql-gateway/web',
    type: 'react',
    file: 'src/main.tsx',
    source: `import { ApolloClient, InMemoryCache, gql, useQuery } from '@apollo/client';
import { nameFor } from './names';
export const client = new ApolloClient({ uri: nameFor('hunter2-graphql-address'), cache: new InMemoryCache() });
export function Orders() {
  const one = useQuery(nameFor('hunter2-graphql-query'));
  const two = useQuery(gql\`query Orders { \${nameFor('hunter2-graphql-part')} }\`);
  return <p>{String(one.data ?? two.data)}</p>;
}
`,
  },
  // The base of a client, and what is written into one, is code and no request.
  bases: {
    from: 'client-instance-base/shop',
    type: 'react',
    file: 'src/main.tsx',
    source: `import axios from 'axios';
import { nameFor } from './names';
const made = axios.create({ baseURL: nameFor('hunter2-base') });
const other = axios.create({ baseURL: made.with('hunter2-base-with', { url: 'hunter2-base-url' }) });
const third = axios.create();
third.interceptors.request.use((c) => { c.url = nameFor('hunter2-base-written'); return c; });
const fourth = axios.create();
fourth.interceptors.request.use((c) => ({ ...c, baseURL: nameFor('hunter2-base-handed') }));
export const load = () => [made.get('/orders'), other.get('/lines'), third.get('/stores'), fourth.get('/stock')];
`,
  },
  // What starts a server, and what its port is made of.
  ports: {
    from: 'held-config-ports/legacy',
    type: 'express',
    file: 'src/main.ts',
    source: `import express from 'express';
import { nameFor } from './names';
const app = express();
const settings: Record<string, any> = { port: 3000 };
settings.port = nameFor('hunter2-port-written');
app.get('/orders', (_q, r) => { r.json([]); });
app.listen(settings.port, nameFor('hunter2-port-host'));
`,
  },
  // A function of the service that asks: what a caller hands it may be anything.
  wrapped: {
    from: 'nest-knex',
    type: 'nestjs',
    file: 'src/main.ts',
    source: `import { Injectable } from '@nestjs/common';
import { nameFor } from './names';
@Injectable()
export class Orders {
  private ask(path: string, method: string, key: string) { return fetch('https://shop.example' + path, { method, headers: { key } }); }
  one() { return this.ask(nameFor('hunter2-wrapped-path'), 'POST', 'hunter2-wrapped-key'); }
  two() { return this.ask('/orders', nameFor('hunter2-wrapped-method'), 'hunter2-wrapped-other'); }
}
`,
  },
  admin: {
    from: 'sse-stream/web',
    type: 'angular',
    file: 'src/app/orders.service.ts',
    source: `import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { nameFor } from '../names';
@Injectable({ providedIn: 'root' })
export class OrdersService {
  constructor(private readonly http: HttpClient, private readonly router: Router) {}
  go(): void {
    this.http.get(nameFor('hunter2-angular-url'), { headers: { authorization: 'hunter2-angular-header' } }).subscribe();
    this.http.post('/orders/' + nameFor('hunter2-angular-part'), { password: 'hunter2-angular-body' }).subscribe();
    this.http.request(nameFor('hunter2-angular-method'), '/orders').subscribe();
    new EventSource(nameFor('hunter2-angular-stream'));
    this.router.navigate([nameFor('hunter2-angular-navigate')]);
    this.router.navigateByUrl('/orders/' + nameFor('hunter2-angular-navigate-part'));
    nameFor('hunter2-angular-receiver').go();
    this.ask('hunter2-angular-key', nameFor('hunter2-angular-wrapped'));
  }
  private ask(key: string, path: string) { return this.http.get(path, { headers: { key } }); }
}
`,
  },
};
const ALL = { ...SERVICES, ...OTHERS };

interface Project {
  readonly root: string;
  readonly config: string;
  /** Writes a service again with something in it changed. */
  readonly changed: (service: string, from: string, to: string) => void;
}

let made = 0;
const projectWith = (...names: readonly string[]): Project => {
  const root = join(scratch, `p${(made += 1)}`);
  for (const name of names) {
    const { from, file, source } = ALL[name]!;
    const to = join(root, name);
    mkdirSync(to, { recursive: true });
    if (from !== '') cpSync(join(FIXTURES, from), to, { recursive: true, filter: (path) => !/[\\/](?:src|\.flowatlas|expected\.[^\\/]+)$/.test(path) });
    else writeFileSync(join(to, 'requirements.txt'), 'redis==5.0.0\n');
    mkdirSync(dirname(join(to, file)), { recursive: true });
    writeFileSync(join(to, file), source);
    if (from !== '') writeFileSync(join(to, 'src/names.ts'), NAMES);
  }
  const config = join(root, 'flowatlas.config.json');
  writeFileSync(config, JSON.stringify({ services: names.map((name) => ({ name, repo: `./${name}`, type: ALL[name]!.type })) }));
  writeFileSync(join(root, '.gitignore'), 'node_modules\n.flowatlas\n');
  newRepository(root);
  return { root, config, changed: (name, from, to) => writeFileSync(join(root, name, ALL[name]!.file), ALL[name]!.source.replace(from, to)) };
};

const graphOf = ({ root }: Project): ProjectGraph => JSON.parse(readFileSync(join(root, '.flowatlas/project-graph.json'), 'utf8')) as ProjectGraph;

const PLANTED = /hunter\d|7345001/;

/** Every file that is written of a project, the page, the reports and the baseline among them, and what is printed. */
const writtenOf = async ({ root, config }: Project): Promise<ReadonlyMap<string, string>> => {
  await buildProject({ config });
  const output = join(root, '.flowatlas');
  const baseline = join(root, 'flowatlas.baseline.json');
  runDoctorCommand({ config, accept: true, baseline }, quiet);
  const written = new Map<string, string>();
  for (const format of ['sarif', 'json', 'text'] as const) {
    const printed: string[] = [];
    const io = { ...quiet, out: (text: string) => void printed.push(text) };
    runDoctorCommand({ config, format, baseline }, io);
    if (format !== 'sarif') runDoctorCommand({ config, format, baseline, unresolved: true, samples: '1000' }, io);
    written.set(`doctor ${format}`, printed.join(''));
  }
  runVisualise({ config, out: join(output, 'page.html'), print: () => undefined });
  for (const format of REPORT_FORMATS) runReport({ config, format, output: join(output, `report.${format}`) }, quiet);
  const files = readdirSync(output, { recursive: true, withFileTypes: true }).filter((each) => each.isFile()).map(({ parentPath, name }) => join(parentPath, name));
  for (const file of [baseline, ...files]) written.set(relative(root, file), readFileSync(file, 'latin1'));
  return written;
};

describe('a value handed to a call in the name of a channel', { timeout: 300_000 }, () => {
  it('is in no file that is written, whatever the row is', async () => {
    const project = projectWith(...Object.keys(SERVICES));
    const written = await writtenOf(project);
    expect(written.size).toBeGreaterThan(8);
    expect([...written].filter(([, text]) => PLANTED.test(text)).map(([name]) => name)).toEqual([]);
    // Each kind of row is there all the same, with the names of what is called and the parts of the name.
    const { nodes, unresolved } = graphOf(project);
    const quoting = new Set(unresolved.flatMap(({ service, reason, symbol = '', message = '' }) => [symbol, message].flatMap((text) => [...text.matchAll(/(?:channel\.bindQueue\(|`[^`]*)?nameFor\(.*?(?= …#)/g)].map(([quote]) => `${service} ${reason} ${quote}`))));
    expect([...quoting].sort()).toEqual([
      "angular channel-dynamic nameFor('…')",
      "decorators channel-dynamic nameFor('…')",
      "decorators nest-transport-unread nameFor('…')",
      "events channel-dynamic nameFor('…')",
      "gateway channel-dynamic nameFor('…')",
      "jobs channel-dynamic nameFor('…')",
      "kafka channel-dynamic nameFor('…')",
      "kafka channel-dynamic nameFor('…', '…')",
      "kafka pattern-unreadable `^orders\\\\.${nameFor('…')}`)",
      "mails queue-binding-unread nameFor('…')",
      "rabbit queue-binding-unread channel.bindQueue(nameFor('…'), '…', '…')",
      "rabbit queue-binding-unread nameFor('…')",
      "react channel-dynamic nameFor('…')",
      "redis channel-dynamic nameFor('…')",
      "redis channel-dynamic nameFor({ password: '…' })",
      'redis channel-dynamic nameFor({ size: … })',
      "redis pattern-unreadable `shop.*.${nameFor('…')}`",
    ]);
    // And what the linker reads of a binding, which is in no row.
    expect(JSON.stringify(nodes)).toMatch(/"exchangeText":"nameFor\('…'\) …#[0-9a-f]{2}","key":null,"keyText":"nameFor\('…'\) …#[0-9a-f]{2}"/);
  });

  it('is in none of them where the row is about anything else', async () => {
    const project = projectWith(...Object.keys(OTHERS));
    const written = await writtenOf(project);
    expect([...written].filter(([, text]) => PLANTED.test(text)).map(([name]) => name)).toEqual([]);
    // Said all the same, with the address and what is written beside the values.
    const { nodes, unresolved } = graphOf(project);
    const said = new Set(unresolved.filter(({ symbol = '' }) => / …#[0-9a-f]{2}/.test(symbol)).map(({ service, reason, symbol = '' }) => `${service} ${reason} ${withoutMarks(symbol)}`));
    expect([...said].sort()).toEqual([
      "admin api-method-dynamic this.http.request(nameFor('…'), '…')",
      "admin api-path-dynamic new EventSource(nameFor('…'))",
      "admin api-path-dynamic this.http.get(nameFor('…'), { headers: { authorization: '…' } })",
      "admin navigation-unresolved OrdersService.go navigates to [nameFor('…')]",
      "asking api-path-dynamic fetch(nameFor('…'), { headers: { authorization: '…' } })",
      "asking api-path-dynamic new EventSource(nameFor('…'))",
      "asking procedure-path-dynamic trpc[nameFor('…')].list.useQuery()",
      "assistant mcp-name-dynamic registerTool(`find_${nameFor('…')}`)",
      "assistant mcp-name-dynamic registerTool(nameFor('…'))",
      "bases api-client-base-unread c.url = nameFor('…')",
      "bases api-client-base-unread made.with('…', { url: '…' })",
      "bases api-client-base-unread nameFor('…')",
      "bases api-client-base-unread { ...c, baseURL: nameFor('…') }",
      "bot dynamic-bot-trigger nameFor('…')",
      "catalog grpc-service-unread addService(nameFor('…'))",
      "catalog grpc-service-unread addService(nameFor({ password: '…' }).service)",
      "documents call-dynamic-receiver Orders.all -> this.db.collection(nameFor('…')).aggregate([{ $lookup: { from: nameFor('…'), localField: '…', foreignField: '…', as: '…' } }]).toArray",
      "documents unknown-db-package this.db.collection(nameFor('…')).aggregate",
      "documents unknown-db-package this.db.collection(nameFor('…')).find",
      "ports listen-port-guessed app.listen(settings.port, nameFor('…'))",
      "procedures procedure-key-dynamic router({ … }).[nameFor('…')]",
      "queries call-dynamic-receiver Orders.all -> this.knex(nameFor('…')).select",
      "queries dynamic-http-url fetch(nameFor('…'), { headers: { authorization: '…' } })",
      "queries dynamic-table-name this.knex.table(nameFor({ password: '…' })).insert",
      "routes route-path-dynamic app.get('/orders/' + nameFor('…'))",
      "routes route-path-dynamic app.get(nameFor('…'))",
      "screens navigation-unresolved Orders navigates to nameFor('…')",
      "wiring call-dynamic-receiver OrdersController.one -> nameFor('…').find",
      "wiring fails-filter-unread nameFor('…')",
      "wiring global-wrapper-dynamic nameFor('…')",
      "wiring module-import-dynamic AppModule imports nameFor('…')",
      "wiring module-import-dynamic AppModule imports nameFor({ secret: '…' })",
      "wrapped api-method-dynamic this.ask('…', nameFor('…'), '…')",
      "wrapped dynamic-http-url this.ask(nameFor('…'), '…', '…')",
    ]);
    expect(unresolved.find(({ reason }) => reason === 'listen-port-guessed')).toMatchObject({ message: expect.stringContaining("settings.port = nameFor('…') …#") as unknown });
    // Two tools whose names differ only in the value are two: the mark is part of the id.
    expect(nodes.filter(({ type, id }) => type === 'entry' && id.includes('find_'))).toHaveLength(2);
  });

  it('is still a change where it was changed, and no other row is', async () => {
    const project = projectWith('redis', 'decorators', 'react', 'queries', 'routes', 'asking', 'admin');
    // Of the values some have the mark of another, as 1 in 256 has.
    const changes: ReadonlyArray<readonly [string, string, string]> = [
      ['redis', 'hunter2-publish', 'hunter3-publish'],
      ['redis', 'hunter2-subscribe', 'hunter3-subscribe'],
      ['redis', '7345001', '7345002'],
      ['decorators', 'hunter2-decorator', 'hunter3-decorator'],
      ['react', 'hunter2-react-on', 'hunter3-react-on'],
      ['queries', 'hunter2-of-table', 'hunter3-of-table'],
      ['queries', 'hunter2-url', 'hunter3-url'],
      ['routes', 'hunter2-express-part', 'hunter3-express-part'],
      ['asking', 'hunter2-asked-procedure', 'hunter4-asked-procedure'],
      ['admin', 'hunter2-angular-stream', 'hunter3-angular-stream'],    ];
    const sites = async (): Promise<readonly number[]> => {
      const { report } = await runDiff('HEAD', undefined, { config: project.config }, quiet);
      const { added, removed } = report.unresolved;
      return [added, removed].map((refs) => refs.reduce((sum, each) => sum + each.sites, 0));
    };
    for (const [service, from, to] of changes) {
      project.changed(service, from, to);
      expect(await sites(), from).toEqual([1, 1]);
      // In the other quotes it is what it was.
      project.changed(service, `'${from}'`, `"${from}"`);
      expect(await sites(), from).toEqual([0, 0]);
      project.changed(service, '', '');
    }
  });

  it('nor is any change that can be seen taken for what an earlier version left out', async () => {
    const project = projectWith('redis');
    // Where it is taken, which a person can act on and a baseline holds.
    const subscribed = (topic: string) => project.changed('redis', "nameFor('hunter2-subscribe')", topic);
    subscribed('topicsByRegion[region] ?? fallback.topic');
    await buildProject({ config: project.config });
    const baseline = join(project.root, 'flowatlas.baseline.json');
    runDoctorCommand({ config: project.config, accept: true, baseline }, quiet);
    expect(JSON.parse(readFileSync(baseline, 'utf8'))).toMatchObject({ graph: { services: { redis: { valuesLeftOut: true } } } });
    const checked = async (): Promise<readonly [boolean, number, number]> => {
      const printed: string[] = [];
      const { report } = await runCheckChange({ config: project.config }, { ...quiet, out: (text: string) => void printed.push(text) });
      return [printed.join('').includes('1 new gap'), report.unresolved.added.length, report.unresolved.removed.length];
    };
    expect(await checked()).toEqual([false, 0, 0]);
    subscribed("topicsByRegion[region] ?? fallback.topic + nameFor('eu')");
    expect(await checked()).toEqual([true, 1, 1]);
    await buildProject({ config: project.config });
    const printed: string[] = [];
    runDoctorCommand({ config: project.config, format: 'json', baseline }, { ...quiet, out: (text: string) => void printed.push(text) });
    const said = JSON.parse(printed.join('')) as { baseline: { newKeys: string[]; goneKeys: string[] } };
    expect([said.baseline.newKeys.length, said.baseline.goneKeys.length]).toEqual([1, 1]);
  });

  it('is no part of the hash an uploaded log has of the row', async () => {
    const project = projectWith('redis');
    const logOf = (): SarifLog => {
      const printed: string[] = [];
      runDoctorCommand({ config: project.config, format: 'sarif' }, { ...quiet, out: (text: string) => void printed.push(text) });
      return JSON.parse(printed.join('')) as SarifLog;
    };
    await buildProject({ config: project.config });
    const before = logOf();
    project.changed('redis', 'hunter2-subscribe', 'hunter3-subscribe');
    await buildProject({ config: project.config });
    expect(logOf()).toEqual(before);
    expect(JSON.stringify(before)).toContain("nameFor('…')");
    expect(JSON.stringify(before)).not.toMatch(/…#[0-9a-f]{2}/);
    const row = { service: 'redis', file: 'src/main.ts', reason: 'channel-dynamic' };
    const hash = fingerprintOf('unresolved', KEYS.unresolved({ ...row, symbol: "go -> nameFor('…')" }));
    expect(JSON.stringify(before)).toContain(hash);
  });
});
