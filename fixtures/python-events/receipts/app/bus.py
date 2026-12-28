from aiokafka import AIOKafkaProducer

from app.config import settings
from app.models import Receipt


class Bus:
    """Keeps the one producer of the service."""

    def __init__(self) -> None:
        self.producer: AIOKafkaProducer | None = None

    async def start(self) -> None:
        self.producer = AIOKafkaProducer(bootstrap_servers=settings.kafka_servers)
        await self.producer.start()

    async def issued(self, receipt: Receipt) -> None:
        await self.producer.send_and_wait("receipts.issued", receipt.model_dump_json(by_alias=True).encode())

    async def refunded(self, receipt: Receipt) -> None:
        """On a topic of the settings: the default is what is joined, as a guess."""
        await self.producer.send(settings.refund_topic, receipt.model_dump_json(by_alias=True).encode())


bus = Bus()
