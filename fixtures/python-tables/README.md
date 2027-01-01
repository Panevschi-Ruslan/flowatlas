# python-tables fixture

A React shop and the FastAPI service behind it, whose data is kept by SQLAlchemy and SQLModel.

Never executed, and no Python need be installed to read it.

## What it is for

P441. A table is what a flow ends at: `orderOf` in `shop-web` asks `GET /orders/{id}`, which reads `orders` and `order_items`.

### How a table gets its name (`catalog/app/models.py`)

| Class or name | Table | By |
|---|---|---|
| `Order`, `Item` | `orders`, `order_items` | `__tablename__`, on a `DeclarativeBase`; the schema beside it is no part of the name |
| `Label` | `label` | a mixin whose `declared_attr` gives the class's own name in small letters |
| `Refund` | none | a `declared_attr` that works it out in another way: one row at the class, with the number of queries that name it |
| `Product` | `products` | `declarative_base()`, as in 1.4 |
| `Stock` | `stock` | SQLModel with `table=True` and no name of its own |
| `StockIn` | none | SQLModel without it, which is the body of a request |
| `prices`, `order_labels` | the same | `Table("…", …)` |

### What is a query

| In | Form | Drawn as |
|---|---|---|
| `OrderRepository.find` | `select(…).join(…)` in a variable, on a session a dependency hands to a class behind `Depends()` | read `orders`, `order_items` |
| `OrderRepository.by_label` | a join by a relationship of many to many | read, with the table between the two |
| `OrderRepository.paid` | a statement another function builds, joined on one way only | read `orders`; `order_items` as a best guess |
| `OrderRepository.place`, `.cancel` | `add`, `get`, `delete` of an object | the table of its class |
| `OrderRepository.copy_items` | `insert(…).from_select(…)` | write `order_items`, and read `orders` |
| `product_of`, `search`, `rename`, `remove` | `session.query(…)` of 1.4 | read, write or delete by the method that ends it |
| `remove`, `set_price` | `prices.delete()`, `prices.insert()` | by the name of the `Table` |
| `totals` | SQL as text, with a join | read, by the text |
| `archive` | SQL as text, on a connection of `asyncpg` | write `archived_orders`, read and delete `orders` |

### What is a row, and what is nothing

| In | Why |
|---|---|
| `OrderRepository.rename` | a field is set on a loaded row, and `commit()` writes it: information, since no call names the table |
| `OrderRepository.refunds` | the name of the table is worked out by a function: the query stays, and the row is at `Refund` |
| `OrderRepository.keep` | nothing says the class of what is added |
| `rows_of` | the name of the table is put into the text |
| `is_up` | `SELECT 1` is on no table: nothing |
| `cached` | a `Cache` has a `get` and an `add` too, and is no session: nothing |

The address of the database in `catalog/app/db.py` has a password in it. No file the tool writes holds any of it.
