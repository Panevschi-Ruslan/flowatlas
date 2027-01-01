from .stores import Store, SqlStore


class OrderService:
    def __init__(self) -> None:
        self.store: Store = SqlStore()

    def list(self, page: dict) -> list:
        return self.store.all(page)

    def find(self, order_id: int) -> dict:
        return self.store.get(order_id)

    def place(self, item: dict) -> dict:
        self._check(item)
        return self.store.save(item)

    def remove(self, order_id: int) -> None:
        self.store.delete(order_id)

    def _check(self, item: dict) -> None:
        if "item" not in item:
            raise ValueError("no item")
