from fastapi import APIRouter

from ..deps import MaybeUser

router = APIRouter(prefix="/items")


@router.get("")
def list_items(user: MaybeUser):
    return []
