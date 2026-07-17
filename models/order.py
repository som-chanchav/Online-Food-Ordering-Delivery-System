from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class OrderAddonIn(BaseModel):
    name: str
    price: float = 0


class OrderItemIn(BaseModel):
    food_id: str
    qty: int = 1
    variation: Optional[str] = None
    options: dict[str, str] = Field(default_factory=dict)
    addons: list[OrderAddonIn] = Field(default_factory=list)


class OrderCreate(BaseModel):
    user_id: Optional[str] = None
    email: Optional[str] = None
    customer_name: str = ""
    phone: str = ""
    address: str = ""
    delivery_latitude: Optional[float] = None
    delivery_longitude: Optional[float] = None
    delivery_map_url: Optional[str] = None
    order_type: str = "Delivery"
    payment_method: str = "Cash"
    payment_status: str = "Pending"
    coupon_code: Optional[str] = None
    wallet_points_used: int = 0
    tip_amount: float = 0
    table_number: str = ""
    pickup_time: str = ""
    items: list[OrderItemIn]


class OrderStatusUpdate(BaseModel):
    status: str


class DeliveryAcceptRequest(BaseModel):
    driver_id: str
    driver_name: str = ""
    driver_email: str = ""


class DeliveryArrivedRequest(BaseModel):
    driver_id: str = ""


class DeliveryContactLogRequest(BaseModel):
    driver_id: str = ""
    action: str
    note: str = ""


class DeliveryFailureRequest(BaseModel):
    driver_id: str = ""
    reason: str
    note: str = ""


class DeliveryFailureAdminActionRequest(BaseModel):
    action: str
    note: str = ""


class PaymentStatusUpdate(BaseModel):
    payment_status: str
