"""The statements of 2.0, in a class a dependency makes."""
from sqlalchemy import Select, delete, exists, func, insert, select, update

from app.db import SessionDep
from app.models import Item, Label, Order, Refund


def paid_orders() -> Select:
    """A statement of its own, run by whoever asks for it."""
    return select(Order).where(Order.note != "")


class OrderRepository:
    def __init__(self, session: SessionDep) -> None:
        self.session = session

    async def find(self, order_id: int) -> Order | None:
        statement = select(Order).join(Item).where(Order.id == order_id)
        return await self.session.scalar(statement)

    async def by_label(self, text: str) -> list[Order]:
        """Through the table between the two."""
        found = await self.session.scalars(select(Order).join(Order.labels).where(Label.text == text))
        return list(found)

    async def paid(self, is_with_items: bool) -> list[Order]:
        statement = paid_orders()
        if is_with_items:
            statement = statement.join(Order.items)
        return list((await self.session.execute(statement)).scalars())

    async def count_empty(self) -> int:
        statement = select(func.count()).select_from(Order).where(~exists().where(Item.order_id == Order.id))
        return await self.session.scalar(statement)

    async def place(self, note: str) -> Order:
        order = Order(note=note)
        self.session.add(order)
        await self.session.commit()
        return order

    async def cancel(self, order_id: int) -> None:
        order = await self.session.get(Order, order_id)
        await self.session.execute(delete(Item).where(Item.order_id == order_id))
        await self.session.delete(order)
        await self.session.commit()

    async def copy_items(self, order_id: int) -> None:
        await self.session.execute(insert(Item).from_select(["order_id"], select(Order.id).where(Order.id == order_id)))
        await self.session.execute(update(Order).where(Order.id == order_id).values(note="copied"))

    async def rename(self, order_id: int, note: str) -> None:
        """Written by commit(), which names no table: a row for information."""
        order = await self.session.get(Order, order_id)
        order.note = note
        await self.session.commit()

    async def refunds(self) -> list[Refund]:
        """A class whose table a function works out: a row."""
        return list(await self.session.scalars(select(Refund)))

    async def keep(self, thing) -> None:
        """Nothing says what it is handed: a row."""
        self.session.add(thing)
