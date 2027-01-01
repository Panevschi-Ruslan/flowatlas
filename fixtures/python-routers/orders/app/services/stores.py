class Store:
    def all(self, page: dict) -> list:
        return []

    def get(self, order_id: int) -> dict:
        return {}

    def save(self, item: dict) -> dict:
        return self.stamp(item)

    def delete(self, order_id: int) -> None: ...

    def stamp(self, item: dict) -> dict:
        return {**item, "saved": True}


class SqlStore(Store):
    def get(self, order_id: int) -> dict:
        return super().get(order_id)
