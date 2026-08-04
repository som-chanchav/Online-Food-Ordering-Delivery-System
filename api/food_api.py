from __future__ import annotations

import shutil
import uuid
import json
from typing import Any, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile
from api.security import require_management
from pymongo import ASCENDING, DESCENDING

from config import UPLOADS_DIR
from database.database import generate_object_id, get_db, now_iso, serialize_doc, serialize_docs
from models.category import CategoryBase, CategoryUpdate
from models.food import FoodUpdate


categories_router = APIRouter(prefix="/api/categories", tags=["categories"])
foods_router = APIRouter(prefix="/api/foods", tags=["foods"])

DEFAULT_VARIATIONS = [
    {"name": "កម្រិតស្ករ", "choices": ["0%", "25%", "50%", "100%"], "default": "50%"},
    {"name": "កម្រិតទឹកកក", "choices": ["0%", "50%", "100%"], "default": "100%"},
]

DEFAULT_ADDONS = [
    {"name": "ថែមគុជ", "price": 0.50},
    {"name": "ថែមឈីស", "price": 0.75},
    {"name": "ថែមស៊ុត", "price": 0.50},
]


def _id_query(item_id: str) -> dict[str, Any]:
    queries: list[dict[str, Any]] = [{"_id": item_id}]
    if ObjectId.is_valid(item_id):
        queries.append({"_id": ObjectId(item_id)})
    return {"$or": queries}


def _optional_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    return float(value)


def _float(value: Any, default: float = 0) -> float:
    if value in (None, ""):
        return default
    return float(value)


def _int(value: Any, default: int = 0) -> int:
    if value in (None, ""):
        return default
    return int(value)


def _parse_json_list(value: Any, fallback: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if value in (None, ""):
        return [dict(item) for item in fallback]
    parsed = value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail="Invalid variations/add-ons JSON") from exc
    if not isinstance(parsed, list):
        raise HTTPException(status_code=400, detail="Variations/add-ons must be a list")
    return [item for item in parsed if isinstance(item, dict)]


def _food_with_default_options(row: dict[str, Any]) -> dict[str, Any]:
    row.setdefault("variations", [dict(item) for item in DEFAULT_VARIATIONS])
    row.setdefault("addons", [dict(item) for item in DEFAULT_ADDONS])
    return row


async def _save_upload(image_file: UploadFile | None) -> str | None:
    if not image_file or not image_file.filename:
        return None

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    file_extension = image_file.filename.split(".")[-1] if "." in image_file.filename else "jpg"
    unique_filename = f"{uuid.uuid4()}.{file_extension}"
    file_path = UPLOADS_DIR / unique_filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(image_file.file, buffer)
    return f"/uploads/{unique_filename}"


async def _read_food_payload(request: Request) -> tuple[dict[str, Any], UploadFile | None]:
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        return await request.json(), None

    form = await request.form()
    data = dict(form)
    image_file = data.pop("image_file", None)
    if not isinstance(image_file, UploadFile) and not hasattr(image_file, "filename"):
        image_file = None
    return data, image_file


@categories_router.get("")
def list_categories(include_inactive: bool = False) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    if not include_inactive:
        query["status"] = {"$ne": "Inactive"}
    rows = list(db.categories.find(query).sort("created_at", ASCENDING))
    return {"success": True, "categories": serialize_docs(rows)}


@categories_router.post("", dependencies=[Depends(require_management)])
def create_category(payload: CategoryBase) -> dict[str, Any]:
    db = get_db()
    doc = {
        "_id": generate_object_id(),
        "name": payload.name,
        "description": payload.description,
        "status": "Active",
        "created_at": now_iso(),
    }
    db.categories.insert_one(doc)
    return {"success": True, "category": serialize_doc(doc)}


@categories_router.put("/{category_id}", dependencies=[Depends(require_management)])
def update_category(category_id: str, payload: CategoryUpdate) -> dict[str, Any]:
    db = get_db()
    category = db.categories.find_one({"_id": category_id})
    if not category:
        raise HTTPException(status_code=404, detail="Category not found")

    updates = {k: v for k, v in payload.model_dump(exclude_unset=True).items() if v is not None}
    if updates:
        db.categories.update_one({"_id": category_id}, {"$set": updates})
    category = db.categories.find_one({"_id": category_id})
    return {"success": True, "category": serialize_doc(category)}


@categories_router.delete("/{category_id}", dependencies=[Depends(require_management)])
def delete_category(category_id: str) -> dict[str, Any]:
    db = get_db()
    db.categories.delete_one({"_id": category_id})
    return {"success": True}


@foods_router.get("")
def list_foods(
    category_id: Optional[str] = None,
    search: str = "",
    include_inactive: bool = False,
    user_id: Optional[str] = None,
) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    if not include_inactive:
        query["status"] = "Active"
    if category_id:
        query["category_id"] = category_id
    if search:
        query["$or"] = [
            {"name": {"$regex": search, "$options": "i"}},
            {"description": {"$regex": search, "$options": "i"}},
        ]

    rows = list(db.foods.find(query).sort("created_at", DESCENDING))
    for row in rows:
        category = db.categories.find_one({"_id": row.get("category_id")}) if row.get("category_id") else None
        row["category_name"] = category["name"] if category else ""
        _food_with_default_options(row)

    if user_id:
        past_orders = list(
            db.orders.find({"user_id": user_id, "status": {"$in": ["Completed", "Delivered"]}})
            .sort("created_at", DESCENDING)
            .limit(20)
        )
        order_ids = [str(order.get("_id", "")) for order in past_orders if order.get("_id")]
        ordered_food_ids: dict[str, int] = {}
        if order_ids:
            for item in db.order_items.find({"order_id": {"$in": order_ids}}):
                fid = str(item.get("food_id") or "")
                if fid:
                    ordered_food_ids[fid] = ordered_food_ids.get(fid, 0) + int(item.get("qty") or 1)

        if ordered_food_ids:
            for row in rows:
                row["repeat_order_count"] = ordered_food_ids.get(str(row.get("_id")), 0)

            def sort_key(row: dict[str, Any]) -> tuple[int, str]:
                return (int(row.get("repeat_order_count") or 0), str(row.get("created_at") or ""))

            rows.sort(key=sort_key, reverse=True)

    return {"success": True, "foods": serialize_docs(rows)}


@foods_router.post("", dependencies=[Depends(require_management)])
async def create_food(request: Request) -> dict[str, Any]:
    data, image_file = await _read_food_payload(request)
    db = get_db()

    image_path = await _save_upload(image_file) or data.get("image_url") or data.get("image") or ""
    doc = {
        "_id": generate_object_id(),
        "category_id": str(data.get("category_id", "")),
        "name": str(data.get("name", "")),
        "description": str(data.get("description", "")),
        "price": _float(data.get("price")),
        "original_price": _optional_float(data.get("original_price")),
        "discount_percent": _float(data.get("discount_percent")),
        "delivery_time": str(data.get("delivery_time") or "5-20 min"),
        "stock": _int(data.get("stock")),
        "image": image_path,
        "detail": str(data.get("detail", "")),
        "status": str(data.get("status") or "Active"),
        "variations": _parse_json_list(data.get("variations_json") or data.get("variations"), DEFAULT_VARIATIONS),
        "addons": _parse_json_list(data.get("addons_json") or data.get("addons"), DEFAULT_ADDONS),
        "rating": 5.0,
        "review_count": 0,
        "created_at": now_iso(),
    }
    if not doc["name"] or not doc["category_id"]:
        raise HTTPException(status_code=400, detail="Food name and category are required")

    db.foods.insert_one(doc)
    return {"success": True, "food": serialize_doc(doc)}


@foods_router.put("/{food_id}", dependencies=[Depends(require_management)])
async def update_food(food_id: str, request: Request) -> dict[str, Any]:
    data, image_file = await _read_food_payload(request)
    db = get_db()
    query = _id_query(food_id)
    food = db.foods.find_one(query)
    if not food:
        raise HTTPException(status_code=404, detail="Food not found")

    parsed = FoodUpdate(
        category_id=data.get("category_id"),
        name=data.get("name"),
        description=data.get("description"),
        price=_optional_float(data.get("price")),
        original_price=_optional_float(data.get("original_price")),
        discount_percent=_optional_float(data.get("discount_percent")),
        delivery_time=data.get("delivery_time"),
        stock=_int(data.get("stock")) if data.get("stock") not in (None, "") else None,
        image=data.get("image_url") or data.get("image"),
        detail=data.get("detail"),
        status=data.get("status"),
    )
    updates = {k: v for k, v in parsed.model_dump(exclude_unset=True).items() if v is not None}

    uploaded_image = await _save_upload(image_file)
    if uploaded_image:
        updates["image"] = uploaded_image
    if "variations_json" in data or "variations" in data:
        updates["variations"] = _parse_json_list(data.get("variations_json") or data.get("variations"), DEFAULT_VARIATIONS)
    if "addons_json" in data or "addons" in data:
        updates["addons"] = _parse_json_list(data.get("addons_json") or data.get("addons"), DEFAULT_ADDONS)

    if updates:
        updates["updated_at"] = now_iso()
        db.foods.update_one(query, {"$set": updates})

    food = db.foods.find_one(query)
    if food:
        _food_with_default_options(food)
    return {"success": True, "food": serialize_doc(food)}


@foods_router.delete("/{food_id}", dependencies=[Depends(require_management)])
def delete_food(food_id: str) -> dict[str, Any]:
    db = get_db()
    result = db.foods.delete_one(_id_query(food_id))
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Food not found")
    return {"success": True}
