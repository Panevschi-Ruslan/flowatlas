import { describe, expect, it } from 'vitest';
import { handedBackLine, handedBackOf } from './handed-back.js';

describe('the build line on receivers a client handed back (R206)', () => {
  const extracted = [
    {
      service: { name: 'orders' },
      graph: {
        unresolved: [
          { file: 'src/events.ts', line: 22, reason: 'receiver-handed-back', level: 'info' as const, sites: 2, symbol: 'kafkajs', meta: { package: 'kafkajs', handedBy: ['this.kafka.producer()'] } },
          { file: 'src/invoices.ts', line: 7, reason: 'receiver-handed-back', level: 'info' as const, symbol: 'amqplib', meta: { package: 'amqplib', handedBy: ['connection.createChannel()'] } },
          { file: 'src/events.ts', line: 12, reason: 'call-dynamic-receiver' },
        ],
      },
    },
    { service: { name: 'billing' }, graph: { unresolved: [{ file: 'src/main.ts', line: 1, reason: 'channel-dynamic' }] } },
    { service: { name: 'skipped' } },
  ];

  it('is one line per service with a note, naming each package and what handed its values back', () => {
    const found = handedBackOf(extracted);
    expect(found.map((each) => each.service)).toEqual(['orders']);
    expect(handedBackLine(found[0]!)).toBe(
      'orders read receivers a client handed back by the package named in source, as it is not installed: ' +
        'kafkajs (2 calls, from this.kafka.producer()); amqplib (1 call, from connection.createChannel())',
    );
  });
});
