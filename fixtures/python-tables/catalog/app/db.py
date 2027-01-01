"""Where sessions come from. The address of the database is read by nobody but the engine."""
import os
from typing import Annotated, AsyncIterator

from fastapi import Depends
from sqlalchemy import create_engine
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session, sessionmaker

engine = create_async_engine(os.environ["DATABASE_URL"])
AsyncLocal = async_sessionmaker(engine, expire_on_commit=False)

old_engine = create_engine("postgresql://shop:not-in-the-graph@db:5432/shop")
Local = sessionmaker(bind=old_engine)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with AsyncLocal() as session:
        yield session


def get_db():
    db = Local()
    try:
        yield db
    finally:
        db.close()


SessionDep = Annotated[AsyncSession, Depends(get_session)]
OldSessionDep = Annotated[Session, Depends(get_db)]
