from __future__ import annotations

import os

import pytest
from pymongo import MongoClient


@pytest.mark.integration
def test_mongodb_supports_transactions():
    url = os.getenv("MONGO_TEST_URL")
    if not url:
        pytest.skip("Set MONGO_TEST_URL to run replica-set transaction tests")
    client = MongoClient(url, serverSelectionTimeoutMS=5000)
    database = client["online_food_transaction_test"]
    with client.start_session() as session:
        with session.start_transaction():
            database.probe.insert_one({"ok": True}, session=session)
    assert database.probe.count_documents({"ok": True}) == 1
    database.probe.drop()
