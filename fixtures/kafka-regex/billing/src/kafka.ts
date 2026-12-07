import { Kafka } from 'kafkajs';

export const kafka = new Kafka({ clientId: 'billing', brokers: ['localhost:9092'] });

/** A regular expression kept in a `const` and imported where it is subscribed by. */
export const PAYMENTS = /^payments\.(paid|refunded)$/;
