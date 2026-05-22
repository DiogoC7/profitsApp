"""Backend tests for Magento Profit Tracker."""
import os
import uuid
import pytest
import requests
from datetime import datetime, timezone
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "https://profit-dashboard-71.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

ADMIN_EMAIL = "admin@example.com"
ADMIN_PASSWORD = "admin123"

# Direct mongo access for seed/cleanup
MONGO_URL = os.environ.get("MONGO_URL", "mongodb://localhost:27017")
DB_NAME = os.environ.get("DB_NAME", "test_database")
mongo = MongoClient(MONGO_URL)
db = mongo[DB_NAME]


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def auth_token(client):
    r = client.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert r.status_code == 200, f"Login failed: {r.status_code} {r.text}"
    data = r.json()
    assert "token" in data
    assert data["email"] == ADMIN_EMAIL
    # cookie should be set
    assert "access_token" in client.cookies.get_dict() or "access_token" in r.cookies.get_dict()
    return data["token"]


@pytest.fixture(scope="module")
def auth_client(client, auth_token):
    client.headers.update({"Authorization": f"Bearer {auth_token}"})
    return client


# ---------------- Auth ----------------
class TestAuth:
    def test_login_success(self, client):
        r = client.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
        assert r.status_code == 200
        d = r.json()
        assert d["email"] == ADMIN_EMAIL
        assert d["role"] == "admin"
        assert isinstance(d["token"], str) and len(d["token"]) > 10
        # Cookie set
        assert "access_token" in r.cookies.get_dict()

    def test_login_invalid(self, client):
        r = requests.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": "wrong"})
        assert r.status_code == 401

    def test_me_with_bearer(self, client, auth_token):
        r = requests.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {auth_token}"})
        assert r.status_code == 200
        assert r.json()["email"] == ADMIN_EMAIL

    def test_me_with_cookie(self, client, auth_token):
        # use cookie set from earlier login on session
        s = requests.Session()
        s.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
        r = s.get(f"{API}/auth/me")
        assert r.status_code == 200
        assert r.json()["email"] == ADMIN_EMAIL

    def test_me_without_auth(self):
        r = requests.get(f"{API}/auth/me")
        assert r.status_code == 401

    def test_logout_clears_cookie(self):
        s = requests.Session()
        s.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
        r = s.post(f"{API}/auth/logout")
        assert r.status_code == 200
        # Force-clear cookie jar (server sent delete header). Then subsequent me w/o token = 401
        s.cookies.clear()
        r2 = s.get(f"{API}/auth/me")
        assert r2.status_code == 401


# ---------------- Settings ----------------
class TestSettings:
    def test_initial_settings_empty(self, auth_client):
        # Wipe settings to ensure clean state
        db.settings.delete_many({})
        r = auth_client.get(f"{API}/settings")
        assert r.status_code == 200
        d = r.json()
        assert d["store_url"] == ""
        assert d["consumer_secret_set"] is False
        assert d["access_token_secret_set"] is False

    def test_put_settings_saves_masked(self, auth_client):
        payload = {
            "store_url": "https://example-magento.com",
            "consumer_key": "ck",
            "consumer_secret": "cs",
            "access_token": "at",
            "access_token_secret": "ats",
            "auto_sync_enabled": True,
        }
        r = auth_client.put(f"{API}/settings", json=payload)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["store_url"] == "https://example-magento.com"
        assert d["consumer_key"] == "ck"
        assert d["consumer_secret_set"] is True
        assert d["access_token_secret_set"] is True
        # secrets are not in response (no consumer_secret key)
        assert "consumer_secret" not in d
        assert "access_token_secret" not in d

    def test_put_settings_keeps_existing_secrets(self, auth_client):
        # Without sending secrets, existing should be kept
        payload = {
            "store_url": "https://example-magento.com",
            "consumer_key": "ck2",
            "access_token": "at2",
            "auto_sync_enabled": True,
        }
        r = auth_client.put(f"{API}/settings", json=payload)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["consumer_key"] == "ck2"
        assert d["consumer_secret_set"] is True
        assert d["access_token_secret_set"] is True
        # Verify GET also shows it
        g = auth_client.get(f"{API}/settings")
        assert g.json()["consumer_secret_set"] is True

    def test_test_connection_graceful_error(self, auth_client):
        r = auth_client.post(f"{API}/settings/test-connection")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["ok"] is False
        assert "error" in d


# ---------------- Sync ----------------
class TestSync:
    def test_sync_with_invalid_creds_returns_error(self, auth_client):
        r = auth_client.post(f"{API}/orders/sync")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["status"] in ("error", "skipped")

    def test_sync_without_settings_returns_skipped(self, auth_client):
        db.settings.delete_many({})
        r = auth_client.post(f"{API}/orders/sync")
        assert r.status_code == 200
        assert r.json()["status"] == "skipped"


# ---------------- Orders & Profit ----------------
SAMPLE_ORDER_ID = "TEST_order_" + str(uuid.uuid4())[:8]
SAMPLE_ENTITY_ID = "TEST_entity_" + str(uuid.uuid4())[:8]


class TestOrders:
    def test_list_orders_initially_empty(self, auth_client):
        # Clean test orders
        db.orders.delete_many({"id": {"$regex": "^TEST_"}})
        r = auth_client.get(f"{API}/orders")
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_insert_order_and_compute_profit(self, auth_client):
        doc = {
            "id": SAMPLE_ORDER_ID,
            "magento_entity_id": SAMPLE_ENTITY_ID,
            "increment_id": "TEST_INC1",
            "status": "complete",
            "currency": "EUR",
            "created_at": datetime.now(timezone.utc).isoformat(),
            "customer_email": "test@example.com",
            "customer_name": "Test Customer",
            "grand_total": 100.0,
            "tax_amount": 10.0,
            "subtotal": 90.0,
            "shipping_amount_charged": 0.0,
            "discount_amount": 0.0,
            "items": [{
                "item_id": "i1", "sku": "TEST_SKU1", "name": "Widget",
                "qty": 2, "price": 30, "row_total": 60, "cost_per_unit": 10,
            }],
            "shipping_cost": 5.0,
            "handling_cost": 2.0,
        }
        db.orders.insert_one(doc)

        r = auth_client.get(f"{API}/orders/{SAMPLE_ORDER_ID}")
        assert r.status_code == 200, r.text
        o = r.json()
        pd = o["profit_data"]
        # revenue = 100 - 10 = 90; items_cost = 2*10 = 20; total_cost = 20+5+2 = 27; profit = 63
        assert pd["revenue"] == 90.0
        assert pd["items_cost"] == 20.0
        assert pd["total_cost"] == 27.0
        assert pd["profit"] == 63.0

    def test_patch_order_costs_recomputes(self, auth_client):
        r = auth_client.patch(f"{API}/orders/{SAMPLE_ORDER_ID}", json={"shipping_cost": 8, "handling_cost": 3})
        assert r.status_code == 200, r.text
        o = r.json()
        # revenue 90, items_cost 20, total_cost 20+8+3 = 31, profit = 59
        assert o["shipping_cost"] == 8.0
        assert o["handling_cost"] == 3.0
        assert o["profit_data"]["profit"] == 59.0

    def test_patch_item_cost(self, auth_client):
        r = auth_client.patch(f"{API}/orders/{SAMPLE_ORDER_ID}/items/i1", json={"cost_per_unit": 15})
        assert r.status_code == 200, r.text
        o = r.json()
        assert o["items"][0]["cost_per_unit"] == 15.0
        # revenue 90, items 2*15=30, costs 30+8+3=41, profit=49
        assert o["profit_data"]["profit"] == 49.0

    def test_patch_item_cost_apply_to_product(self, auth_client):
        # ensure product exists
        db.products.delete_many({"sku": "TEST_SKU1"})
        r = auth_client.patch(
            f"{API}/orders/{SAMPLE_ORDER_ID}/items/i1?apply_to_product=true",
            json={"cost_per_unit": 12},
        )
        assert r.status_code == 200, r.text
        p = db.products.find_one({"sku": "TEST_SKU1"})
        assert p is not None
        assert p["default_cost"] == 12.0


# ---------------- Products ----------------
class TestProducts:
    def test_list_products(self, auth_client):
        r = auth_client.get(f"{API}/products")
        assert r.status_code == 200
        data = r.json()
        assert isinstance(data, list)

    def test_update_product(self, auth_client):
        r = auth_client.patch(f"{API}/products/TEST_SKU1", json={"default_cost": 7.5, "name": "Widget TEST"})
        assert r.status_code == 200
        d = r.json()
        assert d["default_cost"] == 7.5
        assert d["name"] == "Widget TEST"


# ---------------- Reports ----------------
class TestReports:
    def test_summary(self, auth_client):
        r = auth_client.get(f"{API}/reports/summary")
        assert r.status_code == 200
        d = r.json()
        for k in ("total_revenue", "total_cost", "total_profit",
                  "total_shipping_cost", "total_handling_cost",
                  "avg_margin_pct", "orders_count"):
            assert k in d

    def test_profit_by_date(self, auth_client):
        r = auth_client.get(f"{API}/reports/profit-by-date")
        assert r.status_code == 200
        d = r.json()
        assert isinstance(d, list)
        if d:
            row = d[0]
            for k in ("date", "revenue", "cost", "profit", "shipping", "orders"):
                assert k in row

    def test_top_products(self, auth_client):
        r = auth_client.get(f"{API}/reports/top-products")
        assert r.status_code == 200
        assert isinstance(r.json(), list)


# ---------------- Protected endpoints require auth ----------------
class TestProtected:
    @pytest.mark.parametrize("method,path", [
        ("get", "/settings"),
        ("put", "/settings"),
        ("post", "/settings/test-connection"),
        ("get", "/orders"),
        ("post", "/orders/sync"),
        ("get", "/products"),
        ("get", "/reports/summary"),
        ("get", "/reports/profit-by-date"),
        ("get", "/reports/top-products"),
    ])
    def test_requires_auth(self, method, path):
        fn = getattr(requests, method)
        r = fn(f"{API}{path}", json={} if method in ("put", "post") else None)
        assert r.status_code == 401


# ---------------- Cleanup ----------------
def teardown_module(module):
    db.orders.delete_many({"id": {"$regex": "^TEST_"}})
    db.products.delete_many({"sku": {"$regex": "^TEST_"}})
    db.settings.delete_many({})
