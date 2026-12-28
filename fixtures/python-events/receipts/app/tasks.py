"""The tasks of this service, on the queue Celery takes where none is named; `stock` is on the same one."""
from celery import Celery, chain

app = Celery("receipts", broker="redis://localhost:6379/1")


@app.task
def print_receipt(order_id: int) -> int:
    return order_id


@app.task
def mail_receipt(receipt_id: int) -> None:
    print(receipt_id)


@app.task(name="cleanup")
def cleanup() -> None:
    """A task of `stock` has this name too: each service sends its own."""


def print_and_mail(order_id: int) -> None:
    chain(print_receipt.s(order_id), mail_receipt.s()).delay()


def recount(sku: str) -> None:
    """A task of `stock`, by its name alone."""
    app.send_task("stock.recount", args=[sku])
