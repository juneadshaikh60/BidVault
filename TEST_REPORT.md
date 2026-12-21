# BidVault 2.0 Test & Verification Report

## 1. Database-Level Verification (Supabase PostgreSQL 17 — `djgqenaxcbzyomdyuqxc`)

Executed directly on the live Supabase database:

| Check | Outcome | Notes |
|---|---|---|
| Migrations `202612210001`–`0005` | PASS | 14 `public` tables, 2 `app_private` tables, 5 `security_invoker` views, triggers, functions |
| Supabase Security Advisor | PASS | `0` security lints |
| Supabase Performance Advisor | PASS | `0` unindexed foreign keys |
| `pg_cron` 10-second scheduler | PASS | `cron.job_run_details` confirms recurring `succeeded` runs every 10s |
| `EXPLAIN (ANALYZE, BUFFERS)` active auction scan | PASS | `Index Scan using idx_auctions_status_effective_end` (`0.076 ms`) |
| Publishable/`anon` REST & RPC restriction | PASS | HTTP `401 (42501)` on `users`, `wallets`, `bids`, `transactions`, `bid_attempts`, `rpc/place_bid`; `200` on `categories` |
| Full PL/pgSQL assertion suite (`DB_SUITE_OK`) | PASS | Verified negative balance, self-bid block, reservation & outbid release, duplicate `request_id`, consecutive self-bid block, multi-auction available balance, min-duration lock, late bid rejection, automatic closure, buyer/seller settlement math, duplicate settlement block, unsold closure, and audit immutability |

## 2. Live Express 5 + Supabase Multi-User Integration Suite (`tests/api.test.mjs`)

Executed via `npm test` (`vitest run`) against the live `BidVault` Supabase project (`Duration: 9.25s`, `1 passed (1)`, `5 passed (5)`):

| Suite | Duration | Outcome |
|---|---|---|
| `BidVault 2.0 Configuration Check` (health & Supabase connectivity) | `1194 ms` | PASS |
| `1-7. Registration, duplicate rejection, login, invalid password, session & logout, ownership checks` | `3401 ms` | PASS |
| `8-10. Wallet initialization, modification & negative balance rejection` | `819 ms` | PASS |
| `11-14. Auction creation (immediate & scheduled) and manual start` | `655 ms` | PASS |
| `15-26. Bidding rules, reservations, consecutive self-bid, outbid release, duplicate & concurrency, premature close` | `1612 ms` | PASS |

## 3. Runtime & Build Verification

- `npm run lint` (`oxlint`): **0 errors** (8 advisory warnings).
- `npm run build` (`vite build`): **PASS** (`dist/` built in `1.18s`).
- Live Express backend (`http://localhost:5000`): Running and logged `Subscribed to Supabase Realtime changes.`
- Live Vite frontend (`http://localhost:5173`): Running and proxying `/api` to `http://localhost:5000`.
- Automated Chrome browser verification: **Not executed** (Chrome remote debugging is not active on `DevToolsActivePort`; manual inspection available at `http://localhost:5173`).
