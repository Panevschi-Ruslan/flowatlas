import { Kafka } from 'kafkajs';

export const kafka = new Kafka({ clientId: 'orders', brokers: ['localhost:9092'] });
