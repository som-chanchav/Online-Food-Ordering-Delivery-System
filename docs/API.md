# storfoode API

Base URL: `http://127.0.0.1:8001`

Interactive documentation: `/docs`

OpenAPI JSON: `/openapi.json`

## Authentication

`POST /api/auth/login` returns:

```json
{
  "success": true,
  "user": { "id": "...", "role_name": "Customer" },
  "access_token": "signed-token",
  "token_type": "bearer",
  "expires_in": 28800
}
```

Send the token on protected HTTP APIs:

```http
Authorization: Bearer <access_token>
```

WebSocket clients send the same token as `token` in the `/ws` query string. The server verifies the token subject, current database role, account status, claimed role, and claimed user ID.

Public registration always creates a `Customer`; a client-supplied `role_name` is ignored. Admin, restaurant, staff, and delivery accounts must be created by an authenticated Admin through `/api/users`.

## Role policy

| Area | Allowed roles |
|---|---|
| Public menu, categories, banners and public settings | Anonymous |
| Own profile, wallet, cart, favorites and order history | Account owner or Admin |
| Order creation | Guest, or authenticated owner when `user_id` is supplied |
| Restaurant order/status operations | Admin, Restaurant, Staff |
| Delivery acceptance/workflow | Delivery staff; identity must match token |
| Products and categories mutations | Admin, Restaurant, Staff |
| Reports, analytics and expenses | Admin, Restaurant, Staff |
| Users, settings, coupons and payout decisions | Admin |
| Contact submission | Anonymous with validation/rate limit |

## Authentication endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/auth/register` | Start Customer registration and send OTP |
| POST | `/api/auth/register/verify` | Verify OTP and issue access token |
| POST | `/api/auth/register/resend` | Resend registration OTP |
| POST | `/api/auth/login` | Password login and token issuance |
| GET | `/api/auth/google` | Begin Google OAuth |
| GET | `/api/auth/google/callback` | Finish OAuth and return user/token to login page |
| GET | `/api/auth/login-history` | Admin-only login audit history |
| POST | `/api/auth/forgot-password` | Send password-reset OTP |
| POST | `/api/auth/reset-password` | Consume reset OTP/token and set password |

## Customer and user endpoints

- `GET /api/users/{user_id}` — own profile or Admin.
- `GET /api/users/{user_id}/wallet` — wallet and transaction history.
- `POST /api/users/{user_id}/wallet/top-up` — wallet top-up flow.
- `POST /api/users/{user_id}/wallet/redeem-points` — redeem loyalty points.
- `POST /api/users/{user_id}/free-delivery-pass` — purchase monthly delivery pass.
- `POST /api/users/{user_id}/avatar` — upload avatar.
- `GET|PUT /api/customer-state/{user_id}[/cart|/favorites]` — persisted customer state.
- `GET|POST|PUT|DELETE /api/users` — Admin user management.

## Catalog and marketing

- `/api/foods` — public reads; management roles create/update/delete.
- `/api/categories` — public reads; management roles create/update/delete.
- `/api/banners/public` — active homepage banners.
- `/api/banners` — Admin banner management.
- `/api/coupons/validate` — public coupon validation.
- `/api/coupons` — Admin coupon mutations.
- `/api/settings/public` — public pricing/operational settings.
- `/api/settings` — Admin-only full settings.

## Orders and delivery

- `POST /api/orders` creates an order. When `user_id` is present it must match the Bearer token.
- Order creation runs in a MongoDB transaction covering order, items, stock, coupon usage, wallet/points, and database notifications.
- `GET /api/orders` returns role-filtered data: own orders for customers, delivery-visible orders for drivers, and all orders for management.
- `GET /api/orders/user/{user_id}` and `/driver/{driver_id}` enforce ownership.
- `PATCH /api/orders/{id}/status` updates the workflow status for authorized staff.
- `PATCH /api/orders/{id}/accept-delivery`, `/arrived`, `/delivery-failed` and `POST /delivery-photo` support authenticated drivers.
- `PATCH /api/orders/{id}/payment-status` is restricted to management.
- `PATCH /api/orders/{id}/cancel` allows the owner or management.
- `DELETE /api/orders/{id}` is Admin-only.

MongoDB must run as a replica set. Docker Compose configures the local single-node set as `rs0`.

## Bakong payments

`POST /api/payments/bakong/webhook` requires an `X-Bakong-Signature` header containing the lowercase hexadecimal HMAC-SHA256 of the exact raw JSON request body using `BAKONG_WEBHOOK_SECRET`.

The webhook rejects missing/invalid signatures, unknown orders, amount mismatches, and replayed `transaction_id` values. Successful transaction IDs are stored uniquely in `payment_webhooks`.

## Contact support

`POST /api/contact`

```json
{
  "name": "Sok Dara",
  "email": "sok@example.com",
  "phone": "012345678",
  "order_number": "ORD-10001",
  "subject": "order",
  "message": "Please help me check this order."
}
```

Messages are validated, rate-limited per IP, and stored in `contact_messages` with status `New`.

## Reports and realtime

- `/api/dashboard/summary`, `/api/reports/*`, `/api/analytics/*`, `/api/expenses` require management access.
- `/api/chat/messages` requires authentication and filters non-management users to conversations in which they participate.
- `/api/chat/threads` requires management access.
- `/ws` requires a valid access token.

## Errors

FastAPI validation errors use HTTP `422`. Authentication failures use `401`; authorization failures use `403`; conflicts/replays use `409`; rate limiting uses `429`. Most successful responses include `"success": true`.

## Testing

Install `requirements-dev.txt` and run `py -m pytest`. Set `MONGO_TEST_URL` to a replica-set connection string to include transaction integration tests.
