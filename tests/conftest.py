from __future__ import annotations

import mongomock
import pytest


@pytest.fixture
def mongo_db():
    return mongomock.MongoClient()["online_food_test"]
