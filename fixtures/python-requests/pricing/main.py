from fastapi import FastAPI

app = FastAPI()


@app.get("/prices/{sku}")
def read_price(sku: str):
    return {"sku": sku, "amount": 1}


@app.get("/rules")
def read_rules():
    return []


@app.get("/api/discounts")
def read_discounts():
    return []
