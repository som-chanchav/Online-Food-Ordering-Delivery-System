"""
Export all MongoDB data from DeliverySystem database to JSON files.
Run with:
    python export_mongo.py
"""
import json
import sys
from pathlib import Path

from pymongo import MongoClient

APP_DIR = Path(__file__).resolve().parents[1]
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from config import MONGO_DB_NAME, MONGO_URL

EXPORT_DIR = Path(__file__).resolve().parent / "migrations" / "mongo_export"
EXPORT_DIR.mkdir(parents=True, exist_ok=True)


def export():
    client = MongoClient(MONGO_URL)
    db = client[MONGO_DB_NAME]

    collections = ["users", "categories", "foods", "orders", "order_items",
                   "coupons", "reviews", "notifications", "expenses", "restaurants"]

    all_data = {}
    for col_name in collections:
        docs = list(db[col_name].find({}))
        for doc in docs:
            if "_id" in doc:
                doc["_id"] = str(doc["_id"])
        all_data[col_name] = docs
        file_path = EXPORT_DIR / f"{col_name}.json"
        with open(file_path, "w", encoding="utf-8") as f:
            json.dump(docs, f, indent=2, ensure_ascii=False, default=str)
        print(f"Exported {col_name}: {len(docs)} documents -> {file_path}")

    all_path = EXPORT_DIR / "all_collections.json"
    with open(all_path, "w", encoding="utf-8") as f:
        json.dump(all_data, f, indent=2, ensure_ascii=False, default=str)
    print(f"\nAll collections exported -> {all_path}")

    print("\n" + "=" * 80)
    print("FULL JSON DATA")
    print("=" * 80)
    print(json.dumps(all_data, indent=2, ensure_ascii=False, default=str))


if __name__ == "__main__":
    export()
