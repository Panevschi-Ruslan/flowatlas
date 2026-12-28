# python-events fixture

A NestJS service and two Python services on Kafka, RabbitMQ and Redis, with a Celery application in each of the Python ones.

Never executed, and no Python need be installed to read it.

## What it is for

P440. A channel joins a service of either language by its name, and a task is a way in that whoever sends it leads to.

| Channel | From | To | What it shows |
|---|---|---|---|
| `orders.placed` | `orders` | `receipts` `on_placed`, `stock` `watch_orders` | Kafka, by a name and by a pattern; the type on both sides agrees |
| `orders.cancelled` | `orders` | `receipts` `on_cancelled`, `stock` `watch_orders` | `orderId` is text on one side and a number on the other: a finding |
| `receipts.issued` | `receipts` `Bus.issued` | `orders` | the producer is kept in an object, and the message is `model_dump_json()` |
| `refunds.made` | `receipts` `Bus.refunded` | `orders` | the topic is the default of a setting: a best guess, and a note |
| `returns.asked`, `returns.taken` | `orders`, `stock` | `stock`, `orders` | FastStream: what a function is handed, and what it gives back |
| `parcel.packed` | `orders` | `stock` `on_parcel` | a queue bound by `parcel.*` on a topic exchange the other service declares |
| `shelf.filled` | `stock` `refill` | `orders` | the same the other way |
| `notices:eu` | `orders` | `receipts` `on_notice` | Redis, by `psubscribe("notices:*")` |
| none | `stock` `tell_tenant` | nothing | the topic is made as the program runs: a row |

## Tasks

Both applications are on the queue Celery takes where none is named, and there is no channel for it.

- `stock.recount` is sent by `receipts` with `send_task`, by its name alone, and leads into `stock`.
- `cleanup` is a task of both. Each service sends its own, and no edge goes from one to the other.
- `print_and_mail` sends a chain of two tasks. Neither has a name of its own, so each has the one Celery makes: `app.tasks.print_receipt`.
- `nightly count` is an entry of `beat_schedule`, and leads to `stock.tasks.count`.

`stock` asks for `dramatiq` too, which is not read: one note says so.
