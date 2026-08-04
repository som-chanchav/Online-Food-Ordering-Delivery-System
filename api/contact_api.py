from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field

from database.database import generate_object_id, get_db, now_iso, serialize_doc


router = APIRouter(prefix="/api/contact", tags=["contact"])


class ContactRequest(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    phone: str = Field(default="", max_length=30)
    order_number: str = Field(default="", max_length=40)
    subject: str = Field(min_length=2, max_length=50)
    message: str = Field(min_length=10, max_length=3000)


@router.post("")
def create_contact_message(payload: ContactRequest, request: Request) -> dict[str, Any]:
    db = get_db()
    recent_count = db.contact_messages.count_documents({
        "ip_address": request.client.host if request.client else "",
        "created_at": {"$gte": now_iso()[:13]},
    })
    if recent_count >= 10:
        raise HTTPException(status_code=429, detail="Too many messages. Please try again later.")

    doc = {
        "_id": generate_object_id(),
        "name": payload.name.strip(),
        "email": str(payload.email).lower(),
        "phone": payload.phone.strip(),
        "order_number": payload.order_number.strip().upper(),
        "subject": payload.subject.strip().lower(),
        "message": payload.message.strip(),
        "status": "New",
        "ip_address": request.client.host if request.client else "",
        "user_agent": request.headers.get("user-agent", "")[:300],
        "created_at": now_iso(),
    }
    db.contact_messages.insert_one(doc)
    return {"success": True, "message": "Your support message was received.", "contact": serialize_doc(doc)}
