"""An application of its own, with a statement no Python can read in the middle."""
import fastapi

health = fastapi.FastAPI()


@health.get("/health/before")
def before():
    return "ok"


@health.get("/health/lost"
def lost():
    return "never read"


@health.get("/health/after")
def after():
    return "ok"
