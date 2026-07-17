from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

from database.database import generate_object_id, get_db, now_iso


router = APIRouter(prefix="/api/chat", tags=["chat"])


class ChatConnectionManager:
    def __init__(self):
        self.active_connections: dict[str, list[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, order_id: str):
        await websocket.accept()
        if order_id not in self.active_connections:
            self.active_connections[order_id] = []
        self.active_connections[order_id].append(websocket)

    def disconnect(self, websocket: WebSocket, order_id: str):
        if order_id in self.active_connections:
            self.active_connections[order_id].remove(websocket)

    async def broadcast(self, message: str, order_id: str):
        if order_id in self.active_connections:
            for connection in self.active_connections[order_id]:
                await connection.send_text(message)


chat_manager = ChatConnectionManager()


def _clean_message(message: str) -> str:
    return str(message or "").strip()[:1000]


def _get_user_info(user: dict[str, Any] | None) -> dict[str, str]:
    if not user:
        return {"user_id": "system", "user_name": "System"}
    return {
        "user_id": str(user.get("_id") or user.get("id") or ""),
        "user_name": str(user.get("name") or "User"),
    }


@router.get("/history/{order_id}")
def get_chat_history(order_id: str) -> dict[str, Any]:
    db = get_db()
    messages = list(db.chat_messages.find({"order_id": order_id}).sort("created_at", 1))
    return {"success": True, "messages": messages}


@router.websocket("/ws/{order_id}")
async def websocket_endpoint(websocket: WebSocket, order_id: str):
    await chat_manager.connect(websocket, order_id)
    db = get_db()
    try:
        while True:
            data = await websocket.receive_text()
            message_text = _clean_message(data)
            if not message_text:
                continue

            user_id = websocket.query_params.get("user_id", "")
            user = db.users.find_one({"_id": user_id}) if user_id else None
            user_info = _get_user_info(user)

            message_doc = {
                "_id": generate_object_id(),
                "order_id": order_id,
                "user_id": user_info["user_id"],
                "user_name": user_info["user_name"],
                "message": message_text,
                "created_at": now_iso(),
            }
            db.chat_messages.insert_one(message_doc)

            await chat_manager.broadcast(json.dumps(message_doc, default=str), order_id)

    except WebSocketDisconnect:
        chat_manager.disconnect(websocket, order_id)
    except Exception:
        chat_manager.disconnect(websocket, order_id)