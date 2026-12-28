import aio_pika
from aio_pika import ExchangeType, Message


async def refill(sku: str) -> None:
    """Heard by `orders`, whose queue is bound by `shelf.*`; the exchange is declared here alone."""
    connection = await aio_pika.connect_robust("amqp://localhost:5672")
    async with connection:
        channel = await connection.channel()
        shelves = await channel.declare_exchange("shelves", ExchangeType.TOPIC)
        await shelves.publish(Message(sku.encode()), routing_key="shelf.filled")


async def on_parcel(message: aio_pika.abc.AbstractIncomingMessage) -> None:
    async with message.process():
        print(message.body)


async def watch_parcels() -> None:
    """On an exchange `orders` declares: the type of it is read there."""
    connection = await aio_pika.connect_robust("amqp://localhost:5672")
    channel = await connection.channel()
    queue = await channel.declare_queue("stock.parcels", durable=True)
    await queue.bind("parcels", routing_key="parcel.*")
    await queue.consume(on_parcel)
