# BidVault 2.0 — Real-Time Multi-Auction Platform

BidVault 2.0 is a full-stack, multi-user online auction platform migrated from Oracle Database to **Supabase (PostgreSQL 17)**, with **Node.js + Express 5**, **React 19 + Vite**, **Server-Sent Events (SSE) backed by Supabase Realtime**, **pg_cron background scheduling**, and an atomic **simulated escrow wallet** engine.

---

## System Architecture

```mermaid
flowchart LR
    B1["Browser Client A (React + Vite)"] <-->|"HTTPS REST + SSE"| API["Express 5 Backend (Node.js)"]
    B2["Browser Client B (Mobile / Desktop)"] <-->|"HTTPS REST + SSE"| API
    API <-->|"service_role + RPC + Realtime"| SB["Supabase PostgreSQL 17"]
    CRON["pg_cron (Every 10s)"] -->|"refresh_auction_statuses()"| SB
    SB -->|"postgres_changes"| API
```

## Auction Lifecycle

```mermaid
flowchart TD
    C["Create Auction"] -->|Immediate Start| A["ACTIVE"]
    C -->|Scheduled Future| S["SCHEDULED"]
    S -->|"start_time reached (pg_cron) or Seller Starts"| A
    A -->|"Valid Bid Placed"| R["Reserve Winner Funds + Release Prior Hold + Reset Per-Bid Timer"]
    R --> A
    A -->|"Manual Close (after min_end_time)"| F["Finalize Auction"]
    A -->|"Inactivity Timeout (after min_end_time)"| F
    A -->|"Hard Max Deadline Reached"| F
    F -->|"Has Winning Bid"| SOLD["Settle Buyer & Seller Wallets + Payment + Transaction + SOLD"]
    F -->|"Zero Bids"| UNSOLD["Mark COMPLETED (UNSOLD) + Return Product AVAILABLE"]
```

---

## Key Features

- **Minimal Authentication**: Register with only **User ID**, **Password** (bcrypt-hashed in private schema `app_private`), and **Initial Simulated Wallet Balance**. Protected with HttpOnly HMAC-hashed session cookies, CSRF tokens, rate limiting, and brute-force account lockout.
- **Personal Escrow Wallet**: View Total, Available, and Reserved balances. Winning bids atomically reserve funds; getting outbid releases them immediately; winning transfers funds to the seller and records `PAYMENTS` and `TRANSACTIONS`.
- **Three-Parameter Timing Engine**:
  - `min_duration_seconds`: Locks the auction open before manual or inactivity closure.
  - `bid_duration_seconds`: Resets after every valid bid.
  - `max_duration_seconds`: Hard ceiling enforced by `pg_cron` (10s ticks) and database-level checks.
- **Intelligent Concurrency & Audit Logging**: Row-level locking (`auction` → `wallets ORDER BY wallet_id`), partial unique index ensuring one `WINNING` bid per auction, idempotency `request_id`, and immutable `bid_attempts`, `auction_events`, and `wallet_transactions` audit logs.
- **Responsive Luxury UI**: Black-and-gold interface built for `320px`–`1920px` viewports with Motion animations and reduced-motion support.

---

## Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Configure environment** (`backend/.env` from `.env.example`):
   - Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `FRONTEND_URL`.
3. **Run backend & frontend**:
   ```bash
   # Terminal 1 (API on port 5000)
   npm run dev:api

   # Terminal 2 (Vite dev server on port 5173 with /api proxy)
   npm run dev
   ```
4. **Demo Accounts** (seeded in `supabase/seed.sql`, password `DemoPass#2026`):
   - `demo_aarav`
   - `demo_meera`
   - `demo_rohan`

---

## Documentation Index

- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — ER diagram, tables, constraints, PL/pgSQL functions, triggers, views, RLS.
- [MIGRATION_GUIDE.md](MIGRATION_GUIDE.md) — Oracle-to-PostgreSQL conversions & record migration report.
- [API_DOCUMENTATION.md](API_DOCUMENTATION.md) — REST endpoints, SSE streams, auth & CSRF headers.
- [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) — Hosting setup on Render, Vercel, and Supabase.
- [TEST_REPORT.md](TEST_REPORT.md) — Verification results across database, API, security, and UI.
