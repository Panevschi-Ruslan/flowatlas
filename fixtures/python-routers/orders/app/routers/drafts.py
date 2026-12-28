"""Nothing includes this router: its route answers nowhere."""
from fastapi import APIRouter

router = APIRouter(prefix="/drafts")


@router.get("")
def list_drafts():
    return []
