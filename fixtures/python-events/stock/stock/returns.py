from faststream import FastStream
from faststream.kafka import KafkaBroker
from pydantic import BaseModel, Field

broker = KafkaBroker("localhost:9092")
app = FastStream(broker)


class Returned(BaseModel):
    order_id: int = Field(alias="orderId")


@broker.subscriber("returns.asked")
@broker.publisher("returns.taken")
async def take_back(returned: Returned) -> Returned:
    return returned
