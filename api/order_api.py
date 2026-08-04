from __future__ import annotations

import asyncio
import shutil
import time
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Optional

from bson import ObjectId
from bson.errors import InvalidId
from bakong_khqr import KHQR
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from api.security import get_current_user, get_optional_user, normalize_role, require_admin, require_management, require_roles
from pymongo import DESCENDING

from config import (
    BAKONG_CURRENCY,
    BAKONG_MERCHANT,
    BAKONG_MERCHANT_CITY,
    BAKONG_MERCHANT_NAME,
    BAKONG_TOKEN,
    UPLOADS_DIR,
)
from database.database import (
    generate_object_id,
    generate_order_code,
    get_db,
    now_iso,
    serialize_doc,
    serialize_docs,
    run_in_transaction,
)
from models.order import (
    DeliveryAcceptRequest,
    DeliveryArrivedRequest,
    DeliveryContactLogRequest,
    DeliveryFailureAdminActionRequest,
    DeliveryFailureRequest,
    OrderCreate,
    OrderStatusUpdate,
    PaymentStatusUpdate,
)
from api.settings_api import (
    app_setting_float,
    app_setting_int,
)
from utils.email_service import send_order_status_email
from utils.telegram_service import notify_payment_paid, notify_new_order
from api.websocket_api import manager


router = APIRouter(prefix="/api/orders", tags=["orders"])


ORDER_STATUSES = [
    "Pending",
    "Confirmed",
    "Preparing",
    "Ready",
    "Ready for Delivery",
    "Out for Delivery",
    "Delivering",
    "Arrived",
    "Delivery Failed",
    "Delivered",
    "Cancelled",
]

DELIVERY_ACCEPT_STATUSES = [
    "Pending",
    "Confirmed",
    "Preparing",
    "Ready",
    "Ready for Delivery",
    "Out for Delivery",
    "Delivering",
]

DELIVERY_TERMINAL_STATUSES = [
    "Cancelled",
    "Delivered",
    "Completed",
    "Delivery Failed",
]

DELIVERY_DRIVER_VISIBLE_STATUSES = [
    "Pending",
    "Confirmed",
    "Preparing",
    "Ready",
    "Ready for Delivery",
    "Out for Delivery",
    "Delivering",
    "Arrived",
]

PAYMENT_STATUSES = [
    "Pending",
    "Paid",
    "Failed",
    "Refunded",
]

DELIVERY_FEE = 0.01
FREE_DELIVERY_ITEM_COUNT = 3
DELIVERY_UNCLAIMED_ALERT_SECONDS = 50
LOYALTY_POINTS_PER_ORDER = 5
LOYALTY_POINTS_PER_DOLLAR = 100
DELIVERY_WAIT_SECONDS = 5 * 60

CURRENCY_CODES = {
    "KHR": "116",
    "USD": "840",
}

CONFIRMED_CANCEL_MESSAGE = (
    "Order cancellation is no longer available because the restaurant has already accepted "
    "and started preparing your food. If you need assistance, please contact Customer Support."
)
CONFIRMED_CANCEL_MESSAGE_KM = (
    "មិនអាចលុបការបញ្ជាទិញបានទៀតទេ ព្រោះភោជនីយដ្ឋានបានទទួលការបញ្ជាទិញ "
    "និងកំពុងរៀបចំម្ហូបរួចហើយ។ ប្រសិនបើមានបញ្ហា សូមទាក់ទងផ្នែកជំនួយ។"
)
COD_RESTRICTED_MESSAGE = (
    "Cash on Delivery has been temporarily disabled due to multiple failed deliveries. "
    "Please use Online Payment or contact Customer Support."
)
CONFIRMED_CANCEL_MESSAGE_KM = (
    "មិនអាចលុបការបញ្ជាទិញបានទៀតទេ ព្រោះភោជនីយដ្ឋានបានទទួលការបញ្ជាទិញ "
    "និងកំពុងរៀបចំម្ហូបរួចហើយ។ ប្រសិនបើមានបញ្ហា សូមទាក់ទងផ្នែកជំនួយ។"
)
DELIVERY_FAILED_WARNINGS = {
    1: "You missed receiving your previous order.",
    2: "Please make sure someone is available before placing a new order.",
}

CUSTOMER_FAULT_FAILURE_KEYWORDS = (
    "customer",
    "answer",
    "receive",
    "refused",
    "address",
    "incorrect address",
    "not at location",
)

OPERATIONAL_FAILURE_KEYWORDS = (
    "food",
    "wrong food",
    "damaged",
    "accident",
    "motorcycle",
    "restaurant",
    "driver",
    "bike",
)


def is_customer_fault_delivery_failure(reason: str) -> bool:
    value = str(reason or "").strip().lower()
    if not value:
        return False
    if any(keyword in value for keyword in OPERATIONAL_FAILURE_KEYWORDS):
        return False
    return any(keyword in value for keyword in CUSTOMER_FAULT_FAILURE_KEYWORDS)


def loyalty_points_per_order(db: Any) -> int:
    return app_setting_int(db, "loyalty_points_per_order", LOYALTY_POINTS_PER_ORDER)


def points_per_dollar(db: Any) -> int:
    return max(app_setting_int(db, "points_per_dollar", LOYALTY_POINTS_PER_DOLLAR), 1)


def delivery_wait_seconds(db: Any) -> int:
    return max(app_setting_int(db, "delivery_wait_seconds", DELIVERY_WAIT_SECONDS), 30)


def delivery_wait_minutes(db: Any) -> int:
    return max(round(delivery_wait_seconds(db) / 60), 1)


def cod_failed_limit(db: Any) -> int:
    return max(app_setting_int(db, "cod_failed_limit", 3), 1)


def monthly_free_delivery_min_order(db: Any) -> float:
    return max(app_setting_float(db, "monthly_free_delivery_min_order", 10.0), 0.0)


def future_iso(seconds: int) -> str:
    return (datetime.now() + timedelta(seconds=seconds)).isoformat(sep=" ", timespec="seconds")


def parse_iso_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def seconds_since(value: Any) -> int:
    started = parse_iso_datetime(value)
    if not started:
        return 0
    return max(int((datetime.now() - started).total_seconds()), 0)


def seconds_until(value: Any) -> int:
    deadline = parse_iso_datetime(value)
    if not deadline:
        return 0
    return max(int((deadline - datetime.now()).total_seconds()), 0)


def order_realtime_payload(
    event_type: str,
    order: dict[str, Any],
    *,
    title: str,
    message: str,
    roles: Optional[list[str]] = None,
    user_id: Optional[str] = None,
    sound: bool = False,
    **extra: Any,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "type": event_type,
        "event": "notification",
        "title": title,
        "message": message,
        "order_id": str(order.get("_id") or order.get("id") or ""),
        "order_code": order.get("order_code", ""),
        "status": order.get("status", ""),
        "payment_status": order.get("payment_status", ""),
        "sound": bool(sound),
        "created_at": now_iso(),
    }
    if roles:
        payload["roles"] = roles
    if user_id:
        payload["user_id"] = user_id
    payload.update(extra)
    return payload


def add_order_realtime_tasks(
    background_tasks: BackgroundTasks,
    order: dict[str, Any],
    *,
    dashboard_type: str,
    dashboard_title: str,
    dashboard_message: str,
    customer_type: str,
    customer_title: str,
    customer_message: str,
    dashboard_roles: Optional[list[str]] = None,
    dashboard_sound: bool = False,
    customer_sound: bool = False,
    **extra: Any,
) -> None:
    hold_dashboard = dashboard_type == "new_order" and should_wait_for_online_payment(order)
    if not hold_dashboard:
        background_tasks.add_task(
            manager.broadcast,
            order_realtime_payload(
                dashboard_type,
                order,
                title=dashboard_title,
                message=dashboard_message,
                roles=dashboard_roles or ["admin", "restaurant"],
                sound=dashboard_sound,
                **extra,
            ),
        )
    user_id = str(order.get("user_id") or "").strip()
    if user_id:
        background_tasks.add_task(
            manager.broadcast,
            order_realtime_payload(
                customer_type,
                order,
                title=customer_title,
                message=customer_message,
                user_id=user_id,
                sound=customer_sound,
                **extra,
            ),
        )


def is_delivery_order_doc(order: dict[str, Any]) -> bool:
    return str(order.get("order_type") or "").strip().lower() == "delivery"


def is_paid_payment(order: dict[str, Any]) -> bool:
    payment = order.get("payment") or {}
    return (
        str(order.get("payment_status") or "").strip().lower() == "paid"
        or str(payment.get("payment_status") or "").strip().lower() == "paid"
    )


def is_online_bakong_payment(order: dict[str, Any]) -> bool:
    payment = order.get("payment") or {}
    method = str(order.get("payment_method") or "").strip().lower()
    provider = str(payment.get("provider") or "").strip().lower()
    collection_mode = str(payment.get("collection_mode") or "").strip().lower()
    return method == "bakong" or (provider == "bakong" and collection_mode != "delivery")


def should_wait_for_online_payment(order: dict[str, Any]) -> bool:
    return is_online_bakong_payment(order) and not is_paid_payment(order)


def reserve_new_order_notification(order: dict[str, Any], source: str) -> bool:
    order_id = str(order.get("_id") or order.get("id") or "").strip()
    if not order_id:
        return False

    now = now_iso()
    result = get_db().orders.update_one(
        {
            "_id": order_id,
            "restaurant_new_order_notified_at": {"$exists": False},
            "telegram_order_notified_at": {"$exists": False},
        },
        {
            "$set": {
                "restaurant_new_order_notified_at": now,
                "restaurant_new_order_notified_source": source,
                "updated_at": now,
            }
        },
    )
    if result.modified_count != 1:
        return False

    order["restaurant_new_order_notified_at"] = now
    order["restaurant_new_order_notified_source"] = source
    return True


def dispatch_new_order_notifications(
    background_tasks: BackgroundTasks,
    order: dict[str, Any],
    *,
    source: str = "order_created",
) -> bool:
    if should_wait_for_online_payment(order):
        return False
    if not reserve_new_order_notification(order, source):
        return False

    order_id = str(order.get("_id") or order.get("id"))
    order_code = order.get("order_code") or order_id
    customer_label = order.get("customer_name") or order.get("email") or "Customer"
    try:
        total = float(order.get("total") or 0)
    except (TypeError, ValueError):
        total = 0.0

    background_tasks.add_task(notify_new_order, order_id, source)
    add_order_realtime_tasks(
        background_tasks,
        order,
        dashboard_type="new_order",
        dashboard_title="New order",
        dashboard_message=f"Order {order_code} from {customer_label} total ${total:.2f}",
        customer_type="customer_order_created",
        customer_title="Order placed",
        customer_message=f"Order {order_code} has been received.",
        dashboard_roles=["admin", "restaurant"],
        dashboard_sound=True,
    )
    if is_delivery_order_doc(order):
        background_tasks.add_task(notify_unclaimed_delivery_order, order_id)
    return True


def order_driver_id(order: dict[str, Any]) -> str:
    return str(order.get("driver_id") or order.get("delivery_driver_id") or "").strip()


def unassigned_delivery_driver_conditions() -> list[dict[str, Any]]:
    return [
        {
            "$or": [
                {"driver_id": {"$exists": False}},
                {"driver_id": {"$in": [None, "", False]}},
            ]
        },
        {
            "$or": [
                {"delivery_driver_id": {"$exists": False}},
                {"delivery_driver_id": {"$in": [None, "", False]}},
            ]
        },
    ]


def unassigned_delivery_driver_query() -> dict[str, Any]:
    return {"$and": unassigned_delivery_driver_conditions()}


async def notify_unclaimed_delivery_order(order_id: str, delay_seconds: int = DELIVERY_UNCLAIMED_ALERT_SECONDS) -> None:
    await asyncio.sleep(delay_seconds)
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order or not is_delivery_order_doc(order):
        return
    if should_wait_for_online_payment(order):
        return
    if order_driver_id(order) or order.get("status") not in DELIVERY_ACCEPT_STATUSES:
        return

    now = now_iso()
    result = db.orders.update_one(
        {
            "_id": order_id,
            "status": {"$in": DELIVERY_ACCEPT_STATUSES},
            **unassigned_delivery_driver_query(),
            "delivery_unclaimed_alert_sent_at": {"$exists": False},
        },
        {"$set": {"delivery_unclaimed_alert_sent_at": now, "updated_at": now}},
    )
    if result.modified_count != 1:
        return

    order["delivery_unclaimed_alert_sent_at"] = now
    order_code = order.get("order_code", order_id)
    title = "Delivery មិនទាន់មានអ្នកទទួល"
    message = f"Order {order_code} មិនទាន់មានអ្នកដឹកទទួលក្នុង {delay_seconds} វិនាទី។ សូមពិនិត្យមើល។"
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": "",
        "order_id": order_id,
        "title": title,
        "message": message,
        "is_read": 0,
        "created_at": now,
    })
    await manager.broadcast(order_realtime_payload(
        "delivery_unclaimed",
        order,
        title=title,
        message=message,
        roles=["admin", "restaurant"],
        sound=True,
        unclaimed_seconds=delay_seconds,
    ))


def find_food_by_id(food_id: str) -> dict[str, Any] | None:
    db = get_db()
    queries: list[dict[str, Any]] = [{"_id": food_id}]

    try:
        queries.append({"_id": ObjectId(food_id)})
    except (InvalidId, TypeError):
        pass

    return db.foods.find_one({"$or": queries})


def emv_field(tag: str, value: str) -> str:
    return f"{tag}{len(value):02d}{value}"


def crc16_ccitt_false(value: str) -> str:
    crc = 0xFFFF
    for byte in value.encode("ascii"):
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return f"{crc:04X}"


def khqr_amount(amount: float, currency: str) -> str:
    if currency.upper() == "KHR":
        return str(int(round(amount)))
    return f"{amount:.2f}"


def calculate_delivery_fee(order_type: str, item_count: int, db: Any | None = None) -> float:
    if str(order_type or "").strip().lower() != "delivery" or item_count <= 0:
        return 0.0
    if db is None:
        db = get_db()
    free_item_count = app_setting_int(db, "free_delivery_item_count", FREE_DELIVERY_ITEM_COUNT)
    if free_item_count and item_count >= free_item_count:
        return 0.0
    return round(app_setting_float(db, "delivery_fee", DELIVERY_FEE), 2)


def free_delivery_pass_applies(db: Any, user_id: str | None, order_type: str, subtotal: float) -> bool:
    if str(order_type or "").strip().lower() != "delivery" or not user_id:
        return False
    if float(subtotal or 0) < monthly_free_delivery_min_order(db):
        return False
    user = db.users.find_one({"_id": user_id}) or {}
    expiry = parse_iso_datetime(user.get("free_delivery_pass_active_until"))
    return bool(expiry and expiry > datetime.now())


def coupon_is_active(coupon: dict[str, Any]) -> bool:
    today = date.today().isoformat()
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


def build_khqr_payload(order_code: str, amount: float) -> str:
    try:
        return KHQR(BAKONG_TOKEN).create_qr(
            account_id=BAKONG_MERCHANT,
            merchant_name=BAKONG_MERCHANT_NAME,
            merchant_city=BAKONG_MERCHANT_CITY,
            amount=amount,
            currency=BAKONG_CURRENCY,
            store_label="StarFoods",
            bill_number=order_code,
            terminal_label="Online",
            static=False,
        )
    except Exception:
        pass

    currency = BAKONG_CURRENCY.upper()
    currency_code = CURRENCY_CODES.get(currency, "840")

    merchant_account = emv_field("00", BAKONG_MERCHANT)
    additional_data = emv_field("01", order_code)

    payload = "".join([
        emv_field("00", "01"),
        emv_field("01", "12"),
        emv_field("29", merchant_account),
        emv_field("52", "5999"),
        emv_field("53", currency_code),
        emv_field("54", khqr_amount(amount, currency)),
        emv_field("58", "KH"),
        emv_field("59", BAKONG_MERCHANT_NAME[:25]),
        emv_field("60", BAKONG_MERCHANT_CITY[:15]),
        emv_field("62", additional_data),
        emv_field("99", str(int(time.time() * 1000))),
    ])

    payload_with_crc_tag = f"{payload}6304"
    return f"{payload_with_crc_tag}{crc16_ccitt_false(payload_with_crc_tag)}"


def build_bakong_payment(order_code: str, amount: float) -> dict[str, Any]:
    qr_payload = build_khqr_payload(order_code, amount)
    md5_hash = KHQR(BAKONG_TOKEN).generate_md5(qr_payload)

    return {
        "provider": "Bakong",
        "merchant": BAKONG_MERCHANT,
        "currency": BAKONG_CURRENCY,
        "amount": amount,
        "bakong_qr": qr_payload,
        "md5": md5_hash,
        "payment_status": "Pending",
    }


def clean_item_options(options: dict[str, Any] | None) -> dict[str, str]:
    cleaned: dict[str, str] = {}
    for key, value in (options or {}).items():
        clean_key = str(key or "").strip()[:60]
        clean_value = str(value or "").strip()[:80]
        if clean_key and clean_value:
            cleaned[clean_key] = clean_value
    return cleaned


def clean_item_addons(addons: list[Any] | None) -> tuple[list[dict[str, Any]], float]:
    rows: list[dict[str, Any]] = []
    total = 0.0
    for addon in addons or []:
        name = str(getattr(addon, "name", "") or "").strip()[:80]
        price = max(float(getattr(addon, "price", 0) or 0), 0.0)
        if not name:
            continue
        rows.append({"name": name, "price": round(price, 2)})
        total += price
    return rows, round(total, 2)


def is_pay_on_delivery_qr(payment_method: str, order_type: str) -> bool:
    normalized_method = str(payment_method or "").strip().lower()
    normalized_type = str(order_type or "").strip().lower()
    return normalized_type == "delivery" and normalized_method in {
        "cash",
        "pay on delivery qr",
        "pay on delivery",
        "delivery qr",
    }


def delivery_map_url(latitude: float | None, longitude: float | None) -> str:
    if latitude is None or longitude is None:
        return ""
    return f"https://www.google.com/maps?q={latitude:.6f},{longitude:.6f}"


def user_wallet_balance(db: Any, user_id: str | None) -> float:
    if not user_id:
        return 0.0
    user = db.users.find_one({"_id": user_id}) or {}
    return round(float(user.get("wallet_balance") or 0), 2)


def wallet_transaction(
    db: Any,
    user_id: str | None,
    amount: float,
    transaction_type: str,
    description: str,
    order_id: str = "",
    points: int = 0,
) -> None:
    if not user_id:
        return
    doc = {
        "_id": generate_object_id(),
        "user_id": user_id,
        "order_id": order_id,
        "type": transaction_type,
        "amount": round(float(amount or 0), 2),
        "description": description,
        "created_at": now_iso(),
    }
    if points:
        doc["points"] = int(points)
    db.wallet_transactions.insert_one(doc)


def write_order_audit(
    db: Any,
    order_id: str,
    action: str,
    *,
    actor_role: str = "System",
    actor_id: str = "",
    actor_name: str = "",
    message: str = "",
    details: dict[str, Any] | None = None,
) -> None:
    if not order_id or not action:
        return
    db.order_audit_logs.insert_one({
        "_id": generate_object_id(),
        "order_id": order_id,
        "action": action,
        "actor_role": actor_role,
        "actor_id": actor_id,
        "actor_name": actor_name,
        "message": message or action.replace("_", " ").title(),
        "details": details or {},
        "created_at": now_iso(),
    })


def award_loyalty_points(db: Any, user_id: str | None, order_id: str) -> int:
    if not user_id:
        return 0
    existing_transaction = db.wallet_transactions.find_one({
        "order_id": order_id,
        "type": "points_earned",
    })
    if existing_transaction:
        db.orders.update_one(
            {"_id": order_id},
            {
                "$set": {
                    "loyalty_points_awarded_at": existing_transaction.get("created_at") or now_iso(),
                    "loyalty_points_earned": int(existing_transaction.get("points") or loyalty_points_per_order(db)),
                }
            },
        )
        return 0

    order = db.orders.find_one({"_id": order_id}) or {}
    if order.get("loyalty_points_awarded_at"):
        return 0

    points = int(order.get("loyalty_points_pending") or loyalty_points_per_order(db))
    if points <= 0:
        return 0
    awarded_at = now_iso()
    result = db.orders.update_one(
        {
            "_id": order_id,
            "loyalty_points_awarded_at": {"$exists": False},
        },
        {
            "$set": {
                "loyalty_points_earned": points,
                "loyalty_points_awarded_at": awarded_at,
                "updated_at": awarded_at,
            }
        },
    )
    if result.modified_count != 1:
        return 0

    db.users.update_one(
        {"_id": user_id},
        {
            "$inc": {
                "loyalty_points": points,
                "loyalty_lifetime_points": points,
            },
            "$set": {"updated_at": awarded_at},
        },
    )
    wallet_transaction(
        db,
        user_id,
        0,
        "points_earned",
        f"Earned {points} points from order",
        order_id,
        points,
    )
    write_order_audit(
        db,
        order_id,
        "loyalty_points_awarded",
        actor_role="System",
        message=f"Awarded {points} loyalty points.",
        details={"points": points, "user_id": user_id},
    )
    return points


def payout_driver_tip(db: Any, order: dict[str, Any], order_id: str) -> float:
    tip_amount = round(float(order.get("tip_amount") or 0), 2)
    delivery_fee = round(float(order.get("delivery_fee") or 0), 2)
    total_earnings = tip_amount + delivery_fee
    
    if total_earnings <= 0 or order.get("tip_paid_at"):
        return 0.0

    driver_id = order_driver_id(order)
    driver_email = str(order.get("driver_email") or "").strip()
    if not driver_id and driver_email:
        driver = db.users.find_one({"email": driver_email}) or {}
        driver_id = str(driver.get("_id") or "")
    if not driver_id:
        return 0.0

    driver_user = db.users.find_one({"_id": driver_id}) or {}
    if not driver_user and driver_email:
        driver_user = db.users.find_one({"email": driver_email}) or {}
        driver_id = str(driver_user.get("_id") or driver_id)
    driver_doc = db.drivers.find_one({"_id": driver_id}) or {}
    if not driver_user and not driver_doc:
        return 0.0

    now = now_iso()
    result = db.orders.update_one(
        {
            "_id": order_id,
            "$or": [
                {"tip_paid_at": {"$exists": False}},
                {"tip_paid_at": ""},
                {"tip_paid_at": None},
            ],
        },
        {
            "$set": {
                "tip_paid_at": now,
                "tip_paid_to_driver_id": driver_id,
                "updated_at": now,
            }
        },
    )
    if result.modified_count != 1:
        return 0.0

    if driver_user:
        db.users.update_one(
            {"_id": driver_id},
            {
                "$inc": {
                    "wallet_balance": total_earnings,
                    "driver_tip_total": tip_amount,
                    "driver_delivery_total": delivery_fee,
                },
                "$set": {"updated_at": now},
            },
        )
    if driver_doc:
        db.drivers.update_one(
            {"_id": driver_id},
            {
                "$inc": {
                    "wallet_balance": total_earnings,
                    "tips_earned": tip_amount,
                },
                "$set": {"updated_at": now},
            },
        )

    if tip_amount > 0:
        wallet_transaction(
            db,
            driver_id,
            tip_amount,
            "driver_tip",
            f"Driver tip from order {order.get('order_code', order_id)}",
            order_id,
        )
    if delivery_fee > 0:
        wallet_transaction(
            db,
            driver_id,
            delivery_fee,
            "driver_delivery_fee",
            f"Delivery fee from order {order.get('order_code', order_id)}",
            order_id,
        )
        
    write_order_audit(
        db,
        order_id,
        "driver_paid",
        actor_role="System",
        actor_id=driver_id,
        actor_name=order.get("driver_name") or driver_email or "Driver",
        message=f"Paid ${total_earnings:.2f} to driver (Tip: ${tip_amount:.2f}, Fee: ${delivery_fee:.2f}).",
        details={"driver_id": driver_id, "tip_amount": tip_amount, "delivery_fee": delivery_fee, "total": total_earnings},
    )
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": driver_id,
        "order_id": order_id,
        "title": "Delivery Earnings Received",
        "message": f"You received ${total_earnings:.2f} for completing order {order.get('order_code', order_id)}.",
        "is_read": 0,
        "created_at": now,
    })
    return total_earnings


def order_points_were_awarded(db: Any, order: dict[str, Any], order_id: str) -> bool:
    if order.get("loyalty_points_awarded_at"):
        return True
    return bool(db.wallet_transactions.find_one({"order_id": order_id, "type": "points_earned"}))


def get_order_with_items(order_id: str) -> dict[str, Any]:
    db = get_db()

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    attach_order_details(order)

    return serialize_doc(order)


def attach_order_details(order: dict[str, Any]) -> dict[str, Any]:
    db = get_db()
    order_id = str(order["_id"])
    order["items"] = serialize_docs(list(db.order_items.find({"order_id": order_id})))
    order["audit_logs"] = serialize_docs(
        list(db.order_audit_logs.find({"order_id": order_id}).sort("created_at", 1))
    )

    user_id = order.get("user_id")
    if user_id:
        user = db.users.find_one({"_id": str(user_id)})
        if user:
            order["customer_email"] = order.get("email") or user.get("email", "")
            order["customer_phone"] = order.get("phone") or user.get("phone", "")
            if not order.get("customer_name"):
                order["customer_name"] = user.get("name", "")

    order["customer_email"] = order.get("customer_email") or order.get("email", "")
    order["customer_phone"] = order.get("customer_phone") or order.get("phone", "")
    return order


def apply_cancel_side_effects(db: Any, order: dict[str, Any], order_id: str, *, cancelled_by: str) -> dict[str, Any]:
    for item in db.order_items.find({"order_id": order_id}):
        food = find_food_by_id(str(item.get("food_id", "")))
        if food:
            db.foods.update_one(
                {"_id": food["_id"]},
                {"$inc": {"stock": int(item.get("qty", 0))}},
            )

    now = now_iso()
    update_data: dict[str, Any] = {
        "status": "Cancelled",
        "cancelled_at": now,
        "cancelled_by": cancelled_by,
        "cancellation_request_status": "Approved" if order.get("cancellation_request_status") == "Pending" else "",
        "updated_at": now,
    }
    if is_online_bakong_payment(order) and is_paid_payment(order):
        update_data.update({
            "payment_status": "Refunded",
            "payment.payment_status": "Refunded",
            "payment.refunded_at": now,
            "payment.refund_note": f"Order cancelled by {cancelled_by}. Refund marked by system.",
        })

    db.orders.update_one({"_id": order_id}, {"$set": update_data})
    write_order_audit(
        db,
        order_id,
        "order_cancelled",
        actor_role=cancelled_by,
        actor_name=cancelled_by,
        message=f"Order cancelled by {cancelled_by}.",
        details={
            "previous_status": order.get("status"),
            "payment_status": update_data.get("payment_status", order.get("payment_status")),
        },
    )

    user_id = order.get("user_id")
    if user_id and order.get("payment_method") == "Wallet":
        refund_amount = round(float(order.get("wallet_balance_used") or 0), 2)
        if refund_amount <= 0 and order.get("payment_status") == "Paid" and not order.get("wallet_points_used"):
            refund_amount = round(float(order.get("total") or 0), 2)
        if refund_amount > 0:
            db.users.update_one(
                {"_id": user_id},
                {
                    "$inc": {"wallet_balance": refund_amount},
                    "$set": {"updated_at": now_iso()},
                },
            )
            wallet_transaction(
                db,
                user_id,
                refund_amount,
                "refund",
                f"Refund for cancelled order {order.get('order_code', order_id)}",
                order_id,
            )

    used_points = int(order.get("wallet_points_used") or 0)
    if user_id and used_points > 0:
        db.users.update_one(
            {"_id": user_id},
            {
                "$inc": {"loyalty_points": used_points},
                "$set": {"updated_at": now_iso()},
            },
        )
        wallet_transaction(
            db,
            user_id,
            round(used_points / points_per_dollar(db), 2),
            "points_refunded",
            f"Refunded {used_points} points from cancelled order {order.get('order_code', order_id)}",
            order_id,
            used_points,
        )

    points = int(order.get("loyalty_points_earned") or 0)
    if user_id and points > 0 and order_points_were_awarded(db, order, order_id):
        db.users.update_one(
            {"_id": user_id},
            {
                "$inc": {"loyalty_points": -points},
                "$set": {"updated_at": now_iso()},
            },
        )
        wallet_transaction(
            db,
            user_id,
            0,
            "points_reversed",
            f"Reversed points from cancelled order {order.get('order_code', order_id)}",
            order_id,
            -points,
        )

    return {**order, **update_data}


def apply_failure_refund_side_effects(
    db: Any,
    order: dict[str, Any],
    order_id: str,
    *,
    refunded_by: str,
    note: str = "",
) -> dict[str, Any]:
    if order.get("delivery_failure_refunded_at") or str(order.get("payment_status") or "").lower() == "refunded":
        return {
            "delivery_failure_admin_status": "Refunded",
            "delivery_failure_admin_note": note,
            "delivery_failure_admin_action_at": now_iso(),
            "delivery_failure_admin_action_by": refunded_by,
        }

    now = now_iso()
    update_data: dict[str, Any] = {
        "delivery_failure_admin_status": "Refunded",
        "delivery_failure_admin_note": note,
        "delivery_failure_admin_action_at": now,
        "delivery_failure_admin_action_by": refunded_by,
        "delivery_failure_refunded_at": now,
        "delivery_failure_refunded_by": refunded_by,
        "updated_at": now,
    }
    if is_paid_payment(order) or order.get("payment_method") == "Wallet":
        update_data.update({
            "payment_status": "Refunded",
            "payment.payment_status": "Refunded",
            "payment.refunded_at": now,
            "payment.refund_note": note or f"Delivery failure refund by {refunded_by}.",
        })

    user_id = order.get("user_id")
    if user_id and order.get("payment_method") == "Wallet":
        refund_amount = round(float(order.get("wallet_balance_used") or 0), 2)
        if refund_amount > 0:
            db.users.update_one(
                {"_id": user_id},
                {"$inc": {"wallet_balance": refund_amount}, "$set": {"updated_at": now}},
            )
            wallet_transaction(
                db,
                user_id,
                refund_amount,
                "refund",
                f"Refund for failed delivery {order.get('order_code', order_id)}",
                order_id,
            )

        used_points = int(order.get("wallet_points_used") or 0)
        if used_points > 0:
            db.users.update_one(
                {"_id": user_id},
                {"$inc": {"loyalty_points": used_points}, "$set": {"updated_at": now}},
            )
            wallet_transaction(
                db,
                user_id,
                round(used_points / points_per_dollar(db), 2),
                "points_refunded",
                f"Refunded {used_points} points from failed delivery {order.get('order_code', order_id)}",
                order_id,
                used_points,
            )

    points = int(order.get("loyalty_points_earned") or 0)
    if user_id and points > 0 and order_points_were_awarded(db, order, order_id):
        db.users.update_one(
            {"_id": user_id},
            {"$inc": {"loyalty_points": -points}, "$set": {"updated_at": now}},
        )
        wallet_transaction(
            db,
            user_id,
            0,
            "points_reversed",
            f"Reversed points from failed delivery {order.get('order_code', order_id)}",
            order_id,
            -points,
        )
        update_data["loyalty_points_earned"] = 0

    db.orders.update_one({"_id": order_id}, {"$set": update_data})
    return update_data


async def save_delivery_upload(photo: UploadFile) -> str:
    if not photo or not photo.filename:
        raise HTTPException(status_code=400, detail="Photo is required")

    content_type = (photo.content_type or "").lower()
    if content_type and not content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Only image uploads are allowed")

    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    extension = photo.filename.rsplit(".", 1)[-1].lower() if "." in photo.filename else "jpg"
    unique_filename = f"delivery-{uuid.uuid4().hex}.{extension}"
    file_path = UPLOADS_DIR / unique_filename
    with file_path.open("wb") as buffer:
        shutil.copyfileobj(photo.file, buffer)
    return f"/uploads/{unique_filename}"


@router.get("")
def list_orders(
    status_filter: Optional[str] = None,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = get_db()

    query: dict[str, Any] = {}

    if status_filter:
        query["status"] = status_filter
    role = normalize_role(current_user.get("role_name"))
    current_user_id = str(current_user.get("_id") or "")
    if role == "customer":
        query["user_id"] = current_user_id
    elif role in {"delivery", "delivery staff", "driver"}:
        query["order_type"] = {"$regex": "^delivery$", "$options": "i"}
        query["$or"] = [
            {"driver_id": current_user_id},
            {"delivery_driver_id": current_user_id},
            *unassigned_delivery_driver_conditions(),
        ]
    elif role not in {"admin", "restaurant", "restaurant owner", "staff"}:
        raise HTTPException(status_code=403, detail="You do not have permission to view orders")

    rows = list(db.orders.find(query).sort("created_at", DESCENDING))

    for row in rows:
        attach_order_details(row)

    return {
        "success": True,
        "orders": serialize_docs(rows),
    }


@router.get("/delivery-failures", dependencies=[Depends(require_management)])
def list_delivery_failures() -> dict[str, Any]:
    db = get_db()
    rows = list(
        db.orders.find({
            "$or": [
                {"status": "Delivery Failed"},
                {"delivery_failed_at": {"$exists": True}},
            ]
        }).sort("delivery_failed_at", DESCENDING)
    )

    for row in rows:
        attach_order_details(row)
        user_id = row.get("user_id")
        row["customer_failed_delivery_count"] = 0
        if user_id:
            user = db.users.find_one({"_id": str(user_id)})
            if user:
                row["customer_failed_delivery_count"] = int(user.get("failed_delivery_count") or 0)

    return {
        "success": True,
        "orders": serialize_docs(rows),
    }


@router.get("/user/{user_id}")
def list_user_orders(user_id: str, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if str(current_user.get("_id")) != user_id and normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "staff"}:
        raise HTTPException(status_code=403, detail="You can only view your own orders")
    db = get_db()

    rows = list(
        db.orders.find({"user_id": user_id}).sort("created_at", DESCENDING)
    )

    for row in rows:
        attach_order_details(row)

    return {
        "success": True,
        "orders": serialize_docs(rows),
    }


@router.get("/driver/{driver_id}")
def list_driver_orders(driver_id: str, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if str(current_user.get("_id")) != driver_id and normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "staff"}:
        raise HTTPException(status_code=403, detail="You can only view your own delivery orders")
    db = get_db()
    driver_id = str(driver_id or "").strip()

    driver_matches: list[dict[str, Any]] = []
    if driver_id:
        driver_matches = [
            {"driver_id": driver_id},
            {"delivery_driver_id": driver_id},
            {"driver_email": driver_id},
        ]

    unassigned_delivery_match = {
        "$and": [
            {"status": {"$in": DELIVERY_DRIVER_VISIBLE_STATUSES}},
            *unassigned_delivery_driver_conditions(),
        ]
    }

    rows = list(
        db.orders.find({
            "order_type": {"$regex": "^delivery$", "$options": "i"},
            "status": {"$nin": DELIVERY_TERMINAL_STATUSES},
            "$or": [
                *driver_matches,
                unassigned_delivery_match,
            ]
        }).sort("created_at", DESCENDING)
    )

    for row in rows:
        if not order_driver_id(row) and str(row.get("status") or "") in {"Out for Delivery", "Delivering"}:
            row["driver_original_status"] = row.get("status")
            row["status"] = "Ready"
        attach_order_details(row)

    return {
        "success": True,
        "orders": serialize_docs(rows),
    }


@router.get("/code/{order_code}")
def get_order_by_code(order_code: str) -> dict[str, Any]:
    db = get_db()

    order = db.orders.find_one({"order_code": order_code})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    order_id = str(order["_id"])
    attach_order_details(order)

    return {
        "success": True,
        "order": serialize_doc(order),
    }


@router.get("/{order_id}")
def get_order(order_id: str) -> dict[str, Any]:
    return {
        "success": True,
        "order": get_order_with_items(order_id),
    }


def create_order_transaction_body(
    payload: OrderCreate,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()

    if not payload.items:
        raise HTTPException(
            status_code=400,
            detail="Order must have at least one item",
        )

    total = 0.0
    item_count = 0
    item_docs = []
    coupon_code = str(payload.coupon_code or "").strip().upper()

    for item in payload.items:
        if item.qty <= 0:
            raise HTTPException(
                status_code=400,
                detail="Quantity must be greater than 0",
            )

        food = find_food_by_id(item.food_id)
        if not food:
            raise HTTPException(
                status_code=404,
                detail=f"Food {item.food_id} not found",
            )

        if int(food.get("stock", 0)) < item.qty:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock for {food['name']}",
            )

        base_price = float(food["price"])
        addons, addon_total = clean_item_addons(item.addons)
        options = clean_item_options(item.options)
        variation = str(item.variation or "").strip()[:80]
        price = round(base_price + addon_total, 2)
        line_total = price * item.qty
        total += line_total
        item_count += item.qty

        item_docs.append({
            "_id": generate_object_id(),
            "_food_mongo_id": food["_id"],
            "food_id": item.food_id,
            "food_name": food["name"],
            "qty": item.qty,
            "base_price": base_price,
            "price": price,
            "option_total": addon_total,
            "variation": variation,
            "options": options,
            "addons": addons,
            "subtotal": line_total,
        })

    discount = 0.0

    if coupon_code:
        coupon = db.coupons.find_one({"code": coupon_code})

        if not coupon or not coupon_is_active(coupon):
            raise HTTPException(status_code=400, detail="Coupon is invalid or inactive")

        min_order = float(coupon.get("min_order", 0))
        if total < min_order:
            raise HTTPException(status_code=400, detail=f"Coupon requires minimum order ${min_order:.2f}")

        if coupon["discount_type"] == "Percent":
            discount = total * float(coupon["discount_value"]) / 100

            if coupon.get("max_discount"):
                discount = min(discount, float(coupon["max_discount"]))
        else:
            discount = float(coupon["discount_value"])

        discount = min(discount, total)

    normalized_order_type = str(payload.order_type or "Delivery").strip() or "Delivery"
    is_delivery_order = normalized_order_type.lower() == "delivery"
    free_pass_applied = free_delivery_pass_applies(db, payload.user_id, normalized_order_type, total)
    delivery_fee = 0.0 if free_pass_applied else calculate_delivery_fee(normalized_order_type, item_count, db)
    tip_amount = max(round(float(payload.tip_amount or 0), 2), 0.0)
    if tip_amount > 100:
        raise HTTPException(status_code=400, detail="Driver tip is too high")
    if not is_delivery_order:
        tip_amount = 0.0
    table_number = str(payload.table_number or "").strip()[:30]
    pickup_time = str(payload.pickup_time or "").strip()[:30]
    total_before_wallet = round(max(total - discount + delivery_fee + tip_amount, 0), 2)
    final_total = total_before_wallet
    wallet_points_used = 0
    wallet_points_discount = 0.0
    wallet_balance_used = 0.0
    order_code = generate_order_code()
    order_id = generate_object_id()
    map_url = (payload.delivery_map_url or "").strip() or delivery_map_url(
        payload.delivery_latitude,
        payload.delivery_longitude,
    )

    normalized_payment_method = str(payload.payment_method or "").strip()
    payment_status = payload.payment_status
    pay_on_delivery_qr = is_pay_on_delivery_qr(payload.payment_method, normalized_order_type)

    if payload.user_id and pay_on_delivery_qr:
        user = db.users.find_one({"_id": payload.user_id}) or {}
        failed_count = int(user.get("failed_delivery_count") or 0)
        if failed_count >= cod_failed_limit(db):
            raise HTTPException(status_code=400, detail=COD_RESTRICTED_MESSAGE)

    if normalized_payment_method == "Wallet":
        if not payload.user_id:
            raise HTTPException(status_code=400, detail="Login is required to pay with wallet")
        user = db.users.find_one({"_id": payload.user_id})
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        requested_points = max(int(payload.wallet_points_used or 0), 0)
        available_points = int(user.get("loyalty_points") or 0)
        exchange_rate = points_per_dollar(db)
        max_points_for_order = int(round(total_before_wallet * exchange_rate))
        wallet_points_used = min(requested_points, available_points, max_points_for_order)
        wallet_points_discount = round(wallet_points_used / exchange_rate, 2)

        remaining_after_points = round(max(total_before_wallet - wallet_points_discount, 0), 2)
        wallet_balance = round(float(user.get("wallet_balance") or 0), 2)
        wallet_balance_used = round(min(wallet_balance, remaining_after_points), 2)
        final_total = round(max(remaining_after_points - wallet_balance_used, 0), 2)

        if total_before_wallet > 0 and wallet_points_used <= 0 and wallet_balance_used <= 0:
            raise HTTPException(status_code=400, detail="Wallet balance or points is required")

        payment_status = "Paid" if final_total <= 0 else "Pending"
    elif normalized_payment_method == "Bakong" or pay_on_delivery_qr:
        payment_status = "Pending"

    loyalty_points_pending = loyalty_points_per_order(db) if payload.user_id else 0

    order_doc = {
        "_id": order_id,
        "order_code": order_code,
        "user_id": payload.user_id,
        "email": payload.email,
        "customer_name": payload.customer_name,
        "phone": payload.phone,
        "address": payload.address,
        "delivery_latitude": payload.delivery_latitude,
        "delivery_longitude": payload.delivery_longitude,
        "delivery_map_url": map_url,
        "order_type": normalized_order_type,
        "payment_method": normalized_payment_method,
        "payment_status": payment_status,
        "subtotal": round(total, 2),
        "discount": round(discount, 2),
        "delivery_fee": round(delivery_fee, 2),
        "free_delivery_pass_applied": free_pass_applied,
        "free_delivery_pass_min_order": monthly_free_delivery_min_order(db),
        "tip_amount": tip_amount,
        "table_number": table_number,
        "pickup_time": pickup_time,
        "total_before_wallet": total_before_wallet,
        "wallet_points_used": wallet_points_used,
        "wallet_points_discount": wallet_points_discount,
        "wallet_balance_used": wallet_balance_used,
        "total": final_total,
        "status": "Pending",
        "coupon_code": coupon_code,
        "loyalty_points_pending": loyalty_points_pending,
        "loyalty_points_earned": 0,
        "created_at": now_iso(),
        "updated_at": now_iso(),
    }

    if normalized_payment_method == "Bakong":
        order_doc["payment"] = build_bakong_payment(order_code, final_total)
    elif pay_on_delivery_qr:
        order_doc["payment"] = build_bakong_payment(order_code, final_total)
        order_doc["payment"]["provider"] = "Pay on Delivery QR"
        order_doc["payment"]["collection_mode"] = "Delivery"
        order_doc["payment"]["display_label"] = "ABA / Wing / Bakong QR"
    elif normalized_payment_method == "Wallet":
        order_doc["payment"] = {
            "provider": "Wallet",
            "amount": round(wallet_points_discount + wallet_balance_used, 2),
            "points_used": wallet_points_used,
            "points_discount": wallet_points_discount,
            "wallet_balance_used": wallet_balance_used,
            "remaining_amount": final_total,
            "payment_status": payment_status,
        }
        if payment_status == "Paid":
            order_doc["payment"]["paid_at"] = now_iso()

    db.orders.insert_one(order_doc)
    write_order_audit(
        db,
        order_id,
        "order_created",
        actor_role="Customer",
        actor_id=str(payload.user_id or ""),
        actor_name=payload.customer_name or payload.email or "Customer",
        message=f"Order {order_code} was created.",
        details={
            "total": final_total,
            "payment_method": normalized_payment_method,
            "payment_status": payment_status,
            "item_count": item_count,
        },
    )
    if coupon_code:
        db.coupons.update_one({"code": coupon_code}, {"$inc": {"usage_count": 1}, "$set": {"updated_at": now_iso()}})

    for item_doc in item_docs:
        item_doc["order_id"] = order_id
        food_mongo_id = item_doc.pop("_food_mongo_id")
        db.order_items.insert_one(item_doc)

        db.foods.update_one(
            {"_id": food_mongo_id},
            {"$inc": {"stock": -item_doc["qty"]}},
        )

    if wallet_points_used and payload.user_id:
        db.users.update_one(
            {"_id": payload.user_id},
            {
                "$inc": {"loyalty_points": -wallet_points_used},
                "$set": {"updated_at": now_iso()},
            },
        )
        wallet_transaction(
            db,
            payload.user_id,
            -wallet_points_discount,
            "points_used",
            f"Used {wallet_points_used} points on order {order_code}",
            order_id,
            -wallet_points_used,
        )

    if wallet_balance_used and payload.user_id:
        db.users.update_one(
            {"_id": payload.user_id},
            {
                "$inc": {"wallet_balance": -wallet_balance_used},
                "$set": {"updated_at": now_iso()},
            },
        )
        wallet_transaction(
            db,
            payload.user_id,
            -wallet_balance_used,
            "payment",
            f"Paid order {order_code} with wallet",
            order_id,
        )

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": payload.user_id,
        "order_id": order_id,
        "title": "Order Placed",
        "message": f"Your order {order_code} has been placed successfully.",
        "is_read": 0,
        "created_at": now_iso(),
    })
    if should_wait_for_online_payment(order_doc):
        return {
            "success": True,
            "message": "Order created successfully. Restaurant will be notified after payment is confirmed.",
            "order": get_order_with_items(order_id),
        }

    if not should_wait_for_online_payment(order_doc):
        reserve_new_order_notification(order_doc, "order_created")
    background_tasks.add_task(notify_new_order, order_id)
    add_order_realtime_tasks(
        background_tasks,
        order_doc,
        dashboard_type="new_order",
        dashboard_title="មានការបញ្ជាទិញថ្មី",
        dashboard_message=f"Order {order_code} ពី {payload.customer_name or payload.email or 'Customer'} សរុប ${final_total:.2f}",
        customer_type="customer_order_created",
        customer_title="ការបញ្ជាទិញបានជោគជ័យ",
        customer_message=f"Order {order_code} ត្រូវបានទទួលរួចរាល់។",
        dashboard_roles=["admin", "restaurant"],
        dashboard_sound=True,
    )
    if is_delivery_order_doc(order_doc):
        background_tasks.add_task(notify_unclaimed_delivery_order, order_id)
    
    if payment_status == "Paid":
        background_tasks.add_task(notify_payment_paid, order_id, "order_created")

    return {
        "success": True,
        "message": "Order created successfully",
        "order": get_order_with_items(order_id),
    }


@router.post("")
def create_order(
    payload: OrderCreate,
    background_tasks: BackgroundTasks,
    current_user: dict[str, Any] | None = Depends(get_optional_user),
) -> dict[str, Any]:
    if payload.user_id and (not current_user or str(current_user.get("_id")) != str(payload.user_id)):
        raise HTTPException(status_code=403, detail="The order user does not match the authenticated account")
    return run_in_transaction(lambda: create_order_transaction_body(payload, background_tasks))


@router.patch("/{order_id}/status", dependencies=[Depends(require_roles("admin", "restaurant", "staff", "delivery", "delivery staff", "driver"))])
def update_order_status(
    order_id: str,
    payload: OrderStatusUpdate,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()

    if payload.status not in ORDER_STATUSES:
        raise HTTPException(
            status_code=400,
            detail="Invalid order status",
        )

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    if order["status"] == "Cancelled":
        raise HTTPException(
            status_code=400,
            detail="Cancelled order cannot be updated",
        )

    if payload.status == "Cancelled":
        updated_order = apply_cancel_side_effects(db, order, order_id, cancelled_by="Admin")
        db.notifications.insert_one({
            "_id": generate_object_id(),
            "user_id": order.get("user_id"),
            "order_id": order_id,
            "title": "Order Cancelled",
            "message": f"Your order {order['order_code']} has been cancelled.",
            "is_read": 0,
            "created_at": now_iso(),
        })
        add_order_realtime_tasks(
            background_tasks,
            updated_order,
            dashboard_type="order_cancelled",
            dashboard_title="Order cancelled",
            dashboard_message=f"Order {order['order_code']} was cancelled.",
            customer_type="order_cancelled",
            customer_title="Order cancelled",
            customer_message=f"Order {order['order_code']} was cancelled.",
            dashboard_roles=["admin", "restaurant", "delivery"],
        )
        return {
            "success": True,
            "message": "Order cancelled, stock restored, and refund marked when applicable.",
            "order": get_order_with_items(order_id),
        }

    if payload.status == "Delivery Failed":
        raise HTTPException(
            status_code=400,
            detail="Use the delivery failed action with a reason after the waiting timer ends.",
        )

    now = now_iso()
    update_data: dict[str, Any] = {
        "status": payload.status,
        "updated_at": now,
    }
    if payload.status == "Arrived":
        arrival_time = order.get("arrival_time") or now
        waiting_started_at = order.get("waiting_started_at") or arrival_time
        waiting_deadline_at = order.get("waiting_deadline_at") or future_iso(delivery_wait_seconds(db))
        update_data.update({
            "arrival_time": arrival_time,
            "waiting_started_at": waiting_started_at,
            "waiting_deadline_at": waiting_deadline_at,
            "delivery_arrival_notified_at": now,
        })
    elif payload.status in {"Delivered", "Completed"}:
        update_data["delivered_at"] = now

    db.orders.update_one(
        {"_id": order_id},
        {"$set": update_data},
    )
    write_order_audit(
        db,
        order_id,
        "status_updated",
        actor_role="Admin",
        actor_name="Admin",
        message=f"Status changed from {order.get('status')} to {payload.status}.",
        details={"from": order.get("status"), "to": payload.status},
    )

    points_awarded = 0
    tip_paid = 0.0
    if payload.status in {"Delivered", "Completed"}:
        points_awarded = award_loyalty_points(db, order.get("user_id"), order_id)
        tip_paid = payout_driver_tip(db, {**order, **update_data}, order_id)

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Order Status Updated",
        "message": f"Your order {order['order_code']} is now {payload.status}.",
        "is_read": 0,
        "created_at": now_iso(),
    })
    if points_awarded:
        db.notifications.insert_one({
            "_id": generate_object_id(),
            "user_id": order.get("user_id"),
            "order_id": order_id,
            "title": "Loyalty Points Earned",
            "message": f"You earned {points_awarded} points from order {order['order_code']}.",
            "is_read": 0,
            "created_at": now_iso(),
        })
    if tip_paid:
        db.notifications.insert_one({
            "_id": generate_object_id(),
            "user_id": order.get("user_id"),
            "order_id": order_id,
            "title": "Driver Tip Paid",
            "message": f"Your ${tip_paid:.2f} driver tip was sent to the delivery staff.",
            "is_read": 0,
            "created_at": now_iso(),
        })
    if payload.status in {"Delivered", "Completed"}:
        background_tasks.add_task(send_order_status_email, order_id, payload.status)
        
    updated_order = {**order, **update_data}
    if points_awarded:
        updated_order["loyalty_points_earned"] = points_awarded
        updated_order["loyalty_points_awarded_at"] = now_iso()
    if tip_paid:
        updated_order["tip_paid_at"] = now_iso()
    customer_message = f"Order {order['order_code']} បានប្ដូរស្ថានភាពទៅ {payload.status}។"
    if payload.status == "Arrived":
        customer_message = f"Your delivery for order {order['order_code']} has arrived. Please receive your food within {delivery_wait_minutes(db)} minutes."
    if payload.status == "Delivered":
        customer_message = f"Order {order['order_code']} បានដឹកជូនដល់ទីតាំងរបស់អ្នកហើយ។"
    customer_sound = payload.status in {"Arrived", "Delivered", "Completed"}
    dashboard_sound = payload.status == "Out for Delivery"
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="order_updated",
        dashboard_title="Order បានប្ដូរស្ថានភាព",
        dashboard_message=f"Order {order['order_code']} ឥឡូវជា {payload.status}",
        customer_type="order_updated",
        customer_title="ស្ថានភាព Order បានផ្លាស់ប្ដូរ",
        customer_message=customer_message,
        dashboard_roles=["admin", "restaurant", "delivery"],
        dashboard_sound=dashboard_sound,
        customer_sound=customer_sound,
    )

    return {
        "success": True,
        "message": "Order status updated successfully",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/accept-delivery")
def accept_delivery_order(
    order_id: str,
    payload: DeliveryAcceptRequest,
    background_tasks: BackgroundTasks,
    current_user: dict[str, Any] = Depends(require_roles("delivery", "delivery staff", "driver")),
) -> dict[str, Any]:
    db = get_db()
    driver_id = payload.driver_id.strip()
    if driver_id != str(current_user.get("_id") or ""):
        raise HTTPException(status_code=403, detail="Driver identity does not match the access token")
    if not driver_id:
        raise HTTPException(status_code=400, detail="Driver login is required")

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if str(order.get("order_type", "")).strip().lower() != "delivery":
        raise HTTPException(status_code=400, detail="Only delivery orders can be accepted")

    current_driver_id = order_driver_id(order)
    if current_driver_id:
        if current_driver_id == driver_id:
            return {
                "success": True,
                "message": "You already accepted this order",
                "order": get_order_with_items(order_id),
            }
        raise HTTPException(status_code=409, detail="Order was already taken by another delivery staff")

    if order.get("status") not in DELIVERY_ACCEPT_STATUSES:
        raise HTTPException(status_code=400, detail="Order is not available for delivery now")

    now = now_iso()
    update_data = {
        "driver_id": driver_id,
        "driver_name": payload.driver_name.strip(),
        "driver_email": payload.driver_email.strip(),
        "delivery_accepted_at": now,
        "updated_at": now,
    }
    result = db.orders.update_one(
        {
            "_id": order_id,
            "status": {"$in": DELIVERY_ACCEPT_STATUSES},
            **unassigned_delivery_driver_query(),
        },
        {"$set": update_data},
    )

    if result.modified_count != 1:
        latest = db.orders.find_one({"_id": order_id}) or {}
        latest_driver_id = order_driver_id(latest)
        if latest_driver_id == driver_id:
            return {
                "success": True,
                "message": "You already accepted this order",
                "order": get_order_with_items(order_id),
            }
        if latest_driver_id:
            raise HTTPException(status_code=409, detail="Order was already taken by another delivery staff")
        raise HTTPException(status_code=409, detail="Order is no longer available")

    driver_label = payload.driver_name.strip() or payload.driver_email.strip() or "Delivery staff"
    write_order_audit(
        db,
        order_id,
        "delivery_accepted",
        actor_role="Delivery",
        actor_id=driver_id,
        actor_name=driver_label,
        message=f"{driver_label} accepted the delivery order.",
        details={"driver_id": driver_id},
    )
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Delivery Accepted",
        "message": f"{driver_label} accepted order {order.get('order_code', order_id)}.",
        "is_read": 0,
        "created_at": now,
    })
    updated_order = {**order, **update_data}
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="delivery_accepted",
        dashboard_title="អ្នកដឹកបានទទួល Order",
        dashboard_message=f"{driver_label} បានទទួល order {order.get('order_code', order_id)}។",
        customer_type="delivery_accepted",
        customer_title="អ្នកដឹកបានទទួល Order របស់អ្នក",
        customer_message=f"{driver_label} កំពុងរៀបចំដឹក order {order.get('order_code', order_id)}។",
        dashboard_roles=["admin", "restaurant", "delivery"],
        driver_id=driver_id,
        driver_name=driver_label,
    )

    return {
        "success": True,
        "message": "Order accepted successfully",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/arrived", dependencies=[Depends(require_roles("delivery", "delivery staff", "driver"))])
def mark_delivery_arrived(
    order_id: str,
    payload: DeliveryArrivedRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if not is_delivery_order_doc(order):
        raise HTTPException(status_code=400, detail="Only delivery orders can be marked arrived")

    driver_id = payload.driver_id.strip()
    assigned_driver_id = order_driver_id(order)
    if driver_id and assigned_driver_id and driver_id != assigned_driver_id:
        raise HTTPException(status_code=403, detail="This order belongs to another delivery staff")
    if order.get("status") not in {"Out for Delivery", "Delivering", "Arrived"}:
        raise HTTPException(status_code=400, detail="Order must be out for delivery before arrival")

    now = now_iso()
    arrival_time = order.get("arrival_time") or now
    update_data = {
        "status": "Arrived",
        "arrival_time": arrival_time,
        "waiting_started_at": order.get("waiting_started_at") or arrival_time,
        "waiting_deadline_at": order.get("waiting_deadline_at") or future_iso(delivery_wait_seconds(db)),
        "delivery_arrival_notified_at": now,
        "updated_at": now,
    }
    db.orders.update_one({"_id": order_id}, {"$set": update_data})
    wait_minutes = delivery_wait_minutes(db)
    write_order_audit(
        db,
        order_id,
        "delivery_arrived",
        actor_role="Delivery",
        actor_id=driver_id,
        actor_name=order.get("driver_name") or "Delivery staff",
        message=f"Driver arrived and waiting timer started for {wait_minutes} minutes.",
        details={"driver_id": driver_id, "waiting_deadline_at": update_data["waiting_deadline_at"]},
    )

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Delivery Arrived",
        "message": f"Your delivery for order {order.get('order_code', order_id)} has arrived. Please receive it within {wait_minutes} minutes.",
        "is_read": 0,
        "created_at": now,
    })
    updated_order = {**order, **update_data}
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="delivery_arrived",
        dashboard_title="Delivery arrived",
        dashboard_message=f"Driver arrived for order {order.get('order_code', order_id)}.",
        customer_type="delivery_arrived",
        customer_title="Your delivery has arrived",
        customer_message=f"Your delivery for order {order.get('order_code', order_id)} has arrived. Please receive your food within {wait_minutes} minutes.",
        dashboard_roles=["admin", "restaurant", "delivery"],
        customer_sound=True,
    )
    return {
        "success": True,
        "message": "Arrival recorded and customer notified.",
        "order": get_order_with_items(order_id),
    }


@router.post("/{order_id}/delivery-contact-log", dependencies=[Depends(require_roles("delivery", "delivery staff", "driver"))])
def log_delivery_contact(
    order_id: str,
    payload: DeliveryContactLogRequest,
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if not is_delivery_order_doc(order):
        raise HTTPException(status_code=400, detail="Only delivery orders can store contact logs")

    driver_id = payload.driver_id.strip()
    assigned_driver_id = order_driver_id(order)
    if driver_id and assigned_driver_id and driver_id != assigned_driver_id:
        raise HTTPException(status_code=403, detail="This order belongs to another delivery staff")

    action = payload.action.strip().lower()
    if action not in {"call", "chat"}:
        raise HTTPException(status_code=400, detail="Contact action must be call or chat")

    now = now_iso()
    log = {
        "_id": generate_object_id(),
        "action": action,
        "driver_id": driver_id,
        "note": payload.note.strip(),
        "created_at": now,
    }
    inc_field = "driver_call_count" if action == "call" else "driver_chat_count"
    db.orders.update_one(
        {"_id": order_id},
        {
            "$push": {"delivery_contact_logs": log},
            "$inc": {inc_field: 1},
            "$set": {"updated_at": now},
        },
    )
    write_order_audit(
        db,
        order_id,
        "delivery_contact_logged",
        actor_role="Delivery",
        actor_id=driver_id,
        actor_name=order.get("driver_name") or "Delivery staff",
        message=f"Driver recorded a {action} contact attempt.",
        details={"action": action, "note": payload.note.strip()},
    )
    return {
        "success": True,
        "message": "Contact attempt recorded.",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/delivery-failed", dependencies=[Depends(require_roles("delivery", "delivery staff", "driver"))])
def mark_delivery_failed(
    order_id: str,
    payload: DeliveryFailureRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if not is_delivery_order_doc(order):
        raise HTTPException(status_code=400, detail="Only delivery orders can be marked failed")

    driver_id = payload.driver_id.strip()
    assigned_driver_id = order_driver_id(order)
    if driver_id and assigned_driver_id and driver_id != assigned_driver_id:
        raise HTTPException(status_code=403, detail="This order belongs to another delivery staff")

    reason = payload.reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Please choose a delivery failure reason")

    active_statuses = {"Pending", "Confirmed", "Preparing", "Ready", "Out for Delivery", "Delivering", "Arrived"}
    if order.get("status") not in active_statuses:
        raise HTTPException(status_code=400, detail="Only active delivery orders can be reported")

    customer_fault = is_customer_fault_delivery_failure(reason)
    if customer_fault:
        if order.get("status") != "Arrived":
            raise HTTPException(status_code=400, detail="Customer delivery failure can be recorded only after the driver has arrived")

        remaining_seconds = seconds_until(order.get("waiting_deadline_at"))
        if remaining_seconds > 0:
            raise HTTPException(status_code=400, detail=f"Please wait {remaining_seconds} more seconds before marking delivery failed")

        contact_count = int(order.get("driver_call_count") or 0) + int(order.get("driver_chat_count") or 0)
        if contact_count <= 0:
            raise HTTPException(status_code=400, detail="Please call or chat with the customer before marking delivery failed")
        if not order.get("delivery_photo_url"):
            raise HTTPException(status_code=400, detail="Please upload a delivery evidence photo before marking delivery failed")

    now = now_iso()
    waiting_duration = seconds_since(order.get("waiting_started_at") or order.get("arrival_time"))
    user_id = order.get("user_id")
    failed_count = 0
    if user_id:
        user = db.users.find_one({"_id": str(user_id)}) or {}
        failed_count = int(user.get("failed_delivery_count") or 0)

    if customer_fault and user_id:
        failed_count += 1
        db.users.update_one(
            {"_id": str(user_id)},
            {
                "$inc": {"failed_delivery_count": 1},
                "$set": {
                    "last_failed_delivery_at": now,
                    "updated_at": now,
                },
            },
        )

    update_data = {
        "status": "Delivery Failed",
        "delivery_failed_reason": reason,
        "delivery_failed_note": payload.note.strip(),
        "delivery_failed_at": now,
        "delivery_failed_by": driver_id,
        "delivery_failed_customer_fault": customer_fault,
        "delivery_issue_stage": "customer_handoff" if customer_fault else "driver_or_restaurant_issue",
        "waiting_duration_seconds": waiting_duration,
        "customer_failed_delivery_count": failed_count,
        "updated_at": now,
    }
    db.orders.update_one({"_id": order_id}, {"$set": update_data})
    write_order_audit(
        db,
        order_id,
        "delivery_failed",
        actor_role="Delivery",
        actor_id=driver_id,
        actor_name=order.get("driver_name") or "Delivery staff",
        message=f"Delivery failed: {reason}.",
        details={
            "reason": reason,
            "note": payload.note.strip(),
            "customer_fault": customer_fault,
            "failed_count": failed_count,
            "waiting_duration_seconds": waiting_duration,
        },
    )

    customer_warning = (
        DELIVERY_FAILED_WARNINGS.get(
            failed_count,
            "Cash on Delivery is disabled for your account. Please use Online Payment for your next order.",
        )
        if customer_fault
        else "Our team is reviewing the delivery issue and will update you soon."
    )
    db.notifications.insert_many([
        {
            "_id": generate_object_id(),
            "user_id": user_id,
            "order_id": order_id,
            "title": "Delivery Failed",
            "message": f"Order {order.get('order_code', order_id)} delivery failed: {reason}. {customer_warning}",
            "is_read": 0,
            "created_at": now,
        },
        {
            "_id": generate_object_id(),
            "user_id": "",
            "order_id": order_id,
            "title": "Delivery Failure Review",
            "message": f"Order {order.get('order_code', order_id)} delivery issue: {reason}. Customer fault: {'Yes' if customer_fault else 'No'}.",
            "is_read": 0,
            "created_at": now,
        },
    ])

    updated_order = {**order, **update_data}
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="delivery_failed",
        dashboard_title="Delivery failed",
        dashboard_message=f"Order {order.get('order_code', order_id)} delivery failed: {reason}.",
        customer_type="delivery_failed",
        customer_title="Delivery failed",
        customer_message=f"Order {order.get('order_code', order_id)} delivery failed: {reason}. {customer_warning}",
        dashboard_roles=["admin", "restaurant"],
        dashboard_sound=True,
        failed_delivery_count=failed_count,
        failure_reason=reason,
    )
    return {
        "success": True,
        "message": "Delivery failure recorded.",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/delivery-failure-action", dependencies=[Depends(require_management)])
def delivery_failure_admin_action(
    order_id: str,
    payload: DeliveryFailureAdminActionRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.get("status") != "Delivery Failed":
        raise HTTPException(status_code=400, detail="Admin action is available only for failed deliveries")

    action = payload.action.strip().lower().replace("-", "_")
    allowed_actions = {
        "reviewed",
        "refund",
        "no_refund",
        "reset_failed_count",
        "enable_cod",
        "continue_delivery",
        "remake_food",
        "change_driver",
        "cancel_order",
    }
    if action not in allowed_actions:
        raise HTTPException(status_code=400, detail="Invalid delivery failure admin action")

    now = now_iso()
    note = payload.note.strip()
    user_id = order.get("user_id")
    update_data: dict[str, Any] = {
        "delivery_failure_admin_note": note,
        "delivery_failure_admin_action_at": now,
        "delivery_failure_admin_action_by": "Admin",
        "updated_at": now,
    }

    if action == "refund":
        update_data = apply_failure_refund_side_effects(
            db,
            order,
            order_id,
            refunded_by="Admin",
            note=note,
        )
        customer_message = f"Refund reviewed for failed delivery {order.get('order_code', order_id)}."
    elif action == "no_refund":
        update_data["delivery_failure_admin_status"] = "No Refund"
        db.orders.update_one({"_id": order_id}, {"$set": update_data})
        customer_message = f"Failed delivery {order.get('order_code', order_id)} was reviewed. Refund is not approved."
    elif action == "reviewed":
        update_data["delivery_failure_admin_status"] = "Reviewed"
        db.orders.update_one({"_id": order_id}, {"$set": update_data})
        customer_message = f"Failed delivery {order.get('order_code', order_id)} was reviewed by admin."
    elif action == "continue_delivery":
        update_data.update({
            "status": "Out for Delivery",
            "delivery_failure_admin_status": "Continue Delivery",
            "delivery_resumed_at": now,
            "waiting_started_at": "",
            "waiting_deadline_at": "",
        })
        db.orders.update_one({"_id": order_id}, {"$set": update_data})
        customer_message = f"Order {order.get('order_code', order_id)} will continue delivery."
    elif action == "remake_food":
        update_data.update({
            "status": "Preparing",
            "delivery_failure_admin_status": "Remake Food",
            "remake_requested_at": now,
            "remake_requested_by": "Admin",
            "waiting_started_at": "",
            "waiting_deadline_at": "",
        })
        db.orders.update_one(
            {"_id": order_id},
            {
                "$set": update_data,
                "$unset": {
                    "driver_id": "",
                    "driver_name": "",
                    "driver_email": "",
                    "delivery_accepted_at": "",
                    "arrival_time": "",
                },
            },
        )
        customer_message = f"Restaurant is preparing a new food set for order {order.get('order_code', order_id)}."
    elif action == "change_driver":
        update_data.update({
            "status": "Ready",
            "delivery_failure_admin_status": "Change Driver",
            "driver_reassignment_requested_at": now,
            "driver_reassignment_requested_by": "Admin",
            "waiting_started_at": "",
            "waiting_deadline_at": "",
        })
        db.orders.update_one(
            {"_id": order_id},
            {
                "$set": update_data,
                "$unset": {
                    "driver_id": "",
                    "driver_name": "",
                    "driver_email": "",
                    "delivery_accepted_at": "",
                    "arrival_time": "",
                },
            },
        )
        customer_message = f"Admin is assigning a new delivery staff for order {order.get('order_code', order_id)}."
    elif action == "cancel_order":
        cancelled_order = apply_cancel_side_effects(db, order, order_id, cancelled_by="Admin")
        update_data.update({
            "status": "Cancelled",
            "delivery_failure_admin_status": "Order Cancelled",
            "delivery_failure_cancelled_at": now,
        })
        db.orders.update_one({"_id": order_id}, {"$set": update_data})
        update_data = {**cancelled_order, **update_data}
        customer_message = f"Order {order.get('order_code', order_id)} was cancelled after delivery issue review."
    else:
        update_data["delivery_failure_admin_status"] = "COD Enabled"
        update_data["customer_failed_delivery_count"] = 0
        db.orders.update_one({"_id": order_id}, {"$set": update_data})
        if user_id:
            db.users.update_one(
                {"_id": str(user_id)},
                {
                    "$set": {
                        "failed_delivery_count": 0,
                        "cod_reenabled_at": now,
                        "updated_at": now,
                    }
                },
            )
        customer_message = "Cash on Delivery has been enabled again for your account."

    write_order_audit(
        db,
        order_id,
        "delivery_failure_admin_action",
        actor_role="Admin",
        actor_name="Admin",
        message=f"Admin marked failed delivery action: {action.replace('_', ' ')}.",
        details={"action": action, "note": note, "admin_status": update_data.get("delivery_failure_admin_status")},
    )

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "order_id": order_id,
        "title": "Delivery Failure Updated",
        "message": customer_message,
        "is_read": 0,
        "created_at": now,
    })

    updated_order = db.orders.find_one({"_id": order_id}) or {**order, **update_data}
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="delivery_failure_reviewed",
        dashboard_title="Delivery failure reviewed",
        dashboard_message=f"Admin action {action.replace('_', ' ')} for order {order.get('order_code', order_id)}.",
        customer_type="delivery_failure_reviewed",
        customer_title="Delivery failure updated",
        customer_message=customer_message,
        dashboard_roles=["admin", "restaurant"],
    )
    return {
        "success": True,
        "message": "Delivery failure action saved.",
        "order": get_order_with_items(order_id),
    }


@router.post("/{order_id}/delivery-photo", dependencies=[Depends(require_roles("delivery", "delivery staff", "driver"))])
async def upload_delivery_photo(
    order_id: str,
    background_tasks: BackgroundTasks,
    photo: UploadFile = File(...),
    note: str = Form(""),
    driver_id: str = Form(""),
) -> dict[str, Any]:
    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    photo_url = await save_delivery_upload(photo)
    update_data = {
        "delivery_photo_url": photo_url,
        "delivery_note": note.strip(),
        "delivery_photo_uploaded_at": now_iso(),
        "delivery_photo_uploaded_by": driver_id.strip(),
        "updated_at": now_iso(),
    }
    db.orders.update_one({"_id": order_id}, {"$set": update_data})
    write_order_audit(
        db,
        order_id,
        "delivery_photo_uploaded",
        actor_role="Delivery",
        actor_id=driver_id.strip(),
        actor_name=order.get("driver_name") or "Delivery staff",
        message="Delivery evidence photo uploaded.",
        details={"photo_url": photo_url, "note": note.strip()},
    )

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Delivery Photo Uploaded",
        "message": f"Delivery staff uploaded a photo for order {order.get('order_code', order_id)}.",
        "is_read": 0,
        "created_at": now_iso(),
    })
    updated_order = {**order, **update_data}
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="delivery_photo_uploaded",
        dashboard_title="បានបញ្ចូលរូបដឹកជញ្ជូន",
        dashboard_message=f"អ្នកដឹកបានបញ្ចូលរូបសម្រាប់ order {order.get('order_code', order_id)}។",
        customer_type="delivery_photo_uploaded",
        customer_title="មានរូបភាពពីអ្នកដឹក",
        customer_message=f"អ្នកដឹកបានបញ្ចូលរូបភាពសម្រាប់ order {order.get('order_code', order_id)}។",
        dashboard_roles=["admin", "restaurant"],
        photo_url=photo_url,
    )

    return {
        "success": True,
        "message": "Delivery photo uploaded successfully",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/payment-status", dependencies=[Depends(require_management)])
def update_payment_status(
    order_id: str,
    payload: PaymentStatusUpdate,
    background_tasks: BackgroundTasks,
) -> dict[str, Any]:
    db = get_db()

    if payload.payment_status not in PAYMENT_STATUSES:
        raise HTTPException(
            status_code=400,
            detail="Invalid payment status",
        )

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    update_data: dict[str, Any] = {
        "payment_status": payload.payment_status,
        "updated_at": now_iso(),
    }

    if order.get("payment_method") == "Bakong" or (order.get("payment") or {}).get("bakong_qr"):
        update_data["payment.payment_status"] = payload.payment_status
        if payload.payment_status == "Paid":
            update_data["payment.paid_at"] = now_iso()

    db.orders.update_one(
        {"_id": order_id},
        {"$set": update_data},
    )
    write_order_audit(
        db,
        order_id,
        "payment_status_updated",
        actor_role="Admin",
        actor_name="Admin",
        message=f"Payment status changed from {order.get('payment_status')} to {payload.payment_status}.",
        details={"from": order.get("payment_status"), "to": payload.payment_status},
    )

    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Payment Status Updated",
        "message": f"Payment for order {order['order_code']} is {payload.payment_status}.",
        "is_read": 0,
        "created_at": now_iso(),
    })
    updated_order = {**order, "payment_status": payload.payment_status}
    if payload.payment_status == "Paid":
        payment_doc = dict(order.get("payment") or {})
        payment_doc["payment_status"] = "Paid"
        updated_order["payment"] = payment_doc
        dispatch_new_order_notifications(background_tasks, updated_order, source="payment_status_update_paid")
        background_tasks.add_task(notify_payment_paid, order_id, "payment_status_update")
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="payment_updated",
        dashboard_title="ស្ថានភាពបង់ប្រាក់បានផ្លាស់ប្ដូរ",
        dashboard_message=f"Payment របស់ order {order['order_code']} គឺ {payload.payment_status}។",
        customer_type="payment_updated",
        customer_title="ស្ថានភាពបង់ប្រាក់បានផ្លាស់ប្ដូរ",
        customer_message=f"Payment របស់ order {order['order_code']} គឺ {payload.payment_status}។",
        dashboard_roles=["admin", "restaurant"],
    )

    return {
        "success": True,
        "message": "Payment status updated successfully",
        "order": get_order_with_items(order_id),
    }


@router.patch("/{order_id}/cancel")
def cancel_order(order_id: str, background_tasks: BackgroundTasks, current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    db = get_db()

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if str(order.get("user_id") or "") != str(current_user.get("_id") or "") and normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "staff"}:
        raise HTTPException(status_code=403, detail="You cannot cancel this order")

    if order["status"] == "Cancelled":
        raise HTTPException(
            status_code=400,
            detail="Order already cancelled",
        )

    status = str(order.get("status") or "Pending").strip()

    if status != "Pending":
        raise HTTPException(
            status_code=400,
            detail=CONFIRMED_CANCEL_MESSAGE_KM,
        )

    updated_order = apply_cancel_side_effects(db, order, order_id, cancelled_by="Customer")
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": order.get("user_id"),
        "order_id": order_id,
        "title": "Order Cancelled",
        "message": f"Your order {order['order_code']} has been cancelled.",
        "is_read": 0,
        "created_at": now_iso(),
    })
    add_order_realtime_tasks(
        background_tasks,
        updated_order,
        dashboard_type="order_cancelled",
        dashboard_title="Order ត្រូវបានបោះបង់",
        dashboard_message=f"Order {order['order_code']} ត្រូវបានបោះបង់។",
        customer_type="order_cancelled",
        customer_title="Order ត្រូវបានបោះបង់",
        customer_message=f"Order {order['order_code']} ត្រូវបានបោះបង់។",
        dashboard_roles=["admin", "restaurant", "delivery"],
    )

    return {
        "success": True,
        "message": "Order cancelled and stock restored successfully",
        "order": get_order_with_items(order_id),
    }


@router.delete("/{order_id}", dependencies=[Depends(require_admin)])
def delete_order(order_id: str) -> dict[str, Any]:
    db = get_db()

    order = db.orders.find_one({"_id": order_id})
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    db.order_items.delete_many({"order_id": order_id})
    db.orders.delete_one({"_id": order_id})

    return {
        "success": True,
        "message": "Order deleted successfully",
    }
