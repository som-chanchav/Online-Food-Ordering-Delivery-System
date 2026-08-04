from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pymongo import DESCENDING

from database.database import get_db, now_iso, serialize_doc, serialize_docs
from models.expense import ExpenseBase
from api.security import require_management


router = APIRouter(prefix="/api/expenses", tags=["expenses"])


@router.get("", dependencies=[Depends(require_management)])
def list_expenses() -> dict[str, Any]:
    db = get_db()
    rows = list(db.expenses.find({}).sort("expense_date", DESCENDING))
    for row in rows:
        if row.get("restaurant_id"):
            restaurant = db.restaurants.find_one({"_id": row["restaurant_id"]})
            row["restaurant_name"] = restaurant["name"] if restaurant else ""
        else:
            row["restaurant_name"] = ""
    return {"success": True, "expenses": serialize_docs(rows)}


@router.post("", dependencies=[Depends(require_management)])
def create_expense(payload: ExpenseBase) -> dict[str, Any]:
    db = get_db()
    doc = {
        "title": payload.title,
        "category": payload.category,
        "amount": payload.amount,
        "note": payload.note,
        "restaurant_id": payload.restaurant_id,
        "expense_date": now_iso(),
        "created_at": now_iso(),
    }
    result = db.expenses.insert_one(doc)
    doc["_id"] = result.inserted_id
    return {"success": True, "expense": serialize_doc(doc)}


@router.delete("/{expense_id}", dependencies=[Depends(require_management)])
def delete_expense(expense_id: str) -> dict[str, Any]:
    db = get_db()
    db.expenses.delete_one({"_id": expense_id})
    return {"success": True}
