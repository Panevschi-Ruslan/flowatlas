# nest-tcp fixture

The framework's TCP transport read as its own (R185): a NestJS client or
microservice on `Transport.TCP`, or on no transport written - the framework's
default - is drawn under the `nestjs-tcp` description, never under Kafka's.
Its channels are the handlers' patterns, compared whole, so they are drawn as
the generic `channel`, not a broker's `topic`, and keep the spelling the code
writes.

Two services, built as a project (`flowatlas.config.json`). The framework's
own packages are the ones hoisted in `fixtures/node_modules`; neither manifest
names `kafkajs`.

## billing - sends

| Call | Client | Transport read from | Channel | Adapter |
|---|---|---|---|---|
| `this.math.send({ cmd: 'sum' }, lines)` | `MATH` | its `ClientsModule.register` entry, `Transport.TCP` | `{"cmd":"sum"}` (`rpc`) | `nestjs-tcp` |
| `this.events.emit('invoice_created', invoice)` | `EVENTS` | its entry, no transport written: the default | `invoice_created` (`event`) | `nestjs-tcp` |

## calculator - answers

The microservice is created with `Transport.TCP` (`src/main.ts`), so its
handlers are TCP consumers.

| Handler | Registered under | Joined to |
|---|---|---|
| `MathController.sum` | `@MessagePattern({ cmd: 'sum' })` | `{"cmd":"sum"}`, the billing service's `send` |
| `MathController.onInvoice` | `@EventPattern('invoice_created')` | `invoice_created`, the billing service's `emit` |

No `nest-transport-unread` row: every transport is read. The test
`packages/cli/src/commands/nest-tcp.test.ts` reads copies of the calculator
with the microservice made with no options (TCP, no row), on
`Transport.KAFKA` (Kafka, with no Kafka package in the manifest), on a
transport written and not read (TCP, with a row) and not made at all (TCP, no
row).
