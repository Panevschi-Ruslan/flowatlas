import os
from urllib.parse import urljoin

import requests

PRICING_URL = os.getenv("PRICING_URL")


def price_of(sku: str):
    return requests.get(f"{PRICING_URL}/prices/{sku}", timeout=5).json()


def rules():
    # The path begins with a slash, so it takes the place of any path before it.
    return requests.get(urljoin("http://localhost:8001/api/", "/rules"), timeout=5).json()


def discounts():
    # It does not, so it goes behind the last slash.
    return requests.get(urljoin("http://localhost:8001/api/", "discounts"), timeout=5).json()


def rate(currency: str):
    return requests.get(f"https://rates.example.com/v1/rates/{currency}", timeout=5).json()


def announce(hook):
    # Whoever subscribed said where: nobody can read it here.
    requests.post(hook.address, json={"event": "price"}, timeout=5)
