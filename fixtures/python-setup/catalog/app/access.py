"""One check that turns away whoever has no token, and one that may let them by."""
import os
from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer

token_of = OAuth2PasswordBearer(tokenUrl="token", auto_error=False)


def require_token(token: Annotated[str | None, Depends(token_of)]) -> str:
    if token is None:
        raise HTTPException(status_code=401)
    return token


def maybe_token(token: Annotated[str | None, Depends(token_of)]) -> str | None:
    if os.environ.get("OPEN_CATALOG"):
        return None
    if token is None:
        raise HTTPException(status_code=401)
    return token
