from __future__ import annotations

from typing import Optional

from pydantic import BaseModel


class ExpenseBase(BaseModel):
    title: str
    category: str = "General"
    amount: float
    note: str = ""
    restaurant_id: Optional[str] = None
