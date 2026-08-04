from __future__ import annotations

import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from google.auth.transport import requests
from google.oauth2 import id_token

from database.database import (
    generate_object_id,
    get_db,
    hash_password,
    is_legacy_password_hash,
    now_iso,
    serialize_doc,
    verify_password,
)
from models.user import ForgotPasswordRequest, LoginRequest, RegisterRequest, RegisterVerifyRequest, ResetPasswordRequest
from api.security import authenticated_user_response, create_access_token, require_admin
from utils.email_service import mail_configured, send_auth_otp_email


router = APIRouter(prefix="/api/auth", tags=["auth"])

GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI")
PASSWORD_RESET_EXPIRE_MINUTES = int(os.getenv("PASSWORD_RESET_EXPIRE_MINUTES", "60"))
AUTH_OTP_EXPIRE_MINUTES = int(os.getenv("AUTH_OTP_EXPIRE_MINUTES", "10"))
AUTH_OTP_MAX_ATTEMPTS = int(os.getenv("AUTH_OTP_MAX_ATTEMPTS", "5"))
REFERRAL_BONUS_POINTS = 10


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _new_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",", 1)[0].strip()
    return request.client.host if request.client else ""


def _reset_url(request: Request, token: str) -> str:
    base = str(request.base_url).rstrip("/")
    return f"{base}/login?reset_token={token}"


def _public_user(user: dict[str, Any]) -> dict[str, Any]:
    safe = serialize_doc(user)
    if safe:
        safe.pop("password", None)
    return safe or {}


def _normalize_referral_code(value: str | None) -> str:
    return "".join(ch for ch in str(value or "").strip().upper() if ch.isalnum())[:16]


def _generate_referral_code(db: Any) -> str:
    for _ in range(10):
        code = secrets.token_hex(4).upper()
        if not db.users.find_one({"referral_code": code}):
            return code
    return secrets.token_hex(6).upper()


def _ensure_referral_code(db: Any, user: dict[str, Any]) -> dict[str, Any]:
    if user.get("referral_code"):
        return user
    code = _generate_referral_code(db)
    db.users.update_one(
        {"_id": user["_id"]},
        {"$set": {"referral_code": code, "updated_at": now_iso()}},
    )
    updated = dict(user)
    updated["referral_code"] = code
    return updated


def _wallet_points_transaction(
    db: Any,
    user_id: str,
    points: int,
    description: str,
    *,
    related_user_id: str = "",
) -> None:
    db.wallet_transactions.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "type": "referral_points",
        "amount": 0,
        "points": points,
        "description": description,
        "related_user_id": related_user_id,
        "created_at": now_iso(),
    })


def _notify_referral_points(db: Any, user_id: str, title: str, message: str) -> None:
    db.notifications.insert_one({
        "_id": generate_object_id(),
        "user_id": user_id,
        "type": "referral_points",
        "title": title,
        "message": message,
        "is_read": 0,
        "created_at": now_iso(),
    })


def _otp_response(
    message: str,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    response: dict[str, Any] = {
        "success": True,
        "otp_required": True,
        "message": message,
    }
    if extra:
        response.update(extra)
    return response


def _store_auth_otp(
    request: Request,
    purpose: str,
    email: str,
    otp: str,
    user_id: str = "",
    payload: dict[str, Any] | None = None,
) -> None:
    db = get_db()
    now = now_iso()
    db.auth_otps.update_many(
        {"purpose": purpose, "email": email, "used_at": None},
        {"$set": {"used_at": now, "revoked_reason": "new_otp_requested"}},
    )
    db.auth_otps.insert_one({
        "_id": generate_object_id(),
        "purpose": purpose,
        "email": email,
        "user_id": user_id,
        "otp_hash": _token_hash(otp),
        "payload": payload or {},
        "attempts": 0,
        "created_at": now,
        "expires_at": datetime.now() + timedelta(minutes=AUTH_OTP_EXPIRE_MINUTES),
        "used_at": None,
        "ip_address": _client_ip(request),
        "user_agent": request.headers.get("user-agent", ""),
    })


async def _send_otp_or_raise(email: str, otp: str, purpose: str, customer_name: str = "") -> None:
    if not mail_configured():
        raise HTTPException(
            status_code=500,
            detail="Gmail SMTP is not configured. Please set MAIL_USERNAME and MAIL_PASSWORD.",
        )
    sent = await send_auth_otp_email(email, otp, purpose, customer_name)
    if not sent:
        raise HTTPException(
            status_code=500,
            detail="Could not send OTP to Gmail. Please check SMTP Gmail app password/settings.",
        )


def _consume_auth_otp(request: Request, purpose: str, email: str, otp: str) -> dict[str, Any]:
    db = get_db()
    clean_email = email.strip().lower()
    clean_otp = otp.strip()
    if not clean_email or not clean_otp:
        raise HTTPException(status_code=400, detail="Email and OTP are required")
    if not clean_otp.isdigit() or len(clean_otp) != 6:
        raise HTTPException(status_code=400, detail="OTP must be 6 digits")

    now_dt = datetime.now()
    record = db.auth_otps.find_one({
        "purpose": purpose,
        "email": clean_email,
        "otp_hash": _token_hash(clean_otp),
        "used_at": None,
        "expires_at": {"$gt": now_dt},
    })
    if not record:
        active = db.auth_otps.find_one({
            "purpose": purpose,
            "email": clean_email,
            "used_at": None,
            "expires_at": {"$gt": now_dt},
        })
        if active:
            attempts = int(active.get("attempts", 0)) + 1
            update: dict[str, Any] = {"attempts": attempts}
            if attempts >= AUTH_OTP_MAX_ATTEMPTS:
                update["used_at"] = now_iso()
                update["revoked_reason"] = "too_many_attempts"
            db.auth_otps.update_one({"_id": active["_id"]}, {"$set": update})
        raise HTTPException(status_code=400, detail="OTP is invalid or expired")

    db.auth_otps.update_one(
        {"_id": record["_id"]},
        {
            "$set": {
                "used_at": now_iso(),
                "used_ip_address": _client_ip(request),
                "used_user_agent": request.headers.get("user-agent", ""),
            }
        },
    )
    return record


def record_login_history(
    request: Request,
    email: str,
    user: dict[str, Any] | None = None,
    success: bool = True,
    reason: str = "",
) -> None:
    db = get_db()
    now = now_iso()
    doc = {
        "_id": generate_object_id(),
        "user_id": user.get("_id") if user else "",
        "name": user.get("name", "") if user else "",
        "email": email,
        "role_name": user.get("role_name", "") if user else "",
        "success": success,
        "reason": reason,
        "ip_address": _client_ip(request),
        "user_agent": request.headers.get("user-agent", ""),
        "created_at": now,
    }
    db.login_history.insert_one(doc)
    if user and success:
        db.users.update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "last_login_at": now,
                    "last_login_ip": doc["ip_address"],
                    "last_login_user_agent": doc["user_agent"],
                    "updated_at": now,
                },
                "$inc": {"login_count": 1},
            },
        )


@router.post("/register")
async def register(payload: RegisterRequest, request: Request) -> dict[str, Any]:
    db = get_db()
    email = payload.email.strip().lower()
    if len(payload.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
    existing = db.users.find_one({"email": email})
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")

    otp = _new_otp()
    pending_user = {
        "name": payload.name.strip(),
        "email": email,
        "password": hash_password(payload.password),
        "phone": (payload.phone or "").strip(),
        # Public registration can never choose a privileged role.
        "role_name": "Customer",
        "referred_by_code": _normalize_referral_code(payload.referred_by_code),
    }
    _store_auth_otp(request, "register", email, otp, payload=pending_user)
    await _send_otp_or_raise(email, otp, "register", pending_user["name"])
    return _otp_response(
        "OTP has been sent to your Gmail. Enter it to finish registration.",
        {"email": email, "verification_required": True},
    )


@router.post("/register/verify")
def verify_register(payload: RegisterVerifyRequest, request: Request) -> dict[str, Any]:
    db = get_db()
    email = payload.email.strip().lower()
    record = _consume_auth_otp(request, "register", email, payload.otp)
    pending_user = record.get("payload") or {}
    if not pending_user:
        raise HTTPException(status_code=400, detail="Registration session is invalid")

    existing = db.users.find_one({"email": email})
    if existing:
        raise HTTPException(status_code=400, detail="Email already registered")

    now = now_iso()
    user_id = generate_object_id()
    user_doc = {
        "_id": user_id,
        "name": pending_user.get("name", ""),
        "email": email,
        "password": pending_user.get("password", ""),
        "phone": pending_user.get("phone", ""),
        "role_name": pending_user.get("role_name") or "Customer",
        "status": "Active",
        "referral_code": _generate_referral_code(db),
        "loyalty_points": 0,
        "loyalty_lifetime_points": 0,
        "email_verified_at": now,
        "created_at": now,
    }

    referred_by_code = _normalize_referral_code(pending_user.get("referred_by_code"))
    if referred_by_code:
        referrer = db.users.find_one({"referral_code": referred_by_code})
        if referrer and str(referrer.get("email", "")).lower() != email:
            user_doc["loyalty_points"] = REFERRAL_BONUS_POINTS
            user_doc["loyalty_lifetime_points"] = REFERRAL_BONUS_POINTS
            referrer_id = str(referrer["_id"])
            db.users.update_one(
                {"_id": referrer_id},
                {
                    "$inc": {
                        "loyalty_points": REFERRAL_BONUS_POINTS,
                        "loyalty_lifetime_points": REFERRAL_BONUS_POINTS,
                    },
                    "$set": {"updated_at": now},
                },
            )
            _wallet_points_transaction(
                db,
                referrer_id,
                REFERRAL_BONUS_POINTS,
                "Referral bonus from a new customer registration",
                related_user_id=user_doc["_id"],
            )
            _wallet_points_transaction(
                db,
                user_doc["_id"],
                REFERRAL_BONUS_POINTS,
                "Welcome referral bonus",
                related_user_id=referrer_id,
            )
            _notify_referral_points(
                db,
                referrer_id,
                "Referral Bonus!",
                f"A new user joined using your referral code. You earned {REFERRAL_BONUS_POINTS} points!",
            )
            _notify_referral_points(
                db,
                user_doc["_id"],
                "Welcome Bonus!",
                f"You earned {REFERRAL_BONUS_POINTS} points for using a referral code!",
            )

    db.users.insert_one(user_doc)
    safe = serialize_doc(user_doc)
    if safe:
        safe.pop("password", None)
    return {"success": True, **authenticated_user_response(user_doc)}


@router.post("/register/resend")
async def resend_register_otp(
    payload: ForgotPasswordRequest,
    request: Request,
) -> dict[str, Any]:
    db = get_db()
    email = payload.email.strip().lower()
    if db.users.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="Email already registered")

    pending = db.auth_otps.find_one(
        {"purpose": "register", "email": email, "used_at": None},
        sort=[("created_at", -1)],
    )
    pending_user = pending.get("payload") if pending else None
    if not pending_user:
        raise HTTPException(status_code=400, detail="Please start registration again")

    otp = _new_otp()
    _store_auth_otp(request, "register", email, otp, payload=pending_user)
    await _send_otp_or_raise(email, otp, "register", pending_user.get("name", ""))
    return _otp_response(
        "A new OTP has been sent to your Gmail.",
        {"email": email, "verification_required": True},
    )


def _get_google_redirect_uri(request: Request) -> str:
    return GOOGLE_REDIRECT_URI or str(request.url_for("google_callback"))


@router.get("/google")
def google_login(request: Request, platform: str | None = None):
    is_mobile = str(platform or "").strip().lower() in {"mobile", "app", "flutter"}
    redirect_uri = _get_google_redirect_uri(request)
    params = {
        "response_type": "code",
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "scope": "openid email profile",
        "access_type": "offline",
        "prompt": "consent select_account",
    }
    if is_mobile:
        params["state"] = "mobile"
    google_auth_url = f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"
    return RedirectResponse(url=google_auth_url)


@router.get("/google/callback")
async def google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
):
    is_mobile = str(state or "").strip().lower() == "mobile"

    def auth_redirect(params: dict[str, str]) -> RedirectResponse:
        if is_mobile:
            return RedirectResponse(url=f"storfoode://auth/google?{urlencode(params)}")
        # The web login page already consumes the Google user payload, stores
        # the signed-in user, and redirects to the correct role dashboard.
        # The static callback page is reserved for popup/mobile hand-off and
        # otherwise attempts to open the Flutter deep link.
        return RedirectResponse(url=f"/login?{urlencode(params)}")

    if not code:
        return auth_redirect({"error": "google_auth_cancelled"})

    try:
        token_url = "https://oauth2.googleapis.com/token"
        redirect_uri = _get_google_redirect_uri(request)
        token_data = {
            "code": code,
            "client_id": GOOGLE_CLIENT_ID,
            "client_secret": GOOGLE_CLIENT_SECRET,
            "redirect_uri": redirect_uri,
            "grant_type": "authorization_code",
        }

        token_req = requests.Request()
        async with httpx.AsyncClient(timeout=10.0) as client:
            token_res = await client.post(token_url, data=token_data)
            token_res.raise_for_status()
            token_info = token_res.json()

        id_info = id_token.verify_oauth2_token(
            token_info["id_token"],
            token_req,
            GOOGLE_CLIENT_ID,
            clock_skew_in_seconds=30,
        )

        db = get_db()
        user = db.users.find_one({"email": id_info["email"]})

        if not user:
            user_doc = {
                "_id": generate_object_id(), "name": id_info.get("name", ""), "email": id_info["email"],
                "avatar_url": id_info.get("picture", ""), "role_name": "Customer", "status": "Active",
                "referral_code": _generate_referral_code(db), "loyalty_points": 0, "loyalty_lifetime_points": 0,
                "created_at": now_iso(),
            }
            db.users.insert_one(user_doc)
            user = user_doc

        record_login_history(request, id_info["email"], user, True, "google_login")
        user = db.users.find_one({"_id": user["_id"]}) or user
        user = _ensure_referral_code(db, user)
        safe_user = _public_user(user)
        return auth_redirect({"user": json.dumps(safe_user), "access_token": create_access_token(user)})
    except Exception as e:
        message = str(e)
        if "Token used too early" in message or "token used too early" in message.lower():
            return auth_redirect({"error": "google_clock_skew"})
        raise HTTPException(status_code=400, detail=f"Google login failed: {message}") from e


@router.post("/login")
def login(payload: LoginRequest, request: Request) -> dict[str, Any]:
    db = get_db()
    email = payload.email.strip().lower()
    user = db.users.find_one({"email": email})
    stored_password = user.get("password", "") if user else ""
    if not user or not verify_password(payload.password, stored_password):
        record_login_history(request, email, user, False, "invalid_credentials")
        raise HTTPException(status_code=401, detail="Invalid email or password")

    if is_legacy_password_hash(stored_password):
        db.users.update_one(
            {"_id": user["_id"]},
            {"$set": {"password": hash_password(payload.password), "password_upgraded_at": now_iso()}},
        )

    record_login_history(request, email, user, True, "password_login")
    user = db.users.find_one({"_id": user["_id"]}) or user
    user = _ensure_referral_code(db, user)
    return {"success": True, **authenticated_user_response(user)}


@router.get("/login-history")
def login_history(limit: int = 100, _admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    db = get_db()
    rows = list(db.login_history.find().sort("created_at", -1).limit(max(1, min(limit, 300))))
    return {"success": True, "login_history": [serialize_doc(row) for row in rows]}


@router.post("/forgot-password")
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
) -> dict[str, Any]:
    db = get_db()
    email = payload.email.strip().lower()
    user = db.users.find_one({"email": email})

    if not user:
        raise HTTPException(status_code=404, detail="Email is not registered. Please register first.")

    otp = _new_otp()
    _store_auth_otp(request, "password_reset", email, otp, user_id=user["_id"])
    await _send_otp_or_raise(email, otp, "password_reset", user.get("name", ""))
    return _otp_response(
        "OTP has been sent to your Gmail. Enter it with your new password.",
        {"email": email},
    )


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, request: Request) -> dict[str, Any]:
    db = get_db()
    if len(payload.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    token = payload.token.strip()
    reset: dict[str, Any] | None = None
    if token:
        reset = db.password_resets.find_one({
            "token_hash": _token_hash(token),
            "used_at": None,
            "expires_at": {"$gt": datetime.now()},
        })
        if not reset:
            raise HTTPException(status_code=400, detail="Reset link is invalid or expired")
    else:
        email = payload.email.strip().lower()
        reset = _consume_auth_otp(request, "password_reset", email, payload.otp)

    user = db.users.find_one({"_id": reset["user_id"]})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    db.users.update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "password": hash_password(payload.password),
                "password_reset_at": now_iso(),
                "updated_at": now_iso(),
            }
        },
    )
    if token:
        db.password_resets.update_one(
            {"_id": reset["_id"]},
            {
                "$set": {
                    "used_at": now_iso(),
                    "used_ip_address": _client_ip(request),
                    "used_user_agent": request.headers.get("user-agent", ""),
                }
            },
        )
        db.password_resets.update_many(
            {"user_id": user["_id"], "used_at": None},
            {"$set": {"used_at": now_iso(), "revoked_reason": "new_password_set"}},
        )
    db.auth_otps.update_many(
        {"user_id": user["_id"], "purpose": "password_reset", "used_at": None},
        {"$set": {"used_at": now_iso(), "revoked_reason": "new_password_set"}},
    )
    return {"success": True, "message": "Password reset successfully. Please login with your new password."}
