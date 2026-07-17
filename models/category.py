from __future__ import annotations

from typing import Optional

from pydantic import BaseModel


class CategoryBase(BaseModel):
    name: str
    description: str = ""


class CategoryUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    status: Optional[str] = None
