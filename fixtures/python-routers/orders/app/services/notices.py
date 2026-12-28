"""One sender with one way to send, and one with two."""
from abc import ABC, abstractmethod


class Receipts(ABC):
    @abstractmethod
    def write(self, order: dict) -> None: ...


class PaperReceipts(Receipts):
    def write(self, order: dict) -> None: ...


class Channel(ABC):
    @abstractmethod
    def send(self, text: str) -> None: ...


class MailChannel(Channel):
    def send(self, text: str) -> None: ...


class TextChannel(Channel):
    def send(self, text: str) -> None: ...


def receipts() -> Receipts: ...


def send_receipt(order: dict) -> None:
    receipts().write(order)


class Notifier:
    channel: Channel

    def notify(self, order: dict) -> None:
        # Which of the two is decided when the program runs: a row.
        self.channel.send("placed")
