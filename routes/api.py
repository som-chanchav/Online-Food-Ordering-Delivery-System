from __future__ import annotations

from fastapi import APIRouter

from config import MONGO_DB_NAME, MONGO_URL
from database.database import get_mongo_client


router = APIRouter(tags=["system"])


@router.get("/api/health")
def health() -> dict[str, str]:
    try:
        client = get_mongo_client()
        client.admin.command("ping")
        return {"success": "true", "status": "online", "database": f"{MONGO_URL}{MONGO_DB_NAME}"}
    except Exception as exc:
        return {"success": "false", "status": "offline", "error": str(exc)}
