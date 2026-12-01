# handed-back-clients

Broker clients a client hands back, with nothing installed (R206). Neither
service has a `node_modules`: `kafkajs` and `amqplib` are named by their
imports alone, so the checker gives every receiver below no type.

- `orders` keeps a producer in a field its `start` method sets from
  `this.kafka.producer()` and its `stop` method clears, and publishes
  `orders.placed` on it; it sends to the queue `invoices.issue` on the channel
  `connection.createChannel()` hands back, the connection being what
  `amqp.connect(url)` answers.
- `billing` makes its consumer with a factory of its own returning
  `kafka.consumer({ groupId })`, subscribes it to `orders.placed` and runs it;
  it consumes `invoices.issue` on a channel from `connect(url)` imported by
  name, then `createChannel()`.

| Expected | Why |
|---|---|
| `orders.placed` and `invoices.issue` each joined from `orders` to `billing` | a value a stated client hands back is stated as coming from the same package, so the descriptions matching a receiver by package and method read it |
| every `emits` and `consumes` edge `heuristic` | the receiver is what the source states, not what a compiler checked |
| one `receiver-handed-back` note per package and service, and a build line per service | where the reading came from is said, and that installing the dependencies reads the receivers by their types |

A description that needs the exact class (a `FlowProducer` of `bullmq`, a
client class of the AWS SDK) does not read a handed-back value; that call is a
`receiver-class-not-stated` row, held by
`packages/adapters-broker/src/handed-back.test.ts`.
