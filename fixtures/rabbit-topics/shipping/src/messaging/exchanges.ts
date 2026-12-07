import type { RabbitMQConfig } from '@golevelup/nestjs-rabbitmq';

/** The exchange the order events are published to. */
export const ORDERS_EXCHANGE = 'orders';

/**
 * The exchanges this service binds to, each with its type, declared in a file
 * of their own and handed to the module through a constant.
 */
export const EXCHANGES = [
  { name: ORDERS_EXCHANGE, type: 'topic' },
  { name: 'audit', type: 'fanout' },
  { name: 'legacy', type: 'headers' },
];

export const rabbitConfig: RabbitMQConfig = {
  uri: 'amqp://localhost:5672',
  exchanges: EXCHANGES,
};
