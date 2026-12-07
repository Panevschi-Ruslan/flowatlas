import { Kafka } from 'kafkajs';
import { ledgerEnv, receiptsEnv, returnsEnv } from './validators.js';

const kafka = new Kafka({ clientId: 'ledger', brokers: ['kafka:9092'] });

export async function publishLedger(entry: string) {
  const producer = kafka.producer();
  await producer.connect();
  // Keys of Object.fromEntries over a const list: each the variable of its name.
  await producer.send({ topic: ledgerEnv.LEDGER_TOPIC, messages: [{ value: entry }] });
  await producer.send({ topic: ledgerEnv.LEDGER_RETRY_TOPIC, messages: [{ value: entry }] });
  // A pair written in place, its default the fallback.
  await producer.send({ topic: receiptsEnv.RECEIPTS_TOPIC, messages: [{ value: entry }] });
  // Keys computed when the code runs: not read, and the row says why.
  await producer.send({ topic: returnsEnv.RETURNS_TOPIC, messages: [{ value: entry }] });
}
