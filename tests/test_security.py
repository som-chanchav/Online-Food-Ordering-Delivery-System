from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from api import security


def test_signed_token_authenticates_active_user(monkeypatch, mongo_db):
    user = {"_id": "customer-1", "email": "user@example.com", "role_name": "Customer", "status": "Active"}
    mongo_db.users.insert_one(user.copy())
    monkeypatch.setattr(security, "get_db", lambda: mongo_db)
    token = security.create_access_token(user)
    result = security.get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
    assert result["_id"] == "customer-1"


def test_tampered_token_is_rejected(monkeypatch, mongo_db):
    monkeypatch.setattr(security, "get_db", lambda: mongo_db)
    token = security.create_access_token({"_id": "customer-1"})
    with pytest.raises(HTTPException) as error:
        security.decode_access_token(token + "tampered")
    assert error.value.status_code == 401


def test_role_dependency_uses_database_user_role(monkeypatch, mongo_db):
    user = {"_id": "customer-1", "role_name": "Customer", "status": "Active"}
    dependency = security.require_roles("admin")
    with pytest.raises(HTTPException) as error:
        dependency(user)
    assert error.value.status_code == 403
