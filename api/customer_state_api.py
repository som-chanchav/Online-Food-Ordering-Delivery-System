from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from api.security import require_owner_or_roles
from pydantic import BaseModel, Field

from database.database import generate_object_id, get_db, now_iso


router = APIRouter(prefix="/api/customer-state", tags=["customer-state"])


class CartAddonPayload(BaseModel):
    name: str
    price: float = 0


class CartItemPayload(BaseModel):
    food_id: str
    qty: int = Field(default=1, ge=1)
    variation: str = ""
    options: dict[str, str] = Field(default_factory=dict)
    addons: list[CartAddonPayload] = Field(default_factory=list)


class CartPayload(BaseModel):
    items: list[CartItemPayload] = Field(default_factory=list)


class FavoritesPayload(BaseModel):
    food_ids: list[str] = Field(default_factory=list)


def _user_exists(db: Any, user_id: str) -> bool:
    return bool(db.users.find_one({"_id": user_id}, {"_id": 1}))


def _clean_user_id(user_id: str) -> str:
    cleaned = str(user_id or "").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="User id is required")
    return cleaned


def _clean_options(options: dict[str, Any] | None) -> dict[str, str]:
    cleaned: dict[str, str] = {}
    for key, value in (options or {}).items():
        clean_key = str(key or "").strip()[:60]
        clean_value = str(value or "").strip()[:80]
        if clean_key and clean_value:
            cleaned[clean_key] = clean_value
    return cleaned


def _clean_addons(addons: list[Any] | None) -> tuple[list[dict[str, Any]], float]:
    rows: list[dict[str, Any]] = []
    total = 0.0
    for addon in addons or []:
        raw = addon.model_dump() if hasattr(addon, "model_dump") else addon
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("name") or "").strip()[:80]
        if not name:
            continue
        price = round(max(float(raw.get("price") or 0), 0), 2)
        rows.append({"name": name, "price": price})
        total += price
    return rows, round(total, 2)


def _cart_key(item: dict[str, Any]) -> str:
    payload = {
        "food_id": str(item.get("food_id") or ""),
        "variation": str(item.get("variation") or ""),
        "options": item.get("options") or {},
        "addons": item.get("addons") or [],
    }
    return json.dumps(payload, ensure_ascii=False, sort_keys=True)


def _normalize_cart_items(items: list[CartItemPayload]) -> list[dict[str, Any]]:
    normalized: dict[str, dict[str, Any]] = {}
    for item in items:
        food_id = str(item.food_id or "").strip()
        if not food_id:
            continue
        addons, addon_total = _clean_addons(item.addons)
        row = {
            "food_id": food_id,
            "qty": int(item.qty or 1),
            "variation": str(item.variation or "").strip()[:80],
            "options": _clean_options(item.options),
            "addons": addons,
            "option_total": addon_total,
        }
        key = _cart_key(row)
        if key in normalized:
            normalized[key]["qty"] += row["qty"]
        else:
            normalized[key] = row
    return [
        item
        for item in normalized.values()
        if item["qty"] > 0
    ]


def _favorite_ids(food_ids: list[str]) -> list[str]:
    seen: set[str] = set()
    ids: list[str] = []
    for raw_id in food_ids:
        food_id = str(raw_id or "").strip()
        if not food_id or food_id in seen:
            continue
        seen.add(food_id)
        ids.append(food_id)
    return ids


def _enriched_cart_items(db: Any, user_id: str) -> list[dict[str, Any]]:
    cart = db.carts.find_one({"user_id": user_id}) or {}
    rows: list[dict[str, Any]] = []
    for item in cart.get("items", []):
        food_id = str(item.get("food_id") or "")
        qty = max(int(item.get("qty") or 1), 1)
        food = db.foods.find_one({"_id": food_id})
        if not food:
            continue
        addons, addon_total = _clean_addons(item.get("addons", []))
        options = _clean_options(item.get("options", {}))
        base_price = float(food.get("price") or 0)
        price = round(base_price + addon_total, 2)
        stock = int(food.get("stock") or 0)
        rows.append({
            "food_id": food_id,
            "food_name": food.get("name", "Food"),
            "base_price": base_price,
            "price": price,
            "option_total": addon_total,
            "variation": str(item.get("variation") or "").strip(),
            "options": options,
            "addons": addons,
            "image": food.get("image", ""),
            "stock": stock,
            "qty": min(qty, stock) if stock > 0 else qty,
        })
    return rows


def _favorites(db: Any, user_id: str) -> list[str]:
    row = db.favorites.find_one({"user_id": user_id}) or {}
    return _favorite_ids(row.get("food_ids", []))


def _upsert_cart(db: Any, user_id: str, items: list[dict[str, Any]]) -> None:
    db.carts.update_one(
        {"user_id": user_id},
        {
            "$set": {
                "user_id": user_id,
                "items": items,
                "updated_at": now_iso(),
            },
            "$setOnInsert": {
                "_id": generate_object_id(),
                "created_at": now_iso(),
            },
        },
        upsert=True,
    )


def _upsert_favorites(db: Any, user_id: str, food_ids: list[str]) -> None:
    db.favorites.update_one(
        {"user_id": user_id},
        {
            "$set": {
                "user_id": user_id,
                "food_ids": food_ids,
                "updated_at": now_iso(),
            },
            "$setOnInsert": {
                "_id": generate_object_id(),
                "created_at": now_iso(),
            },
        },
        upsert=True,
    )


@router.get("/{user_id}", dependencies=[Depends(require_owner_or_roles("admin"))])
def get_customer_state(user_id: str) -> dict[str, Any]:
    db = get_db()
    user_id = _clean_user_id(user_id)
    if not _user_exists(db, user_id):
        raise HTTPException(status_code=404, detail="User not found")
    return {
        "success": True,
        "cart": _enriched_cart_items(db, user_id),
        "favorites": _favorites(db, user_id),
    }


@router.put("/{user_id}/cart", dependencies=[Depends(require_owner_or_roles("admin"))])
def save_cart(user_id: str, payload: CartPayload) -> dict[str, Any]:
    db = get_db()
    user_id = _clean_user_id(user_id)
    if not _user_exists(db, user_id):
        raise HTTPException(status_code=404, detail="User not found")
    _upsert_cart(db, user_id, _normalize_cart_items(payload.items))
    return {
        "success": True,
        "cart": _enriched_cart_items(db, user_id),
    }


@router.put("/{user_id}/favorites", dependencies=[Depends(require_owner_or_roles("admin"))])
def save_favorites(user_id: str, payload: FavoritesPayload) -> dict[str, Any]:
    db = get_db()
    user_id = _clean_user_id(user_id)
    if not _user_exists(db, user_id):
        raise HTTPException(status_code=404, detail="User not found")
    food_ids = _favorite_ids(payload.food_ids)
    _upsert_favorites(db, user_id, food_ids)
    return {
        "success": True,
        "favorites": food_ids,
    }
