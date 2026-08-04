from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from api.security import get_current_user, normalize_role
from pymongo import DESCENDING

from database.database import get_db, serialize_docs
from models.notification import NotificationUpdate


router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.get("")
def list_notifications(user_id: Optional[str] = None, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    if user_id:
        query["user_id"] = user_id
    role = normalize_role(current_user.get("role_name"))
    if role not in {"admin", "restaurant", "restaurant owner", "staff"}:
        query["user_id"] = str(current_user.get("_id") or "")
    rows = list(db.notifications.find(query).sort("created_at", DESCENDING))
    for row in rows:
        order = db.orders.find_one({"_id": row.get("order_id")})
        row["order_code"] = order["order_code"] if order else ""
    return {"success": True, "notifications": serialize_docs(rows)}


@router.patch("/read-all")
def mark_user_notifications_read(user_id: str, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if not user_id:
        raise HTTPException(status_code=400, detail="user_id is required")
    if user_id != str(current_user.get("_id") or "") and normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "staff"}:
        raise HTTPException(status_code=403, detail="You can only update your own notifications")
    db = get_db()
    result = db.notifications.update_many(
        {"user_id": user_id},
        {"$set": {"is_read": 1}},
    )
    return {"success": True, "modified_count": result.modified_count}


@router.patch("/{notification_id}/read")
def mark_notification_read(notification_id: str, payload: NotificationUpdate, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    db = get_db()
    notification = db.notifications.find_one({"_id": notification_id})
    if not notification:
        raise HTTPException(status_code=404, detail="Notification not found")
    if str(notification.get("user_id") or "") != str(current_user.get("_id") or "") and normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "staff"}:
        raise HTTPException(status_code=403, detail="You cannot update this notification")

    db.notifications.update_one(
        {"_id": notification_id},
        {"$set": {"is_read": 1 if payload.is_read else 0}},
    )
    return {"success": True}
