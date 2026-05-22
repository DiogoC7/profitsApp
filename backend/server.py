"""Magento Orders & Profit Tracker — FastAPI backend."""
from dotenv import load_dotenv
from pathlib import Path

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

import os
import uuid
import logging
import asyncio
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Any
from urllib.parse import urljoin

import bcrypt
import jwt
import requests
from requests_oauthlib import OAuth1
from fastapi import FastAPI, APIRouter, HTTPException, Request, Response, Depends, Query, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, EmailStr
from apscheduler.schedulers.asyncio import AsyncIOScheduler

# ---------------- Setup ----------------
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("magento-profit")

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

JWT_ALGORITHM = "HS256"
SETTINGS_ID = "magento_settings"  # singleton key
SYNC_INTERVAL_MINUTES = int(os.environ.get("SYNC_INTERVAL_MINUTES", "15"))

app = FastAPI(title="Magento Profit Tracker")
api = APIRouter(prefix="/api")
scheduler = AsyncIOScheduler()

# ---------------- Auth helpers ----------------
def hash_password(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()

def verify_password(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except Exception:
        return False

def get_jwt_secret() -> str:
    return os.environ["JWT_SECRET"]

def create_access_token(uid: str, email: str) -> str:
    payload = {"sub": uid, "email": email, "type": "access",
               "exp": datetime.now(timezone.utc) + timedelta(hours=12)}
    return jwt.encode(payload, get_jwt_secret(), algorithm=JWT_ALGORITHM)

async def get_current_user(request: Request) -> dict:
    token = request.cookies.get("access_token")
    if not token:
        auth = request.headers.get("Authorization", "")
        if auth.startswith("Bearer "):
            token = auth[7:]
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    try:
        payload = jwt.decode(token, get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")
    user = await db.users.find_one({"id": payload["sub"]}, {"_id": 0, "password_hash": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user

# ---------------- Models ----------------
class LoginIn(BaseModel):
    email: EmailStr
    password: str

class UserOut(BaseModel):
    id: str
    email: str
    name: str
    role: str

class SettingsIn(BaseModel):
    store_url: str
    consumer_key: str
    consumer_secret: Optional[str] = None  # None = keep existing
    access_token: str
    access_token_secret: Optional[str] = None  # None = keep existing
    auto_sync_enabled: bool = True
    signature_method: str = "HMAC-SHA1"
    # Mirakl marketplace (Worten)
    mirakl_enabled: bool = False
    mirakl_base_url: Optional[str] = ""
    mirakl_api_key: Optional[str] = None  # None = keep existing
    mirakl_label: Optional[str] = "Worten"

class SettingsOut(BaseModel):
    store_url: str = ""
    consumer_key: str = ""
    consumer_secret_set: bool = False
    access_token: str = ""
    access_token_secret_set: bool = False
    auto_sync_enabled: bool = True
    signature_method: str = "HMAC-SHA1"
    mirakl_enabled: bool = False
    mirakl_base_url: str = ""
    mirakl_api_key_set: bool = False
    mirakl_label: str = "Worten"
    last_sync_at: Optional[str] = None
    last_sync_status: Optional[str] = None
    last_sync_message: Optional[str] = None
    last_mirakl_sync_at: Optional[str] = None
    last_mirakl_sync_status: Optional[str] = None
    last_mirakl_sync_message: Optional[str] = None
    last_amazon_import_at: Optional[str] = None
    last_amazon_import_status: Optional[str] = None
    last_amazon_import_message: Optional[str] = None
    last_amazon_import_filename: Optional[str] = None

class OrderItemCostIn(BaseModel):
    cost_per_unit: float

class OrderCostsIn(BaseModel):
    shipping_cost: Optional[float] = None
    handling_cost: Optional[float] = None

class ProductCostIn(BaseModel):
    default_cost: float
    name: Optional[str] = None

# ---------------- Magento client ----------------
def magento_auth(s: dict) -> OAuth1:
    method = (s.get("signature_method") or "HMAC-SHA1").upper()
    if method not in ("HMAC-SHA1", "HMAC-SHA256"):
        method = "HMAC-SHA1"
    return OAuth1(
        s["consumer_key"], s["consumer_secret"],
        s["access_token"], s["access_token_secret"],
        signature_method=method,
    )

def magento_get(s: dict, path: str, params: dict | None = None) -> Any:
    base = s["store_url"].rstrip("/") + "/"
    url = urljoin(base, path.lstrip("/"))
    # OAuth1 signature breaks when `requests` re-encodes params (spaces, brackets).
    # Pre-encode them into the URL so the signature base string and the wire URL match exactly.
    if params:
        from urllib.parse import urlencode
        url = url + ("&" if "?" in url else "?") + urlencode(params, quote_via=__import__("urllib.parse", fromlist=["quote"]).quote)
    try:
        r = requests.get(url, auth=magento_auth(s), timeout=30)
    except requests.exceptions.ConnectionError:
        raise HTTPException(status_code=502, detail="Could not reach the Magento store URL")
    except requests.exceptions.Timeout:
        raise HTTPException(status_code=504, detail="Magento store timed out")
    except requests.exceptions.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Magento request failed: {type(e).__name__}")
    if r.status_code in (401, 403):
        try:
            msg = r.json().get("message") or r.text[:200]
        except Exception:
            msg = r.text[:200]
        raise HTTPException(status_code=502, detail=f"Magento auth rejected ({r.status_code}): {msg}")
    if r.status_code >= 400:
        # Try to extract Magento's own message
        try:
            msg = r.json().get("message") or r.text[:200]
        except Exception:
            msg = r.text[:200]
        raise HTTPException(status_code=502, detail=f"Magento error {r.status_code}: {msg}")
    return r.json()

# ---------------- Sync logic ----------------
def _f(v, default=0.0):
    try:
        return float(v) if v is not None else default
    except (TypeError, ValueError):
        return default

async def upsert_product(sku: str, name: str) -> float:
    if not sku:
        return 0.0
    existing = await db.products.find_one({"sku": sku}, {"_id": 0})
    if existing:
        if name and existing.get("name") != name:
            await db.products.update_one({"sku": sku}, {"$set": {"name": name}})
        return float(existing.get("default_cost", 0.0))
    await db.products.insert_one({
        "sku": sku, "name": name or sku, "default_cost": 0.0,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    })
    return 0.0

async def store_order(m: dict) -> str:
    """Map a Magento order JSON into our schema and upsert. Returns order id."""
    entity_id = str(m.get("entity_id"))
    increment_id = m.get("increment_id") or entity_id
    existing = await db.orders.find_one(
        {"source": "magento", "source_order_id": entity_id}, {"_id": 0}
    )
    if not existing:
        # Backwards compat: orders synced before source field existed
        existing = await db.orders.find_one({"magento_entity_id": entity_id}, {"_id": 0})

    # Build items (skip configurable parents, prefer simple children — common in Magento)
    raw_items = m.get("items") or []
    items_out = []
    existing_items = {it["item_id"]: it for it in (existing.get("items", []) if existing else [])}
    for it in raw_items:
        # skip parent rows if they have children represented by simple sku
        if it.get("parent_item_id"):
            # skip child — parent already represents row total. Actually Magento returns both;
            # configurable parent has product_type "configurable". We keep parent if exists, else simple.
            continue
        sku = it.get("sku") or ""
        name = it.get("name") or sku
        qty = _f(it.get("qty_ordered"), 0)
        price = _f(it.get("price"), 0)
        row_total = _f(it.get("row_total"), qty * price)
        item_id = str(it.get("item_id"))
        default_cost = await upsert_product(sku, name)
        prev = existing_items.get(item_id)
        cost_per_unit = prev["cost_per_unit"] if prev is not None else default_cost
        items_out.append({
            "item_id": item_id,
            "sku": sku,
            "name": name,
            "qty": qty,
            "price": price,
            "row_total": row_total,
            "cost_per_unit": float(cost_per_unit),
        })

    grand_total = _f(m.get("grand_total"))
    subtotal = _f(m.get("subtotal"))
    tax = _f(m.get("tax_amount"))
    shipping_charged = _f(m.get("shipping_amount"))
    discount = _f(m.get("discount_amount"))
    addr = m.get("billing_address") or {}
    customer_name = (m.get("customer_firstname") or addr.get("firstname") or "") + " " + \
                    (m.get("customer_lastname") or addr.get("lastname") or "")
    customer_name = customer_name.strip() or (m.get("customer_email") or "Guest")

    doc = {
        "source": "magento",
        "source_order_id": entity_id,
        "source_label": "Site",
        "magento_entity_id": entity_id,  # legacy field
        "increment_id": increment_id,
        "status": m.get("status") or "",
        "state": m.get("state") or "",
        "currency": m.get("order_currency_code") or "EUR",
        "created_at": m.get("created_at") or datetime.now(timezone.utc).isoformat(),
        "customer_email": m.get("customer_email") or "",
        "customer_name": customer_name,
        "subtotal": subtotal,
        "tax_amount": tax,
        "shipping_amount_charged": shipping_charged,
        "discount_amount": discount,
        "grand_total": grand_total,
        "items": items_out,
        "shipping_cost": existing.get("shipping_cost", 0.0) if existing else 0.0,
        "handling_cost": existing.get("handling_cost", 0.0) if existing else 0.0,
        "marketplace_commission": 0.0,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if existing:
        doc["id"] = existing["id"]
        await db.orders.update_one({"id": doc["id"]}, {"$set": doc})
    else:
        doc["id"] = str(uuid.uuid4())
        await db.orders.insert_one(doc)
    return doc["id"]

async def run_sync() -> dict:
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
    if not s or not s.get("store_url") or not s.get("consumer_key"):
        return {"status": "skipped", "message": "Settings not configured", "count": 0}
    try:
        # Pull last 30 days, paginated
        since = (datetime.now(timezone.utc) - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S")
        page = 1
        total_synced = 0
        while True:
            params = {
                "searchCriteria[filterGroups][0][filters][0][field]": "created_at",
                "searchCriteria[filterGroups][0][filters][0][value]": since,
                "searchCriteria[filterGroups][0][filters][0][conditionType]": "gteq",
                "searchCriteria[sortOrders][0][field]": "created_at",
                "searchCriteria[sortOrders][0][direction]": "DESC",
                "searchCriteria[pageSize]": 50,
                "searchCriteria[currentPage]": page,
            }
            data = magento_get(s, "/rest/V1/orders", params)
            items = data.get("items", []) or []
            for o in items:
                await store_order(o)
                total_synced += 1
            if len(items) < 50:
                break
            page += 1
            if page > 20:
                break
        msg = f"Synced {total_synced} orders"
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_sync_status": "success",
            "last_sync_message": msg,
        }})
        logger.info(msg)
        return {"status": "success", "message": msg, "count": total_synced}
    except HTTPException as e:
        err = str(e.detail)[:500]
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_sync_status": "error",
            "last_sync_message": err,
        }})
        return {"status": "error", "message": err, "count": 0}
    except Exception as e:
        err = f"{type(e).__name__}: {e}"[:500]
        logger.exception("sync failed")
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_sync_status": "error",
            "last_sync_message": err,
        }})
        return {"status": "error", "message": err, "count": 0}

async def auto_sync_job():
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
    if not s:
        return
    if s.get("auto_sync_enabled", True):
        await run_sync()
    if s.get("mirakl_enabled") and s.get("mirakl_base_url") and s.get("mirakl_api_key"):
        await run_mirakl_sync()

# ---------------- Mirakl (Worten) integration ----------------
def mirakl_get(s: dict, path: str, params: dict | None = None) -> Any:
    base = (s.get("mirakl_base_url") or "").rstrip("/") + "/"
    url = urljoin(base, path.lstrip("/"))
    if params:
        from urllib.parse import urlencode
        url = url + ("&" if "?" in url else "?") + urlencode(params)
    headers = {
        "Authorization": s["mirakl_api_key"],
        "Accept": "application/json",
    }
    try:
        r = requests.get(url, headers=headers, timeout=30)
    except requests.exceptions.ConnectionError:
        raise HTTPException(status_code=502, detail="Could not reach the Mirakl API URL")
    except requests.exceptions.Timeout:
        raise HTTPException(status_code=504, detail="Mirakl API timed out")
    except requests.exceptions.RequestException as e:
        raise HTTPException(status_code=502, detail=f"Mirakl request failed: {type(e).__name__}")
    if r.status_code in (401, 403):
        raise HTTPException(status_code=502, detail=f"Mirakl auth rejected ({r.status_code}). Check your API key.")
    if r.status_code >= 400:
        try:
            msg = r.json().get("message") or r.text[:200]
        except Exception:
            msg = r.text[:200]
        raise HTTPException(status_code=502, detail=f"Mirakl error {r.status_code}: {msg}")
    return r.json()

async def store_mirakl_order(o: dict, label: str = "Worten") -> str:
    """Map a Mirakl order to our schema and upsert."""
    order_id = str(o.get("order_id") or o.get("commercial_id") or "")
    if not order_id:
        return ""
    existing = await db.orders.find_one(
        {"source": "mirakl", "source_order_id": order_id}, {"_id": 0}
    )

    lines = o.get("order_lines") or []
    items_out = []
    existing_items = {it["item_id"]: it for it in (existing.get("items", []) if existing else [])}
    for ln in lines:
        sku = ln.get("offer_sku") or ln.get("product_sku") or ln.get("sku") or ""
        name = ln.get("product_title") or ln.get("offer_title") or sku
        qty = _f(ln.get("quantity"), 0)
        price = _f(ln.get("price_unit") or ln.get("price"), 0)
        row_total = _f(ln.get("total_price"), qty * price)
        item_id = str(ln.get("order_line_id") or f"{order_id}-{sku}")
        default_cost = await upsert_product(sku, name)
        prev = existing_items.get(item_id)
        cost_per_unit = prev["cost_per_unit"] if prev is not None else default_cost
        items_out.append({
            "item_id": item_id,
            "sku": sku,
            "name": name,
            "qty": qty,
            "price": price,
            "row_total": row_total,
            "cost_per_unit": float(cost_per_unit),
        })

    grand_total = _f(o.get("total_price"))
    subtotal = _f(o.get("total_price")) - _f(o.get("shipping_price"))
    shipping_charged = _f(o.get("shipping_price"))
    tax = _f(o.get("order_tax_amount"))
    # Mirakl commission — total marketplace fees deducted from the seller's payout
    commission = _f(o.get("total_commission"))
    if not commission:
        commission = sum(_f(ln.get("commission_fee"), 0) for ln in lines)

    cust = o.get("customer") or {}
    customer_email = cust.get("email") or ""
    customer_name = (cust.get("firstname", "") + " " + cust.get("lastname", "")).strip() or customer_email or "Marketplace customer"

    doc = {
        "source": "mirakl",
        "source_order_id": order_id,
        "source_label": label,
        "increment_id": order_id,
        "status": (o.get("state_code") or o.get("order_state") or "").lower(),
        "state": o.get("order_state") or "",
        "currency": o.get("currency_iso_code") or "EUR",
        "created_at": o.get("created_date") or o.get("acceptance_decision_date") or datetime.now(timezone.utc).isoformat(),
        "customer_email": customer_email,
        "customer_name": customer_name,
        "subtotal": subtotal,
        "tax_amount": tax,
        "shipping_amount_charged": shipping_charged,
        "discount_amount": 0.0,
        "grand_total": grand_total,
        "items": items_out,
        "shipping_cost": existing.get("shipping_cost", 0.0) if existing else 0.0,
        "handling_cost": existing.get("handling_cost", 0.0) if existing else 0.0,
        "marketplace_commission": commission,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if existing:
        doc["id"] = existing["id"]
        await db.orders.update_one({"id": doc["id"]}, {"$set": doc})
    else:
        doc["id"] = str(uuid.uuid4())
        await db.orders.insert_one(doc)
    return doc["id"]

async def run_mirakl_sync() -> dict:
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
    if not s or not s.get("mirakl_enabled") or not s.get("mirakl_base_url") or not s.get("mirakl_api_key"):
        return {"status": "skipped", "message": "Mirakl not configured", "count": 0}
    label = s.get("mirakl_label") or "Worten"
    try:
        since = (datetime.now(timezone.utc) - timedelta(days=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
        total_synced = 0
        offset = 0
        page_size = 100
        while True:
            params = {
                "start_update_date": since,
                "max": page_size,
                "offset": offset,
                "order_references_only": "false",
            }
            data = mirakl_get(s, "/api/orders", params)
            orders = data.get("orders") or []
            for o in orders:
                await store_mirakl_order(o, label=label)
                total_synced += 1
            if len(orders) < page_size:
                break
            offset += page_size
            if offset > 5000:
                break
        msg = f"Synced {total_synced} {label} orders"
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_mirakl_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_mirakl_sync_status": "success",
            "last_mirakl_sync_message": msg,
        }})
        logger.info(msg)
        return {"status": "success", "message": msg, "count": total_synced}
    except HTTPException as e:
        err = str(e.detail)[:500]
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_mirakl_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_mirakl_sync_status": "error",
            "last_mirakl_sync_message": err,
        }})
        return {"status": "error", "message": err, "count": 0}
    except Exception as e:
        err = f"{type(e).__name__}: {e}"[:500]
        logger.exception("mirakl sync failed")
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_mirakl_sync_at": datetime.now(timezone.utc).isoformat(),
            "last_mirakl_sync_status": "error",
            "last_mirakl_sync_message": err,
        }})
        return {"status": "error", "message": err, "count": 0}

# ---------------- Amazon flat-file import ----------------
def _parse_amazon_tsv(text: str) -> list[dict]:
    """Parse the Amazon Order Reports flat-file (TSV). Group rows by amazon-order-id."""
    import csv
    import io
    reader = csv.DictReader(io.StringIO(text), delimiter="\t")
    # Normalize headers (Amazon sometimes has trailing spaces on the last column)
    if reader.fieldnames:
        reader.fieldnames = [(h or "").strip() for h in reader.fieldnames]
    grouped: dict[str, list[dict]] = {}
    for row in reader:
        oid = (row.get("amazon-order-id") or "").strip()
        if not oid:
            continue
        grouped.setdefault(oid, []).append(row)
    return [{"order_id": k, "rows": v} for k, v in grouped.items()]

async def _store_amazon_order(group: dict) -> str:
    order_id = group["order_id"]
    rows = group["rows"]
    if not rows:
        return ""
    existing = await db.orders.find_one(
        {"source": "amazon", "source_order_id": order_id}, {"_id": 0}
    )
    head = rows[0]
    currency = (head.get("currency") or "EUR").strip() or "EUR"
    sales_channel = (head.get("sales-channel") or "Amazon").strip()
    status = (head.get("order-status") or "").strip().lower()
    # Map Amazon statuses to our canonical set
    status_map = {"cancelled": "canceled", "canceled": "canceled", "shipped": "complete",
                  "pending": "pending", "unshipped": "processing", "partiallyshipped": "processing"}
    status_norm = status_map.get(status, status)

    items_out = []
    existing_items = {it["item_id"]: it for it in (existing.get("items", []) if existing else [])}
    grand_total = subtotal = tax_total = shipping_total = discount_total = 0.0
    purchase_date = head.get("purchase-date") or ""
    for r in rows:
        sku = (r.get("sku") or r.get("asin") or "").strip()
        name = (r.get("product-name") or sku).strip()
        qty = _f(r.get("quantity"), 0) or 1.0
        item_price_total = _f(r.get("item-price"), 0)  # line total in Amazon reports
        unit_price = item_price_total / qty if qty else 0.0
        item_tax = _f(r.get("item-tax"), 0)
        ship_price = _f(r.get("shipping-price"), 0)
        ship_tax = _f(r.get("shipping-tax"), 0)
        gift_price = _f(r.get("gift-wrap-price"), 0)
        gift_tax = _f(r.get("gift-wrap-tax"), 0)
        item_disc = _f(r.get("item-promotion-discount"), 0)
        ship_disc = _f(r.get("ship-promotion-discount"), 0)

        item_id = (r.get("order-item-id") or f"{order_id}-{sku}").strip()
        default_cost = await upsert_product(sku, name) if sku else 0.0
        prev = existing_items.get(item_id)
        cost_per_unit = prev["cost_per_unit"] if prev is not None else default_cost

        items_out.append({
            "item_id": item_id,
            "sku": sku,
            "name": name,
            "qty": qty,
            "price": round(unit_price, 4),
            "row_total": round(item_price_total, 2),
            "cost_per_unit": float(cost_per_unit),
        })

        subtotal += item_price_total
        tax_total += item_tax + ship_tax + gift_tax
        shipping_total += ship_price
        discount_total += item_disc + ship_disc
        grand_total += item_price_total + item_tax + ship_price + ship_tax + gift_price + gift_tax - item_disc - ship_disc

    ship_city = (head.get("ship-city") or "").strip()
    ship_country = (head.get("ship-country") or "").strip()
    customer_name = f"Amazon buyer · {ship_city}, {ship_country}".strip(" ·,")
    if not customer_name or customer_name == "Amazon buyer":
        customer_name = "Amazon buyer"

    doc = {
        "source": "amazon",
        "source_order_id": order_id,
        "source_label": sales_channel,  # e.g. "Amazon.fr"
        "increment_id": order_id,
        "status": status_norm,
        "state": head.get("order-status") or "",
        "currency": currency,
        "created_at": purchase_date or datetime.now(timezone.utc).isoformat(),
        "customer_email": "",
        "customer_name": customer_name,
        "subtotal": round(subtotal, 2),
        "tax_amount": round(tax_total, 2),
        "shipping_amount_charged": round(shipping_total, 2),
        "discount_amount": round(discount_total, 2),
        "grand_total": round(grand_total, 2),
        "items": items_out,
        "shipping_cost": existing.get("shipping_cost", 0.0) if existing else 0.0,
        "handling_cost": existing.get("handling_cost", 0.0) if existing else 0.0,
        "marketplace_commission": existing.get("marketplace_commission", 0.0) if existing else 0.0,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if existing:
        doc["id"] = existing["id"]
        await db.orders.update_one({"id": doc["id"]}, {"$set": doc})
        return "updated"
    else:
        doc["id"] = str(uuid.uuid4())
        await db.orders.insert_one(doc)
        return "inserted"

async def run_amazon_import(text: str, filename: str = "") -> dict:
    try:
        groups = _parse_amazon_tsv(text)
        if not groups:
            raise HTTPException(status_code=400,
                detail="No orders found in the file. Make sure it is a tab-separated Amazon Order Report.")
        inserted = updated = 0
        for g in groups:
            result = await _store_amazon_order(g)
            if result == "inserted":
                inserted += 1
            elif result == "updated":
                updated += 1
        msg = f"Imported {inserted} new, updated {updated} existing"
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_amazon_import_at": datetime.now(timezone.utc).isoformat(),
            "last_amazon_import_status": "success",
            "last_amazon_import_message": msg,
            "last_amazon_import_filename": filename,
        }}, upsert=True)
        return {"status": "success", "inserted": inserted, "updated": updated,
                "total": inserted + updated, "message": msg}
    except HTTPException:
        raise
    except Exception as e:
        err = f"{type(e).__name__}: {e}"[:500]
        logger.exception("amazon import failed")
        await db.settings.update_one({"id": SETTINGS_ID}, {"$set": {
            "last_amazon_import_at": datetime.now(timezone.utc).isoformat(),
            "last_amazon_import_status": "error",
            "last_amazon_import_message": err,
            "last_amazon_import_filename": filename,
        }}, upsert=True)
        raise HTTPException(status_code=400, detail=err)

# ---------------- Profit computation ----------------
def compute_profit(o: dict) -> dict:
    items_cost = sum(float(i.get("cost_per_unit", 0)) * float(i.get("qty", 0)) for i in o.get("items", []))
    shipping = float(o.get("shipping_cost") or 0)
    handling = float(o.get("handling_cost") or 0)
    commission = float(o.get("marketplace_commission") or 0)
    revenue = float(o.get("grand_total") or 0) - float(o.get("tax_amount") or 0)
    total_cost = items_cost + shipping + handling + commission
    profit = revenue - total_cost
    margin = (profit / revenue * 100) if revenue > 0 else 0
    return {
        "items_cost": round(items_cost, 2),
        "marketplace_commission": round(commission, 2),
        "total_cost": round(total_cost, 2),
        "revenue": round(revenue, 2),
        "profit": round(profit, 2),
        "margin_pct": round(margin, 2),
    }

def order_with_profit(o: dict) -> dict:
    o.pop("_id", None)
    o["profit_data"] = compute_profit(o)
    return o

# ---------------- Auth routes ----------------
@api.post("/auth/login")
async def login(body: LoginIn, response: Response):
    email = body.email.lower().strip()
    user = await db.users.find_one({"email": email})
    if not user or not verify_password(body.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = create_access_token(user["id"], user["email"])
    response.set_cookie(key="access_token", value=token, httponly=True, secure=True,
                        samesite="none", max_age=43200, path="/")
    return {"id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"], "token": token}

@api.post("/auth/logout")
async def logout(response: Response, user: dict = Depends(get_current_user)):
    response.delete_cookie("access_token", path="/")
    return {"ok": True}

@api.get("/auth/me", response_model=UserOut)
async def me(user: dict = Depends(get_current_user)):
    return UserOut(**user)

# ---------------- Settings routes ----------------
def settings_to_out(s: dict | None) -> SettingsOut:
    if not s:
        return SettingsOut()
    return SettingsOut(
        store_url=s.get("store_url", ""),
        consumer_key=s.get("consumer_key", ""),
        consumer_secret_set=bool(s.get("consumer_secret")),
        access_token=s.get("access_token", ""),
        access_token_secret_set=bool(s.get("access_token_secret")),
        auto_sync_enabled=s.get("auto_sync_enabled", True),
        signature_method=s.get("signature_method", "HMAC-SHA1"),
        mirakl_enabled=s.get("mirakl_enabled", False),
        mirakl_base_url=s.get("mirakl_base_url", ""),
        mirakl_api_key_set=bool(s.get("mirakl_api_key")),
        mirakl_label=s.get("mirakl_label", "Worten"),
        last_sync_at=s.get("last_sync_at"),
        last_sync_status=s.get("last_sync_status"),
        last_sync_message=s.get("last_sync_message"),
        last_mirakl_sync_at=s.get("last_mirakl_sync_at"),
        last_mirakl_sync_status=s.get("last_mirakl_sync_status"),
        last_mirakl_sync_message=s.get("last_mirakl_sync_message"),
        last_amazon_import_at=s.get("last_amazon_import_at"),
        last_amazon_import_status=s.get("last_amazon_import_status"),
        last_amazon_import_message=s.get("last_amazon_import_message"),
        last_amazon_import_filename=s.get("last_amazon_import_filename"),
    )

@api.get("/settings", response_model=SettingsOut)
async def get_settings(user: dict = Depends(get_current_user)):
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
    return settings_to_out(s)

@api.put("/settings", response_model=SettingsOut)
async def put_settings(body: SettingsIn, user: dict = Depends(get_current_user)):
    existing = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0}) or {}
    doc = body.model_dump()
    # If secret is blank or placeholder, keep existing
    if not doc.get("consumer_secret") or doc["consumer_secret"] == "__KEEP__":
        if existing.get("consumer_secret"):
            doc["consumer_secret"] = existing["consumer_secret"]
        else:
            raise HTTPException(status_code=400, detail="Consumer Secret is required")
    if not doc.get("access_token_secret") or doc["access_token_secret"] == "__KEEP__":
        if existing.get("access_token_secret"):
            doc["access_token_secret"] = existing["access_token_secret"]
        else:
            raise HTTPException(status_code=400, detail="Access Token Secret is required")
    # Mirakl API key: optional unless mirakl_enabled is True
    if not doc.get("mirakl_api_key") or doc["mirakl_api_key"] == "__KEEP__":
        if existing.get("mirakl_api_key"):
            doc["mirakl_api_key"] = existing["mirakl_api_key"]
        elif doc.get("mirakl_enabled"):
            raise HTTPException(status_code=400, detail="Mirakl API key is required when Mirakl is enabled")
        else:
            doc["mirakl_api_key"] = ""
    doc["id"] = SETTINGS_ID
    doc["updated_at"] = datetime.now(timezone.utc).isoformat()
    await db.settings.update_one({"id": SETTINGS_ID}, {"$set": doc}, upsert=True)
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
    return settings_to_out(s)

@api.post("/settings/test-connection")
async def test_connection(body: Optional[SettingsIn] = None, user: dict = Depends(get_current_user)):
    """Test against the provided form payload if any; otherwise the saved settings."""
    if body is not None:
        s = body.model_dump()
        # If user didn't re-enter secrets, fall back to saved
        existing = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0}) or {}
        if not s.get("consumer_secret") or s["consumer_secret"] == "__KEEP__":
            s["consumer_secret"] = existing.get("consumer_secret", "")
        if not s.get("access_token_secret") or s["access_token_secret"] == "__KEEP__":
            s["access_token_secret"] = existing.get("access_token_secret", "")
        if not all([s.get("store_url"), s.get("consumer_key"), s.get("consumer_secret"),
                    s.get("access_token"), s.get("access_token_secret")]):
            raise HTTPException(status_code=400, detail="All credential fields are required")
    else:
        s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0})
        if not s:
            raise HTTPException(status_code=400, detail="No settings saved")
    try:
        data = magento_get(s, "/rest/V1/store/storeConfigs")
        return {"ok": True, "store_count": len(data) if isinstance(data, list) else 1}
    except HTTPException as e:
        return {"ok": False, "error": str(e.detail)}
    except Exception as e:
        return {"ok": False, "error": str(e)}

# ---------------- Orders routes ----------------
@api.post("/orders/sync")
async def sync_now(user: dict = Depends(get_current_user)):
    return await run_sync()

@api.post("/orders/mirakl-sync")
async def mirakl_sync_now(user: dict = Depends(get_current_user)):
    return await run_mirakl_sync()

@api.post("/orders/sync-all")
async def sync_all(user: dict = Depends(get_current_user)):
    """Trigger both Magento and Mirakl sync if enabled."""
    s = await db.settings.find_one({"id": SETTINGS_ID}, {"_id": 0}) or {}
    out: dict = {}
    out["magento"] = await run_sync()
    if s.get("mirakl_enabled"):
        out["mirakl"] = await run_mirakl_sync()
    return out

@api.post("/orders/import-amazon")
async def import_amazon(file: UploadFile = File(...), user: dict = Depends(get_current_user)):
    if not file:
        raise HTTPException(status_code=400, detail="No file uploaded")
    raw = await file.read()
    if len(raw) > 20 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="File too large (max 20 MB)")
    # Amazon flat files are typically UTF-8; fall back to latin-1
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("latin-1", errors="replace")
    return await run_amazon_import(text, filename=file.filename or "")

@api.get("/orders")
async def list_orders(
    user: dict = Depends(get_current_user),
    status: Optional[str] = None,
    source: Optional[str] = None,  # "magento" | "mirakl"
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    search: Optional[str] = None,
    negative_margin_only: bool = False,
    sort_by: str = "date",  # date | revenue | profit | margin
    sort_dir: str = "desc",  # asc | desc
    limit: int = Query(500, le=1000),
):
    q: dict = {}
    if status:
        q["status"] = status
    if source:
        q["source"] = source
    if date_from or date_to:
        q["created_at"] = {}
        if date_from:
            q["created_at"]["$gte"] = date_from
        if date_to:
            q["created_at"]["$lte"] = date_to
    if search:
        q["$or"] = [
            {"increment_id": {"$regex": search, "$options": "i"}},
            {"customer_email": {"$regex": search, "$options": "i"}},
            {"customer_name": {"$regex": search, "$options": "i"}},
        ]
    cursor = db.orders.find(q, {"_id": 0}).sort("created_at", -1).limit(limit)
    orders = []
    async for o in cursor:
        orders.append(order_with_profit(o))
    if negative_margin_only:
        orders = [o for o in orders if o["profit_data"]["profit"] < 0]
    # Sort
    sort_keys = {
        "date": lambda o: o.get("created_at", ""),
        "revenue": lambda o: o["profit_data"]["revenue"],
        "profit": lambda o: o["profit_data"]["profit"],
        "margin": lambda o: o["profit_data"]["margin_pct"],
    }
    keyfn = sort_keys.get(sort_by, sort_keys["date"])
    orders.sort(key=keyfn, reverse=(sort_dir != "asc"))
    return orders

@api.get("/orders/{order_id}")
async def get_order(order_id: str, user: dict = Depends(get_current_user)):
    o = await db.orders.find_one({"id": order_id}, {"_id": 0})
    if not o:
        raise HTTPException(status_code=404, detail="Order not found")
    return order_with_profit(o)

@api.patch("/orders/{order_id}")
async def update_order_costs(order_id: str, body: OrderCostsIn, user: dict = Depends(get_current_user)):
    update = {}
    if body.shipping_cost is not None:
        update["shipping_cost"] = float(body.shipping_cost)
    if body.handling_cost is not None:
        update["handling_cost"] = float(body.handling_cost)
    if not update:
        raise HTTPException(status_code=400, detail="No fields to update")
    update["updated_at"] = datetime.now(timezone.utc).isoformat()
    result = await db.orders.update_one({"id": order_id}, {"$set": update})
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Order not found")
    o = await db.orders.find_one({"id": order_id}, {"_id": 0})
    return order_with_profit(o)

@api.patch("/orders/{order_id}/items/{item_id}")
async def update_item_cost(order_id: str, item_id: str, body: OrderItemCostIn,
                            apply_to_product: bool = False,
                            user: dict = Depends(get_current_user)):
    o = await db.orders.find_one({"id": order_id}, {"_id": 0})
    if not o:
        raise HTTPException(status_code=404, detail="Order not found")
    cost = float(body.cost_per_unit)
    found_sku = None
    for it in o.get("items", []):
        if it["item_id"] == item_id:
            it["cost_per_unit"] = cost
            found_sku = it["sku"]
            break
    if not found_sku:
        raise HTTPException(status_code=404, detail="Item not found")
    await db.orders.update_one({"id": order_id}, {"$set": {
        "items": o["items"],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }})
    if apply_to_product and found_sku:
        await db.products.update_one({"sku": found_sku}, {"$set": {
            "default_cost": cost,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }}, upsert=True)
    return order_with_profit(o)

# ---------------- Products routes ----------------
@api.get("/products")
async def list_products(user: dict = Depends(get_current_user), search: Optional[str] = None):
    q: dict = {}
    if search:
        q["$or"] = [
            {"sku": {"$regex": search, "$options": "i"}},
            {"name": {"$regex": search, "$options": "i"}},
        ]
    products = await db.products.find(q, {"_id": 0}).sort("name", 1).to_list(2000)
    # add usage count
    return products

@api.patch("/products/{sku}")
async def update_product(sku: str, body: ProductCostIn, user: dict = Depends(get_current_user)):
    update = {"default_cost": float(body.default_cost),
              "updated_at": datetime.now(timezone.utc).isoformat()}
    if body.name:
        update["name"] = body.name
    result = await db.products.update_one({"sku": sku}, {"$set": update}, upsert=True)
    _ = result
    p = await db.products.find_one({"sku": sku}, {"_id": 0})
    return p

# ---------------- Reports ----------------
@api.get("/reports/summary")
async def reports_summary(
    user: dict = Depends(get_current_user),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    q: dict = {}
    if date_from or date_to:
        q["created_at"] = {}
        if date_from:
            q["created_at"]["$gte"] = date_from
        if date_to:
            q["created_at"]["$lte"] = date_to
    orders = await db.orders.find(q, {"_id": 0}).to_list(10000)
    total_rev = total_cost = total_profit = total_shipping_cost = total_handling_cost = 0.0
    for o in orders:
        p = compute_profit(o)
        total_rev += p["revenue"]
        total_cost += p["total_cost"]
        total_profit += p["profit"]
        total_shipping_cost += float(o.get("shipping_cost") or 0)
        total_handling_cost += float(o.get("handling_cost") or 0)
    avg_margin = (total_profit / total_rev * 100) if total_rev > 0 else 0
    return {
        "orders_count": len(orders),
        "total_revenue": round(total_rev, 2),
        "total_cost": round(total_cost, 2),
        "total_profit": round(total_profit, 2),
        "total_shipping_cost": round(total_shipping_cost, 2),
        "total_handling_cost": round(total_handling_cost, 2),
        "avg_margin_pct": round(avg_margin, 2),
    }

@api.get("/reports/profit-by-date")
async def profit_by_date(
    user: dict = Depends(get_current_user),
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    q: dict = {}
    if date_from or date_to:
        q["created_at"] = {}
        if date_from:
            q["created_at"]["$gte"] = date_from
        if date_to:
            q["created_at"]["$lte"] = date_to
    orders = await db.orders.find(q, {"_id": 0}).to_list(10000)
    buckets: dict[str, dict] = {}
    for o in orders:
        day = (o.get("created_at") or "")[:10]
        b = buckets.setdefault(day, {"date": day, "revenue": 0, "cost": 0, "profit": 0, "shipping": 0, "orders": 0})
        p = compute_profit(o)
        b["revenue"] += p["revenue"]
        b["cost"] += p["total_cost"]
        b["profit"] += p["profit"]
        b["shipping"] += float(o.get("shipping_cost") or 0)
        b["orders"] += 1
    rows = sorted(buckets.values(), key=lambda x: x["date"])
    for r in rows:
        for k in ("revenue", "cost", "profit", "shipping"):
            r[k] = round(r[k], 2)
    return rows

@api.get("/reports/top-products")
async def top_products(user: dict = Depends(get_current_user), limit: int = 10):
    orders = await db.orders.find({}, {"_id": 0, "items": 1}).to_list(10000)
    agg: dict[str, dict] = {}
    for o in orders:
        for it in o.get("items", []):
            sku = it.get("sku") or "?"
            a = agg.setdefault(sku, {"sku": sku, "name": it.get("name", sku), "qty": 0, "revenue": 0, "cost": 0, "profit": 0})
            qty = float(it.get("qty", 0))
            price = float(it.get("price", 0))
            cost = float(it.get("cost_per_unit", 0))
            a["qty"] += qty
            a["revenue"] += qty * price
            a["cost"] += qty * cost
            a["profit"] += qty * (price - cost)
    rows = sorted(agg.values(), key=lambda x: x["profit"], reverse=True)[:limit]
    for r in rows:
        for k in ("revenue", "cost", "profit"):
            r[k] = round(r[k], 2)
    return rows

@api.get("/")
async def root():
    return {"service": "magento-profit-tracker", "status": "ok"}

# ---------------- Startup ----------------
app.include_router(api)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.environ.get("FRONTEND_URL", "http://localhost:3000")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

async def seed_admin():
    admin_email = os.environ.get("ADMIN_EMAIL", "admin@example.com").lower().strip()
    admin_password = os.environ.get("ADMIN_PASSWORD", "admin123")
    existing = await db.users.find_one({"email": admin_email})
    if existing is None:
        await db.users.insert_one({
            "id": str(uuid.uuid4()),
            "email": admin_email,
            "password_hash": hash_password(admin_password),
            "name": "Admin",
            "role": "admin",
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        logger.info("Admin seeded: %s", admin_email)
    elif not verify_password(admin_password, existing["password_hash"]):
        await db.users.update_one({"email": admin_email}, {"$set": {
            "password_hash": hash_password(admin_password)
        }})
        logger.info("Admin password updated for %s", admin_email)

async def migrate_orders_source():
    """Backfill `source` and `source_order_id` on existing orders synced before multi-source support."""
    res = await db.orders.update_many(
        {"source": {"$exists": False}},
        [{"$set": {
            "source": "magento",
            "source_order_id": "$magento_entity_id",
            "source_label": "Site",
            "marketplace_commission": {"$ifNull": ["$marketplace_commission", 0.0]},
        }}],
    )
    if res.modified_count:
        logger.info("Migrated %d orders with source/source_order_id", res.modified_count)

@app.on_event("startup")
async def on_startup():
    await db.users.create_index("email", unique=True)
    await db.orders.create_index("created_at")
    await db.products.create_index("sku", unique=True)
    await db.settings.create_index("id", unique=True)
    # Drop legacy unique index on magento_entity_id if present (now we use (source, source_order_id))
    try:
        info = await db.orders.index_information()
        if "magento_entity_id_1" in info:
            await db.orders.drop_index("magento_entity_id_1")
            logger.info("Dropped legacy unique index magento_entity_id_1")
    except Exception:
        pass
    await migrate_orders_source()
    await db.orders.create_index([("source", 1), ("source_order_id", 1)], unique=True, name="source_order_unique")
    await seed_admin()
    # schedule
    scheduler.add_job(auto_sync_job, "interval", minutes=SYNC_INTERVAL_MINUTES, id="auto_sync",
                       max_instances=1, coalesce=True)
    scheduler.start()
    logger.info("Scheduler started (every %s min)", SYNC_INTERVAL_MINUTES)

@app.on_event("shutdown")
async def on_shutdown():
    try:
        scheduler.shutdown(wait=False)
    except Exception:
        pass
    client.close()
