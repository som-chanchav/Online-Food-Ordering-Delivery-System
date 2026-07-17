from __future__ import annotations

from typing import Optional

from pydantic import BaseModel


class CouponBase(BaseModel):
    code: str
    description: str = ""
    discount_type: str = "Percent"
    discount_value: float
    min_order: float = 0
    max_discount: Optional[float] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    usage_limit: Optional[int] = None
    note: str = ""
    status: str = "Active"


class CouponUpdate(BaseModel):
    code: Optional[str] = None
    status: Optional[str] = None
    description: Optional[str] = None
    discount_type: Optional[str] = None
    discount_value: Optional[float] = None
    min_order: Optional[float] = None
    max_discount: Optional[float] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    usage_limit: Optional[int] = None
    note: Optional[str] = None
