from __future__ import annotations

from pydantic import BaseModel


class NotificationUpdate(BaseModel):
    is_read: bool = True
