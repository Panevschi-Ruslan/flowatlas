from fastapi import FastAPI

from app.bus import bus
from app.models import Receipt
from app.tasks import cleanup, print_and_mail, recount

app = FastAPI()


@app.post("/receipts/{order_id}")
async def issue(order_id: int) -> None:
    print_and_mail(order_id)
    await bus.issued(Receipt(receipt_id=1, order_id=order_id))


@app.post("/receipts/{order_id}/refund")
async def refund(order_id: int) -> None:
    await bus.refunded(Receipt(receipt_id=1, order_id=order_id))
    recount("tea")


@app.delete("/receipts")
async def forget() -> None:
    cleanup.delay()
