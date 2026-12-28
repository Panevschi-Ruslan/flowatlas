from aiokafka import AIOKafkaConsumer, AIOKafkaProducer

producer = AIOKafkaProducer(bootstrap_servers="localhost:9092")


async def watch_orders() -> None:
    """Every topic of the orders, by a pattern."""
    consumer = AIOKafkaConsumer(group_id="stock")
    consumer.subscribe(pattern=r"orders\..*")
    async for message in consumer:
        print(message.topic)


async def tell_tenant(tenant: str) -> None:
    """A topic made as the program runs: a row, and no channel."""
    await producer.send(f"tenants.{tenant}", b"stock")
