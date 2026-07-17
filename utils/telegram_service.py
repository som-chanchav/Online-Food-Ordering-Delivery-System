from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any

from config import TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_ENABLED
from database.database import get_db, now_iso


def telegram_configured() -> bool:
    return bool(TELEGRAM_ENABLED and TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)


def format_money(value: Any) -> str:
    try:
        return f"${float(value):.2f}"
    except (TypeError, ValueError):
        return "$0.00"


def is_paid(status: Any) -> bool:
    return str(status or "").strip().lower() == "paid"


def is_online_bakong_order(order: dict[str, Any]) -> bool:
    payment = order.get("payment") or {}
    method = str(order.get("payment_method") or "").strip().lower()
    provider = str(payment.get("provider") or "").strip().lower()
    collection_mode = str(payment.get("collection_mode") or "").strip().lower()
    return method == "bakong" or (provider == "bakong" and collection_mode != "delivery")


def is_waiting_online_bakong_payment(order: dict[str, Any]) -> bool:
    payment = order.get("payment") or {}
    payment_is_paid = is_paid(order.get("payment_status")) or is_paid(payment.get("payment_status"))
    return is_online_bakong_order(order) and not payment_is_paid


def order_items_summary(order_id: str) -> str:
    items = list(get_db().order_items.find({"order_id": order_id}).limit(12))
    if not items:
        return "-"

    lines = []
    for item in items:
        name = item.get("food_name") or item.get("name") or "Food"
        qty = item.get("qty", 1)
        subtotal = item.get("subtotal")
        price_text = f" = {format_money(subtotal)}" if subtotal is not None else ""
        lines.append(f"- {name} x {qty}{price_text}")

    return "\n".join(lines)


def payment_label(order: dict[str, Any]) -> str:
    payment = order.get("payment") or {}
    method = order.get("payment_method") or "-"
    label = payment.get("display_label") or payment.get("provider")
    if label and label != method:
        return f"{method} ({label})"
    return str(method)


def order_message(
    order: dict[str, Any],
    headline: str = "📦 មាន Order ថ្មី",
    payment_status: str | None = None,
) -> str:
    order_id = str(order.get("_id", ""))
    order_code = order.get("order_code") or order_id
    customer_name = order.get("customer_name") or "Customer"
    phone = order.get("phone") or order.get("customer_phone") or "-"
    email = order.get("email") or order.get("customer_email") or "-"
    address = order.get("address") or "-"
    map_url = order.get("delivery_map_url") or ""
    order_status = order.get("status") or "Pending"
    resolved_payment_status = payment_status or order.get("payment_status") or "Pending"

    lines = [
        headline,
        f"លេខ Order: {order_code}",
        f"អតិថិជន: {customer_name}",
        f"ទូរស័ព្ទ: {phone}",
        f"Email: {email}",
        f"អាសយដ្ឋាន: {address}",
    ]

    if map_url:
        lines.append(f"Map: {map_url}")

    lines.extend(
        [
            f"សរុប: {format_money(order.get('total'))}",
            f"វិធីបង់ប្រាក់: {payment_label(order)}",
            f"ស្ថានភាពទូទាត់: {resolved_payment_status}",
            f"ស្ថានភាព Order: {order_status}",
            f"ពេលវេលា: {now_iso()}",
            "",
            "ទំនិញ:",
            order_items_summary(order_id),
        ]
    )
    return "\n".join(lines)


def payment_message(
    order: dict[str, Any],
    headline: str = "✅ មាន Payment ថ្មី",
    status: str | None = None,
) -> str:
    return order_message(order, headline=headline, payment_status=status)


def send_telegram_message(text: str) -> None:
    if not telegram_configured():
        logging.info("Skipped Telegram notification: Telegram is not configured.")
        return

    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    body = json.dumps(
        {
            "chat_id": TELEGRAM_CHAT_ID,
            "text": text,
            "disable_web_page_preview": True,
        },
        ensure_ascii=False,
    ).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    with urllib.request.urlopen(request, timeout=12) as response:
        response.read()


def notify_payment_paid(order_id: str, source: str = "payment") -> None:
    if not telegram_configured():
        return

    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        logging.warning("Skipped Telegram payment notification for %s: order not found.", order_id)
        return

    if not is_paid(order.get("payment_status")):
        return

    if order.get("telegram_payment_notified_at"):
        return

    try:
        send_telegram_message(payment_message(order, headline="✅ Payment ជោគជ័យ", status="Paid"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        logging.error(
            "Failed Telegram payment notification for %s: HTTP %s %s",
            order.get("order_code", order_id),
            exc.code,
            detail,
        )
        return
    except Exception as exc:
        logging.error(
            "Failed Telegram payment notification for %s: %s",
            order.get("order_code", order_id),
            exc,
        )
        return

    db.orders.update_one(
        {"_id": order_id},
        {
            "$set": {
                "telegram_payment_notified_at": now_iso(),
                "telegram_payment_notified_source": source,
            }
        },
    )


def notify_new_order(order_id: str, source: str = "order_created") -> None:
    if not telegram_configured():
        return

    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        logging.warning("Skipped Telegram order notification for %s: order not found.", order_id)
        return

    if order.get("telegram_order_notified_at"):
        return

    if source == "order_created" and is_online_bakong_order(order):
        return

    if is_waiting_online_bakong_payment(order):
        return

    try:
        send_telegram_message(order_message(order, headline="📦 មាន Order ថ្មី"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="ignore")
        logging.error(
            "Failed Telegram order notification for %s: HTTP %s %s",
            order.get("order_code", order_id),
            exc.code,
            detail,
        )
        return
    except Exception as exc:
        logging.error(
            "Failed Telegram order notification for %s: %s",
            order.get("order_code", order_id),
            exc,
        )
        return

    db.orders.update_one(
        {"_id": order_id},
        {
            "$set": {
                "telegram_order_notified_at": now_iso(),
                "telegram_order_notified_source": source,
            }
        },
    )
