"""HTTP endpoint for the repair hologram's 3D model."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from . import model

router = APIRouter(prefix="/api/hologram")


@router.post("/check")
async def check(req: model.Check) -> dict:
    return model.check(req)


@router.post("")
async def make(req: model.Request) -> dict:
    try:
        return await model.make(req)
    except model.ModelError as e:
        raise HTTPException(e.status, e.message)
