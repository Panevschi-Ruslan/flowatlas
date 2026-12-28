from fastapi import FastAPI

app = FastAPI()


@app.get("/only-in-a-test")
def only_in_a_test():
    return None
