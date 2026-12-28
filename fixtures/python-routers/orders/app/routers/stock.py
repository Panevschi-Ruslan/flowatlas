from fastapi import APIRouter

router = APIRouter()


def read_stock(item_id: int):
    return {"id": item_id}


router.add_api_route("/stock/{item_id}", read_stock, methods=["GET"])


# A socket is no request with a method: a row, and no way in.
@router.websocket("/stock/changes")
async def follow_stock(socket):
    await socket.accept()
