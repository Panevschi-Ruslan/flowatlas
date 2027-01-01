from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class Message(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class OrderPlaced(Message):
    order_id: int
    total: float


class OrderCancelled(Message):
    """`orders` sends `orderId` as text here."""

    order_id: int
    reason: str


class Receipt(Message):
    receipt_id: int
    order_id: int
