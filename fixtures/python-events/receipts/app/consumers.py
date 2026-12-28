import redis.asyncio as redis
from aiokafka import AIOKafkaConsumer

from app.config import settings
from app.models import OrderCancelled, OrderPlaced
from app.tasks import print_receipt


async def on_placed() -> None:
    consumer = AIOKafkaConsumer("orders.placed", bootstrap_servers=settings.kafka_servers, group_id="receipts")
    async for message in consumer:
        order = OrderPlaced.model_validate_json(message.value)
        print_receipt.delay(order.order_id)


async def on_cancelled() -> None:
    consumer = AIOKafkaConsumer(bootstrap_servers=settings.kafka_servers, group_id="receipts")
    consumer.subscribe(["orders.cancelled"])
    while True:
        message = await consumer.getone()
        order = OrderCancelled.model_validate_json(message.value)
        print(order.reason)


async def on_notice() -> None:
    client = redis.from_url("redis://localhost:6379/0")
    async with client.pubsub() as pubsub:
        await pubsub.psubscribe("notices:*")
        async for message in pubsub.listen():
            print(message["data"])
