"""The application is made by a function, and every route is on a router of another file."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routers import admin, items, orders_router, reports, stock
from .settings import prefix_of, settings


def create_app() -> FastAPI:
    app = FastAPI(title="orders")
    app.add_middleware(CORSMiddleware, allow_origins=["*"])
    app.include_router(orders_router, prefix="/api")
    # One router, served under two addresses, the second of which a deployment may change.
    app.include_router(items.router, prefix="/v1")
    app.include_router(items.router, prefix=settings.NEXT_PREFIX)
    for router in (admin.router, stock.router):
        app.include_router(router)
    # Decided when the program runs: a row, and no way in.
    app.include_router(reports.router, prefix=prefix_of("reports"))
    return app


app = create_app()
