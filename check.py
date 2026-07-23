from pymongo import MongoClient
db = MongoClient('mongodb://localhost:27017')['DeliverySystem']
docs = list(db.orders.find())
print(f'Total orders in db: {len(docs)}')
for d in docs:
    print(d.get('order_code'), d.get('status'), repr(d.get('driver_id')))
