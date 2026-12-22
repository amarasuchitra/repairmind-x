"""HTTP endpoints for product search. They only ever read from shops: ordering and paying happen in the shop."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from . import regions, search

router = APIRouter(prefix="/api/shop")


class ListRequest(BaseModel):
    items: list[search.Item] = Field(min_length=1, max_length=25)
    region: str = Field(default="", max_length=2)
    max_price: float | None = Field(default=None, gt=0)


@router.get("/regions")
def region_list() -> dict:
    return {"default": regions.get().code,
            "regions": [{"code": r.code, "name": r.name, "currency": r.currency} for r in regions.REGIONS.values()]}


@router.post("/search")
async def search_list(req: ListRequest) -> dict:
    results = await search.find_all(req.items, req.region, req.max_price)
    return {"results": [r.model_dump() for r in results], "one_shop": search.one_shop(results)}
