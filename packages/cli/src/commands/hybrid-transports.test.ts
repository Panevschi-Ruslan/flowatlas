import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { GraphEdge, GraphNode, ProjectGraph } from '@flowatlas/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProject } from './build.js';
import { runDoctorCommand } from './doctor.js';

/**
 * A NestJS handler on a hybrid application that connects several transports
 * (R194): it listens on every one of them, so it is drawn on each - one
 * consumer per transport, its name after the handler's - and a publisher on
 * any of them reaches it, each by its own transport's spelling. A transport
 * not read is said, and the read ones are still drawn. Built from copies of
 * `fixtures/nest-nats` and `fixtures/nest-mqtt` beside the fixtures, so the
 * packages hoisted there still resolve and the fixtures' outputs are left alone.
 */

const ROOT = resolve(import.meta.dirname, '../../../..');
const FIXED = '2026-01-01T00:00:00.000Z';
const scratch = mkdtempSync(join(ROOT, 'fixtures', '.scratch-hybrid-'));
const copy = (from: string, to: string): string => {
  const at = join(scratch, to);
  cpSync(join(ROOT, 'fixtures', from), at, { recursive: true, filter: (each) => !each.split(sep).includes('.flowatlas') });
  return at;
};

const MAIN = (transports: string): string => `import { NestFactory } from '@nestjs/core';
import { type MicroserviceOptions, Transport } from '@nestjs/microservices';
import { AppModule } from './app.module';
declare const settings: { transport: Transport.MQTT | Transport.REDIS };
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
${transports}
  await app.startAllMicroservices();
  await app.listen(3002);
}
void bootstrap();
`;

const NATS = `  app.connectMicroservice<MicroserviceOptions>({ transport: Transport.NATS, options: { servers: ['nats://localhost:4222'], queue: 'shipping-workers' } });`;
const MQTT = `  app.connectMicroservice<MicroserviceOptions>({ transport: Transport.MQTT, options: { url: 'mqtt://localhost:1883' } });`;
const UNREAD = `  app.connectMicroservice<MicroserviceOptions>({ transport: settings.transport });`;

/** Shipping again, a handler of each transport's pattern beside NATS's. */
const shipping = (name: string, transports: string): string => {
  const at = copy('nest-nats/shipping', name);
  writeFileSync(join(at, 'src', 'main.ts'), MAIN(transports));
  writeFileSync(
    join(at, 'src', 'shipping', 'regions.controller.ts'),
    `import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { Consumes } from '@flowatlas/markers';

/** A topic filter of MQTT's: on NATS the same text is a subject of its own. */
@Controller()
export class RegionsController {
  @EventPattern('orders/+/created')
  onRegionCreated(@Payload() reading: { orderId: string }): void {
    void reading.orderId;
  }

  // A subject the code does not write, annotated (R202).
  @EventPattern('orders.delayed')
  @Consumes('orders.overdue')
  onDelayed(@Payload() reading: { orderId: string }): void {
    void reading.orderId;
  }
}
`,
  );
  writeFileSync(
    join(at, 'src', 'app.module.ts'),
    `import { Module } from '@nestjs/common';
import { CancellationsSubscriber } from './shipping/cancellations.subscriber';
import { RegionsController } from './shipping/regions.controller';
import { ShippingController } from './shipping/shipping.controller';

@Module({
  controllers: [ShippingController, RegionsController],
  providers: [CancellationsSubscriber],
})
export class AppModule {}
`,
  );
  return at;
};

let both: ProjectGraph;
let partly: ProjectGraph;
let bothConfig: string;

beforeAll(async () => {
  copy('nest-nats/orders', 'orders');
  copy('nest-mqtt/sensors', 'sensors');
  shipping('shipping', `${NATS}\n${MQTT}`);
  shipping('partly', `${NATS}\n${UNREAD}`);
  const config = (name: string, services: string[]): string => {
    const file = join(scratch, `${name}.config.json`);
    writeFileSync(file, JSON.stringify({ services: services.map((each) => ({ name: each, repo: `./${each}`, type: 'nestjs' })), output: `.flowatlas-${name}` }));
    return file;
  };
  bothConfig = config('both', ['orders', 'sensors', 'shipping']);
  both = (await buildProject({ config: bothConfig, builtAt: FIXED })).project;
  partly = (await buildProject({ config: config('partly', ['orders', 'partly']), builtAt: FIXED })).project;
}, 240_000);

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const consumers = (graph: ProjectGraph, label: string): GraphNode[] =>
  graph.nodes.filter((each) => each.type === 'consumer' && each.label === label).sort((a, b) => a.id.localeCompare(b.id));
const heard = (graph: ProjectGraph, channel: string): GraphEdge[] => graph.edges.filter((edge) => edge.type === 'consumes' && edge.from === channel);

describe('a handler on a hybrid application with NATS and MQTT (R194)', () => {
  it('is one consumer on each transport, its adapter and its group its own server', () => {
    const drawn = consumers(both, 'ShippingController.onOrder');
    expect(drawn.map((each) => each.id.split('@').at(-1))).toEqual(['mqtt', 'nats']);
    expect(drawn.map((each) => each.meta?.['adapter'])).toEqual(['mqtt', 'nats']);
    // The queue group is the NATS server's: the MQTT server names none.
    expect(drawn.map((each) => each.meta?.['group'])).toEqual([undefined, 'shipping-workers']);
  });

  it('joins a NATS publisher by the NATS pattern and an MQTT publisher by the MQTT filter', () => {
    const nats = heard(both, 'channel:orders.created').map((edge) => edge.to);
    expect(nats).toContain('consumer:shipping#src/shipping/shipping.controller.ts:ShippingController.onOrder@nats');
    expect(nats).not.toContain('consumer:shipping#src/shipping/shipping.controller.ts:ShippingController.onOrder@mqtt');
    const mqtt = heard(both, 'channel:orders/eu/created');
    const region = mqtt.find((edge) => edge.to === 'consumer:shipping#src/shipping/regions.controller.ts:RegionsController.onRegionCreated@mqtt');
    expect(region?.meta).toMatchObject({ via: 'pattern', pattern: 'orders/+/created' });
    expect(mqtt.map((edge) => edge.to)).not.toContain('consumer:shipping#src/shipping/regions.controller.ts:RegionsController.onRegionCreated@nats');
  });

  it('joins an annotation on the handler on each of its consumers, and adds no plain one (R202)', () => {
    const drawn = consumers(both, 'RegionsController.onDelayed');
    expect(drawn.map((each) => each.id.split('@').at(-1))).toEqual(['mqtt', 'nats']);
    const overdue = heard(both, 'channel:orders.overdue').filter((edge) => edge.to.includes('RegionsController.onDelayed'));
    expect(overdue.map((edge) => [edge.to.split('@').at(-1), edge.confidence]).sort()).toEqual([
      ['mqtt', 'marker'],
      ['nats', 'marker'],
    ]);
    // Its own edges are no evidence that the code says it: doctor keeps it.
    const { report } = runDoctorCommand({ config: bothConfig, contracts: false }, { out(): void {}, err(): void {}, tty: false });
    expect(report.markers.issues.filter((issue) => issue.message.includes('RegionsController.onDelayed'))).toEqual([]);
  });

  it('says nothing of a handler whose transports are all read', () => {
    expect(both.unresolved.filter((row) => row.reason === 'nest-transport-unread' && row.service === 'shipping')).toEqual([]);
  });

  it('leaves a client on the one transport it is registered with', () => {
    const publish = both.nodes.find((each) => each.type === 'producer' && each.repo === 'orders' && each.label.includes('orders.created'));
    expect(publish?.meta?.['adapter']).toBe('nats');
  });
});

describe('a handler on NATS and a transport not read (R194)', () => {
  it('is drawn on NATS alone, and the row names the other', () => {
    expect(consumers(partly, 'ShippingController.onOrder').map((each) => [each.id.includes('@'), each.meta?.['adapter']])).toEqual([[false, 'nats']]);
    const row = partly.unresolved.find((each) => each.reason === 'nest-transport-unread' && each.service === 'partly');
    expect(row?.message).toContain('several transports (NATS, settings.transport, not read)');
    expect(row?.message).toContain('drawn on NATS');
  });
});
