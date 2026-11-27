import { Project, SyntaxKind, type CallExpression, type ClassDeclaration, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { clientTransport, handlerTransport, optionBoolean, optionString, readNestTransports, transportNamed, type NestTransports } from './nest-transports.js';

/**
 * The transport a framework client or server is registered with (P410), read
 * from the statements that make them, on in-memory projects. The framework's
 * declarations are the few the reading leans on, written here.
 */
const FRAMEWORK = `
export declare enum Transport { TCP = 0, REDIS = 1, NATS = 2, MQTT = 3, GRPC = 4, RMQ = 5, KAFKA = 6 }
export declare abstract class ClientProxy { emit(pattern: any, data: any): any; send(pattern: any, data: any): any }
export declare class ClientNats extends ClientProxy {}
export declare class ClientProxyFactory { static create(options: any): ClientProxy }
export declare class ClientsModule { static register(options: any): any; static registerAsync(options: any): any }
export declare function EventPattern(metadata?: any, transport?: any, extras?: any): MethodDecorator;
export declare function Client(options?: any): PropertyDecorator;
export declare function Inject(token: any): ParameterDecorator;
export declare const NestFactory: { createMicroservice(module: any, options?: any): any; create(module: any): any };
`;

const project = (files: Record<string, string>): SourceFile[] => {
  const made = new Project({ useInMemoryFileSystem: true, compilerOptions: { experimentalDecorators: true } });
  made.createSourceFile('framework.ts', FRAMEWORK);
  return Object.entries(files).map(([name, text]) => made.createSourceFile(name, text));
};

const IMPORTS = `import { Transport, ClientProxy, ClientNats, ClientProxyFactory, ClientsModule, EventPattern, Client, Inject, NestFactory } from './framework';\n`;

const read = (files: SourceFile[]): NestTransports => readNestTransports(files);

/** The receiver of the first `emit` in a class, the class, and the constructor parameter it was injected by. */
const publishIn = (file: SourceFile, className: string): { receiver: CallExpression; owner: ClassDeclaration } => {
  const owner = file.getClassOrThrow(className);
  const call = owner.getDescendantsOfKind(SyntaxKind.CallExpression).find((each) => each.getExpression().getText().endsWith('.emit')) as CallExpression;
  return { receiver: call, owner };
};

const decideClient = (transports: NestTransports, file: SourceFile, className: string) => {
  const { receiver, owner } = publishIn(file, className);
  const callee = receiver.getExpression();
  const on = callee.getChildAtIndex(0);
  const property = on.getText().replace(/^this\./, '');
  const parameter = owner.getConstructors()[0]?.getParameters().find((each) => each.getName() === property);
  return clientTransport(transports, on, owner, parameter);
};

describe('the transport an expression names', () => {
  it('reads the enum member, the number the enum gives it and a constant holding either', () => {
    const [file] = project({
      'a.ts': `${IMPORTS}const chosen = Transport.MQTT; export const a = Transport.NATS; export const b = chosen; export const c = 6;`,
    });
    const value = (name: string) => file!.getVariableDeclarationOrThrow(name).getInitializerOrThrow();
    expect(transportNamed(value('a'))).toBe('NATS');
    expect(transportNamed(value('b'))).toBe('MQTT');
    expect(transportNamed(value('c'))).toBe('KAFKA');
  });
});

describe('the servers a repository starts', () => {
  it('reads a microservice created with options in a constant, and the options beside the transport', () => {
    const files = project({
      'main.ts': `${IMPORTS}
const options = { transport: Transport.NATS, options: { servers: ['nats://x'], queue: 'workers' } };
NestFactory.createMicroservice({}, options);`,
    });
    const { servers } = read(files);
    expect(servers.map((each) => each.transport)).toEqual(['NATS']);
    expect(servers[0]?.options === undefined ? undefined : optionString(servers[0].options, 'queue')).toBe('workers');
  });

  it('reads a connected microservice, leaves a gRPC one out, and takes no transport for the default', () => {
    const files = project({
      'main.ts': `${IMPORTS}
declare const app: { connectMicroservice(options: any): void };
app.connectMicroservice({ transport: Transport.MQTT, options: { url: 'mqtt://x' } });
app.connectMicroservice({ transport: Transport.GRPC, options: {} });
app.connectMicroservice({ options: { port: 1 } });`,
    });
    expect(read(files).servers.map((each) => each.transport)).toEqual(['MQTT', 'TCP']);
  });

  it('keeps a transport written and not read as a reading with none', () => {
    const files = project({
      'main.ts': `${IMPORTS}
declare const config: { transport: Transport };
NestFactory.createMicroservice({}, { transport: config.transport });`,
    });
    const { servers } = read(files);
    expect(servers).toHaveLength(1);
    expect(servers[0]?.transport).toBeUndefined();
    expect(servers[0]?.text).toBe('config.transport');
    const handler = project({ 'main.ts': `${IMPORTS}declare const config: { transport: Transport };\nNestFactory.createMicroservice({}, { transport: config.transport });`, 'h.ts': `${IMPORTS}export class H { @EventPattern('a') on(): void {} }` });
    const method = handler[1]!.getClassOrThrow('H').getMethodOrThrow('on');
    expect(handlerTransport(read(handler), method, 'EventPattern', undefined)).toMatchObject({ transports: [], unread: ['config.transport'] });
  });
});

describe('a handler on the servers', () => {
  const SERVER = `${IMPORTS}NestFactory.createMicroservice({}, { transport: Transport.NATS, options: { queue: 'workers' } });`;
  const HANDLERS = `${IMPORTS}
export class Handlers {
  @EventPattern('orders.*') onOrder(): void {}
  @EventPattern('orders.*', Transport.MQTT) onMqtt(): void {}
  @EventPattern('orders.>', { queue: 'audit' }) onAudit(): void {}
}`;

  it('is on the one server the repository starts, with its options', () => {
    const files = project({ 'main.ts': SERVER, 'handlers.ts': HANDLERS });
    const transports = read(files);
    const method = files[1]!.getClassOrThrow('Handlers').getMethodOrThrow('onOrder');
    const decision = handlerTransport(transports, method, 'EventPattern', undefined);
    expect(decision.transports).toEqual(['NATS']);
    expect(decision.options.map((each) => optionString(each, 'queue'))).toEqual(['workers']);
  });

  it('is on the transport its decorator names, as written or as the entry reader read it', () => {
    const files = project({ 'main.ts': SERVER, 'handlers.ts': HANDLERS });
    const transports = read(files);
    const method = files[1]!.getClassOrThrow('Handlers').getMethodOrThrow('onMqtt');
    expect(handlerTransport(transports, method, 'EventPattern', undefined).transports).toEqual(['MQTT']);
    expect(handlerTransport(transports, method, 'EventPattern', 3).transports).toEqual(['MQTT']);
  });

  it('reads its extras before its server options, and no extras as a transport', () => {
    const files = project({ 'main.ts': SERVER, 'handlers.ts': HANDLERS });
    const transports = read(files);
    const method = files[1]!.getClassOrThrow('Handlers').getMethodOrThrow('onAudit');
    const decision = handlerTransport(transports, method, 'EventPattern', undefined);
    expect(decision.transports).toEqual(['NATS']);
    expect(decision.options.map((each) => optionString(each, 'queue'))).toEqual(['audit', 'workers']);
  });

  it('is on every server where the repository starts several, and on none read where it starts none', () => {
    const several = project({
      'main.ts': `${IMPORTS}
declare const app: { connectMicroservice(options: any): void };
app.connectMicroservice({ transport: Transport.NATS });
app.connectMicroservice({ transport: Transport.TCP });`,
      'handlers.ts': HANDLERS,
    });
    const method = several[1]!.getClassOrThrow('Handlers').getMethodOrThrow('onOrder');
    expect(handlerTransport(read(several), method, 'EventPattern', undefined).transports).toEqual(['NATS', 'TCP']);
    const none = project({ 'handlers.ts': HANDLERS });
    const alone = none[0]!.getClassOrThrow('Handlers').getMethodOrThrow('onOrder');
    expect(handlerTransport(read(none), alone, 'EventPattern', undefined)).toMatchObject({ transports: [], unread: [] });
  });
});

describe('a boolean option of a server (P409)', () => {
  const serverOf = (text: string) => {
    const files = project({ 'main.ts': `${IMPORTS}declare const config: { wild: boolean; redis: object };\n${text}` });
    return read(files).servers[0];
  };
  const wildcards = (text: string) => {
    const server = serverOf(text);
    return server?.options === undefined ? undefined : optionBoolean(server.options, 'wildcards');
  };

  it('reads it written in place, in a constant, or as a shorthand of a constant', () => {
    expect(wildcards(`NestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { wildcards: true } });`)).toBe(true);
    expect(wildcards(`const ON = false;\nNestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { wildcards: ON } });`)).toBe(false);
    expect(wildcards(`const wildcards = true;\nNestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { wildcards } });`)).toBe(true);
  });

  it('says unread where it is worked out or may be spread in, and nothing where it is not written', () => {
    expect(wildcards(`NestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { wildcards: config.wild } });`)).toBe('unread');
    expect(wildcards(`NestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { ...config.redis } });`)).toBe('unread');
    expect(wildcards(`NestFactory.createMicroservice({}, { transport: Transport.REDIS, options: { host: 'x' } });`)).toBeUndefined();
  });

  it('keeps options that are not written out, for the handlers on that server', () => {
    const files = project({
      'main.ts': `${IMPORTS}declare const config: { redis: object };\nNestFactory.createMicroservice({}, { transport: Transport.REDIS, options: config.redis });`,
      'h.ts': `${IMPORTS}export class H { @EventPattern('a') on(): void {} }`,
    });
    expect(read(files).servers[0]).toMatchObject({ transport: 'REDIS', optionsUnread: 'config.redis' });
    const method = files[1]!.getClassOrThrow('H').getMethodOrThrow('on');
    expect(handlerTransport(read(files), method, 'EventPattern', undefined)).toMatchObject({ transports: ['REDIS'], options: [], unreadOptions: ['config.redis'] });
  });
});

describe('a publish through a client', () => {
  it('is on the transport the token it was injected by is registered with', () => {
    const files = project({
      'module.ts': `${IMPORTS}
export const EVENTS = 'EVENTS';
ClientsModule.register([
  { name: EVENTS, transport: Transport.NATS, options: {} },
  { name: 'AUDIT', transport: Transport.TCP },
]);`,
      'service.ts': `${IMPORTS}import { EVENTS } from './module';
export class Events { constructor(@Inject(EVENTS) private readonly events: ClientProxy) {} go() { this.events.emit('a', 1); } }
export class Audit { constructor(@Inject('AUDIT') private readonly audit: ClientProxy) {} go() { this.audit.emit('b', 1); } }`,
    });
    const transports = read(files);
    expect(decideClient(transports, files[1]!, 'Events').transports).toEqual(['NATS']);
    expect(decideClient(transports, files[1]!, 'Audit').transports).toEqual(['TCP']);
  });

  it('reads an async registration through the options its factory answers', () => {
    const files = project({
      'module.ts': `${IMPORTS}
ClientsModule.registerAsync({ clients: [{ name: 'EVENTS', useFactory: () => ({ transport: Transport.MQTT, options: {} }) }] });`,
      'service.ts': `${IMPORTS}
export class Events { constructor(@Inject('EVENTS') private readonly events: ClientProxy) {} go() { this.events.emit('a', 1); } }`,
    });
    expect(decideClient(read(files), files[1]!, 'Events').transports).toEqual(['MQTT']);
  });

  it('reads a client the factory makes in a provider, in a field, and under a property decorator', () => {
    const files = project({
      'module.ts': `${IMPORTS}
export const providers = [{ provide: 'EVENTS', useFactory: () => ClientProxyFactory.create({ transport: Transport.NATS }) }];`,
      'service.ts': `${IMPORTS}
export class Provided { constructor(@Inject('EVENTS') private readonly events: ClientProxy) {} go() { this.events.emit('a', 1); } }
export class Field { private readonly client = ClientProxyFactory.create({ transport: Transport.MQTT }); go() { this.client.emit('a', 1); } }
export class Assigned { private client: ClientProxy; constructor() { this.client = ClientProxyFactory.create({ transport: Transport.KAFKA }); } go() { this.client.emit('a', 1); } }
export class Decorated { @Client({ transport: Transport.RMQ }) client: ClientProxy; go() { this.client.emit('a', 1); } }`,
    });
    const transports = read(files);
    expect(decideClient(transports, files[1]!, 'Provided').transports).toEqual(['NATS']);
    expect(decideClient(transports, files[1]!, 'Field').transports).toEqual(['MQTT']);
    expect(decideClient(transports, files[1]!, 'Assigned').transports).toEqual(['KAFKA']);
    expect(decideClient(transports, files[1]!, 'Decorated').transports).toEqual(['RMQ']);
  });

  it("is on the transport of the client's own class", () => {
    const files = project({
      'service.ts': `${IMPORTS}
export class Typed { constructor(private readonly client: ClientNats) {} go() { this.client.emit('a', 1); } }`,
    });
    expect(decideClient(read(files), files[0]!, 'Typed').transports).toEqual(['NATS']);
  });

  it('falls back on the one transport every client of the repository is registered with, and on none where they differ', () => {
    const one = project({
      'module.ts': `${IMPORTS}ClientsModule.register([{ name: 'A', transport: Transport.NATS }]);`,
      'service.ts': `${IMPORTS}
declare function made(): ClientProxy;
export class Unknown { private readonly client = made(); go() { this.client.emit('a', 1); } }`,
    });
    expect(decideClient(read(one), one[1]!, 'Unknown')).toMatchObject({ transports: ['NATS'], why: 'the one transport every client of the repository is registered with' });
    const two = project({
      'module.ts': `${IMPORTS}ClientsModule.register([{ name: 'A', transport: Transport.NATS }, { name: 'B', transport: Transport.MQTT }]);`,
      'service.ts': `${IMPORTS}
declare function made(): ClientProxy;
export class Unknown { private readonly client = made(); go() { this.client.emit('a', 1); } }`,
    });
    expect(decideClient(read(two), two[1]!, 'Unknown')).toMatchObject({ transports: [], unread: [] });
  });
});
