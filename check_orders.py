from database.database import get_db
db = get_db()
orders = list(db.orders.find().sort('created_at', -1).limit(10))
for o in orders:
    print(f"ID: {o.get('_id')} | Status: {o.get('status')} | Driver: {o.get('driver_id')} | Type: {o.get('order_type')} | Payment: {o.get('payment_status')}")
