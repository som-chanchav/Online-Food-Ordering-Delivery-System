"""
Seed MongoDB with demo data for the Food Ordering & Delivery + POS System.
Run with:
    python database/seed.py

By default this script is safe: if the database already has data, it will
skip seeding so user-created staff, reviews, orders, and uploads are not lost.
To intentionally wipe demo collections and reseed, run:
    python database/seed.py --reset
"""
import os
import sys
from datetime import datetime
from pathlib import Path

from pymongo import MongoClient

APP_DIR = Path(__file__).resolve().parents[1]
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from config import MONGO_DB_NAME, MONGO_URL
from database.database import hash_password

SEED_COLLECTIONS = [
    "users",
    "categories",
    "foods",
    "orders",
    "order_items",
    "coupons",
    "reviews",
    "notifications",
    "expenses",
    "restaurants",
    "drivers",
    "chat_messages",
]

DEMO_PASSWORDS = {
    "admin@example.com": "admin123",
    "staff@example.com": "staff123",
    "restaurant@example.com": "restaurant123",
    "customer@example.com": "customer123",
    "delivery@example.com": "delivery123",
}


def now() -> str:
    return datetime.now().isoformat(sep=" ", timespec="seconds")


def wants_reset() -> bool:
    return "--reset" in sys.argv or os.getenv("RESET_DATABASE", "").lower() in {"1", "true", "yes", "on"}


def print_counts(db) -> None:
    print(f"Database: {MONGO_URL}{MONGO_DB_NAME}")
    for collection in SEED_COLLECTIONS:
        print(f"{collection}: {db[collection].count_documents({})}")


def sync_demo_passwords(db) -> None:
    updated = 0
    for email, password in DEMO_PASSWORDS.items():
        result = db.users.update_one(
            {"email": email},
            {"$set": {"password": hash_password(password), "updated_at": now()}},
        )
        updated += result.modified_count
    if updated:
        print(f"Synchronized {updated} demo account password(s).")


def seed(reset: bool = False):
    client = MongoClient(MONGO_URL)
    db = client[MONGO_DB_NAME]

    if not reset:
        existing_counts = {collection: db[collection].count_documents({}) for collection in SEED_COLLECTIONS}
        if any(existing_counts.values()):
            sync_demo_passwords(db)
            print("Database already has data. Skipping seed to protect existing storage.")
            print("Use `python database/seed.py --reset` only when you really want to wipe demo data.")
            print_counts(db)
            return

    if reset:
        for col in SEED_COLLECTIONS:
            db[col].delete_many({})

    db.users.create_index("email", unique=True)
    db.coupons.create_index("code", unique=True)

    admin_id = "admin001"
    staff_user_id = "staffuser001"
    restaurant_user_id = "restuser001"
    customer_id = "cust001"
    delivery_user_id = "driveruser001"
    db.users.insert_many([
        {
            "_id": admin_id,
            "name": "Admin User",
            "email": "admin@example.com",
            "password": hash_password("admin123"),
            "phone": "012345678",
            "role_name": "Admin",
            "status": "Active",
            "created_at": now(),
        },
        {
            "_id": staff_user_id,
            "name": "Demo Staff",
            "email": "staff@example.com",
            "password": hash_password("staff123"),
            "phone": "010203040",
            "role_name": "Staff",
            "status": "Active",
            "created_at": now(),
        },
        {
            "_id": restaurant_user_id,
            "name": "Demo Restaurant",
            "email": "restaurant@example.com",
            "password": hash_password("restaurant123"),
            "phone": "011222333",
            "role_name": "Restaurant",
            "status": "Active",
            "created_at": now(),
        },
        {
            "_id": customer_id,
            "name": "Demo Customer",
            "email": "customer@example.com",
            "password": hash_password("customer123"),
            "phone": "098765432",
            "role_name": "Customer",
            "status": "Active",
            "created_at": now(),
        },
        {
            "_id": delivery_user_id,
            "name": "Demo Delivery Staff",
            "email": "delivery@example.com",
            "password": hash_password("delivery123"),
            "phone": "099888777",
            "role_name": "Delivery Staff",
            "status": "Active",
            "created_at": now(),
        },
    ])

    db.categories.insert_many([
        {"_id": "cat1", "name": "Pizza", "description": "Italian pizzas", "status": "Active", "created_at": now()},
        {"_id": "cat2", "name": "Burgers", "description": "Beef and chicken burgers", "status": "Active", "created_at": now()},
        {"_id": "cat3", "name": "Asian Bowls", "description": "Noodles and rice bowls", "status": "Active", "created_at": now()},
        {"_id": "cat4", "name": "Drinks", "description": "Soft drinks and juices", "status": "Active", "created_at": now()},
    ])

    db.foods.insert_many([
    {"_id": "food1", "category_id": "cat1", "name": "Margherita Pizza", "description": "Classic cheese pizza",
     "price": 0.01, "original_price": 10.0, "discount_percent": 15, "stock": 20,
     "image": "https://images.unsplash.com/photo-1604068549290-dea0e4a305ca?auto=format&fit=crop&w=900&q=80",
     "detail": "Fresh basil, mozzarella, tomato sauce", "status": "Active", "rating": 5.0, "review_count": 2000,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food2", "category_id": "cat2", "name": "Classic Beef Burger", "description": "Juicy beef patty",
     "price": 0.01, "original_price": None, "discount_percent": 0, "stock": 30,
     "image": "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=900&q=80",
     "detail": "Beef patty, lettuce, tomato, cheese", "status": "Active", "rating": 4.5, "review_count": 1500,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food3", "category_id": "cat3", "name": "Spicy Beef Noodle", "description": "Asian spicy noodle bowl",
     "price": 7.25, "original_price": 8.5, "discount_percent": 15, "stock": 15,
     "image": "https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=900&q=80",
     "detail": "Beef, noodles, spicy broth", "status": "Active", "rating": 5.0, "review_count": 2000,
     "delivery_time": "10-20 min", "created_at": now()},

    {"_id": "food4", "category_id": "cat4", "name": "Fresh Orange Juice", "description": "100% natural juice",
     "price": 2.5, "original_price": None, "discount_percent": 0, "stock": 50,
     "image": "https://images.unsplash.com/photo-1600271886742-f049cd451bba?auto=format&fit=crop&w=900&q=80",
     "detail": "Freshly squeezed oranges", "status": "Active", "rating": 4.0, "review_count": 800,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food5", "category_id": "cat1", "name": "Pepperoni Pizza", "description": "Classic pepperoni pizza",
     "price": 9.5, "original_price": 11.0, "discount_percent": 14, "stock": 25,
     "image": "https://images.unsplash.com/photo-1628840042765-356cda07504e?auto=format&fit=crop&w=900&q=80",
     "detail": "Pepperoni, mozzarella cheese, tomato sauce", "status": "Active", "rating": 4.8, "review_count": 1250,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food6", "category_id": "cat2", "name": "Chicken Burger", "description": "Crispy chicken burger",
     "price": 5.75, "original_price": 7.0, "discount_percent": 18, "stock": 35,
     "image": "https://images.unsplash.com/photo-1606755962773-d324e0a13086?auto=format&fit=crop&w=900&q=80",
     "detail": "Crispy chicken, lettuce, cheese, special sauce", "status": "Active", "rating": 4.6, "review_count": 980,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food7", "category_id": "cat3", "name": "Chicken Rice Bowl", "description": "Chicken with steamed rice",
     "price": 6.25, "original_price": None, "discount_percent": 0, "stock": 28,
     "image": "https://images.unsplash.com/photo-1604909052743-94e838986d24?auto=format&fit=crop&w=900&q=80",
     "detail": "Grilled chicken, steamed rice, vegetables", "status": "Active", "rating": 4.7, "review_count": 760,
     "delivery_time": "10-20 min", "created_at": now()},

    {"_id": "food8", "category_id": "cat4", "name": "Iced Lemon Tea", "description": "Refreshing iced lemon tea",
     "price": 1.75, "original_price": None, "discount_percent": 0, "stock": 60,
     "image": "https://images.unsplash.com/photo-1556679343-c7306c1976bc?auto=format&fit=crop&w=900&q=80",
     "detail": "Tea, fresh lemon, ice and sugar", "status": "Active", "rating": 4.4, "review_count": 540,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food9", "category_id": "cat1", "name": "Hawaiian Pizza", "description": "Sweet and savory Hawaiian pizza",
     "price": 10.0, "original_price": 12.0, "discount_percent": 17, "stock": 18,
     "image": "https://images.unsplash.com/photo-1594007654729-407eedc4be65?auto=format&fit=crop&w=900&q=80",
     "detail": "Ham, pineapple, mozzarella and tomato sauce", "status": "Active", "rating": 4.5, "review_count": 870,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food10", "category_id": "cat2", "name": "Double Cheese Burger", "description": "Double beef and cheese burger",
     "price": 7.5, "original_price": 9.0, "discount_percent": 17, "stock": 24,
     "image": "https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=900&q=80",
     "detail": "Double beef patties, double cheese, lettuce and sauce", "status": "Active", "rating": 4.9, "review_count": 1850,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food11", "category_id": "cat3", "name": "Seafood Fried Rice", "description": "Fried rice with fresh seafood",
     "price": 7.0, "original_price": 8.0, "discount_percent": 13, "stock": 22,
     "image": "https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=900&q=80",
     "detail": "Rice, shrimp, squid, vegetables and egg", "status": "Active", "rating": 4.7, "review_count": 930,
     "delivery_time": "15-25 min", "created_at": now()},

    {"_id": "food12", "category_id": "cat4", "name": "Coca Cola", "description": "Cold carbonated soft drink",
     "price": 1.25, "original_price": None, "discount_percent": 0, "stock": 100,
     "image": "https://images.unsplash.com/photo-1622483767028-3f66f32aef97?auto=format&fit=crop&w=900&q=80",
     "detail": "Chilled Coca Cola soft drink", "status": "Active", "rating": 4.5, "review_count": 1200,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food13", "category_id": "cat1", "name": "BBQ Chicken Pizza", "description": "Pizza topped with BBQ chicken",
     "price": 10.5, "original_price": 12.5, "discount_percent": 16, "stock": 20,
     "image": "https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=900&q=80",
     "detail": "BBQ chicken, mozzarella, onions and BBQ sauce", "status": "Active", "rating": 4.8, "review_count": 1150,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food14", "category_id": "cat2", "name": "Fish Burger", "description": "Crispy fish fillet burger",
     "price": 6.75, "original_price": None, "discount_percent": 0, "stock": 26,
     "image": "https://images.unsplash.com/photo-1571091718767-18b5b1457add?auto=format&fit=crop&w=900&q=80",
     "detail": "Crispy fish fillet, lettuce, cheese and tartar sauce", "status": "Active", "rating": 4.3, "review_count": 650,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food15", "category_id": "cat3", "name": "Beef Lok Lak Rice", "description": "Cambodian beef rice dish",
     "price": 7.75, "original_price": 9.0, "discount_percent": 14, "stock": 30,
     "image": "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=900&q=80",
     "detail": "Beef cubes, steamed rice, vegetables and pepper sauce", "status": "Active", "rating": 4.9, "review_count": 1400,
     "delivery_time": "15-25 min", "created_at": now()},

    {"_id": "food16", "category_id": "cat4", "name": "Mango Smoothie", "description": "Fresh mango smoothie",
     "price": 3.0, "original_price": 3.5, "discount_percent": 14, "stock": 45,
     "image": "https://images.unsplash.com/photo-1505252585461-04db1eb84625?auto=format&fit=crop&w=900&q=80",
     "detail": "Fresh mango, milk, ice and sugar", "status": "Active", "rating": 4.8, "review_count": 920,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food17", "category_id": "cat1", "name": "Vegetable Pizza", "description": "Healthy vegetable pizza",
     "price": 8.75, "original_price": None, "discount_percent": 0, "stock": 23,
     "image": "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=900&q=80",
     "detail": "Bell peppers, mushrooms, onions, olives and mozzarella", "status": "Active", "rating": 4.4, "review_count": 710,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food18", "category_id": "cat2", "name": "Spicy Chicken Burger", "description": "Hot crispy chicken burger",
     "price": 6.25, "original_price": 7.5, "discount_percent": 17, "stock": 32,
     "image": "https://images.unsplash.com/photo-1586190848861-99aa4a171e90?auto=format&fit=crop&w=900&q=80",
     "detail": "Spicy chicken, lettuce, cheese and chili sauce", "status": "Active", "rating": 4.7, "review_count": 1080,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food19", "category_id": "cat3", "name": "Pad Thai", "description": "Traditional Thai fried noodles",
     "price": 6.95, "original_price": 8.0, "discount_percent": 13, "stock": 25,
     "image": "https://images.unsplash.com/photo-1559314809-0d155014e29e?auto=format&fit=crop&w=900&q=80",
     "detail": "Rice noodles, egg, vegetables, peanuts and special sauce", "status": "Active", "rating": 4.8, "review_count": 1320,
     "delivery_time": "10-20 min", "created_at": now()},

    {"_id": "food20", "category_id": "cat4", "name": "Milk Tea", "description": "Sweet iced milk tea",
     "price": 2.25, "original_price": None, "discount_percent": 0, "stock": 70,
     "image": "https://images.unsplash.com/photo-1558857563-b371033873b8?auto=format&fit=crop&w=900&q=80",
     "detail": "Black tea, fresh milk, sugar and ice", "status": "Active", "rating": 4.6, "review_count": 1600,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food21", "category_id": "cat1", "name": "Meat Lovers Pizza", "description": "Pizza loaded with mixed meat",
     "price": 11.25, "original_price": 13.0, "discount_percent": 13, "stock": 17,
     "image": "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?auto=format&fit=crop&w=900&q=80",
     "detail": "Beef, chicken, sausage, pepperoni and mozzarella", "status": "Active", "rating": 4.9, "review_count": 1750,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food22", "category_id": "cat2", "name": "Bacon Burger", "description": "Beef burger with crispy bacon",
     "price": 7.95, "original_price": 9.5, "discount_percent": 16, "stock": 20,
     "image": "https://images.unsplash.com/photo-1594212699903-ec8a3eca50f5?auto=format&fit=crop&w=900&q=80",
     "detail": "Beef patty, crispy bacon, cheese, lettuce and sauce", "status": "Active", "rating": 4.8, "review_count": 1280,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food23", "category_id": "cat3", "name": "Teriyaki Chicken Bowl", "description": "Japanese teriyaki chicken rice bowl",
     "price": 7.25, "original_price": None, "discount_percent": 0, "stock": 27,
     "image": "https://images.unsplash.com/photo-1543353071-873f17a7a088?auto=format&fit=crop&w=900&q=80",
     "detail": "Teriyaki chicken, steamed rice and vegetables", "status": "Active", "rating": 4.7, "review_count": 840,
     "delivery_time": "10-20 min", "created_at": now()},

    {"_id": "food24", "category_id": "cat4", "name": "Mineral Water", "description": "Cold bottled mineral water",
     "price": 0.75, "original_price": None, "discount_percent": 0, "stock": 150,
     "image": "https://images.unsplash.com/photo-1523362628745-0c100150b504?auto=format&fit=crop&w=900&q=80",
     "detail": "Pure bottled mineral water", "status": "Active", "rating": 4.5, "review_count": 500,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food25", "category_id": "cat1", "name": "Mushroom Pizza", "description": "Pizza topped with fresh mushrooms",
     "price": 9.25, "original_price": 10.5, "discount_percent": 12, "stock": 21,
     "image": "https://images.unsplash.com/photo-1593560708920-61dd98c46a4e?auto=format&fit=crop&w=900&q=80",
     "detail": "Fresh mushrooms, mozzarella cheese and tomato sauce", "status": "Active", "rating": 4.6, "review_count": 790,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food26", "category_id": "cat2", "name": "Veggie Burger", "description": "Healthy vegetable burger",
     "price": 5.95, "original_price": None, "discount_percent": 0, "stock": 29,
     "image": "https://images.unsplash.com/photo-1520072959219-c595dc870360?auto=format&fit=crop&w=900&q=80",
     "detail": "Vegetable patty, lettuce, tomato, onion and special sauce", "status": "Active", "rating": 4.3, "review_count": 620,
     "delivery_time": "10-25 min", "created_at": now()},

    {"_id": "food27", "category_id": "cat3", "name": "Tom Yum Noodle", "description": "Thai hot and sour noodle soup",
     "price": 7.5, "original_price": 8.5, "discount_percent": 12, "stock": 19,
     "image": "https://images.unsplash.com/photo-1617093727343-374698b1b08d?auto=format&fit=crop&w=900&q=80",
     "detail": "Noodles, shrimp, mushrooms and spicy tom yum broth", "status": "Active", "rating": 4.8, "review_count": 1180,
     "delivery_time": "10-20 min", "created_at": now()},

    {"_id": "food28", "category_id": "cat4", "name": "Passion Soda", "description": "Refreshing passion fruit soda",
     "price": 2.5, "original_price": 3.0, "discount_percent": 17, "stock": 55,
     "image": "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=900&q=80",
     "detail": "Passion fruit, soda water, ice and sugar", "status": "Active", "rating": 4.7, "review_count": 690,
     "delivery_time": "5-10 min", "created_at": now()},

    {"_id": "food29", "category_id": "cat1", "name": "Four Cheese Pizza", "description": "Rich four cheese pizza",
     "price": 10.75, "original_price": 12.0, "discount_percent": 10, "stock": 16,
     "image": "https://images.unsplash.com/photo-1590947132387-155cc02f3212?auto=format&fit=crop&w=900&q=80",
     "detail": "Mozzarella, parmesan, cheddar and blue cheese", "status": "Active", "rating": 4.9, "review_count": 1450,
     "delivery_time": "15-30 min", "created_at": now()},

    {"_id": "food30", "category_id": "cat4", "name": "Avocado Shake", "description": "Creamy fresh avocado shake",
     "price": 3.25, "original_price": 4.0, "discount_percent": 19, "stock": 40,
     "image": "https://images.unsplash.com/photo-1623065422902-30a2d299bbe4?auto=format&fit=crop&w=900&q=80",
     "detail": "Fresh avocado, milk, ice and sugar", "status": "Active", "rating": 4.8, "review_count": 880,
     "delivery_time": "5-10 min", "created_at": now()},
    ])

    db.restaurants.insert_one({
        "_id": "rest1",
        "user_id": restaurant_user_id,
        "name": "StarFoods Main Branch",
        "phone": "0123456789",
        "address": "123 Main Street, Phnom Penh",
        "description": "Main restaurant branch",
        "status": "Active",
        "created_at": now(),
    })

    db.drivers.insert_one({
        "_id": "driver1",
        "user_id": delivery_user_id,
        "staff_code": "DRV-001",
        "name": "Demo Delivery Staff",
        "phone": "099888777",
        "vehicle_type": "Motorbike",
        "vehicle_no": "PP-1234",
        "current_status": "Available",
        "status": "Active",
        "created_at": now(),
    })

    db.coupons.insert_many([
        {
            "_id": "coup1",
            "code": "WELCOME10",
            "description": "15 percent discount for first online order",
            "discount_type": "Percent",
            "discount_value": 15.0,
            "min_order": 8.0,
            "max_discount": 5.0,
            "start_date": None,
            "end_date": None,
            "status": "Active",
            "created_at": now(),
        },
        {
            "_id": "coup2",
            "code": "SAVE5",
            "description": "Fixed $5 discount on orders over $25",
            "discount_type": "Fixed",
            "discount_value": 5.0,
            "min_order": 25.0,
            "max_discount": None,
            "start_date": None,
            "end_date": None,
            "status": "Active",
            "created_at": now(),
        },
    ])

    order1_id = "order001"
    order2_id = "order002"
    db.orders.insert_many([
        {
            "_id": order1_id,
            "order_code": "ORD-ABCD1234",
            "user_id": customer_id,
            "customer_name": "Demo Customer",
            "phone": "098765432",
            "address": "456 Street, Phnom Penh",
            "order_type": "Delivery",
            "payment_method": "Cash",
            "payment_status": "Paid",
            "subtotal": 15.75,
            "discount": 2.36,
            "total": 13.39,
            "status": "Completed",
            "coupon_code": "WELCOME10",
            "created_at": now(),
        },
        {
            "_id": order2_id,
            "order_code": "ORD-EFGH5678",
            "user_id": customer_id,
            "customer_name": "Demo Customer",
            "phone": "098765432",
            "address": "456 Street, Phnom Penh",
            "order_type": "Pickup",
            "payment_method": "Cash",
            "payment_status": "Pending",
            "subtotal": 6.5,
            "discount": 0.0,
            "total": 6.5,
            "status": "Pending",
            "coupon_code": None,
            "created_at": now(),
        },
    ])

    db.order_items.insert_many([
        {"order_id": order1_id, "food_id": "food1", "food_name": "Margherita Pizza", "qty": 1, "price": 8.5, "subtotal": 8.5},
        {"order_id": order1_id, "food_id": "food3", "food_name": "Spicy Beef Noodle", "qty": 1, "price": 7.25, "subtotal": 7.25},
        {"order_id": order2_id, "food_id": "food2", "food_name": "Classic Beef Burger", "qty": 1, "price": 6.5, "subtotal": 6.5},
    ])

    db.notifications.insert_many([
        {
            "_id": "notif1",
            "user_id": customer_id,
            "order_id": order1_id,
            "title": "Order Placed",
            "message": "Your order ORD-ABCD1234 has been placed successfully.",
            "is_read": 1,
            "created_at": now(),
        },
        {
            "_id": "notif2",
            "user_id": customer_id,
            "order_id": order2_id,
            "title": "Order Placed",
            "message": "Your order ORD-EFGH5678 has been placed successfully.",
            "is_read": 0,
            "created_at": now(),
        },
    ])

    db.expenses.insert_one({
        "_id": "exp1",
        "title": "Ingredient purchase",
        "category": "Inventory",
        "amount": 42.5,
        "note": "Seed expense for daily cost tracking",
        "restaurant_id": "rest1",
        "expense_date": now(),
        "created_at": now(),
    })

    db.reviews.insert_one({
        "_id": "rev1",
        "food_id": "food1",
        "user_id": customer_id,
        "rating": 5,
        "comment": "Best pizza in town!",
        "created_at": now(),
    })

    print("MongoDB seed completed successfully!")
    print_counts(db)


if __name__ == "__main__":
    seed(reset=wants_reset())
