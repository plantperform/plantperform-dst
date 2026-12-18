from typing import Annotated

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from app.data.db import get_db
from app.data.kystvandopland_repository import get_kystvandopland_names, get_kystvandopland_tile

router = APIRouter(prefix="/kystvandoplande", tags=["kystvandoplande"])
DbSession = Annotated[Session, Depends(get_db)]


@router.get("/names")
def list_names(db: DbSession) -> dict[int, str | None]:
    return get_kystvandopland_names(db)


@router.get("/tiles/{z}/{x}/{y}.pbf")
def get_tile(z: int, x: int, y: int, db: DbSession) -> Response:
    tile = get_kystvandopland_tile(db, z=z, x=x, y=y)
    return Response(
        content=tile,
        media_type="application/x-protobuf",
        headers={"Cache-Control": "public, max-age=7200"},
    )
