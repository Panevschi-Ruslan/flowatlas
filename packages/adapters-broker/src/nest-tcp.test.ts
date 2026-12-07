import { describe, expect, it } from 'vitest';
import { brokerAdapters, kafka, nestTcp } from './adapters/index.js';

/**
 * Which description reads the framework's shared client and handler shapes
 * (R185): TCP claims `TCP` and reads them where no transport is read - the
 * framework's default - and Kafka claims `KAFKA` alone.
 */
const manifest = (...names: string[]) => ({ dependencies: Object.fromEntries(names.map((name) => [name, '1.0.0'])) });

describe('the TCP and Kafka descriptions', () => {
  it('detects TCP by the framework transport layer, and Kafka only by its native client', () => {
    expect(nestTcp.detect(manifest('@nestjs/microservices') as never)).toBe(true);
    expect(kafka.detect(manifest('@nestjs/microservices') as never)).toBe(false);
    expect(kafka.detect(manifest('@nestjs/microservices', 'kafkajs') as never)).toBe(true);
  });

  it('gives the shared shapes to TCP where no transport is read, and Kafka only what is registered with KAFKA', () => {
    expect(nestTcp.registeredTransport).toEqual({ names: ['TCP'], otherwise: true });
    expect(kafka.registeredTransport).toEqual({ names: ['KAFKA'], otherwise: false });
    // One description reads them otherwise, so a shape is never drawn twice.
    expect(brokerAdapters.filter((spec) => spec.registeredTransport?.otherwise === true).map((spec) => spec.name)).toEqual(['nestjs-tcp']);
  });

  it("draws TCP's patterns as channels, compared whole, with the framework's client and handler shapes only", () => {
    expect(nestTcp.channelKind).toBe('channel');
    expect(nestTcp.subscriptionSpelling).toBeUndefined();
    expect(nestTcp.producerPatterns.map((pattern) => pattern.method)).toEqual(['emit', 'send']);
    expect(nestTcp.consumerDecorators).toEqual(['EventPattern', 'MessagePattern']);
  });
});
