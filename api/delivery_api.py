from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from pymongo import ASCENDING

from database.database import get_db, serialize_docs


restaurants_router = APIRouter(prefix="/api/restaurants", tags=["restaurants"])
drivers_router = APIRouter(prefix="/api/drivers", tags=["drivers"])


@restaurants_router.get("")
def list_restaurants() -> dict[str, Any]:
    db = get_db()
    rows = list(db.restaurants.find({}).sort("created_at", ASCENDING))
    return {"success": True, "restaurants": serialize_docs(rows)}


@drivers_router.get("")
def list_drivers() -> dict[str, Any]:
    db = get_db()
    rows = list(db.drivers.find({}).sort("created_at", ASCENDING))
    return {"success": True, "drivers": serialize_docs(rows)}
