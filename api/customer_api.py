from __future__ import annotations

import shutil
import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from api.security import require_owner_or_roles
from pydantic import BaseModel, Field

from config import UPLOADS_DIR
from api.settings_api import app_setting_float
from database.database import generate_object_id, get_db, now_iso, serialize_doc


router = APIRouter(prefix="/api/users", tags=["users"])


class WalletTopUpRequest(BaseModel):
    amount: float = Field(gt=0)


class PointsRedeemRequest(BaseModel):
    points: int = Field(gt=0)


def parse_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def serialize_user(user: dict[str, Any]) -> dict[str, Any]:
    safe_user = serialize_doc(user)
    if safe_user is None:
        return {}

    avatar_url = safe_user.get("avatar_url") or safe_user.get("avatar") or ""
    safe_user["avatar_url"] = avatar_url
    safe_user.pop("password", None)
    return safe_user


def ensure_referral_code(db: Any, user: dict[str, Any]) -> dict[str, Any]:
    if user.get("referral_code"):
        return user
    for _ in range(10):
        code = uuid.uuid4().hex[:8].upper()
        if not db.users.find_one({"referral_code": code}):
            break
    else:
        code = uuid.uuid4().hex[:12].upper()
    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"referral_code": code, "updated_at": now_iso()}},
    )
    updated = dict(user)
    updated["referral_code"] = code
    return updated


def wallet_summary(db: Any, user_id: str) -> dict[str, Any]:
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    transactions = list(db.wallet_transactions.find({"user_id": user_id}).sort("created_at", -1).limit(20))
    pass_expires_at = str(user.get("free_delivery_pass_active_until") or "")
    pass_expires_dt = parse_datetime(pass_expires_at)
    pass_active = bool(pass_expires_dt and pass_expires_dt > datetime.now())
    failed_delivery_count = int(user.get("failed_delivery_count") or 0)
    delivery_warning = ""
    if failed_delivery_count == 1:
        delivery_warning = "You missed receiving your previous order."
    elif failed_delivery_count == 2:
        delivery_warning = "Please make sure someone is available before placing a new order."
    elif failed_delivery_count >= 3:
        delivery_warning = "Cash on Delivery is disabled. Please use Online Payment."
    return {
        "success": True,
        "wallet": {
            "balance": round(float(user.get("wallet_balance") or 0), 2),
            "loyalty_points": int(user.get("loyalty_points") or 0),
            "lifetime_points": int(user.get("loyalty_lifetime_points") or 0),
            "earn_rate": "5 points / order",
            "redeem_rate": "100 points = $1",
            "failed_delivery_count": failed_delivery_count,
            "cod_disabled": failed_delivery_count >= 3,
            "delivery_warning": delivery_warning,
            "free_delivery_pass_active": pass_active,
            "free_delivery_pass_active_until": pass_expires_at,
            "free_delivery_pass_price": app_setting_float(db, "monthly_free_delivery_price", 5.0),
            "free_delivery_pass_min_order": app_setting_float(db, "monthly_free_delivery_min_order", 10.0),
        },
        "transactions": [serialize_doc(row) for row in transactions],
    }


@router.get("/{user_id}", dependencies=[Depends(require_owner_or_roles("admin"))])
def get_user(user_id: str) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user = ensure_referral_code(db, user)
    return {"success": True, "user": serialize_user(user)}


@router.get("/{user_id}/wallet", dependencies=[Depends(require_owner_or_roles("admin"))])
def get_wallet(user_id: str) -> dict[str, Any]:
    db = get_db()
    return wallet_summary(db, user_id)


@router.post("/{user_id}/wallet/top-up", dependencies=[Depends(require_owner_or_roles("admin"))])
def top_up_wallet(user_id: str, payload: WalletTopUpRequest) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    amount = round(float(payload.amount), 2)
    db.users.update_one(
        {"_id": user_id},
        {
            "$inc": {"wallet_balance": amount},
            "$set": {"updated_at": now_iso()},
        },
    )
    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "type": "top_up",
        "amount": amount,
        "description": "Wallet top-up",
        "created_at": now_iso(),
    })
    return wallet_summary(db, user_id)


@router.post("/{user_id}/wallet/redeem-points", dependencies=[Depends(require_owner_or_roles("admin"))])
def redeem_points(user_id: str, payload: PointsRedeemRequest) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    available_points = int(user.get("loyalty_points") or 0)
    points = int(payload.points)
    if points < 100:
        raise HTTPException(status_code=400, detail="Redeem at least 100 points")
    if points > available_points:
        raise HTTPException(status_code=400, detail="Not enough loyalty points")
    credit = round(points / 100, 2)
    db.users.update_one(
        {"_id": user_id},
        {
            "$inc": {
                "loyalty_points": -points,
                "wallet_balance": credit,
            },
            "$set": {"updated_at": now_iso()},
        },
    )
    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "type": "points_redeemed",
        "amount": credit,
        "points": -points,
        "description": f"Redeemed {points} points to wallet",
        "created_at": now_iso(),
    })
    return wallet_summary(db, user_id)


@router.post("/{user_id}/free-delivery-pass", dependencies=[Depends(require_owner_or_roles("admin"))])
def buy_free_delivery_pass(user_id: str) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    price = round(app_setting_float(db, "monthly_free_delivery_price", 5.0), 2)
    min_order = round(app_setting_float(db, "monthly_free_delivery_min_order", 10.0), 2)
    balance = round(float(user.get("wallet_balance") or 0), 2)
    if balance < price:
        raise HTTPException(status_code=400, detail="Wallet balance is not enough for FreeDelivery pass")

    now = datetime.now()
    current_expiry = parse_datetime(user.get("free_delivery_pass_active_until"))
    base_date = current_expiry if current_expiry and current_expiry > now else now
    expires_at = (base_date + timedelta(days=30)).isoformat(sep=" ", timespec="seconds")
    timestamp = now_iso()

    update: dict[str, Any] = {
        "free_delivery_pass_active_until": expires_at,
        "free_delivery_pass_purchased_at": timestamp,
        "free_delivery_pass_price": price,
        "free_delivery_pass_min_order": min_order,
        "updated_at": timestamp,
    }
    inc: dict[str, Any] = {}
    if price:
        inc["wallet_balance"] = -price
    db.users.update_one({"_id": user_id}, {"$set": update, "$inc": inc} if inc else {"$set": update})
    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "type": "free_delivery_pass",
        "amount": -price,
        "description": f"Monthly FreeDelivery pass until {expires_at}",
        "created_at": timestamp,
    })
    summary = wallet_summary(db, user_id)
    summary["message"] = "FreeDelivery pass activated"
    return summary


@router.post("/{user_id}/avatar", dependencies=[Depends(require_owner_or_roles("admin"))])
async def upload_avatar(user_id: str, avatar: UploadFile = File(...)) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    file_extension = avatar.filename.split(".")[-1] if avatar.filename and "." in avatar.filename else "jpg"
    unique_filename = f"avatar-{user_id}-{uuid.uuid4()}.{file_extension}"
    file_path = UPLOADS_DIR / unique_filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(avatar.file, buffer)

    avatar_url = f"/uploads/{unique_filename}"
    db.users.update_one({"_id": user_id}, {"$set": {"avatar_url": avatar_url, "avatar": avatar_url}})
    user = db.users.find_one({"_id": user_id})
    return {"success": True, "avatar_url": avatar_url, "user": serialize_user(user)}
