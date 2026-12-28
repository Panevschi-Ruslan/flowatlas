from fastapi import FastAPI

from . import answers, bodies, classes, names, needs, values

app = FastAPI(title="Catalog")
app.include_router(needs.router, prefix="/needs")
app.include_router(names.router, prefix="/names")
app.include_router(values.router, prefix="/values")
app.include_router(classes.router, prefix="/classes")
app.include_router(bodies.router, prefix="/bodies")
app.include_router(answers.router, prefix="/answers")
