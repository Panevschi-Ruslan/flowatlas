"""A service nothing here reads: `init` names it, and says how it can join."""
from flask import Flask

app = Flask(__name__)


@app.get("/reports")
def reports():
    return []
