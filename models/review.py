from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class ReviewCreate(BaseModel):
    review_type: str = "food" # food, restaurant, delivery, feedback, complaint
    food_id: Optional[str] = None
    user_id: Optional[str] = None
    order_id: Optional[str] = None
    rating: Optional[int] = Field(default=None, ge=1, le=5)
    comment: str = ""
