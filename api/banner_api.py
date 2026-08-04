from __future__ import annotations

import shutil
import uuid
from datetime import date, datetime
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, Request, UploadFile
from api.security import require_admin
from pymongo import ASCENDING, DESCENDING

from config import UPLOADS_DIR
from database.database import generate_object_id, get_db, now_iso, serialize_doc


router = APIRouter(prefix="/api/banners", tags=["banners"])


def _today_key() -> str:
    return date.today().isoformat()


def _normalize_role(role: str | None) -> str:
    return " ".join(str(role or "").strip().lower().replace("_", " ").replace("-", " ").split())


def _require_admin(x_user_role: str | None, x_user_id: str | None = None) -> None:
    if x_user_id:
        db = get_db()
        user = db.users.find_one({"_id": str(x_user_id)})
        if _normalize_role(user.get("role_name") if user else "") == "admin":
            return
    if _normalize_role(x_user_role) != "admin":
        raise HTTPException(status_code=403, detail="Only admin can manage banners")


def _id_query(item_id: str) -> dict[str, Any]:
    queries: list[dict[str, Any]] = [{"_id": item_id}]
    if ObjectId.is_valid(item_id):
        queries.append({"_id": ObjectId(item_id)})
    return {"$or": queries}


def _int(value: Any, default: int = 0) -> int:
    if value in (None, ""):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _clean_text(value: Any, default: str = "") -> str:
    return str(value if value is not None else default).strip()


def _clean_status(value: Any) -> str:
    return "Inactive" if _clean_text(value).lower() == "inactive" else "Active"


def _clean_date(value: Any) -> str:
    return _clean_text(value)


def _is_banner_active(banner: dict[str, Any]) -> bool:
    today = _today_key()
    if banner.get("status") != "Active":
        return False
    if banner.get("start_date") and str(banner["start_date"]) > today:
        return False
    if banner.get("end_date") and str(banner["end_date"]) < today:
        return False
    return True


async def _save_upload(image_file: UploadFile | None) -> str | None:
    if not image_file or not image_file.filename:
        return None

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    extension = image_file.filename.rsplit(".", 1)[-1].lower() if "." in image_file.filename else "jpg"
    if extension not in {"jpg", "jpeg", "png", "webp", "gif"}:
        extension = "jpg"
    unique_filename = f"{uuid.uuid4()}.{extension}"
    file_path = UPLOADS_DIR / unique_filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(image_file.file, buffer)
    return f"/uploads/{unique_filename}"


async def _read_banner_payload(request: Request) -> tuple[dict[str, Any], UploadFile | None]:
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        return await request.json(), None

    form = await request.form()
    data = dict(form)
    image_file = data.pop("image_file", None)
    if not isinstance(image_file, UploadFile) and not hasattr(image_file, "filename"):
        image_file = None
    return data, image_file


def _banner_target_url(banner: dict[str, Any]) -> str:
    link_url = _clean_text(banner.get("link_url"))
    if link_url:
        return link_url
    food_id = _clean_text(banner.get("food_id"))
    if food_id:
        return f"/food-detail.html?id={food_id}"
    return ""


def _enrich_banner(row: dict[str, Any], db: Any | None = None) -> dict[str, Any]:
    db = db if db is not None else get_db()
    row = dict(row)
    food_id = _clean_text(row.get("food_id"))
    food = db.foods.find_one(_id_query(food_id)) if food_id else None
    row["food_name"] = food.get("name", "") if food else ""
    row["target_url"] = _banner_target_url(row)
    row["is_active"] = _is_banner_active(row)
    return row


def _validate_banner_dates(start_date: str, end_date: str) -> None:
    if start_date and end_date and start_date > end_date:
        raise HTTPException(status_code=400, detail="End date must be after start date")


def _json_safe(value: Any) -> Any:
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    return value


def _serialize_banner(row: dict[str, Any] | None) -> dict[str, Any] | None:
    return _json_safe(serialize_doc(row))


def _serialize_banners(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [row for row in (_serialize_banner(item) for item in rows) if row is not None]


@router.get("")
def list_banners(
    include_inactive: bool = False,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    role = _normalize_role(x_user_role)
    if x_user_id:
        user = db.users.find_one({"_id": str(x_user_id)})
        role = _normalize_role(user.get("role_name") if user else role)
    if include_inactive and role != "admin":
        include_inactive = False

    query: dict[str, Any] = {}
    if not include_inactive:
        query["status"] = "Active"
    rows = list(db.banners.find(query).sort([("sort_order", ASCENDING), ("created_at", DESCENDING)]))
    rows = [_enrich_banner(row, db) for row in rows]
    if not include_inactive:
        rows = [row for row in rows if row["is_active"]]
    return {"success": True, "banners": _serialize_banners(rows)}


@router.get("/public")
def list_public_banners() -> dict[str, Any]:
    db = get_db()
    rows = list(db.banners.find({"status": "Active"}).sort([("sort_order", ASCENDING), ("created_at", DESCENDING)]))
    rows = [_enrich_banner(row, db) for row in rows]
    rows = [row for row in rows if row["is_active"] and row.get("image")]
    return {"success": True, "banners": _serialize_banners(rows[:8])}


@router.post("", dependencies=[Depends(require_admin)])
async def create_banner(
    request: Request,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    data, image_file = await _read_banner_payload(request)
    db = get_db()

    title = _clean_text(data.get("title"))
    if not title:
        raise HTTPException(status_code=400, detail="Banner title is required")
    start_date = _clean_date(data.get("start_date"))
    end_date = _clean_date(data.get("end_date"))
    _validate_banner_dates(start_date, end_date)

    image_path = await _save_upload(image_file) or _clean_text(data.get("image_url") or data.get("image"))
    if not image_path:
        raise HTTPException(status_code=400, detail="Banner image is required")

    doc = {
        "_id": generate_object_id(),
        "title": title,
        "subtitle": _clean_text(data.get("subtitle")),
        "image": image_path,
        "link_url": _clean_text(data.get("link_url")),
        "food_id": _clean_text(data.get("food_id")),
        "start_date": start_date,
        "end_date": end_date,
        "sort_order": _int(data.get("sort_order")),
        "status": _clean_status(data.get("status")),
        "created_at": now_iso(),
    }
    db.banners.insert_one(doc)
    return {"success": True, "banner": _serialize_banner(_enrich_banner(doc, db))}


@router.put("/{banner_id}", dependencies=[Depends(require_admin)])
async def update_banner(
    banner_id: str,
    request: Request,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    data, image_file = await _read_banner_payload(request)
    db = get_db()
    query = _id_query(banner_id)
    banner = db.banners.find_one(query)
    if not banner:
        raise HTTPException(status_code=404, detail="Banner not found")

    updates: dict[str, Any] = {}
    for field in ("title", "subtitle", "link_url", "food_id", "start_date", "end_date"):
        if field in data:
            updates[field] = _clean_text(data.get(field))
    if "status" in data:
        updates["status"] = _clean_status(data.get("status"))
    if "sort_order" in data:
        updates["sort_order"] = _int(data.get("sort_order"))

    next_start = _clean_date(updates.get("start_date", banner.get("start_date")))
    next_end = _clean_date(updates.get("end_date", banner.get("end_date")))
    _validate_banner_dates(next_start, next_end)

    uploaded_image = await _save_upload(image_file)
    if uploaded_image:
        updates["image"] = uploaded_image
    elif "image_url" in data or "image" in data:
        image_path = _clean_text(data.get("image_url") or data.get("image"))
        if image_path:
            updates["image"] = image_path

    if "title" in updates and not updates["title"]:
        raise HTTPException(status_code=400, detail="Banner title is required")
    if updates:
        updates["updated_at"] = now_iso()
        db.banners.update_one(query, {"$set": updates})

    banner = db.banners.find_one(query)
    return {"success": True, "banner": _serialize_banner(_enrich_banner(banner, db))}


@router.delete("/{banner_id}", dependencies=[Depends(require_admin)])
def delete_banner(
    banner_id: str,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    result = get_db().banners.delete_one(_id_query(banner_id))
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Banner not found")
    return {"success": True}
