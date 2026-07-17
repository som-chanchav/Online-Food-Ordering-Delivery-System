import sys
import os
import random
import uuid
sys.path.insert(0, os.path.abspath("."))
from database.database import get_db, now_iso

db = get_db()

# Find some existing orders
orders = list(db.orders.find().limit(20))

if not orders:
    # Fallback to any orders if no delivered orders
    orders = list(db.orders.find().limit(20))

if not orders:
    print("No orders found to attach reviews to.")
    sys.exit(0)

# Clear only mock reviews created by this script. Never delete real user reviews.
db.reviews.delete_many({"seed_source": "mock_reviews"})

food_comments = [
    "ម្ហូបឆ្ងាញ់ណាស់! (Very delicious!)",
    "រសជាតិគួរសម តែរាងប្រៃបន្តិច។ (Tastes okay, but a bit salty.)",
    "វេចខ្ចប់បានល្អ និងនៅក្ដៅៗ។ (Well packed and still hot.)",
    "សាច់ផុយល្អណាស់ ពេញចិត្តខ្លាំង។ (Meat is very tender, highly satisfied.)"
]

restaurant_comments = [
    "សេវាកម្មល្អ ការវេចខ្ចប់មានអនាម័យ។ (Good service, hygienic packaging.)",
    "ធ្វើម្ហូបលឿនទាន់ចិត្ត! (Cooked very fast!)",
    "ភោជនីយដ្ឋាននេះតែងតែធ្វើត្រូវតាមការកម្ម៉ង់។ (This restaurant always gets the order right.)"
]

delivery_comments = [
    "អ្នកដឹកជញ្ជូនរួសរាយរាក់ទាក់។ (Friendly delivery driver.)",
    "ដឹកមកលឿនមុនម៉ោងកំណត់! (Delivered faster than expected!)",
    "អ្នកដឹកមិនសូវស្គាល់ផ្លូវ តែគាត់ព្យាយាមរក។ (Driver didn't know the way well, but tried to find it.)"
]

feedback_comments = [
    "App ងាយស្រួលប្រើ ខ្ញុំចូលចិត្ត! (App is easy to use, I like it!)",
    "ចង់ឱ្យមានមុខម្ហូបច្រើនជាងនេះនៅតំបន់ខ្ញុំ។ (Want more food options in my area.)",
    "ប្រព័ន្ធទូទាត់ប្រាក់ដំណើរការរលូន។ (Payment system works smoothly.)"
]

complaint_comments = [
    "អ្នកដឹកយកមកកំពប់ទឹកស៊ុបអស់ខ្លះ។ (Driver spilled some soup.)",
    "រង់ចាំយូរពេក ជាង១ម៉ោងទើបបាន។ (Waited too long, over an hour.)",
    "ម្ហូបរាងជូរខុសប្រក្រតី សូមជួយពិនិត្យមើលផង។ (Food tastes unusually sour, please check.)"
]

review_types = [
    ("food", food_comments),
    ("restaurant", restaurant_comments),
    ("delivery", delivery_comments),
    ("feedback", feedback_comments),
    ("complaint", complaint_comments)
]

count = 0
for i, order in enumerate(orders):
    # Pick 2-3 random review types for this order
    selected_types = random.sample(review_types, k=random.randint(1, 3))
    
    for r_type, comments in selected_types:
        rating = random.randint(3, 5) if r_type != "complaint" else random.randint(1, 2)
        comment = random.choice(comments)
        
        doc = {
            "review_type": r_type,
            "order_id": str(order["_id"]),
            "user_id": order.get("user_id"),
            "customer_name": order.get("customer_name") or order.get("name") or "អតិថិជនសាកល្បង",
            "customer_phone": order.get("customer_phone") or order.get("phone"),
            "rating": rating,
            "comment": comment,
            "seed_source": "mock_reviews",
            "created_at": now_iso()
        }
        
        # If food review, randomly pick an item from the order
        if r_type == "food" and order.get("items"):
            item = random.choice(order["items"])
            doc["food_id"] = item.get("food_id")
            doc["food_name"] = item.get("name")
        
        db.reviews.insert_one(doc)
        count += 1

print(f"Successfully generated {count} mock reviews across different categories!")
