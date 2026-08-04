from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from typing import Any, Callable

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from config import AUTH_SECRET, AUTH_TOKEN_EXPIRE_MINUTES
from database.database import get_db, serialize_doc


bearer_scheme = HTTPBearer(auto_error=False)


def normalize_role(value: str | None) -> str:
    return " ".join(str(value or "").strip().lower().replace("_", " ").replace("-", " ").split())


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def create_access_token(user: dict[str, Any]) -> str:
    now = int(time.time())
    payload = {
        "sub": str(user.get("_id") or user.get("id") or ""),
        "iat": now,
        "exp": now + max(AUTH_TOKEN_EXPIRE_MINUTES, 1) * 60,
        "jti": uuid.uuid4().hex,
    }
    encoded = _b64encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    signature = _b64encode(hmac.new(AUTH_SECRET.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest())
    return f"{encoded}.{signature}"


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        encoded, supplied_signature = token.split(".", 1)
        expected_signature = _b64encode(
            hmac.new(AUTH_SECRET.encode("utf-8"), encoded.encode("ascii"), hashlib.sha256).digest()
        )
        if not hmac.compare_digest(supplied_signature, expected_signature):
            raise ValueError("invalid signature")
        payload = json.loads(_b64decode(encoded))
        if int(payload.get("exp") or 0) <= int(time.time()):
            raise ValueError("expired")
        if not str(payload.get("sub") or ""):
            raise ValueError("missing subject")
        return payload
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired access token") from exc


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=401, detail="Authentication required", headers={"WWW-Authenticate": "Bearer"})
    payload = decode_access_token(credentials.credentials)
    user = get_db().users.find_one({"_id": str(payload["sub"])})
    if not user or str(user.get("status") or "Active").lower() != "active":
        raise HTTPException(status_code=401, detail="User account is unavailable")
    return user


def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any] | None:
    if credentials is None:
        return None
    return get_current_user(credentials)


def require_roles(*roles: str) -> Callable[[dict[str, Any]], dict[str, Any]]:
    allowed = {normalize_role(role) for role in roles}

    def dependency(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if normalize_role(user.get("role_name")) not in allowed:
            raise HTTPException(status_code=403, detail="You do not have permission to perform this action")
        return user

    return dependency


def require_owner_or_roles(*roles: str) -> Callable[..., dict[str, Any]]:
    allowed = {normalize_role(role) for role in roles}

    def dependency(user_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if str(user.get("_id")) != str(user_id) and normalize_role(user.get("role_name")) not in allowed:
            raise HTTPException(status_code=403, detail="You can only access your own account")
        return user

    return dependency


require_admin = require_roles("admin")
require_management = require_roles("admin", "restaurant", "restaurant owner", "staff")
require_delivery = require_roles("delivery", "delivery staff", "driver")


def authenticated_user_response(user: dict[str, Any]) -> dict[str, Any]:
    safe = serialize_doc(user) or {}
    safe.pop("password", None)
    return {
        "user": safe,
        "access_token": create_access_token(user),
        "token_type": "bearer",
        "expires_in": max(AUTH_TOKEN_EXPIRE_MINUTES, 1) * 60,
    }
