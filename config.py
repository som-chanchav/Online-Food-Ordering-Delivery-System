from __future__ import annotations

import os
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent

MONGO_URL = os.getenv("MONGO_URL", "mongodb://localhost:27017/")
MONGO_DB_NAME = os.getenv("MONGO_DB_NAME", "DeliverySystem")

TEMPLATES_DIR = BASE_DIR / "templates"
CUSTOMER_TEMPLATES_DIR = TEMPLATES_DIR / "customer"
ADMIN_TEMPLATES_DIR = TEMPLATES_DIR / "admin"
STATIC_DIR = BASE_DIR / "static"
UPLOADS_DIR = STATIC_DIR / "uploads"
INSTANCE_DIR = BASE_DIR / "instance"
SQLITE_DB_PATH = INSTANCE_DIR / "app.db"

APP_NAME = os.getenv("APP_NAME", "storfoode")
APP_TITLE = "Online Food Ordering & Delivery + POS API"
APP_DESCRIPTION = "FastAPI backend for the SAD Online Food Ordering System."
APP_VERSION = "3.1.0"

AUTH_SECRET = os.getenv("AUTH_SECRET", "development-only-change-this-secret")
AUTH_TOKEN_EXPIRE_MINUTES = int(os.getenv("AUTH_TOKEN_EXPIRE_MINUTES", "480"))
BAKONG_WEBHOOK_SECRET = os.getenv("BAKONG_WEBHOOK_SECRET", "")
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "http://127.0.0.1:8001").rstrip("/")

CORS_ORIGINS_RAW = os.getenv("CORS_ORIGINS", "http://127.0.0.1:8001,http://localhost:8001").strip()
CORS_ALLOW_ALL = CORS_ORIGINS_RAW == "*"
CORS_ORIGINS = ["*"] if CORS_ALLOW_ALL else [
    origin.strip()
    for origin in CORS_ORIGINS_RAW.split(",")
    if origin.strip()
]

BAKONG_MERCHANT = os.getenv("BAKONG_MERCHANT", "merchant@example")
BAKONG_MERCHANT_NAME = os.getenv("BAKONG_MERCHANT_NAME", "Food Ecommerce Shop")
BAKONG_MERCHANT_CITY = os.getenv("BAKONG_MERCHANT_CITY", "Phnom Penh")
BAKONG_CURRENCY = os.getenv("BAKONG_CURRENCY", "USD")
BAKONG_TOKEN = os.getenv("BAKONG_TOKEN")
BAKONG_TEST_AMOUNT = float(os.getenv("BAKONG_TEST_AMOUNT", "0.01"))

# --- Email Configuration ---
MAIL_HOST = os.getenv("MAIL_HOST", "smtp.gmail.com")
MAIL_PORT = int(os.getenv("MAIL_PORT", "587"))
MAIL_USERNAME = os.getenv("MAIL_USERNAME")
MAIL_PASSWORD = os.getenv("MAIL_PASSWORD")
MAIL_FROM_ADDRESS = os.getenv("MAIL_FROM_ADDRESS", MAIL_USERNAME)
MAIL_FROM_NAME = os.getenv("MAIL_FROM_NAME", "Online Food Ordering System")
MAIL_TO_ADDRESS = os.getenv("MAIL_TO_ADDRESS")
MAIL_USE_TLS = os.getenv("MAIL_USE_TLS", "true").lower() in ("true", "1", "t")
MAIL_USE_SSL = os.getenv("MAIL_USE_SSL", "false").lower() in ("true", "1", "t")

# Determine encryption method from TLS/SSL flags
MAIL_ENCRYPTION = None
if MAIL_USE_SSL:
    MAIL_ENCRYPTION = "ssl"
elif MAIL_USE_TLS:
    MAIL_ENCRYPTION = "tls"

# --- Telegram Notification Configuration ---
TELEGRAM_ENABLED = os.getenv("TELEGRAM_ENABLED", "true").strip().lower() not in {
    "0",
    "false",
    "no",
    "off",
}
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
TELEGRAM_BOT_USERNAME = os.getenv("TELEGRAM_BOT_USERNAME", "").strip()
