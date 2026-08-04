# Online Food Ordering & Delivery System

Professional online food ordering, delivery, and restaurant management system built with FastAPI, MongoDB, HTML/CSS, and vanilla JavaScript.

This repository includes customer ordering, admin management, restaurant menu/order handling, delivery workflow, reviews, reporting, Telegram notifications, email delivery status, wallet/loyalty points, promo codes, banner management, and Bakong/QR payment flow.

Customer cart and favorites are stored in MongoDB for logged-in users, with localStorage kept as a guest fallback and offline browser cache.

## Run With Docker

```powershell
docker compose up -d --build
```

Open:

- Customer site: http://127.0.0.1:8001/
- Admin dashboard: http://127.0.0.1:8001/dashboard
- Restaurant dashboard: http://127.0.0.1:8001/restaurant/dashboard
- Delivery dashboard: http://127.0.0.1:8001/delivery/orders

## Demo Accounts

After seeding a fresh database:

- Admin: `admin@example.com` / `admin123`
- Staff: `staff@example.com` / `staff123`
- Restaurant: `restaurant@example.com` / `restaurant123`
- Customer: `customer@example.com` / `customer123`
- Delivery: `delivery@example.com` / `delivery123`

## Main Features

- Customer storefront with food browsing, search, cart, favorites, checkout, order history, reviews, and account profile.
- Admin dashboard for food, categories, orders, delivery failures, users, staff activity, reviews, reports, promo codes, and homepage banners.
- Restaurant and delivery dashboards with role-based workflow screens.
- Order lifecycle with stock deduction, cancellation policy, delivery failure handling, notifications, and audit history.
- Payments through Bakong KHQR, Pay on Delivery QR, wallet balance, and loyalty points.
- Marketing tools including promo codes/coupons, free delivery pass, and homepage banner/slider management.
- Realtime WebSocket notifications with Khmer audio prompts for customers, restaurants, and delivery staff.

## Seed Data

The seed script is safe by default and skips seeding when the database already has data.

```powershell
docker compose exec -T app python database/seed.py
```

Only reset demo data intentionally:

```powershell
docker compose exec -T app python database/seed.py --reset
```

Do not use `docker compose down -v` unless you want to remove database storage.

## Environment

Copy `.env.example` to `.env` and fill in any integration credentials.

Important settings:

- `CORS_ORIGINS`: allowed frontend origins.
- `REVIEW_SEED_ENABLED=false`: keeps the dangerous review demo seed endpoint disabled.
- `PASSWORD_HASH_ITERATIONS=260000`: PBKDF2 password hash strength.
- `PASSWORD_RESET_EXPIRE_MINUTES=60`: password reset link lifetime.
- `AUTH_SECRET`: HMAC secret for signed Bearer access tokens. Use at least 32 random characters.
- `AUTH_TOKEN_EXPIRE_MINUTES`: access-token lifetime (default 8 hours).
- `BAKONG_WEBHOOK_SECRET`: shared secret used to verify `X-Bakong-Signature`.
- `TELEGRAM_*`: Telegram bot notifications.
- `BAKONG_*`: Bakong/QR payment settings.
- `MAIL_*`: SMTP email delivery status settings.

## Storage

Docker stores data in local folders:

- MongoDB: `data/mongodb`
- Uploads: `static/uploads`
- Logged-in customer cart/favorites: MongoDB collections `carts` and `favorites`

Both folders are ignored by git.

## Safety Notes

- Passwords use PBKDF2-SHA256 for new users. Old SHA256 hashes are still accepted and are upgraded automatically on successful login.
- Successful and failed logins are stored in MongoDB collection `login_history`; users also receive `last_login_at` and `login_count`.
- Forgot Password creates a one-time reset token in MongoDB collection `password_resets`. If SMTP is not configured, the API returns the reset link for local testing.
- `/api/reviews/seed` is disabled unless `REVIEW_SEED_ENABLED=true`; when enabled it deletes only mock reviews marked with `seed_source=mock_reviews`.
- API requests now use signed Bearer tokens and backend role/ownership checks. Existing browser sessions must log in again after upgrading.

## Tests

```powershell
py -m pip install -r requirements-dev.txt
py -m pytest
```

The transaction integration test requires the Docker replica set:

```powershell
$env:MONGO_TEST_URL="mongodb://127.0.0.1:27017/?replicaSet=rs0"
py -m pytest -m integration
```
