/**
 * The schemes a broker's address is written with, `amqp://user:password@broker`:
 * what the core is told to look for a password in where nothing else says
 * there is one (R247). Lower case, without what a client adds after a `+`. One
 * that is a store too is said by the stores.
 */
export const BROKER_SCHEMES: readonly string[] = ['amqp', 'amqps', 'kafka', 'mqtt', 'mqtts', 'nats', 'pulsar', 'stomp'];
