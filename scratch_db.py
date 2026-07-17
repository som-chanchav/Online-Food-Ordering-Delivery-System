import sys
import os
import json
sys.path.insert(0, os.path.abspath("."))
from database.database import get_db

try:
    db = get_db()
    reviews = list(db["reviews"].find().limit(5))
    for r in reviews:
        r["_id"] = str(r["_id"])

    with open("scratch_db_out.json", "w", encoding="utf-8") as f:
        json.dump({"count": db["reviews"].count_documents({}), "reviews": reviews}, f, indent=2, ensure_ascii=False)
except Exception as e:
    with open("scratch_db_out.json", "w", encoding="utf-8") as f:
        json.dump({"error": str(e)}, f)
