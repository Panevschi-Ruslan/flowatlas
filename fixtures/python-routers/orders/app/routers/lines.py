from fastapi import APIRouter

from ..deps import CurrentUser

router = APIRouter(prefix="/lines")


@router.get("")
def read_lines(order_id: int, user: CurrentUser):
    return []
