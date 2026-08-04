from __future__ import annotations

import logging
from html import escape
from typing import Any

from fastapi_mail import ConnectionConfig, FastMail, MessageSchema
from config import (
    APP_NAME,
    MAIL_FROM_ADDRESS,
    MAIL_FROM_NAME,
    MAIL_HOST,
    MAIL_PASSWORD,
    MAIL_PORT,
    MAIL_USERNAME,
    MAIL_USE_SSL,
    MAIL_USE_TLS,
    TEMPLATES_DIR,
)
from database.database import get_db, now_iso


STATUS_LABELS = {
    "Pending": "ហាងបានទទួល Order",
    "Confirmed": "ហាងបានទទួល Order",
    "Preparing": "កំពុងរៀបចំម្ហូប",
    "Ready": "ម្ហូបរួចរាល់",
    "Delivering": "កំពុងដឹកជញ្ជូន",
    "Delivered": "ការដឹកបានមកដល់",
    "Completed": "ការដឹកបានមកដល់",
    "Cancelled": "Order ត្រូវបានលុបចោល",
}

DELIVERY_EMAIL_STATUSES = {"Delivered", "Completed"}


def mail_configured() -> bool:
    """Check if essential mail server settings are configured."""
    return all([MAIL_HOST, MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD, MAIL_FROM_ADDRESS])


# Ensure the email template directory exists before configuring fastapi-mail
template_path = TEMPLATES_DIR / "email"
template_path.mkdir(parents=True, exist_ok=True)

conf = ConnectionConfig(
    MAIL_SERVER=MAIL_HOST,
    MAIL_PORT=MAIL_PORT,
    # fastapi-mail validates these at import time. Placeholders keep email
    # optional; every send path checks mail_configured() before using them.
    MAIL_USERNAME=MAIL_USERNAME or "not-configured@example.com",
    MAIL_PASSWORD=MAIL_PASSWORD or "not-configured",
    MAIL_FROM=MAIL_FROM_ADDRESS or "not-configured@example.com",
    MAIL_FROM_NAME=MAIL_FROM_NAME,
    USE_CREDENTIALS=True,
    VALIDATE_CERTS=True,
    MAIL_STARTTLS=MAIL_USE_TLS,
    MAIL_SSL_TLS=MAIL_USE_SSL,
    TEMPLATE_FOLDER=template_path,
)


def get_order_recipient_email(order: dict[str, Any]) -> str | None:
    """Find the customer's email from the order or their user profile."""
    db = get_db()
    customer_email = order.get("email") or order.get("customer_email")
    if customer_email:
        return str(customer_email)
    if user_id := order.get("user_id"):
        user = db.users.find_one({"_id": str(user_id)}, {"email": 1})
        return user.get("email") if user else None
    return None


async def send_order_status_email(order_id: str, status: str) -> None:
    """Sends an email notification to the customer about their order status."""
    if status not in DELIVERY_EMAIL_STATUSES:
        logging.info(f"Skipped order email for {order_id}: status {status} does not need email.")
        return

    if not mail_configured():
        logging.warning(f"Skipped order email for {order_id}: SMTP not configured.")
        return

    db = get_db()
    order = db.orders.find_one({"_id": order_id})
    if not order:
        logging.error(f"Could not send email for order {order_id}: order not found.")
        return

    if order.get("delivery_email_sent_at"):
        logging.info(f"Skipped order email for {order_id}: delivery email already sent.")
        return

    customer_email = get_order_recipient_email(order)
    if not customer_email:
        logging.warning(f"Skipped order email for {order_id}: customer email not found.")
        return

    status_label = STATUS_LABELS.get(status, status)
    order_code = order.get("order_code", order_id)
    subject = f"Order {order_code}: {status_label}"

    template_body = {
        "customer_name": order.get("customer_name"),
        "order_code": order_code,
        "order_id": order_id,
        "status_label": status_label,
        "total": order.get("total", 0.0),
        "app_name": APP_NAME,
    }

    message = MessageSchema(
        subject=subject,
        recipients=[customer_email],
        template_body=template_body,
        subtype="html",
    )

    fm = FastMail(conf)
    try:
        await fm.send_message(message, template_name="order_status.html")
        db.orders.update_one(
            {"_id": order_id},
            {"$set": {"delivery_email_sent_at": now_iso()}},
        )
        logging.info(f"Sent status email for order {order_code} to {customer_email}")
    except Exception as exc:
        logging.error(f"Failed to send email for {order_code}: {exc}", exc_info=True)


async def send_password_reset_email(email: str, reset_url: str, customer_name: str = "") -> None:
    """Send a password reset link when SMTP is configured."""
    if not mail_configured():
        logging.warning("Skipped password reset email for %s: SMTP not configured.", email)
        return

    display_name = escape(customer_name or "Customer")
    safe_reset_url = escape(reset_url, quote=True)
    message = MessageSchema(
        subject=f"{APP_NAME}: Password reset",
        recipients=[email],
        body=f"""
            <div style="font-family:'Battambang',Arial,sans-serif;line-height:1.5;color:#1f2937;">
                <h2>Password Reset</h2>
                <p>Hello {display_name},</p>
                <p>Click the button below to set a new password for your {APP_NAME} account.</p>
                <p>
                    <a href="{safe_reset_url}" style="display:inline-block;background:#e9151f;color:#fff;
                    padding:10px 16px;border-radius:6px;text-decoration:none;font-weight:700;">
                        Reset Password
                    </a>
                </p>
                <p>If the button does not work, open this link:</p>
                <p><a href="{safe_reset_url}">{safe_reset_url}</a></p>
                <p>This link expires automatically.</p>
            </div>
        """,
        subtype="html",
    )

    try:
        await FastMail(conf).send_message(message)
        logging.info("Sent password reset email to %s", email)
    except Exception as exc:
        logging.error("Failed to send password reset email to %s: %s", email, exc, exc_info=True)


async def send_auth_otp_email(email: str, otp: str, purpose: str, customer_name: str = "") -> bool:
    """Send a short OTP for account verification or password reset."""
    if not mail_configured():
        logging.warning("Skipped auth OTP email for %s: SMTP not configured.", email)
        return False

    display_name = escape(customer_name or "Customer")
    safe_otp = escape(otp)
    is_register = purpose == "register"
    heading = "Verify your Gmail" if is_register else "Password reset code"
    action = "finish creating your account" if is_register else "reset your password"

    message = MessageSchema(
        subject=f"{APP_NAME}: Your verification code",
        recipients=[email],
        body=f"""
            <div style="font-family:'Battambang',Arial,sans-serif;line-height:1.55;color:#1f2937;">
                <h2>{heading}</h2>
                <p>Hello {display_name},</p>
                <p>Use this code to {action}:</p>
                <p style="font-size:30px;letter-spacing:8px;font-weight:800;color:#e9151f;margin:18px 0;">
                    {safe_otp}
                </p>
                <p>This code expires soon. If you did not request it, you can ignore this email.</p>
            </div>
        """,
        subtype="html",
    )

    try:
        await FastMail(conf).send_message(message)
        logging.info("Sent %s OTP email to %s", purpose, email)
        return True
    except Exception as exc:
        logging.error("Failed to send %s OTP email to %s: %s", purpose, email, exc, exc_info=True)
        return False
