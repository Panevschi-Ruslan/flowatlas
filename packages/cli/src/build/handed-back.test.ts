import { describe, expect, it } from 'vitest';
import { handedBackLines, handedBackOf } from './handed-back.js';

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
    expect(handedBackLines(found[0]!)).toEqual([
      'orders read receivers a client handed back by the package named in source, as it is not installed: ' +
        'kafkajs (2 calls, from this.kafka.producer()); amqplib (1 call, from connection.createChannel())',
    ]);
  });
});

describe('the build line on receivers read by the class their declaration names (R210)', () => {
  it('is a line of its own, naming the package, the class and the receivers', () => {
    const found = handedBackOf([
      {
        service: { name: 'web' },
        graph: {
          unresolved: [
            {
              file: 'src/services/live-socket.ts',
              line: 28,
              reason: 'receiver-type-stated',
              level: 'info' as const,
              sites: 7,
              symbol: 'socket.io-client',
              meta: { package: 'socket.io-client', classes: ['Socket'], holders: ['this.socket'] },
            },
          ],
        },
      },
    ]);
    expect(found).toHaveLength(1);
    expect(handedBackLines(found[0]!)).toEqual([
      'web read receivers by the class their declaration names, as its package is not installed: socket.io-client (7 calls, Socket in this.socket)',
    ]);
  });

  it('says both readings of one service, each on its own line', () => {
    const [found] = handedBackOf([
      {
        service: { name: 'live' },
        graph: {
          unresolved: [
            { file: 'src/a.ts', line: 1, reason: 'receiver-handed-back', level: 'info' as const, sites: 3, meta: { package: 'socket.io', handedBy: ['this.server.to()'] } },
            { file: 'src/b.ts', line: 2, reason: 'receiver-type-stated', level: 'info' as const, sites: 1, meta: { package: 'socket.io', classes: ['Socket'], holders: ['client'] } },
          ],
        },
      },
    ]);
    expect(handedBackLines(found!)).toHaveLength(2);
  });
});
