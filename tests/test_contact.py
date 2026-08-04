from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import contact_api


def test_contact_message_is_validated_and_saved(monkeypatch, mongo_db):
    monkeypatch.setattr(contact_api, "get_db", lambda: mongo_db)
    app = FastAPI()
    app.include_router(contact_api.router)
    response = TestClient(app).post("/api/contact", json={
        "name": "Sok Dara",
        "email": "sok@example.com",
        "phone": "012345678",
        "order_number": "ord-10001",
        "subject": "order",
        "message": "Please help me check this order.",
    })
    assert response.status_code == 200
    assert mongo_db.contact_messages.count_documents({"email": "sok@example.com"}) == 1


def test_contact_rejects_short_message(monkeypatch, mongo_db):
    monkeypatch.setattr(contact_api, "get_db", lambda: mongo_db)
    app = FastAPI()
    app.include_router(contact_api.router)
    response = TestClient(app).post("/api/contact", json={"name": "Sok", "email": "sok@example.com", "subject": "help", "message": "short"})
    assert response.status_code == 422
