from __future__ import annotations

import hashlib
import hmac
from datetime import datetime, timedelta
from io import BytesIO
from typing import Any

from bakong_khqr import KHQR
import qrcode
import requests
from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from config import BAKONG_TOKEN, BAKONG_WEBHOOK_SECRET, TELEGRAM_BOT_USERNAME, TELEGRAM_ENABLED
from database.database import get_db, now_iso, serialize_doc
from api.order_api import dispatch_new_order_notifications
from utils.telegram_service import notify_payment_paid


router = APIRouter(prefix="/api/payments", tags=["payments"])


@router.get("/qr")
def generate_payment_qr(data: str) -> StreamingResponse:
    if not data:
        raise HTTPException(status_code=400, detail="QR data is required")

    qr_image = qrcode.make(data)
    buffer = BytesIO()
    qr_image.save(buffer, format="PNG")
    buffer.seek(0)

    return StreamingResponse(
        buffer,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


def payment_md5(order: dict[str, Any]) -> str:
    payment = order.get("payment") or {}
    md5_hash = payment.get("md5")
    if md5_hash:
        return str(md5_hash)

    bakong_qr = payment.get("bakong_qr")
    if not bakong_qr:
        raise HTTPException(status_code=400, detail="Order does not have a Bakong QR payment.")

    md5_hash = KHQR(BAKONG_TOKEN).generate_md5(str(bakong_qr))
    get_db().orders.update_one(
        {"_id": order["_id"]},
        {"$set": {"payment.md5": md5_hash}},
    )
    return md5_hash


BAKONG_CHECK_URL = "https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5"
BAKONG_CHECK_COOLDOWN_SECONDS = 30


def check_bakong_transaction_status(md5_hash: str) -> tuple[bool, str, str | None, int]:
    if not BAKONG_TOKEN:
        raise HTTPException(status_code=400, detail="BAKONG_TOKEN is not configured.")

    try:
        response = requests.post(
            BAKONG_CHECK_URL,
            json={"md5": md5_hash},
            headers={"Authorization": f"Bearer {BAKONG_TOKEN}"},
            timeout=15,
        )
        response.raise_for_status()
        result = response.json()
    except (requests.RequestException, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Bakong verification is temporarily unavailable.") from exc

    response_code = result.get("responseCode")
    if response_code == 0:
        return True, "PAID", None, 0
    if result.get("errorCode") == 17:
        return False, "LIMIT_EXCEEDED", "Bakong daily verification limit reached. Please try again tomorrow.", 3600

    # Bakong uses a non-zero response code both for a transaction that is not yet
    # found and for API errors. Preserve its message instead of silently converting
    # every failure to UNPAID as bakong-khqr 0.6.0 does.
    message = str(result.get("responseMessage") or "").strip()
    if message and "not found" not in message.lower():
        return False, "ERROR", message, 300
    return False, "UNPAID", None, BAKONG_CHECK_COOLDOWN_SECONDS


class BakongCheckRequest(BaseModel):
    order_id: str


@router.post("/bakong/check")
def check_bakong_payment(
    payload: BakongCheckRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": payload.order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    paid = order.get("payment_status") == "Paid"
    bakong_status = "PAID" if paid else "UNPAID"
    check_error = None
    retry_after = 0
    is_paid_on_bakong = False
    if not paid and (order.get("payment") or {}).get("bakong_qr"):
        payment = order.get("payment") or {}
        next_check_raw = payment.get("bakong_next_check_at")
        try:
            next_check_at = datetime.fromisoformat(str(next_check_raw)) if next_check_raw else None
        except ValueError:
            next_check_at = None

        if next_check_at and next_check_at > datetime.now():
            retry_after = max(1, int((next_check_at - datetime.now()).total_seconds()))
            bakong_status = str(payment.get("bakong_last_status") or "UNPAID")
            check_error = payment.get("bakong_check_error")
        else:
            md5_hash = payment_md5(order)
            is_paid_on_bakong, bakong_status, check_error, retry_after = check_bakong_transaction_status(md5_hash)
            next_check_at = datetime.now() + timedelta(seconds=retry_after)
            db.orders.update_one(
                {"_id": payload.order_id},
                {"$set": {
                    "payment.bakong_last_status": bakong_status,
                    "payment.bakong_last_checked_at": now_iso(),
                    "payment.bakong_next_check_at": next_check_at.isoformat(sep=" ", timespec="seconds"),
                    "payment.bakong_check_error": check_error,
                }},
            )
        if is_paid_on_bakong:
            db.orders.update_one(
                {"_id": payload.order_id},
                {
                    "$set": {
                        "payment_status": "Paid",
                        "payment.payment_status": "Paid",
                        "payment.paid_at": now_iso(),
                        "updated_at": now_iso(),
                    }
                },
            )
            order["payment_status"] = "Paid"
            order.setdefault("payment", {})["payment_status"] = "Paid"
            paid = True

    if paid:
        dispatch_new_order_notifications(background_tasks, order, source="bakong_check_paid")
        background_tasks.add_task(notify_payment_paid, payload.order_id, "bakong_check")

    return {
        "success": True,
        "paid": paid,
        "bakong_status": bakong_status,
        "check_error": check_error,
        "retry_after": retry_after,
        "polling_paused": bakong_status in {"LIMIT_EXCEEDED", "ERROR"},
        "order": serialize_doc(order),
    }


class BakongWebhookPayload(BaseModel):
    """Assumed payload from Bakong webhook notification."""
    transaction_id: str
    order_code: str
    status: str  # e.g., "PAID", "FAILED"
    amount: float
    # In a real scenario, there would be a signature to verify the request's authenticity
    # signature: str


@router.post("/bakong/webhook")
async def bakong_webhook(
    payload: BakongWebhookPayload,
    background_tasks: BackgroundTasks,
    request: Request,
    x_bakong_signature: str | None = Header(default=None),
):
    """
    Webhook endpoint to receive payment status updates from Bakong.
    Bakong will send a POST request to this URL when a payment is completed.
    """
    if not BAKONG_WEBHOOK_SECRET:
        raise HTTPException(status_code=503, detail="Bakong webhook secret is not configured")
    raw_body = await request.body()
    expected_signature = hmac.new(
        BAKONG_WEBHOOK_SECRET.encode("utf-8"), raw_body, hashlib.sha256
    ).hexdigest()
    supplied_signature = str(x_bakong_signature or "").removeprefix("sha256=").strip().lower()
    if not supplied_signature or not hmac.compare_digest(supplied_signature, expected_signature):
        raise HTTPException(status_code=401, detail="Invalid Bakong webhook signature")

    db = get_db()
    if db.payment_webhooks.find_one({"transaction_id": payload.transaction_id}):
        return {"success": True, "message": "Webhook already processed"}

    if payload.status == "PAID":
        order = db.orders.find_one({"order_code": payload.order_code})
        if not order:
            raise HTTPException(status_code=404, detail="Order not found")

        expected_amount = round(float(order.get("total") or 0), 2)
        if round(float(payload.amount or 0), 2) != expected_amount:
            raise HTTPException(status_code=400, detail="Webhook amount does not match the order total")

        db.payment_webhooks.insert_one({
            "_id": payload.transaction_id,
            "transaction_id": payload.transaction_id,
            "order_id": str(order["_id"]),
            "order_code": payload.order_code,
            "amount": expected_amount,
            "status": payload.status,
            "created_at": now_iso(),
        })

        if order.get("payment_status") != "Paid":
            db.orders.update_one(
                {"_id": order["_id"]},
                {
                    "$set": {
                        "payment_status": "Paid",
                        "payment.payment_status": "Paid",
                        "payment.paid_at": now_iso(),
                        "updated_at": now_iso(),
                    }
                },
            )
            order["payment_status"] = "Paid"
            order.setdefault("payment", {})["payment_status"] = "Paid"
        dispatch_new_order_notifications(background_tasks, order, source="bakong_webhook_paid")
        background_tasks.add_task(notify_payment_paid, str(order["_id"]), "bakong_webhook")

    # Return a success response to Bakong to acknowledge receipt
    return {"success": True, "message": "Webhook received"}


@router.get("/telegram-info")
def get_telegram_info() -> dict[str, Any]:
    """Return Telegram bot info for frontend redirect."""
    return {
        "success": True,
        "enabled": bool(TELEGRAM_ENABLED and TELEGRAM_BOT_USERNAME),
        "bot_username": TELEGRAM_BOT_USERNAME or "",
        "bot_url": f"https://t.me/{TELEGRAM_BOT_USERNAME}" if TELEGRAM_BOT_USERNAME else "",
    }
