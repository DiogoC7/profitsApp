# Margin OS — Magento Profit Tracker

## Original problem statement
Web app that receives Magento 2.4.7 orders by API, with an admin menu to put the API key, list orders, show order details and let the user fill the cost of each product sold + shipping cost + handling cost. Computes profit per order, has a reports menu (profit by order, by date, shipping costs, etc.). Saves product info — when a known product is received in a new order, its cost is auto-filled (still editable).

## User personas
- Single admin (store owner). Sees everything. Currency: EUR.

## Architecture
- Backend: FastAPI + MongoDB (motor). APScheduler runs auto-sync every 15 min.
- Magento 2 REST API via OAuth 1.0a (Consumer Key/Secret + Access Token/Secret).
- Frontend: React 19 + react-router 7 + shadcn/ui + recharts + lucide-react.
- Auth: JWT (httpOnly cookie + Bearer fallback), bcrypt, single admin seeded from .env.

## Core requirements
- Magento settings stored in DB (singleton), editable in /settings.
- Sync orders into local DB; idempotent upsert by magento_entity_id.
- Order list, search by #/email/customer.
- Order detail with editable cost-per-unit per line item, editable shipping_cost and handling_cost, profit & margin computed live.
- Product master catalog: SKU + default cost. New orders prefill cost from master.
- Reports: KPIs, profit-by-date line chart, shipping-cost bar chart, top-products bar chart, cost breakdown.

## What's been implemented (2026-02-22)
- Full auth (login, /me, logout, JWT cookies + Bearer)
- Admin seeded from .env
- Settings CRUD + Test connection (calls Magento /rest/V1/store/storeConfigs)
- Sync endpoint (manual + scheduler every 15 min)
- Orders list/detail/patch endpoints (+ item cost patch with optional apply-to-master)
- Products list + patch (default cost)
- Reports endpoints (summary, profit-by-date, top-products)
- Full React UI with sidebar layout, all 6 pages

## Backlog
- P1: Filters on Orders list (status, date range) — backend already supports
- P1: CSV export of orders/reports
- P2: Magento webhook to receive new orders in real time
- P2: Multi-currency support
- P2: Bulk cost upload via CSV
