from fastapi import FastAPI

app = FastAPI()


@app.get("/installed")
def installed():
    return None
