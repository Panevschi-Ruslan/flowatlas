"""The tasks of this service, on the queue Celery takes where none is named; `receipts` is on the same one."""
from celery import Celery
from celery.schedules import crontab

app = Celery("stock", broker="redis://localhost:6379/1")

app.conf.beat_schedule = {
    "nightly count": {"task": "stock.tasks.count", "schedule": crontab(minute=0, hour=3)},
}


@app.task(name="stock.recount")
def recount(sku: str) -> None:
    """Sent by `receipts`, by this name."""
    print(sku)


@app.task
def count() -> None:
    print("counted")


@app.task(name="cleanup")
def cleanup() -> None:
    """A task of `receipts` has this name too: each service sends its own."""
