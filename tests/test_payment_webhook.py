from __future__ import annotations

import hashlib
import hmac
import json

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import payment_api


SECRET = "test-bakong-webhook-secret"


def signed_body(payload: dict) -> tuple[bytes, str]:
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return body, hmac.new(SECRET.encode("utf-8"), body, hashlib.sha256).hexdigest()


def webhook_client(monkeypatch, mongo_db) -> TestClient:
    monkeypatch.setattr(payment_api, "get_db", lambda: mongo_db)
    monkeypatch.setattr(payment_api, "BAKONG_WEBHOOK_SECRET", SECRET)
    app = FastAPI()
    app.include_router(payment_api.router)
    return TestClient(app)


def test_webhook_rejects_invalid_signature(monkeypatch, mongo_db):
    client = webhook_client(monkeypatch, mongo_db)
    payload = {"transaction_id": "tx-1", "order_code": "ORD-1", "status": "PAID", "amount": 10}
    response = client.post("/api/payments/bakong/webhook", json=payload, headers={"X-Bakong-Signature": "wrong"})
    assert response.status_code == 401


def test_webhook_rejects_amount_mismatch(monkeypatch, mongo_db):
    client = webhook_client(monkeypatch, mongo_db)
    mongo_db.orders.insert_one({"_id": "order-1", "order_code": "ORD-1", "total": 12.5, "payment_status": "Pending"})
    payload = {"transaction_id": "tx-2", "order_code": "ORD-1", "status": "PAID", "amount": 1}
    body, signature = signed_body(payload)
    response = client.post(
        "/api/payments/bakong/webhook",
        content=body,
        headers={"Content-Type": "application/json", "X-Bakong-Signature": signature},
    )
    assert response.status_code == 400
    assert mongo_db.orders.find_one({"_id": "order-1"})["payment_status"] == "Pending"
