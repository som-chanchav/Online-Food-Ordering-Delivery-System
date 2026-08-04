from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv


BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR.parent / ".env")
load_dotenv(BASE_DIR / ".env", override=True)
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from database.database import ensure_indexes

from api.analytics_api import router as analytics_api_router
from api.auth_api import router as auth_api_router
from api.banner_api import router as banner_api_router
from api.coupon_api import router as coupon_api_router
from api.contact_api import router as contact_api_router
from api.customer_api import router as customer_api_router
from api.customer_state_api import router as customer_state_api_router
from api.delivery_api import drivers_router, restaurants_router
from api.expense_api import router as expense_api_router
from api.food_api import categories_router, foods_router
from api.notification_api import router as notification_api_router
from api.order_api import router as order_api_router
from api.payment_api import router as payment_api_router
from api.report_api import router as report_api_router
from api.review_api import router as review_api_router
from api.settings_api import router as settings_api_router
from api.user_api import router as user_api_router
from api.websocket_api import router as websocket_api_router
from config import APP_DESCRIPTION, APP_TITLE, APP_VERSION, CORS_ALLOW_ALL, CORS_ORIGINS, STATIC_DIR, UPLOADS_DIR
from routes.admin import router as admin_pages_router
from routes.api import router as system_router
from routes.customer import router as customer_pages_router
from routes.kitchen import router as kitchen_pages_router


app = FastAPI(
    title=APP_TITLE,
    description=APP_DESCRIPTION,
    version=APP_VERSION,
)


UTF8_CONTENT_TYPES = (
    "text/html",
    "text/css",
    "text/javascript",
    "application/javascript",
    "application/json",
)


@app.middleware("http")
async def ensure_utf8_charset(request, call_next):
    response = await call_next(request)
    content_type = response.headers.get("content-type", "")
    normalized = content_type.lower()
    is_utf8_text = False
    if content_type and "charset=" not in normalized:
        if any(normalized.startswith(media_type) for media_type in UTF8_CONTENT_TYPES):
            response.headers["content-type"] = f"{content_type}; charset=utf-8"
            is_utf8_text = True
    elif any(normalized.startswith(media_type) for media_type in UTF8_CONTENT_TYPES):
        is_utf8_text = True
    if is_utf8_text:
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=not CORS_ALLOW_ALL,
    allow_methods=["*"],
    allow_headers=["*"],
)

STATIC_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")


@app.on_event("startup")
def initialize_database_indexes() -> None:
    ensure_indexes()

# API routers
app.include_router(system_router)
app.include_router(analytics_api_router)
app.include_router(expense_api_router)
app.include_router(restaurants_router)
app.include_router(drivers_router)
app.include_router(user_api_router)
app.include_router(report_api_router)
app.include_router(auth_api_router)
app.include_router(customer_api_router)
app.include_router(customer_state_api_router)
app.include_router(categories_router)
app.include_router(foods_router)
app.include_router(review_api_router)
app.include_router(order_api_router)
app.include_router(payment_api_router)
app.include_router(coupon_api_router)
app.include_router(contact_api_router)
app.include_router(banner_api_router)
app.include_router(settings_api_router)
app.include_router(notification_api_router)
app.include_router(websocket_api_router)

# HTML page routers
app.include_router(customer_pages_router)
app.include_router(admin_pages_router)
app.include_router(kitchen_pages_router)


if __name__ == "__main__":
    import uvicorn

    # To run this app from this folder, use:
    # uvicorn app:app --host 127.0.0.1 --port 8001 --reload
    uvicorn.run("app:app", host="127.0.0.1", port=8001, reload=True)
