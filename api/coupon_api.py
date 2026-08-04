from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from api.security import require_admin
from pydantic import BaseModel
from pymongo import DESCENDING
from pymongo.errors import DuplicateKeyError

from database.database import generate_object_id, get_db, now_iso, serialize_doc, serialize_docs
from models.coupon import CouponBase, CouponUpdate


router = APIRouter(prefix="/api/coupons", tags=["coupons"])


class CouponValidateRequest(BaseModel):
    code: str
    subtotal: float = 0


def _today_key() -> str:
    return date.today().isoformat()


def _is_coupon_active(coupon: dict[str, Any]) -> bool:
    today = _today_key()
    if coupon.get("status") != "Active":
        return False
    if coupon.get("start_date") and str(coupon["start_date"]) > today:
        return False
    if coupon.get("end_date") and str(coupon["end_date"]) < today:
        return False
    usage_limit = coupon.get("usage_limit")
    if usage_limit not in (None, "") and int(usage_limit) > 0:
        if int(coupon.get("usage_count") or 0) >= int(usage_limit):
            return False
    return True


def _coupon_discount(coupon: dict[str, Any], subtotal: float) -> float:
    subtotal = max(float(subtotal or 0), 0)
    if subtotal < float(coupon.get("min_order") or 0):
        return 0.0
    if coupon.get("discount_type") == "Percent":
        discount = subtotal * float(coupon.get("discount_value") or 0) / 100
        if coupon.get("max_discount"):
            discount = min(discount, float(coupon["max_discount"]))
    else:
        discount = float(coupon.get("discount_value") or 0)
    return round(min(discount, subtotal), 2)


def _normalize_role(role: str | None) -> str:
    return " ".join(str(role or "").strip().lower().replace("_", " ").replace("-", " ").split())


def _require_admin(x_user_role: str | None, x_user_id: str | None = None) -> None:
    if x_user_id:
        db = get_db()
        user = db.users.find_one({"_id": str(x_user_id)})
        if _normalize_role(user.get("role_name") if user else "") == "admin":
            return
    if _normalize_role(x_user_role) != "admin":
        raise HTTPException(status_code=403, detail="Only admin can manage promo codes")


def _clean_coupon_code(code: str) -> str:
    cleaned = str(code or "").strip().upper().replace(" ", "")
    if not cleaned:
        raise HTTPException(status_code=400, detail="Coupon code is required")
    if len(cleaned) > 40:
        raise HTTPException(status_code=400, detail="Coupon code is too long")
    return cleaned


def _validate_coupon_payload(payload: CouponBase) -> None:
    discount_value = float(payload.discount_value or 0)
    if discount_value <= 0:
        raise HTTPException(status_code=400, detail="Discount value must be greater than 0")
    if payload.discount_type == "Percent" and discount_value > 100:
        raise HTTPException(status_code=400, detail="Percent discount cannot be more than 100")
    if float(payload.min_order or 0) < 0:
        raise HTTPException(status_code=400, detail="Minimum order cannot be negative")
    if payload.max_discount is not None and float(payload.max_discount) < 0:
        raise HTTPException(status_code=400, detail="Max discount cannot be negative")
    if payload.start_date and payload.end_date and str(payload.start_date) > str(payload.end_date):
        raise HTTPException(status_code=400, detail="End date must be after start date")
    if payload.usage_limit is not None and int(payload.usage_limit) < 0:
        raise HTTPException(status_code=400, detail="Usage limit cannot be negative")


def _validate_coupon_updates(updates: dict[str, Any], coupon: dict[str, Any]) -> dict[str, Any]:
    next_doc = {**coupon, **updates}
    if "code" in updates:
        updates["code"] = _clean_coupon_code(str(updates["code"]))
    if "discount_value" in updates and float(updates["discount_value"] or 0) <= 0:
        raise HTTPException(status_code=400, detail="Discount value must be greater than 0")
    if next_doc.get("discount_type") == "Percent" and float(next_doc.get("discount_value") or 0) > 100:
        raise HTTPException(status_code=400, detail="Percent discount cannot be more than 100")
    if float(next_doc.get("min_order") or 0) < 0:
        raise HTTPException(status_code=400, detail="Minimum order cannot be negative")
    if next_doc.get("max_discount") is not None and float(next_doc.get("max_discount") or 0) < 0:
        raise HTTPException(status_code=400, detail="Max discount cannot be negative")
    if next_doc.get("usage_limit") is not None and int(next_doc.get("usage_limit") or 0) < 0:
        raise HTTPException(status_code=400, detail="Usage limit cannot be negative")
    if next_doc.get("start_date") and next_doc.get("end_date") and str(next_doc["start_date"]) > str(next_doc["end_date"]):
        raise HTTPException(status_code=400, detail="End date must be after start date")
    return updates


@router.get("")
def list_coupons(include_inactive: bool = False, x_user_role: str | None = Header(default=None)) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    role = _normalize_role(x_user_role)
    if include_inactive and role != "admin":
        include_inactive = False
    if not include_inactive:
        query["status"] = "Active"
    rows = list(db.coupons.find(query).sort("created_at", DESCENDING))
    if not include_inactive:
        rows = [row for row in rows if _is_coupon_active(row)]
    return {"success": True, "coupons": serialize_docs(rows)}


@router.post("/validate")
def validate_coupon(payload: CouponValidateRequest) -> dict[str, Any]:
    db = get_db()
    code = _clean_coupon_code(payload.code)
    if not code:
        raise HTTPException(status_code=400, detail="Coupon code is required")

    coupon = db.coupons.find_one({"code": code})
    if not coupon or not _is_coupon_active(coupon):
        raise HTTPException(status_code=404, detail="Coupon is invalid or inactive")

    subtotal = max(float(payload.subtotal or 0), 0)
    min_order = float(coupon.get("min_order") or 0)
    if subtotal < min_order:
        raise HTTPException(status_code=400, detail=f"Coupon requires minimum order ${min_order:.2f}")

    discount = _coupon_discount(coupon, subtotal)
    return {
        "success": True,
        "coupon": serialize_doc(coupon),
        "discount": discount,
        "subtotal": subtotal,
        "total_after_discount": round(max(subtotal - discount, 0), 2),
    }


@router.post("", dependencies=[Depends(require_admin)])
def create_coupon(
    payload: CouponBase,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_coupon_payload(payload)
    db = get_db()
    code = _clean_coupon_code(payload.code)
    doc = {
        "_id": generate_object_id(),
        "code": code,
        "description": payload.description,
        "discount_type": payload.discount_type,
        "discount_value": payload.discount_value,
        "min_order": payload.min_order,
        "max_discount": payload.max_discount,
        "start_date": payload.start_date,
        "end_date": payload.end_date,
        "usage_limit": payload.usage_limit,
        "usage_count": 0,
        "note": payload.note,
        "status": payload.status,
        "created_at": now_iso(),
    }
    try:
        db.coupons.insert_one(doc)
        return {"success": True, "coupon": serialize_doc(doc)}
    except DuplicateKeyError:
        raise HTTPException(status_code=400, detail="Coupon code already exists") from None


@router.put("/{coupon_id}", dependencies=[Depends(require_admin)])
def update_coupon(
    coupon_id: str,
    payload: CouponUpdate,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    coupon = db.coupons.find_one({"_id": coupon_id})
    if not coupon:
        raise HTTPException(status_code=404, detail="Coupon not found")

    updates = payload.model_dump(exclude_unset=True)
    updates = _validate_coupon_updates(updates, coupon)
    if updates:
        updates["updated_at"] = now_iso()
        db.coupons.update_one({"_id": coupon_id}, {"$set": updates})
    coupon = db.coupons.find_one({"_id": coupon_id})
    return {"success": True, "coupon": serialize_doc(coupon)}


@router.delete("/{coupon_id}", dependencies=[Depends(require_admin)])
def delete_coupon(
    coupon_id: str,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    db.coupons.delete_one({"_id": coupon_id})
    return {"success": True}
