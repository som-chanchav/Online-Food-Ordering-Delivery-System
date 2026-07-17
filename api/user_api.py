from __future__ import annotations

import shutil
import uuid
import re
from typing import Any
from fastapi import APIRouter, Header, HTTPException, Request, UploadFile
from pydantic import BaseModel, ValidationError
from pymongo import ASCENDING

from config import UPLOADS_DIR
from database.database import get_db, serialize_docs, serialize_doc, generate_object_id, hash_password, now_iso

router = APIRouter(prefix="/api/users", tags=["users"])

ROLE_ALIASES = {
    "staff": ["Staff"],
    "delivery staff": ["Delivery Staff", "Delivery", "Driver"],
    "delivery": ["Delivery Staff", "Delivery", "Driver"],
    "driver": ["Delivery Staff", "Delivery", "Driver"],
    "restaurant": ["Restaurant", "Restaurant Owner", "Owner"],
    "restaurant owner": ["Restaurant", "Restaurant Owner", "Owner"],
    "owner": ["Restaurant", "Restaurant Owner", "Owner"],
    "customer": ["Customer"],
    "admin": ["Admin"],
}

class UserCreateRequest(BaseModel):
    name: str
    email: str
    password: str
    phone: str = ""
    role_name: str
    status: str = "Active"

class UserUpdateRequest(BaseModel):
    name: str
    email: str
    phone: str = ""
    role_name: str
    status: str = "Active"
    password: str = ""


def serialize_user_doc(user: dict[str, Any]) -> dict[str, Any]:
    safe = serialize_doc(user)
    if not safe:
        return {}
    avatar_url = safe.get("avatar_url") or safe.get("avatar") or ""
    safe["avatar_url"] = avatar_url
    safe.pop("password", None)
    return safe


def role_query(role_name: str) -> dict[str, Any]:
    normalized = " ".join(str(role_name or "").strip().lower().replace("_", " ").replace("-", " ").split())
    aliases = ROLE_ALIASES.get(normalized, [role_name])
    return {
        "$or": [
            {"role_name": {"$regex": f"^{re.escape(alias)}$", "$options": "i"}}
            for alias in aliases
        ]
    }


async def save_user_avatar(image: UploadFile) -> str:
    content_type = (image.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Only image uploads are allowed")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    extension = image.filename.rsplit(".", 1)[-1].lower() if image.filename and "." in image.filename else "jpg"
    filename = f"user-{uuid.uuid4().hex}.{extension}"
    file_path = UPLOADS_DIR / filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(image.file, buffer)
    return f"/uploads/{filename}"


async def user_payload_from_request(request: Request, update: bool = False) -> tuple[UserCreateRequest | UserUpdateRequest, str]:
    content_type = (request.headers.get("content-type") or "").lower()
    avatar_url = ""

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        form = await request.form()
        data: dict[str, Any] = {
            "name": form.get("name", ""),
            "email": form.get("email", ""),
            "phone": form.get("phone", ""),
            "role_name": form.get("role_name", ""),
            "status": form.get("status", "Active"),
        }
        password = form.get("password", "")
        if update:
            data["password"] = password or ""
        else:
            data["password"] = password or ""

        image = form.get("avatar") or form.get("image")
        if image is not None and getattr(image, "filename", ""):
            avatar_url = await save_user_avatar(image)
    else:
        try:
            data = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid user payload") from exc

    try:
        if update:
            return UserUpdateRequest(**data), avatar_url
        return UserCreateRequest(**data), avatar_url
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc

@router.get("")
def list_users(role_name: str | None = None) -> dict[str, Any]:
    db = get_db()
    query = {}
    if role_name:
        query = role_query(role_name)
    
    rows = list(db.users.find(query).sort("created_at", ASCENDING))
    # Exclude passwords
    for row in rows:
        row["avatar_url"] = row.get("avatar_url") or row.get("avatar") or ""
        row.pop("password", None)
    return {"success": True, "users": serialize_docs(rows)}

@router.post("")
async def create_user(request: Request) -> dict[str, Any]:
    db = get_db()
    payload, avatar_url = await user_payload_from_request(request)
    existing = db.users.find_one({"email": payload.email})
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")

    user_doc = {
        "_id": generate_object_id(),
        "name": payload.name,
        "email": payload.email,
        "password": hash_password(payload.password) if payload.password else "",
        "phone": payload.phone,
        "role_name": payload.role_name,
        "status": payload.status,
        "created_at": now_iso(),
    }
    if avatar_url:
        user_doc["avatar_url"] = avatar_url
        user_doc["avatar"] = avatar_url

    db.users.insert_one(user_doc)
    return {"success": True, "user": serialize_user_doc(user_doc)}

@router.put("/{user_id}")
async def update_user(user_id: str, request: Request) -> dict[str, Any]:
    db = get_db()
    payload, avatar_url = await user_payload_from_request(request, update=True)
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    # Check if new email is already used by someone else
    existing = db.users.find_one({"email": payload.email, "_id": {"$ne": user_id}})
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered by another user")

    update_doc = {
        "name": payload.name,
        "email": payload.email,
        "phone": payload.phone,
        "role_name": payload.role_name,
        "status": payload.status,
        "updated_at": now_iso(),
    }
    if payload.password:
        update_doc["password"] = hash_password(payload.password)
    if avatar_url:
        update_doc["avatar_url"] = avatar_url
        update_doc["avatar"] = avatar_url

    db.users.update_one({"_id": user_id}, {"$set": update_doc})
    updated = db.users.find_one({"_id": user_id})
    return {"success": True, "message": "User updated successfully", "user": serialize_user_doc(updated)}

@router.delete("/{user_id}")
def delete_user(user_id: str) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    db.users.delete_one({"_id": user_id})
    return {"success": True, "message": "User deleted successfully"}

class CashoutRequest(BaseModel):
    amount: float
    user_id: str
    bank_name: str = ""
    account_name: str = ""
    account_number: str = ""
    aba_account_name: str = ""
    aba_account_number: str = ""
    note: str = ""


class CashoutDecisionRequest(BaseModel):
    note: str = ""


def normalized_role_name(role_name: str | None) -> str:
    return " ".join(str(role_name or "").strip().lower().replace("_", " ").replace("-", " ").split())


def is_delivery_role(role_name: str | None) -> bool:
    return normalized_role_name(role_name) in {"delivery staff", "delivery", "driver"}


def require_admin(db: Any, x_user_role: str | None = None, x_user_id: str | None = None) -> None:
    if x_user_id:
        user = db.users.find_one({"_id": str(x_user_id)})
        if normalized_role_name(user.get("role_name") if user else "") == "admin":
            return
    if normalized_role_name(x_user_role) != "admin":
        raise HTTPException(status_code=403, detail="Only admin can manage withdrawal requests")


def pending_cashout_total(db: Any, driver_id: str) -> float:
    requests = db.payout_requests.find({"driver_id": driver_id, "status": "Pending"})
    return round(sum(float(row.get("amount") or 0) for row in requests), 2)


def serialize_cashout_request(row: dict[str, Any] | None) -> dict[str, Any]:
    safe = serialize_doc(row)
    if not safe:
        return {}
    safe["amount"] = round(float(safe.get("amount") or 0), 2)
    return safe


def cashout_requests_for_response(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [serialize_cashout_request(row) for row in rows]


@router.post("/driver/cashout")
def driver_cashout(payload: CashoutRequest) -> dict[str, Any]:
    db = get_db()
    user = db.users.find_one({"_id": payload.user_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if not is_delivery_role(user.get("role_name")):
        raise HTTPException(status_code=403, detail="Only delivery staff can request cash-out")
    
    amount = round(float(payload.amount or 0), 2)
    wallet_balance = round(float(user.get("wallet_balance") or 0), 2)
    pending_total = pending_cashout_total(db, payload.user_id)
    available_balance = round(max(wallet_balance - pending_total, 0), 2)
    if amount <= 0 or amount > available_balance:
        raise HTTPException(status_code=400, detail="Invalid cash-out amount")
    bank_name = str(payload.bank_name or "ABA").strip()[:80] or "ABA"
    account_name = str(payload.account_name or payload.aba_account_name or "").strip()[:100]
    account_number = str(payload.account_number or payload.aba_account_number or "").strip()[:60]
    note = str(payload.note or "").strip()[:240]
        
    now = now_iso()

    request_doc = {
        "_id": generate_object_id(),
        "driver_id": payload.user_id,
        "driver_name": user.get("name", ""),
        "driver_email": user.get("email", ""),
        "amount": amount,
        "bank_name": bank_name,
        "account_name": account_name,
        "account_number": account_number,
        "aba_account_name": account_name,
        "aba_account_number": account_number,
        "note": note,
        "status": "Pending",
        "requested_at": now,
        "created_at": now,
        "updated_at": now
    }
    db.payout_requests.insert_one(request_doc)
    
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": payload.user_id,
        "title": "Withdrawal request submitted",
        "message": f"Your withdrawal request for ${amount:.2f} is waiting for admin approval.",
        "is_read": 0,
        "created_at": now,
    })
    
    return {
        "success": True,
        "message": f"Withdrawal request for ${amount:.2f} submitted and waiting for admin approval.",
        "wallet_balance": wallet_balance,
        "available_balance": round(available_balance - amount, 2),
        "request": serialize_cashout_request(request_doc),
    }


@router.get("/driver/cashout-requests")
def list_driver_cashout_requests(
    user_id: str | None = None,
    status: str | None = None,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    role = normalized_role_name(x_user_role)
    current_user_id = str(x_user_id or "")
    query: dict[str, Any] = {}

    if status:
        query["status"] = str(status).strip().title()

    if role == "admin":
        if user_id:
            query["driver_id"] = str(user_id)
    else:
        driver_id = str(user_id or current_user_id or "")
        if not driver_id:
            raise HTTPException(status_code=403, detail="Login is required")
        user = db.users.find_one({"_id": driver_id})
        if not user or not is_delivery_role(user.get("role_name")):
            raise HTTPException(status_code=403, detail="Only delivery staff can view withdrawal requests")
        query["driver_id"] = driver_id

    rows = list(db.payout_requests.find(query).sort("created_at", -1).limit(100))
    pending_total = 0.0
    wallet_balance = 0.0
    if query.get("driver_id"):
        driver = db.users.find_one({"_id": query["driver_id"]}) or {}
        wallet_balance = round(float(driver.get("wallet_balance") or 0), 2)
        pending_total = pending_cashout_total(db, query["driver_id"])
    return {
        "success": True,
        "requests": cashout_requests_for_response(rows),
        "pending_total": round(pending_total, 2),
        "wallet_balance": wallet_balance,
        "available_balance": round(max(wallet_balance - pending_total, 0), 2),
    }


@router.patch("/driver/cashout-requests/{request_id}/approve")
def approve_driver_cashout_request(
    request_id: str,
    payload: CashoutDecisionRequest | None = None,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    require_admin(db, x_user_role, x_user_id)
    request_doc = db.payout_requests.find_one({"_id": request_id})
    if not request_doc:
        raise HTTPException(status_code=404, detail="Withdrawal request not found")
    if request_doc.get("status") != "Pending":
        raise HTTPException(status_code=400, detail="Only pending withdrawal requests can be approved")

    driver_id = request_doc.get("driver_id")
    driver = db.users.find_one({"_id": driver_id})
    if not driver:
        raise HTTPException(status_code=404, detail="Driver not found")

    amount = round(float(request_doc.get("amount") or 0), 2)
    wallet_balance = round(float(driver.get("wallet_balance") or 0), 2)
    if amount <= 0 or amount > wallet_balance:
        raise HTTPException(status_code=400, detail="Driver wallet balance is not enough for this withdrawal")

    now = now_iso()
    admin_id = str(x_user_id or "")
    note = str((payload.note if payload else "") or "").strip()[:240]
    db.users.update_one(
        {"_id": driver_id},
        {"$inc": {"wallet_balance": -amount}, "$set": {"updated_at": now}},
    )
    db.payout_requests.update_one(
        {"_id": request_id},
        {"$set": {
            "status": "Completed",
            "approved_by": admin_id,
            "approved_at": now,
            "completed_at": now,
            "admin_note": note,
            "updated_at": now,
        }},
    )
    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": driver_id,
        "type": "driver_withdrawal_completed",
        "transaction_type": "cashout",
        "amount": -amount,
        "points": 0,
        "description": f"Withdrawal completed via {request_doc.get('bank_name') or 'bank/e-wallet'}",
        "status": "Completed",
        "created_at": now,
    })
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": driver_id,
        "title": "Withdrawal completed",
        "message": f"Your withdrawal request for ${amount:.2f} has been approved.",
        "is_read": 0,
        "created_at": now,
    })
    updated = db.payout_requests.find_one({"_id": request_id})
    return {
        "success": True,
        "message": "Withdrawal request approved and wallet balance deducted.",
        "request": serialize_cashout_request(updated),
        "wallet_balance": round(wallet_balance - amount, 2),
    }


@router.patch("/driver/cashout-requests/{request_id}/reject")
def reject_driver_cashout_request(
    request_id: str,
    payload: CashoutDecisionRequest | None = None,
    x_user_role: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
) -> dict[str, Any]:
    db = get_db()
    require_admin(db, x_user_role, x_user_id)
    request_doc = db.payout_requests.find_one({"_id": request_id})
    if not request_doc:
        raise HTTPException(status_code=404, detail="Withdrawal request not found")
    if request_doc.get("status") != "Pending":
        raise HTTPException(status_code=400, detail="Only pending withdrawal requests can be rejected")

    now = now_iso()
    note = str((payload.note if payload else "") or "").strip()[:240]
    db.payout_requests.update_one(
        {"_id": request_id},
        {"$set": {
            "status": "Rejected",
            "rejected_by": str(x_user_id or ""),
            "rejected_at": now,
            "admin_note": note,
            "updated_at": now,
        }},
    )
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": request_doc.get("driver_id"),
        "title": "Withdrawal rejected",
        "message": f"Your withdrawal request for ${float(request_doc.get('amount') or 0):.2f} was rejected.",
        "is_read": 0,
        "created_at": now,
    })
    updated = db.payout_requests.find_one({"_id": request_id})
    return {
        "success": True,
        "message": "Withdrawal request rejected.",
        "request": serialize_cashout_request(updated),
    }
