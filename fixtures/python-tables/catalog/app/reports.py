"""SQL as text."""
import asyncpg
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

TOTALS = text(
    """
    SELECT o.id, sum(i.price) AS total
    FROM sales.orders o
    JOIN order_items i ON i.order_id = o.id  -- not from old_orders
    GROUP BY o.id
    """
)


async def totals(session: AsyncSession) -> list[dict]:
    return [dict(row) for row in (await session.execute(TOTALS)).mappings()]


async def rows_of(session: AsyncSession, table: str) -> int:
    """The table is known as the program runs: a row."""
    return await session.scalar(text(f"SELECT count(*) FROM {table}"))


async def archive(connection: asyncpg.Connection, year: int) -> None:
    """Writes one table, and reads another for it."""
    await connection.execute("INSERT INTO archived_orders (id) SELECT id FROM orders WHERE extract(year FROM made_at) = $1", year)
    await connection.execute("DELETE FROM orders WHERE extract(year FROM made_at) = $1", year)


async def is_up(connection: asyncpg.Connection) -> bool:
    """On no table, so there is nothing to draw."""
    return await connection.fetchval("SELECT 1") == 1


class Cache:
    """No session, whatever its methods are called."""

    def get(self, key: str) -> str | None:
        return None

    def add(self, key: str) -> None:
        return None


def cached(cache: Cache, key: str) -> str | None:
    cache.add(key)
    return cache.get(key)
