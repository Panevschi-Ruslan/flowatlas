"""A table by each way of declaring one."""
from sqlalchemy import Column, ForeignKey, Integer, MetaData, String, Table
from sqlalchemy.orm import DeclarativeBase, Mapped, declarative_base, declared_attr, mapped_column, relationship
from sqlmodel import Field, SQLModel


class Base(DeclarativeBase):
    pass


order_labels = Table(
    "order_labels",
    Base.metadata,
    Column("order_id", ForeignKey("sales.orders.id")),
    Column("label_id", ForeignKey("label.id")),
)


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = {"schema": "sales"}

    id: Mapped[int] = mapped_column(primary_key=True)
    note: Mapped[str]
    items: Mapped[list["Item"]] = relationship(back_populates="order")
    labels: Mapped[list["Label"]] = relationship(secondary=order_labels)


class Item(Base):
    __tablename__ = "order_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("sales.orders.id"))
    price: Mapped[int]
    order: Mapped[Order] = relationship(back_populates="items")


class Named:
    """Gives a class its own name in small letters."""

    @declared_attr.directive
    def __tablename__(cls) -> str:
        return cls.__name__.lower()


class Label(Named, Base):
    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str]


class Plural:
    """Works a name out, which is not followed: a row wherever such a class is asked for."""

    @declared_attr.directive
    def __tablename__(cls) -> str:
        return f"{cls.__name__.lower()}s"


class Refund(Plural, Base):
    id: Mapped[int] = mapped_column(primary_key=True)


# As in 1.4.
OldBase = declarative_base()


class Product(OldBase):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True)
    title = Column(String)


class Stock(SQLModel, table=True):
    """In the table `stock`: SQLModel's own rule."""

    id: int | None = Field(default=None, primary_key=True)
    count: int


class StockIn(SQLModel):
    """The body of a request, and no table."""

    count: int


prices = Table("prices", MetaData(), Column("product_id", Integer), Column("amount", Integer))
