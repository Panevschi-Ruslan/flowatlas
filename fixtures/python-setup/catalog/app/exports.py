"""Functions whose end no count of braces finds, nor a plain look at the margin."""
import functools


def logged(name):
    def around(call):
        @functools.wraps(call)
        def run(*args, **kwargs):
            return call(*args, **kwargs)

        return run

    return around


# NOTE: the shop reads this as text.
@logged(
    "prices",
)
@functools.lru_cache
def prices(
    titles: tuple[str, ...],
    *,
    currency: str = "EUR",
) -> str:
    """The price list of the titles asked for.

    One line for each, under a heading.
    """
    signs = {
"EUR": "euro",
"USD": "dollar",
}
    heading = """
def not_a_function():
  title ( price
"""

    def line(title: str) -> str:
        return f"{title} {signs[currency]}"

# A comment at the margin ends nothing.
    return heading + "\n".join(line(title) for title in titles)


class Shelf(
    dict,
):
    """Where the items are kept.

    In memory.
    """

    size: int = 10
    labels = {
        "chair": "Chairs",
    }

    def find(self, item_id: int) -> dict:
        """WHY: an item nobody has is answered too, so that a page never breaks.

        Said by the description alone, with no comment above.
        """
        found = {"id": item_id}
        return found

    @staticmethod
    def label(
        name: str,
    ) -> str: return name

    @logged("remove")
    def remove(
        self,
        item_id: int,
    ) -> None:
        if item_id in self:
            del self[item_id]


def last_of(titles: list[str]) -> str:
    if not titles:
        return ""
    return titles[-1]