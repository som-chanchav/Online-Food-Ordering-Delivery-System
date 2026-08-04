from __future__ import annotations

import asyncio

from starlette.requests import Request

from api import auth_api
from models.user import RegisterRequest


def request_stub() -> Request:
    return Request({"type": "http", "method": "POST", "path": "/api/auth/register", "headers": [], "client": ("127.0.0.1", 1234)})


def test_public_registration_forces_customer_role(monkeypatch, mongo_db):
    monkeypatch.setattr(auth_api, "get_db", lambda: mongo_db)

    async def no_email(*args, **kwargs):
        return None

    monkeypatch.setattr(auth_api, "_send_otp_or_raise", no_email)
    payload = RegisterRequest(name="Attacker", email="attacker@example.com", password="secret123", role_name="Admin")
    asyncio.run(auth_api.register(payload, request_stub()))
    otp = mongo_db.auth_otps.find_one({"email": "attacker@example.com"})
    assert otp["payload"]["role_name"] == "Customer"
