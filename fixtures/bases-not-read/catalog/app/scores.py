from urllib.parse import urljoin

import requests


def scores_of(scorers, sku: str):
    # What is stored says who is asked: the configuration says whose addresses they are.
    return [requests.post(f"{url}/predict", json={"sku": sku}, timeout=5).json() for url in scorers]


def checked(address: str):
    # `/health` is a route of two services: both are named in the row, and neither is drawn.
    return requests.get(urljoin(address, "/health"), timeout=5).json()


def retrained(address: str):
    # Nobody here answers this one.
    return requests.post(f"{address}/train", timeout=5).json()
