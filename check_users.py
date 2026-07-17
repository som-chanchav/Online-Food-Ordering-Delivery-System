import os, sys
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR.parent / ".env")
load_dotenv(BASE_DIR / ".env", override=True)

from database.database import get_db

db = get_db()
users = list(db.users.find())
print(f"Connected to DB: {db.name}")
print("--- USERS IN DB ---")
for u in users:
    print(f"Email: {u.get('email')} | Role: {u.get('role_name')} | Pass: {u.get('password')} | ID: {u.get('_id')}")
