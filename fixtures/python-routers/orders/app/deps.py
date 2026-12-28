"""What stands in front of a route: the first refuses a request, and the others do not."""
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer

token_of = OAuth2PasswordBearer(tokenUrl="token")


def get_current_user(token: Annotated[str, Depends(token_of)]) -> str:
    if token == "":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)
    return token


def require_admin(user: Annotated[str, Depends(get_current_user)]) -> str:
    if user != "admin":
        raise HTTPException(status_code=403)
    return user


def paging(limit: int = 20, offset: int = 0) -> dict:
    return {"limit": limit, "offset": offset}


def user_or_nobody() -> str | None:
    """The refusal is caught, so nobody is turned away."""
    try:
        return get_current_user("")
    except HTTPException:
        return None


CurrentUser = Annotated[str, Depends(get_current_user)]
MaybeUser = Annotated[str | None, Depends(user_or_nobody)]
Page = Annotated[dict, Depends(paging)]
