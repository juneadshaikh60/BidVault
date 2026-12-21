# BidVault 2.0 REST & Real-Time API Documentation

Base URL: `/api` (or `https://your-api-domain.com/api`).

## Security & Headers

- **Authentication**: `HttpOnly`, `SameSite` session cookie (`bidvault_sid`) backed by hashed tokens in `app_private.user_sessions`.
- **CSRF Protection**: All mutating requests (`POST`, `PATCH`, `DELETE`) when authenticated must include `x-csrf-token` returned by `/api/auth/login`, `/api/auth/register`, or `/api/auth/me`.

---

## Authentication Endpoints

- `POST /api/auth/register` — Body: `{ username, password, initialBalance }`. Creates user, bcrypt credential, and initial wallet; sets session cookie.
- `POST /api/auth/login` — Body: `{ username, password }`. Verifies bcrypt password, enforces 5-attempt lockout, sets session cookie.
- `POST /api/auth/logout` — Revokes active session in Postgres and clears cookie.
- `GET /api/auth/me` — Returns `{ user, wallet, csrfToken }`.

## Wallet Endpoints (Authenticated Owner Only)

- `GET /api/wallet` — Returns wallet balances (`total_balance`, `reserved_balance`, `available_balance`, `total_spent`, `total_earned`) and active reservations.
- `PATCH /api/wallet` — Body: `{ mode: "DEPOSIT" | "WITHDRAW" | "SET_BALANCE", amount, description?, idempotencyKey? }`. Rejects negative balances or reductions below `reserved_balance`.
- `GET /api/wallet/history?limit=50&offset=0` — Returns immutable `wallet_transactions` ledger for the signed-in user.

## Auction & Bidding Endpoints

- `GET /api/categories` — Lists product categories.
- `GET /api/dashboard-stats` — Marketplace totals + personalized counts and wallet snapshot when authenticated.
- `GET /api/auctions?status=&category=&search=&sort=` — Discovers auctions (`ending_soon`, `price_asc`, `price_desc`, `most_bids`, `newest`).
- `GET /api/auctions/:id` — Authoritative room state (`auction`, `bids`, `participants`, `events`, `serverTime`, `settlement`). Private `BID_REJECTED` events are filtered to the actor only.
- `POST /api/auctions` — Creates product & auction for the authenticated seller. Body: `{ categoryId, productName, description, condition, imageUrl, basePrice, startingPrice, minBidIncrement, minDurationSeconds, maxDurationSeconds, bidDurationSeconds, startImmediately, startTime }`.
- `POST /api/auctions/:id/start` — Seller starts a `SCHEDULED` auction immediately.
- `POST /api/auctions/:id/join` — Registers authenticated user as a room participant.
- `POST /api/auctions/:id/end` — Seller manually closes an `ACTIVE` auction after `min_end_time` is reached; settles winner & seller wallets atomically.
- `GET /api/auctions/:id/bids` — Paginated bid history.
- `GET /api/auctions/:id/events` — Chronological activity timeline.
- `GET /api/auctions/:id/participants` — Participant list.
- `POST /api/bids` — Places a bid as the authenticated user. Body: `{ auctionId, bidAmount, requestId }`. Calls transactional `place_bid()` RPC.
  - Rejection codes: `INSUFFICIENT_BALANCE` (422), `BID_TOO_LOW` (422), `ALREADY_HIGHEST_BIDDER` (409), `DUPLICATE_REQUEST` (409), `AUCTION_NOT_ACTIVE` (409), `AUCTION_EXPIRED` (409), `SELLER_SELF_BIDDING` (403).

## Personal Activity Endpoints (Authenticated Owner Only)

- `GET /api/me/bids` — User's bids + personal rejected attempt audit records.
- `GET /api/me/auctions` — Auctions hosted by the authenticated user.
- `GET /api/me/transactions` — Settled purchases and sales involving the authenticated user.
- `GET /api/users/:userId/bids` & `GET /api/users/:userId/transactions` — Ownership-enforced (`403` if `:userId !== session.user_id`).

## Real-Time Server-Sent Events (SSE)

- `GET /api/stream` — Global marketplace updates (`auction_created`, `auction_updated`, `bid_placed`, `auction_completed`, `heartbeat`).
- `GET /api/auctions/:id/stream` — Room-scoped live updates backed by Express broadcasts + Supabase Realtime `postgres_changes`.

