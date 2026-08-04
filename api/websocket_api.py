from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pymongo import ASCENDING, DESCENDING

from database.database import generate_object_id, get_db, now_iso, serialize_docs
from api.security import decode_access_token, get_current_user, normalize_role as security_normalize_role, require_management


router = APIRouter(tags=["WebSockets"])


def normalize_role(role: str | None) -> str:
    value = str(role or "").strip().lower().replace("_", "-")
    aliases = {
        "resturante": "restaurant",
        "resturate": "restaurant",
        "driver": "delivery",
        "delivery-staff": "delivery",
        "staff": "admin",
    }
    return aliases.get(value, value or "guest")


def clean_text(value: Any, limit: int = 600) -> str:
    return str(value or "").strip()[:limit]


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: list[dict[str, Any]] = []

    async def connect(self, websocket: WebSocket) -> dict[str, Any]:
        await websocket.accept()
        client = {
            "socket": websocket,
            "role": normalize_role(websocket.query_params.get("role")),
            "user_id": str(websocket.query_params.get("user_id") or "").strip(),
            "name": clean_text(websocket.query_params.get("name"), 80),
        }
        self.active_connections.append(client)
        await websocket.send_json({
            "type": "connected",
            "role": client["role"],
            "user_id": client["user_id"],
        })
        return client

    def disconnect(self, websocket: WebSocket) -> None:
        self.active_connections = [
            client for client in self.active_connections
            if client.get("socket") is not websocket
        ]

    @staticmethod
    def _message_targets_client(message: dict[str, Any], client: dict[str, Any]) -> bool:
        roles = message.get("roles") or message.get("role_targets") or []
        if isinstance(roles, str):
            roles = [roles]
        roles = {normalize_role(role) for role in roles if role}

        target_user_id = str(message.get("user_id") or message.get("target_user_id") or "").strip()
        client_user_id = str(client.get("user_id") or "").strip()

        if target_user_id:
            return bool(client_user_id and client_user_id == target_user_id)
        if roles:
            return normalize_role(client.get("role")) in roles
        return True

    async def broadcast(self, message: dict[str, Any]) -> None:
        disconnected: list[WebSocket] = []
        for client in list(self.active_connections):
            websocket = client.get("socket")
            if not websocket or not self._message_targets_client(message, client):
                continue
            try:
                await websocket.send_json(message)
            except Exception:
                disconnected.append(websocket)

        for websocket in disconnected:
            self.disconnect(websocket)

    async def handle_message(self, client: dict[str, Any], raw_data: str) -> None:
        try:
            payload = json.loads(raw_data)
        except json.JSONDecodeError:
            return

        if payload.get("type") != "chat_message":
            return

        message = save_chat_message(payload, client)
        await self.broadcast(message)


manager = ConnectionManager()


def chat_target_roles(target: str, sender_role: str) -> list[str]:
    target_role = normalize_role(target)
    if target_role in {"admin", "restaurant", "delivery", "customer"}:
        return [target_role]
    if sender_role == "customer":
        return ["admin"]
    return ["customer"]


def save_chat_message(payload: dict[str, Any], client: dict[str, Any]) -> dict[str, Any]:
    db = get_db()
    now = now_iso()
    sender_role = normalize_role(payload.get("sender_role") or client.get("role"))
    target = normalize_role(payload.get("target") or payload.get("target_role"))
    text = clean_text(payload.get("text") or payload.get("message"), 1000)
    order_id = clean_text(payload.get("order_id"), 80)
    order_code = clean_text(payload.get("order_code"), 40)
    sender_id = clean_text(payload.get("sender_id") or client.get("user_id"), 80)
    target_user_id = clean_text(payload.get("target_user_id"), 80)

    if not text:
        raise HTTPException(status_code=400, detail="Message is required")

    doc = {
        "_id": generate_object_id(),
        "order_id": order_id,
        "order_code": order_code,
        "text": text,
        "sender_role": sender_role,
        "sender_id": sender_id,
        "sender_name": clean_text(payload.get("sender_name") or client.get("name"), 100),
        "target": target,
        "target_user_id": target_user_id,
        "created_at": now,
    }
    db.chat_messages.insert_one(doc)

    message = {
        "type": "chat_message",
        "id": doc["_id"],
        "order_id": order_id,
        "order_code": order_code,
        "text": text,
        "sender_role": sender_role,
        "sender_id": sender_id,
        "sender_name": doc["sender_name"],
        "target": target,
        "target_user_id": target_user_id,
        "roles": chat_target_roles(target, sender_role),
        "user_id": target_user_id,
        "title": "សារ Chat ថ្មី",
        "message": text,
        "sound": False,
        "created_at": now,
    }
    if target_user_id:
        message["roles"] = []
    return message


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    token = websocket.query_params.get("token", "")
    try:
        payload = decode_access_token(token)
        user = get_db().users.find_one({"_id": str(payload["sub"])})
        if not user or str(user.get("status") or "Active").lower() != "active":
            raise ValueError("inactive user")
        claimed_user_id = websocket.query_params.get("user_id", "")
        claimed_role = normalize_role(websocket.query_params.get("role", ""))
        if claimed_user_id and claimed_user_id != str(user["_id"]):
            raise ValueError("identity mismatch")
        if claimed_role and normalize_role(user.get("role_name")) != claimed_role:
            raise ValueError("role mismatch")
    except Exception:
        await websocket.close(code=4401, reason="Authentication required")
        return
    client = await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            await manager.handle_message(client, data)
    except WebSocketDisconnect:
        manager.disconnect(websocket)


@router.get("/api/chat/messages")
def list_chat_messages(
    order_id: Optional[str] = None,
    user_id: Optional[str] = None,
    limit: int = 80,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = get_db()
    query: dict[str, Any] = {}
    if order_id:
        query["order_id"] = order_id
    elif user_id:
        query["$or"] = [{"sender_id": user_id}, {"target_user_id": user_id}]
    if security_normalize_role(current_user.get("role_name")) not in {"admin", "restaurant", "restaurant owner", "staff"}:
        current_user_id = str(current_user.get("_id") or "")
        participant_filter = {"$or": [{"sender_id": current_user_id}, {"target_user_id": current_user_id}]}
        query = {"$and": [query, participant_filter]} if query else participant_filter

    safe_limit = max(1, min(int(limit or 80), 200))
    rows = list(db.chat_messages.find(query).sort("created_at", DESCENDING).limit(safe_limit))
    rows.reverse()
    return {"success": True, "messages": serialize_docs(rows)}


@router.get("/api/chat/threads", dependencies=[Depends(require_management)])
def list_chat_threads(role: Optional[str] = None, limit: int = 30) -> dict[str, Any]:
    db = get_db()
    normalized_role = normalize_role(role)
    query: dict[str, Any] = {}
    if normalized_role in {"admin", "restaurant", "delivery", "customer"}:
        query["$or"] = [{"target": normalized_role}, {"sender_role": normalized_role}]

    safe_limit = max(1, min(int(limit or 30), 100))
    pipeline: list[dict[str, Any]] = [
        {"$match": query},
        {"$sort": {"created_at": ASCENDING}},
        {"$group": {"_id": "$order_id", "last_message": {"$last": "$$ROOT"}, "count": {"$sum": 1}}},
        {"$sort": {"last_message.created_at": DESCENDING}},
        {"$limit": safe_limit},
    ]
    threads = list(db.chat_messages.aggregate(pipeline))
    for thread in threads:
        thread["order_id"] = thread.pop("_id")
    return {"success": True, "threads": serialize_docs(threads)}
