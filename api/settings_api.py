from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from api.security import require_admin
from pydantic import BaseModel

from database.database import get_db, now_iso


router = APIRouter(prefix="/api/settings", tags=["settings"])

SETTINGS_ID = "app_settings"

DEFAULT_APP_SETTINGS: dict[str, Any] = {
    "delivery_fee": 0.01,
    "free_delivery_item_count": 3,
    "monthly_free_delivery_price": 5.0,
    "monthly_free_delivery_min_order": 10.0,
    "loyalty_points_per_order": 5,
    "points_per_dollar": 100,
    "delivery_wait_seconds": 300,
    "cod_failed_limit": 3,
    "low_stock_threshold": 5,
}


class AppSettingsUpdate(BaseModel):
    delivery_fee: float | None = None
    free_delivery_item_count: int | None = None
    monthly_free_delivery_price: float | None = None
    monthly_free_delivery_min_order: float | None = None
    loyalty_points_per_order: int | None = None
    points_per_dollar: int | None = None
    delivery_wait_seconds: int | None = None
    cod_failed_limit: int | None = None
    low_stock_threshold: int | None = None


def _normalize_role(role: str | None) -> str:
    return " ".join(str(role or "").strip().lower().replace("_", " ").replace("-", " ").split())


def _require_admin(x_user_role: str | None, x_user_id: str | None = None) -> None:
    if x_user_id:
        db = get_db()
        user = db.users.find_one({"_id": str(x_user_id)})
        if _normalize_role(user.get("role_name") if user else "") == "admin":
            return
    if _normalize_role(x_user_role) != "admin":
        raise HTTPException(status_code=403, detail="Only admin can update system settings")


def clean_settings(raw: dict[str, Any] | None = None) -> dict[str, Any]:
    data = {**DEFAULT_APP_SETTINGS, **(raw or {})}
    data.pop("_id", None)

    return {
        "delivery_fee": max(round(float(data.get("delivery_fee") or 0), 2), 0),
        "free_delivery_item_count": max(int(data.get("free_delivery_item_count") or 0), 0),
        "monthly_free_delivery_price": max(round(float(data.get("monthly_free_delivery_price") or 0), 2), 0),
        "monthly_free_delivery_min_order": max(round(float(data.get("monthly_free_delivery_min_order") or 0), 2), 0),
        "loyalty_points_per_order": max(int(data.get("loyalty_points_per_order") or 0), 0),
        "points_per_dollar": max(int(data.get("points_per_dollar") or DEFAULT_APP_SETTINGS["points_per_dollar"]), 1),
        "delivery_wait_seconds": max(int(data.get("delivery_wait_seconds") or DEFAULT_APP_SETTINGS["delivery_wait_seconds"]), 30),
        "cod_failed_limit": max(int(data.get("cod_failed_limit") or DEFAULT_APP_SETTINGS["cod_failed_limit"]), 1),
        "low_stock_threshold": max(int(data.get("low_stock_threshold") or 0), 0),
    }


def get_app_settings(db: Any | None = None) -> dict[str, Any]:
    if db is None:
        db = get_db()
    stored = db.settings.find_one({"_id": SETTINGS_ID}) or {}
    return clean_settings(stored)


def app_setting_int(db: Any, key: str, default: int) -> int:
    value = get_app_settings(db).get(key, default)
    try:
        return int(value)
    except (TypeError, ValueError):
        return int(default)


def app_setting_float(db: Any, key: str, default: float) -> float:
    value = get_app_settings(db).get(key, default)
    try:
        return float(value)
    except (TypeError, ValueError):
        return float(default)


def _validate_updates(updates: dict[str, Any]) -> dict[str, Any]:
    if "delivery_fee" in updates and float(updates["delivery_fee"] or 0) > 50:
        raise HTTPException(status_code=400, detail="Delivery fee is too high")
    if "free_delivery_item_count" in updates and int(updates["free_delivery_item_count"] or 0) > 100:
        raise HTTPException(status_code=400, detail="Free delivery item count is too high")
    if "monthly_free_delivery_price" in updates and float(updates["monthly_free_delivery_price"] or 0) > 500:
        raise HTTPException(status_code=400, detail="Monthly free delivery pass price is too high")
    if "monthly_free_delivery_min_order" in updates and float(updates["monthly_free_delivery_min_order"] or 0) > 1000:
        raise HTTPException(status_code=400, detail="Monthly free delivery minimum order is too high")
    if "loyalty_points_per_order" in updates and int(updates["loyalty_points_per_order"] or 0) > 1000:
        raise HTTPException(status_code=400, detail="Loyalty points per order is too high")
    if "points_per_dollar" in updates and int(updates["points_per_dollar"] or 0) <= 0:
        raise HTTPException(status_code=400, detail="Points per dollar must be greater than zero")
    if "delivery_wait_seconds" in updates:
        seconds = int(updates["delivery_wait_seconds"] or 0)
        if seconds < 30 or seconds > 3600:
            raise HTTPException(status_code=400, detail="Delivery wait time must be between 30 seconds and 60 minutes")
    if "cod_failed_limit" in updates:
        limit = int(updates["cod_failed_limit"] or 0)
        if limit < 1 or limit > 20:
            raise HTTPException(status_code=400, detail="Failed delivery limit must be between 1 and 20")
    if "low_stock_threshold" in updates and int(updates["low_stock_threshold"] or 0) > 999:
        raise HTTPException(status_code=400, detail="Low stock threshold is too high")
    return updates


@router.get("", dependencies=[Depends(require_admin)])
def get_settings(
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    return {"success": True, "settings": get_app_settings()}


@router.get("/public")
def get_public_settings() -> dict[str, Any]:
    settings = get_app_settings()
    return {
        "success": True,
        "settings": {
            "delivery_fee": settings["delivery_fee"],
            "free_delivery_item_count": settings["free_delivery_item_count"],
            "monthly_free_delivery_price": settings["monthly_free_delivery_price"],
            "monthly_free_delivery_min_order": settings["monthly_free_delivery_min_order"],
            "loyalty_points_per_order": settings["loyalty_points_per_order"],
            "points_per_dollar": settings["points_per_dollar"],
            "delivery_wait_seconds": settings["delivery_wait_seconds"],
            "cod_failed_limit": settings["cod_failed_limit"],
            "low_stock_threshold": settings["low_stock_threshold"],
        },
    }


@router.patch("", dependencies=[Depends(require_admin)])
def update_settings(
    payload: AppSettingsUpdate,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    updates = payload.model_dump(exclude_unset=True)
    _validate_updates(updates)
    cleaned = clean_settings({**get_app_settings(db), **updates})
    cleaned["updated_at"] = now_iso()
    db.settings.update_one(
        {"_id": SETTINGS_ID},
        {"$set": cleaned, "$setOnInsert": {"created_at": now_iso()}},
        upsert=True,
    )
    return {"success": True, "settings": get_app_settings(db)}
