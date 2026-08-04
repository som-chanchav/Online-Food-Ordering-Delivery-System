from __future__ import annotations

import os
import re
import shutil
import uuid
from typing import Any, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, UploadFile
from api.security import get_current_user, require_admin
from pydantic import ValidationError
from pymongo import DESCENDING

from config import UPLOADS_DIR
from database.database import generate_object_id, get_db, now_iso, serialize_doc, serialize_docs
from models.review import ReviewCreate
from api.websocket_api import manager


router = APIRouter(prefix="/api/reviews", tags=["reviews"])
REVIEW_SEED_ENABLED = os.getenv("REVIEW_SEED_ENABLED", "false").strip().lower() in {"1", "true", "yes", "on"}


def _clean(value: Any) -> str:
    return str(value or "").strip()


def review_realtime_payload(review: dict[str, Any], review_label: str) -> dict[str, Any]:
    customer_name = (
        review.get("customer_name")
        or review.get("user_name")
        or review.get("customer_email")
        or "អតិថិជន"
    )
    rating = review.get("rating")
    rating_text = f" · {rating}/5" if rating else ""
    return {
        "type": "new_review",
        "event": "notification",
        "roles": ["admin", "restaurant"],
        "title": "Review ថ្មីពីអតិថិជន",
        "message": f"{customer_name} បានផ្ញើ {review_label}{rating_text}",
        "review_id": str(review.get("_id") or review.get("id") or ""),
        "review_type": review.get("review_type", "food"),
        "order_id": review.get("order_id") or "",
        "order_code": review.get("order_code") or "",
        "customer_name": customer_name,
        "sound": False,
        "created_at": review.get("created_at") or now_iso(),
    }


def _case_insensitive_exact(value: str) -> dict[str, Any]:
    return {"$regex": f"^{re.escape(value)}$", "$options": "i"}


def _review_customer_orders(
    db: Any,
    row: dict[str, Any],
    user: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    conditions: list[dict[str, Any]] = []
    user_id = _clean(row.get("user_id") or (user or {}).get("_id"))
    order_id = _clean(row.get("order_id"))
    email = _clean(row.get("customer_email") or (user or {}).get("email"))
    phone = _clean(row.get("customer_phone") or (user or {}).get("phone"))
    name = _clean(row.get("customer_name") or (user or {}).get("name"))

    if order_id:
        conditions.append({"_id": order_id})
    if user_id:
        conditions.append({"user_id": user_id})
    if email:
        conditions.extend([{"email": email}, {"customer_email": email}])
    if phone:
        conditions.extend([{"phone": phone}, {"customer_phone": phone}])
    if name and name.lower() not in {"anonymous", "customer"}:
        conditions.append({"customer_name": _case_insensitive_exact(name)})

    if not conditions:
        return []

    return list(db.orders.find({"$or": conditions}).sort("created_at", DESCENDING))


def _order_history_summary(db: Any, order: dict[str, Any]) -> dict[str, Any]:
    order_id = str(order.get("_id", ""))
    items = list(db.order_items.find({"order_id": order_id}).limit(4))
    return {
        "id": order_id,
        "order_code": order.get("order_code") or order_id,
        "created_at": order.get("created_at", ""),
        "status": order.get("status", ""),
        "payment_method": order.get("payment_method", ""),
        "payment_status": order.get("payment_status", ""),
        "order_type": order.get("order_type", ""),
        "total": float(order.get("total") or 0),
        "phone": order.get("phone") or order.get("customer_phone") or "",
        "email": order.get("email") or order.get("customer_email") or "",
        "address": order.get("address", ""),
        "items": [
            {
                "food_name": item.get("food_name") or item.get("name") or "Food",
                "qty": item.get("qty", 1),
                "subtotal": float(item.get("subtotal") or 0),
            }
            for item in items
        ],
    }


def _attach_review_details(db: Any, row: dict[str, Any]) -> None:
    food = db.foods.find_one({"_id": row.get("food_id")})
    row["food_name"] = food["name"] if food else ""

    order = None
    if row.get("order_id"):
        order = db.orders.find_one({"_id": row.get("order_id")})

    user_id = row.get("user_id") or (order or {}).get("user_id")
    user = db.users.find_one({"_id": user_id}) if user_id else None

    if user:
        row["user_id"] = user.get("_id", row.get("user_id"))
        row["user_name"] = user.get("name", "")
        row["user_email"] = user.get("email", "")
        row["user_phone"] = user.get("phone", "")
        row["user_status"] = user.get("status", "")
        row["customer_name"] = row.get("customer_name") or user.get("name", "")
        row["customer_email"] = row.get("customer_email") or user.get("email", "")
        row["customer_phone"] = row.get("customer_phone") or user.get("phone", "")
    else:
        row["user_name"] = row.get("customer_name") or "Anonymous"
        row["user_email"] = row.get("customer_email", "")
        row["user_phone"] = row.get("customer_phone", "")
        row["user_status"] = ""

    if order:
        row["order_code"] = order.get("order_code", "")
        row["customer_name"] = order.get("customer_name") or row.get("customer_name", "")
        row["customer_email"] = order.get("customer_email") or order.get("email") or row.get("customer_email", "")
        row["customer_phone"] = order.get("customer_phone") or order.get("phone") or row.get("customer_phone", "")
        row["customer_address"] = order.get("address") or row.get("customer_address", "")
        row["delivery_latitude"] = order.get("delivery_latitude")
        row["delivery_longitude"] = order.get("delivery_longitude")
        row["delivery_map_url"] = order.get("delivery_map_url") or row.get("delivery_map_url", "")

    customer_orders = _review_customer_orders(db, row, user)
    if customer_orders:
        latest_order = customer_orders[0]
        row["customer_order_count"] = len(customer_orders)
        row["customer_total_spent"] = round(sum(float(order.get("total") or 0) for order in customer_orders), 2)
        row["customer_last_order_at"] = latest_order.get("created_at", "")
        row["customer_address"] = row.get("customer_address") or latest_order.get("address", "")
        row["delivery_latitude"] = row.get("delivery_latitude") or latest_order.get("delivery_latitude")
        row["delivery_longitude"] = row.get("delivery_longitude") or latest_order.get("delivery_longitude")
        row["delivery_map_url"] = row.get("delivery_map_url") or latest_order.get("delivery_map_url", "")
        row["customer_order_history"] = [
            _order_history_summary(db, order)
            for order in customer_orders[:8]
        ]
    else:
        row["customer_order_count"] = 0
        row["customer_total_spent"] = 0.0
        row["customer_last_order_at"] = ""
        row["customer_order_history"] = []


async def _save_review_image(image: UploadFile) -> str:
    content_type = (image.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Only image uploads are allowed")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    extension = image.filename.rsplit(".", 1)[-1].lower() if image.filename and "." in image.filename else "jpg"
    filename = f"review-{uuid.uuid4().hex}.{extension}"
    file_path = UPLOADS_DIR / filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(image.file, buffer)
    return f"/uploads/{filename}"


def _money(value: Any) -> float:
    try:
        return round(float(value or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _order_driver_id(order: dict[str, Any]) -> str:
    return str(order.get("driver_id") or order.get("delivery_driver_id") or "").strip()


def _resolve_driver_id(db: Any, order: dict[str, Any]) -> tuple[str, dict[str, Any], dict[str, Any]]:
    driver_id = _order_driver_id(order)
    driver_email = str(order.get("driver_email") or "").strip()
    driver_user = db.users.find_one({"_id": driver_id}) if driver_id else None
    if not driver_user and driver_email:
        driver_user = db.users.find_one({"email": driver_email})
        driver_id = str((driver_user or {}).get("_id") or driver_id)
    driver_doc = db.drivers.find_one({"_id": driver_id}) if driver_id else None
    return driver_id, driver_user or {}, driver_doc or {}


def _pay_post_delivery_review_tip(db: Any, order: dict[str, Any], order_id: str, tip_amount: float) -> float:
    tip_amount = _money(tip_amount)
    if tip_amount <= 0:
        return 0.0
    existing = db.wallet_transactions.find_one({
        "order_id": order_id,
        "type": "driver_tip",
        "source": "delivery_review",
    })
    if existing:
        return 0.0

    driver_id, driver_user, driver_doc = _resolve_driver_id(db, order)
    if not driver_id or (not driver_user and not driver_doc):
        return 0.0

    now = now_iso()
    if driver_user:
        db.users.update_one(
            {"_id": driver_id},
            {
                "$inc": {"wallet_balance": tip_amount, "driver_tip_total": tip_amount},
                "$set": {"updated_at": now},
            },
        )
    if driver_doc:
        db.drivers.update_one(
            {"_id": driver_id},
            {
                "$inc": {"wallet_balance": tip_amount, "tips_earned": tip_amount},
                "$set": {"updated_at": now},
            },
        )

    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": driver_id,
        "order_id": order_id,
        "type": "driver_tip",
        "source": "delivery_review",
        "amount": tip_amount,
        "description": f"Driver tip from delivery rating for order {order.get('order_code', order_id)}",
        "created_at": now,
    })
    db.orders.update_one(
        {"_id": order_id},
        {
            "$set": {
                "delivery_review_tip_paid_at": now,
                "tip_paid_to_driver_id": driver_id,
                "updated_at": now,
            }
        },
    )
    db.order_audit_logs.insert_one({
        "_id": generate_object_id(),
        "order_id": order_id,
        "action": "delivery_review_tip_paid",
        "actor_role": "System",
        "actor_id": driver_id,
        "actor_name": order.get("driver_name") or order.get("driver_email") or "Driver",
        "message": f"Paid ${tip_amount:.2f} delivery review tip to driver.",
        "details": {"driver_id": driver_id, "tip_amount": tip_amount},
        "created_at": now,
    })
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": driver_id,
        "order_id": order_id,
        "title": "Driver Tip Received",
        "message": f"You received a ${tip_amount:.2f} tip from order {order.get('order_code', order_id)}.",
        "type": "wallet",
        "is_read": 0,
        "created_at": now,
    })
    return tip_amount


def _store_delivery_review_tip(db: Any, order: dict[str, Any], order_id: str, tip_amount: float) -> float:
    tip_amount = _money(tip_amount)
    if tip_amount <= 0:
        return 0.0

    now = now_iso()
    result = db.orders.update_one(
        {
            "_id": order_id,
            "$or": [
                {"delivery_review_tip_amount": {"$exists": False}},
                {"delivery_review_tip_amount": 0},
                {"delivery_review_tip_amount": None},
                {"delivery_review_tip_amount": ""},
            ],
        },
        {
            "$inc": {"tip_amount": tip_amount},
            "$set": {
                "delivery_review_tip_amount": tip_amount,
                "tip_added_at": now,
                "updated_at": now,
            },
        },
    )
    if result.modified_count != 1:
        return 0.0

    refreshed_order = db.orders.find_one({"_id": order_id}) or {**order, "tip_amount": _money(order.get("tip_amount")) + tip_amount}
    if refreshed_order.get("status") in {"Delivered", "Completed"}:
        if not refreshed_order.get("tip_paid_at"):
            from api.order_api import payout_driver_tip

            return payout_driver_tip(db, refreshed_order, order_id)
        return _pay_post_delivery_review_tip(db, refreshed_order, order_id, tip_amount)
    return 0.0


async def _review_payload_from_request(request: Request) -> tuple[ReviewCreate, str, float]:
    content_type = (request.headers.get("content-type") or "").lower()
    image_url = ""
    tip_amount = 0.0

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        form = await request.form()
        data: dict[str, Any] = {
            "review_type": form.get("review_type", "food"),
            "food_id": form.get("food_id"),
            "user_id": form.get("user_id") or None,
            "order_id": form.get("order_id") or None,
            "rating": form.get("rating"),
            "comment": form.get("comment") or "",
        }
        try:
            tip_amount = max(round(float(form.get("tip_amount") or 0), 2), 0.0)
        except (TypeError, ValueError):
            tip_amount = 0.0
        tip_amount = min(tip_amount, 100.0)
        image = form.get("image")
        if image is not None and getattr(image, "filename", ""):
            image_url = await _save_review_image(image)
    else:
        try:
            data = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid review payload") from exc

    try:
        return ReviewCreate(**data), image_url, tip_amount
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc


@router.get("")
def list_reviews(food_id: Optional[str] = None, type: Optional[str] = None) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    if food_id:
        query["food_id"] = food_id
    if type:
        query["review_type"] = type
    rows = list(db.reviews.find(query).sort("created_at", DESCENDING))
    for row in rows:
        _attach_review_details(db, row)
    return {"success": True, "reviews": serialize_docs(rows)}


@router.post("")
async def create_review(request: Request, background_tasks: BackgroundTasks, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    db = get_db()
    payload, image_url, tip_amount = await _review_payload_from_request(request)

    order = db.orders.find_one({"_id": payload.order_id}) if payload.order_id else None
    if payload.order_id and not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order and str(order.get("user_id") or "") != str(current_user.get("_id") or ""):
        raise HTTPException(status_code=403, detail="You can only review your own order")
    if order and order.get("status") not in {"Arrived", "Delivered", "Completed"}:
        raise HTTPException(status_code=400, detail="Reviews are available after delivery only")

    user_id = payload.user_id or (order or {}).get("user_id")

    doc = {
        "review_type": payload.review_type,
        "food_id": payload.food_id,
        "user_id": user_id,
        "order_id": payload.order_id,
        "rating": payload.rating,
        "comment": payload.comment,
        "created_at": now_iso(),
    }
    if image_url:
        doc["image_url"] = image_url
    if tip_amount > 0:
        doc["tip_amount"] = tip_amount
    if order:
        doc.update({
            "customer_name": order.get("customer_name", ""),
            "customer_email": order.get("customer_email") or order.get("email") or "",
            "customer_phone": order.get("customer_phone") or order.get("phone") or "",
            "customer_address": order.get("address", ""),
            "delivery_latitude": order.get("delivery_latitude"),
            "delivery_longitude": order.get("delivery_longitude"),
            "delivery_map_url": order.get("delivery_map_url", ""),
        })
        if payload.review_type == "delivery" and tip_amount > 0:
            _store_delivery_review_tip(db, order, str(order.get("_id") or payload.order_id), tip_amount)

    result = db.reviews.insert_one(doc)
    doc["_id"] = result.inserted_id

    review_label = {
        "food": "Food Review",
        "restaurant": "Restaurant Review",
        "delivery": "Delivery Review",
        "feedback": "Customer Feedback",
        "complaint": "Customer Complaint",
    }.get(payload.review_type, "Customer Review")
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": None,
        "customer_user_id": user_id,
        "order_id": payload.order_id,
        "review_id": str(result.inserted_id),
        "title": review_label,
        "message": f"New {review_label.lower()} has been submitted.",
        "type": "review",
        "target_roles": ["Admin", "Restaurant"],
        "is_read": 0,
        "created_at": now_iso(),
    })
    _attach_review_details(db, doc)
    background_tasks.add_task(manager.broadcast, review_realtime_payload(doc, review_label))

    food = db.foods.find_one({"_id": payload.food_id})
    if food:
        all_reviews = list(db.reviews.find({"food_id": payload.food_id}))
        avg_rating = sum(r["rating"] for r in all_reviews) / len(all_reviews) if all_reviews else 5.0
        db.foods.update_one(
            {"_id": payload.food_id},
            {"$set": {"rating": round(avg_rating, 1), "review_count": len(all_reviews)}},
        )

    return {"success": True, "review": serialize_doc(doc)}


@router.post("/seed", dependencies=[Depends(require_admin)])
def seed_dummy_reviews() -> dict[str, Any]:
    import random
    db = get_db()

    if not REVIEW_SEED_ENABLED:
        raise HTTPException(
            status_code=403,
            detail="Review seeding is disabled. Set REVIEW_SEED_ENABLED=true only for demo data.",
        )

    # Delete only reviews created by this demo endpoint. Never wipe real user reviews.
    db.reviews.delete_many({"seed_source": "mock_reviews"})
    
    orders = list(db.orders.find().limit(20))
    if not orders:
        return {"success": False, "message": "No orders found"}

    food_comments = ["ម្ហូបឆ្ងាញ់ណាស់!", "រសជាតិគួរសម", "វេចខ្ចប់បានល្អ", "សាច់ផុយល្អណាស់"]
    restaurant_comments = ["សេវាកម្មល្អ", "ធ្វើម្ហូបលឿនទាន់ចិត្ត!", "បរិយាកាសល្អ (ទោះបីកម្ម៉ង់តាម online)"]
    delivery_comments = ["អ្នកដឹកជញ្ជូនរួសរាយរាក់ទាក់។", "ដឹកមកលឿនមុនម៉ោងកំណត់!", "សេវាកម្មដឹកជញ្ជូនល្អ។"]
    feedback_comments = ["App ងាយស្រួលប្រើ", "ចង់ឱ្យមានមុខម្ហូបច្រើនជាងនេះ", "ប្រព័ន្ធទូទាត់ប្រាក់ដំណើរការរលូន។"]
    complaint_comments = ["អ្នកដឹកយកមកកំពប់ទឹកស៊ុបអស់ខ្លះ។", "រង់ចាំយូរពេក ជាង១ម៉ោងទើបបាន។", "ម្ហូបរាងជូរខុសប្រក្រតី។"]

    review_types = [
        ("food", food_comments),
        ("restaurant", restaurant_comments),
        ("delivery", delivery_comments),
        ("feedback", feedback_comments),
        ("complaint", complaint_comments)
    ]

    count = 0
    for order in orders:
        selected_types = random.sample(review_types, k=random.randint(1, 3))
        for r_type, comments in selected_types:
            rating = random.randint(3, 5) if r_type != "complaint" else random.randint(1, 2)
            comment = random.choice(comments)
            
            doc = {
                "seed_source": "mock_reviews",
                "review_type": r_type,
                "order_id": str(order["_id"]),
                "user_id": order.get("user_id"),
                "customer_name": order.get("customer_name") or order.get("name") or "អតិថិជន",
                "customer_phone": order.get("customer_phone") or order.get("phone"),
                "rating": rating,
                "comment": comment,
                "created_at": now_iso()
            }
            if r_type == "food" and order.get("items"):
                item = random.choice(order["items"])
                doc["food_id"] = item.get("food_id")
                doc["food_name"] = item.get("name")
            
            db.reviews.insert_one(doc)
            count += 1

    return {"success": True, "message": f"Seeded {count} mock reviews"}
