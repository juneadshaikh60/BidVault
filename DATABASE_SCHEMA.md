# BidVault 2.0 — PostgreSQL Database Schema

Target database: **Supabase PostgreSQL 17** (`ap-south-1`, project `BidVault`).

## Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--|| WALLETS : "owns"
    USERS ||--|| USER_CREDENTIALS : "auth (app_private)"
    USERS ||--o{ USER_SESSIONS : "sessions (app_private)"
    USERS ||--o{ PRODUCTS : "lists"
    CATEGORIES ||--o{ PRODUCTS : "classifies"
    PRODUCTS ||--|| AUCTIONS : "auctioned in"
    AUCTIONS ||--o{ BIDS : "receives"
    USERS ||--o{ BIDS : "places"
    WALLETS ||--o{ WALLET_RESERVATIONS : "holds"
    AUCTIONS ||--o{ WALLET_RESERVATIONS : "backed by"
    WALLETS ||--o{ WALLET_TRANSACTIONS : "audits"
    AUCTIONS ||--o{ BID_ATTEMPTS : "logs attempts"
    AUCTIONS ||--o{ AUCTION_PARTICIPANTS : "tracks"
    AUCTIONS ||--o{ AUCTION_EVENTS : "timeline"
    AUCTIONS ||--o{ PAYMENTS : "paid via"
    PAYMENTS ||--|| TRANSACTIONS : "settles"
    AUCTIONS ||--|| TRANSACTIONS : "completes"
    AUCTIONS ||--o{ AUCTION_STATUS_HISTORY : "status log"
```

## Schemas & Tables

### `app_private` Schema (Unexposed to Data API)
- `app_private.user_credentials`: `user_id` (PK/FK), `password_hash`, `failed_login_attempts`, `locked_until`, `password_updated_at`.
- `app_private.user_sessions`: `session_id` (UUID PK), `user_id`, `token_hash` (HMAC-SHA256), `csrf_token`, `user_agent`, `ip_address`, `expires_at`, `revoked_at`.

### `public` Schema (RLS Enabled & Forced on All Tables)
1. **`users`**: `user_id` (identity PK), `username` (case-insensitive unique), `full_name`, `email` (optional), `phone`, `is_demo`, `registration_date`, `user_status`.
2. **`categories`**: `category_id`, `category_name` (unique), `description`, `icon_name`.
3. **`products`**: `product_id`, `seller_id`, `category_id`, `product_name`, `product_description`, `product_condition` (`NEW|LIKE_NEW|GOOD|FAIR|POOR`), `base_price` (`NUMERIC(14,2)`), `image_url`, `product_status`.
4. **`auctions`**: `auction_id`, `product_id` (unique), `seller_id`, `starting_price`, `min_bid_increment`, `current_highest_bid`, `current_highest_bidder_id`, `bid_count`, `min_duration_seconds`, `max_duration_seconds`, `bid_duration_seconds`, `start_time`, `end_time`, `started_at`, `min_end_time`, `max_end_time`, `last_bid_at`, `effective_end_time`, `actual_end_time`, `auction_status`, `close_reason`, `winner_id`, `winning_bid_id`, `final_amount`.
5. **`bids`**: `bid_id`, `auction_id`, `bidder_id`, `bid_amount`, `previous_highest_bid`, `bid_time`, `bid_status`, `request_id`.
   - Partial unique index `uq_one_winning_bid_per_auction` guarantees at most one `WINNING` bid per auction.
   - Partial unique index `uq_bids_auction_bidder_req` guarantees request idempotency.
6. **`wallets`**: `wallet_id`, `user_id` (unique), `total_balance`, `reserved_balance`, `available_balance` (`GENERATED ALWAYS AS (total_balance - reserved_balance) STORED`), `total_spent`, `total_earned`.
7. **`wallet_reservations`**: `reservation_id`, `wallet_id`, `user_id`, `auction_id`, `bid_id`, `amount`, `status` (`ACTIVE|RELEASED|SETTLED`). Partial unique index `uq_wallet_res_active_auction` enforces one active hold per auction.
8. **`wallet_transactions`**: Immutable ledger of `INITIAL_DEPOSIT`, `DEPOSIT`, `WITHDRAWAL`, `BALANCE_ADJUSTMENT`, `RESERVATION`, `RESERVATION_RELEASE`, `PURCHASE_SETTLEMENT`, `SALE_EARNING`.
9. **`bid_attempts`**: Immutable audit table logging both `ACCEPTED` and `REJECTED` bid attempts (`INSUFFICIENT_BALANCE`, `ALREADY_HIGHEST_BIDDER`, `BID_TOO_LOW`, `SELLER_SELF_BIDDING`, `AUCTION_EXPIRED`, `AUCTION_NOT_ACTIVE`, `DUPLICATE_REQUEST`, etc.).
10. **`auction_participants`**: Unique `(auction_id, user_id)` tracking `joined_at`, `last_active_at`, `bid_count`, `highest_bid_amount`.
11. **`auction_events`**: Immutable chronological timeline of lifecycle events.
12. **`payments`**: `payment_id`, `auction_id`, `payer_id`, `amount`, `payment_method` (`WALLET|UPI|CARD|NET_BANKING|BANK_TRANSFER`), `payment_status`, `transaction_reference`. Partial unique index `uq_payments_one_success_per_auction` prevents duplicate settlements.
13. **`transactions`**: `transaction_id`, `auction_id` (unique), `buyer_id`, `seller_id`, `payment_id` (unique), `final_amount`, `transaction_status`.
14. **`auction_status_history`**: Immutable status transition log.

## Views (`security_invoker = true`)
- `vw_active_auctions`
- `vw_highest_bidders`
- `vw_completed_auctions`
- `vw_seller_products`
- `vw_revenue_summary`

## PL/pgSQL Functions & Triggers
- `register_user_account`, `auth_get_user_for_login`, `auth_record_login_result`, `auth_create_session`, `auth_validate_session`, `auth_revoke_session`
- `update_wallet_balance`, `reserve_wallet_amount`, `release_wallet_reservation`
- `create_auction`, `start_auction`, `join_auction`, `place_bid`, `finalize_auction`, `process_auction_payment`, `refresh_auction_statuses`
- `get_auction_winning_amount`, `get_total_revenue`
- `trg_validate_bid` (`BEFORE INSERT ON public.bids`)
- `app_private.prevent_audit_mutation()` (`BEFORE UPDATE OR DELETE` on all 4 audit tables)
- `pg_cron` job `bidvault_refresh_auction_statuses` scheduled every `10 seconds`.

