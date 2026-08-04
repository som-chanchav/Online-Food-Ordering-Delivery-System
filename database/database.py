from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import uuid
from contextvars import ContextVar
from datetime import datetime
from typing import Any

from pymongo import MongoClient

from config import MONGO_DB_NAME, MONGO_URL, UPLOADS_DIR


UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

_client: MongoClient | None = None
_active_session: ContextVar[Any | None] = ContextVar("mongo_active_session", default=None)
PASSWORD_HASH_ALGORITHM = "pbkdf2_sha256"
PASSWORD_HASH_ITERATIONS = int(os.getenv("PASSWORD_HASH_ITERATIONS", "260000"))


def get_mongo_client() -> MongoClient:
    global _client
    if _client is None:
        _client = MongoClient(MONGO_URL, serverSelectionTimeoutMS=5000)
    return _client


class _CollectionWithSession:
    def __init__(self, collection: Any, session: Any):
        self._collection = collection
        self._session = session

    def __getattr__(self, name: str) -> Any:
        value = getattr(self._collection, name)
        if not callable(value):
            return value

        def call(*args: Any, **kwargs: Any) -> Any:
            kwargs.setdefault("session", self._session)
            return value(*args, **kwargs)

        return call


class _DatabaseWithSession:
    def __init__(self, database: Any, session: Any):
        self._database = database
        self._session = session

    def __getattr__(self, name: str) -> Any:
        return _CollectionWithSession(getattr(self._database, name), self._session)

    def __getitem__(self, name: str) -> Any:
        return _CollectionWithSession(self._database[name], self._session)


def get_db():
    database = get_mongo_client()[MONGO_DB_NAME]
    session = _active_session.get()
    return _DatabaseWithSession(database, session) if session is not None else database


def run_in_transaction(callback):
    client = get_mongo_client()
    with client.start_session() as session:
        token = _active_session.set(session)
        try:
            # Avoid with_transaction's automatic callback retries because order
            # callbacks also register post-commit BackgroundTasks.
            with session.start_transaction():
                return callback()
        finally:
            _active_session.reset(token)


def ensure_indexes() -> None:
    db = get_mongo_client()[MONGO_DB_NAME]
    db.users.create_index("email", unique=True)
    db.coupons.create_index("code", unique=True)
    db.payment_webhooks.create_index("transaction_id", unique=True)
    db.orders.create_index("order_code", unique=True)
    db.orders.create_index([("user_id", 1), ("created_at", -1)])
    db.orders.create_index([("driver_id", 1), ("created_at", -1)])
    db.auth_otps.create_index("expires_at", expireAfterSeconds=0)


def now_iso() -> str:
    return datetime.now().isoformat(sep=" ", timespec="seconds")


def _legacy_sha256(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        PASSWORD_HASH_ITERATIONS,
    ).hex()
    return f"{PASSWORD_HASH_ALGORITHM}${PASSWORD_HASH_ITERATIONS}${salt}${digest}"


def is_legacy_password_hash(hashed: str) -> bool:
    return len(str(hashed or "")) == 64 and all(char in "0123456789abcdef" for char in str(hashed).lower())


def verify_password(password: str, hashed: str) -> bool:
    stored = str(hashed or "")
    if stored.startswith(f"{PASSWORD_HASH_ALGORITHM}$"):
        try:
            _, iterations, salt, digest = stored.split("$", 3)
            expected = hashlib.pbkdf2_hmac(
                "sha256",
                password.encode("utf-8"),
                salt.encode("utf-8"),
                int(iterations),
            ).hex()
        except (TypeError, ValueError):
            return False
        return hmac.compare_digest(expected, digest)

    if is_legacy_password_hash(stored):
        return hmac.compare_digest(_legacy_sha256(password), stored)

    return False


def generate_order_code() -> str:
    return f"ORD-{uuid.uuid4().hex[:8].upper()}"


def generate_object_id() -> str:
    return uuid.uuid4().hex


def serialize_doc(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if doc is None:
        return None

    result = dict(doc)
    if "_id" in result:
        result["id"] = str(result["_id"])
        del result["_id"]
    return result


def serialize_docs(docs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [doc for doc in (serialize_doc(item) for item in docs) if doc is not None]
