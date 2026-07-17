from __future__ import annotations

from io import BytesIO
from typing import Any

from bakong_khqr import KHQR
import qrcode
from fastapi import APIRouter, BackgroundTasks, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from config import BAKONG_TOKEN, TELEGRAM_BOT_USERNAME, TELEGRAM_ENABLED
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


def check_bakong_transaction_status(md5_hash: str) -> tuple[bool, str]:
    if not BAKONG_TOKEN:
        raise HTTPException(status_code=400, detail="BAKONG_TOKEN is not configured.")

    try:
        status = KHQR(BAKONG_TOKEN).check_payment(md5_hash)
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return status == "PAID", status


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
    if not paid and (order.get("payment") or {}).get("bakong_qr"):
        md5_hash = payment_md5(order)
        is_paid_on_bakong, bakong_status = check_bakong_transaction_status(md5_hash)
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
):
    """
    Webhook endpoint to receive payment status updates from Bakong.
    Bakong will send a POST request to this URL when a payment is completed.
    """
    db = get_db()

    # --- Security Check (Important for Production) ---
    # In a real application, you MUST verify the webhook request to ensure it's from Bakong.
    # This is often done by checking a signature sent in the headers or payload.
    print(f"Received Bakong webhook for order: {payload.order_code} with status: {payload.status}")

    if payload.status == "PAID":
        order = db.orders.find_one({"order_code": payload.order_code})
        if not order:
            print(f"Webhook received for unknown order code: {payload.order_code}")
            raise HTTPException(status_code=404, detail="Order not found")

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
            print(f"Order {payload.order_code} payment status updated to Paid via webhook.")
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
