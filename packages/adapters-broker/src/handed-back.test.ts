import { Node, Project, SyntaxKind, type CallExpression, type SourceFile } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { receiverMatches } from './call-site.js';
import { HandedBackReads } from './handed-back.js';
import { statedOrigin } from './stated-origin.js';

/**
 * What is said of calls on values a client handed back with the package not
 * installed (R206): one note per package standing for every call read, and a
 * row on each call only a description needing the exact class would read.
 */
const parse = (source: string): SourceFile =>
  new Project({ useInMemoryFileSystem: true, compilerOptions: { strict: false } }).createSourceFile('src/main.ts', source);

const callsOf = (file: SourceFile, method: string): CallExpression[] =>
  file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const callee = call.getExpression();
    return Node.isPropertyAccessExpression(callee) && callee.getName() === method;
  });

const receiver = (call: CallExpression) => {
  const callee = call.getExpression();
  if (!Node.isPropertyAccessExpression(callee)) throw new Error('not a method call');
  return callee.getExpression();
};

const SOURCE = `import { Kafka } from 'kafkajs';
import { Queue } from 'bullmq';
const kafka = new Kafka({ brokers: [] });
const producer = kafka.producer();
const consumer = kafka.consumer({ groupId: 'billing' });
producer.send({ topic: 'orders.placed', messages: [] });
consumer.subscribe({ topic: 'orders.placed' });
const queue = new Queue('jobs');
const flows = queue.flows();
flows.add({ name: 'charge', queueName: 'jobs' });
queue.add('charge', {});`;

const FLOWS = { method: 'add', receiverType: 'FlowProducer', receiverPackages: ['bullmq'] };
const QUEUE = { method: 'add', receiverPackages: ['bullmq'] };

describe('a handed-back receiver matched by its package (R206)', () => {
  it('matches a description naming the package, never one naming a class', () => {
    const file = parse(SOURCE);
    const [send] = callsOf(file, 'send');
    const origin = statedOrigin(receiver(send!)) ?? null;
    expect(receiverMatches(origin, { receiverPackages: ['kafkajs'] })).toBe(true);
    expect(receiverMatches(origin, { receiverPackages: ['kafkajs'], receiverType: 'Producer' })).toBe(false);
    expect(receiverMatches(origin, { receiverPackages: ['amqplib'] })).toBe(false);
  });
});

describe('what is said of calls on handed-back receivers (R206)', () => {
  it('is one note per package standing for every call read, at the first', () => {
    const file = parse(SOURCE);
    const reads = new HandedBackReads(() => 'src/main.ts');
    for (const method of ['subscribe', 'send']) {
      const [call] = callsOf(file, method);
      reads.read(call!, receiver(call!));
      reads.read(call!, receiver(call!));
    }
    // A construction is stated already: not a handed-back value, nothing said.
    const [, own] = callsOf(file, 'add');
    reads.read(own!, receiver(own!));
    const rows = reads.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      file: 'src/main.ts',
      line: 6,
      reason: 'receiver-handed-back',
      level: 'info',
      sites: 2,
      meta: { package: 'kafkajs', handedBy: ['kafka.producer()', 'kafka.consumer()'] },
    });
    expect(rows[0]!.message).toContain('2 calls are read on values a client of kafkajs handed back');
  });

  it('is a row on a call only a description needing the exact class reads, and nothing where one by package reads it', () => {
    const file = parse(SOURCE);
    const reads = new HandedBackReads(() => 'src/main.ts');
    const [flowsAdd, queueAdd] = callsOf(file, 'add');
    reads.unread(flowsAdd!, [FLOWS]);
    // A receiver the source constructs has its class: nothing to say.
    reads.unread(queueAdd!, [FLOWS]);
    // No description of the method on the package needs a class.
    const byPackage = new HandedBackReads(() => 'src/main.ts');
    byPackage.unread(flowsAdd!, [QUEUE]);
    expect(byPackage.rows()).toEqual([]);
    const rows = reads.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      file: 'src/main.ts',
      line: 10,
      reason: 'receiver-class-not-stated',
      meta: { package: 'bullmq', classes: ['FlowProducer'], handedBy: 'queue.flows()' },
    });
    expect(rows[0]!.level).toBeUndefined();
  });
});
