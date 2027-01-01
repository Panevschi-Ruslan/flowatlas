"""The queries of 1.4, the methods of a Table, and SQLModel."""
from sqlalchemy.orm import Session
from sqlmodel import Session as ModelSession
from sqlmodel import select

from app.db import old_engine
from app.models import Product, Stock, StockIn, prices


def product_of(db: Session, product_id: int) -> Product | None:
    return db.query(Product).filter(Product.id == product_id).first()


def search(db: Session, text: str | None) -> list[Product]:
    query = db.query(Product)
    if text:
        query = query.filter(Product.title.contains(text))
    return query.order_by(Product.title).all()


def rename(db: Session, product_id: int, title: str) -> None:
    db.query(Product).filter(Product.id == product_id).update({"title": title})
    db.commit()


def remove(db: Session, product_id: int) -> None:
    db.query(Product).filter(Product.id == product_id).delete()
    db.execute(prices.delete().where(prices.c.product_id == product_id))
    db.commit()


def set_price(db: Session, product_id: int, amount: int) -> None:
    db.execute(prices.insert().values(product_id=product_id, amount=amount))
    db.commit()


def fill(body: StockIn) -> Stock:
    with ModelSession(old_engine) as session:
        stock = Stock.model_validate(body)
        session.add(stock)
        session.commit()
        return stock


def in_stock() -> list[Stock]:
    with ModelSession(old_engine) as session:
        return list(session.exec(select(Stock).where(Stock.count > 0)).all())
