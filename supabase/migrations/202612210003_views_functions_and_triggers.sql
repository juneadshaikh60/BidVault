-- BidVault 2.0 Migration 0003: Views, Business Logic Functions, Triggers, RLS & Cron

ALTER TABLE public.auctions DROP CONSTRAINT IF EXISTS chk_auction_increment;
ALTER TABLE public.auctions ALTER COLUMN min_bid_increment SET DEFAULT 0.00;
ALTER TABLE public.auctions ADD CONSTRAINT chk_auction_increment CHECK (min_bid_increment >= 0);

-- ============================================================
-- 1. MIGRATED REPORTING VIEWS (with security_invoker = true)
-- ============================================================

CREATE OR REPLACE VIEW public.vw_active_auctions
WITH (security_invoker = true) AS
SELECT
    a.auction_id,
    p.product_name,
    a.starting_price,
    a.current_highest_bid,
    a.start_time,
    COALESCE(a.effective_end_time, a.end_time) AS end_time,
    a.min_end_time,
    a.max_end_time,
    a.auction_status,
    a.bid_count,
    u.username AS seller_username
FROM public.auctions a
JOIN public.products p ON a.product_id = p.product_id
JOIN public.users u ON a.seller_id = u.user_id
WHERE a.auction_status = 'ACTIVE';

CREATE OR REPLACE VIEW public.vw_highest_bidders
WITH (security_invoker = true) AS
SELECT
    a.auction_id,
    p.product_name,
    u.user_id AS bidder_id,
    u.username AS bidder_username,
    COALESCE(u.full_name, u.username) AS bidder_name,
    b.bid_amount,
    b.bid_time,
    b.bid_status
FROM public.auctions a
JOIN public.products p ON a.product_id = p.product_id
JOIN public.bids b ON a.auction_id = b.auction_id
JOIN public.users u ON b.bidder_id = u.user_id
WHERE b.bid_status = 'WINNING';

CREATE OR REPLACE VIEW public.vw_completed_auctions
WITH (security_invoker = true) AS
SELECT
    a.auction_id,
    p.product_name,
    u.user_id AS winner_id,
    u.username AS winner_username,
    COALESCE(u.full_name, u.username) AS winner_name,
    b.bid_amount AS winning_amount,
    COALESCE(a.actual_end_time, a.end_time) AS end_time,
    a.close_reason
FROM public.auctions a
JOIN public.products p ON a.product_id = p.product_id
JOIN public.bids b ON a.auction_id = b.auction_id
JOIN public.users u ON b.bidder_id = u.user_id
WHERE a.auction_status = 'COMPLETED'
  AND b.bid_status = 'WINNING';

CREATE OR REPLACE VIEW public.vw_seller_products
WITH (security_invoker = true) AS
SELECT
    u.user_id AS seller_id,
    u.username AS seller_username,
    COALESCE(u.full_name, u.username) AS seller_name,
    p.product_id,
    p.product_name,
    p.base_price,
    p.product_status,
    a.auction_id,
    a.auction_status
FROM public.users u
JOIN public.products p ON u.user_id = p.seller_id
LEFT JOIN public.auctions a ON p.product_id = a.product_id;

CREATE OR REPLACE VIEW public.vw_revenue_summary
WITH (security_invoker = true) AS
SELECT
    COUNT(*) AS total_successful_payments,
    COALESCE(SUM(amount), 0.00)::NUMERIC(14,2) AS total_revenue
FROM public.payments
WHERE payment_status = 'SUCCESS';

-- ============================================================
-- 2. SAFETY-NET BID VALIDATION TRIGGER (trg_validate_bid)
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_trg_validate_bid()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_auction RECORD;
    v_bidder_status TEXT;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_deadline TIMESTAMPTZ;
    v_ref NUMERIC(14,2);
BEGIN
    SELECT
        a.auction_id,
        a.auction_status,
        a.seller_id,
        a.start_time,
        a.started_at,
        a.end_time,
        a.effective_end_time,
        a.starting_price,
        a.min_bid_increment,
        a.current_highest_bid,
        a.current_highest_bidder_id,
        a.bid_count
    INTO v_auction
    FROM public.auctions a
    WHERE a.auction_id = NEW.auction_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Auction ID % does not exist.', NEW.auction_id USING ERRCODE = 'P0002';
    END IF;

    IF v_auction.auction_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'Auction is not ACTIVE.' USING ERRCODE = 'P0001';
    END IF;

    v_deadline := COALESCE(v_auction.effective_end_time, v_auction.end_time);
    IF v_now < COALESCE(v_auction.started_at, v_auction.start_time) OR v_now > v_deadline THEN
        RAISE EXCEPTION 'Auction is outside its bidding period.' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.bidder_id = v_auction.seller_id THEN
        RAISE EXCEPTION 'Seller cannot bid on own product.' USING ERRCODE = 'P0001';
    END IF;

    SELECT user_status INTO v_bidder_status
    FROM public.users
    WHERE user_id = NEW.bidder_id;

    IF v_bidder_status IS DISTINCT FROM 'ACTIVE' THEN
        RAISE EXCEPTION 'Bidder account is not active.' USING ERRCODE = 'P0001';
    END IF;

    IF NEW.bid_status IN ('ACCEPTED', 'WINNING') THEN
        IF v_auction.current_highest_bidder_id = NEW.bidder_id THEN
            RAISE EXCEPTION 'You are already the highest bidder.' USING ERRCODE = 'P0001';
        END IF;

        v_ref := COALESCE(v_auction.current_highest_bid, v_auction.starting_price);
        IF v_auction.min_bid_increment > 0 THEN
            IF NEW.bid_amount < v_ref + v_auction.min_bid_increment THEN
                RAISE EXCEPTION 'Bid must be at least %.', (v_ref + v_auction.min_bid_increment) USING ERRCODE = 'P0001';
            END IF;
        ELSE
            IF NEW.bid_amount <= v_ref THEN
                RAISE EXCEPTION 'Bid must exceed current highest bid (%).', v_ref USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_bid
    BEFORE INSERT ON public.bids
    FOR EACH ROW EXECUTE FUNCTION public.fn_trg_validate_bid();

-- ============================================================
-- 3. QUERY FUNCTIONS (migrated from Oracle)
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_auction_winning_amount(p_auction_id BIGINT)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT COALESCE(MAX(b.bid_amount), 0.00)::NUMERIC(14,2)
    FROM public.bids b
    WHERE b.auction_id = p_auction_id
      AND b.bid_status = 'WINNING';
$$;

CREATE OR REPLACE FUNCTION public.get_total_revenue()
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT COALESCE(SUM(p.amount), 0.00)::NUMERIC(14,2)
    FROM public.payments p
    WHERE p.payment_status = 'SUCCESS';
$$;

-- ============================================================
-- 4. ACCOUNT & WALLET FUNCTIONS
-- ============================================================

CREATE OR REPLACE FUNCTION public.register_user_account(
    p_username TEXT,
    p_password_hash TEXT,
    p_initial_balance NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_username TEXT := btrim(p_username);
    v_balance NUMERIC(14,2) := round(COALESCE(p_initial_balance, 0), 2);
    v_user_id BIGINT;
    v_wallet RECORD;
BEGIN
    IF v_username IS NULL OR v_username !~ '^[a-zA-Z0-9_.-]{3,32}$' THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_USERNAME',
            'message', 'User ID must be 3-32 characters (letters, numbers, _, ., -).'
        );
    END IF;

    IF p_password_hash IS NULL OR char_length(p_password_hash) < 20 THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'INVALID_PASSWORD',
            'message', 'Invalid password credential.'
        );
    END IF;

    IF v_balance < 0 THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'NEGATIVE_BALANCE',
            'message', 'Initial wallet balance cannot be negative.'
        );
    END IF;

    IF EXISTS (SELECT 1 FROM public.users u WHERE lower(u.username) = lower(v_username)) THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'USERNAME_TAKEN',
            'message', 'That User ID is already registered.'
        );
    END IF;

    INSERT INTO public.users (username, full_name, user_status)
    VALUES (v_username, v_username, 'ACTIVE')
    RETURNING user_id INTO v_user_id;

    INSERT INTO app_private.user_credentials (user_id, password_hash)
    VALUES (v_user_id, p_password_hash);

    INSERT INTO public.wallets (user_id, total_balance, reserved_balance)
    VALUES (v_user_id, v_balance, 0.00)
    RETURNING * INTO v_wallet;

    IF v_balance > 0 THEN
        INSERT INTO public.wallet_transactions (
            wallet_id, user_id, tx_type, amount,
            balance_before, balance_after,
            reserved_before, reserved_after,
            available_before, available_after,
            description
        )
        VALUES (
            v_wallet.wallet_id, v_user_id, 'INITIAL_DEPOSIT', v_balance,
            0.00, v_balance,
            0.00, 0.00,
            0.00, v_balance,
            'Initial simulated wallet balance at registration'
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'user_id', v_user_id,
        'username', v_username,
        'wallet', jsonb_build_object(
            'wallet_id', v_wallet.wallet_id,
            'total_balance', v_wallet.total_balance,
            'reserved_balance', v_wallet.reserved_balance,
            'available_balance', v_wallet.available_balance
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_wallet_balance(
    p_user_id BIGINT,
    p_mode TEXT,
    p_amount NUMERIC,
    p_description TEXT DEFAULT NULL,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_wallet RECORD;
    v_amount NUMERIC(14,2) := round(p_amount, 2);
    v_new_total NUMERIC(14,2);
    v_tx_type TEXT;
    v_delta NUMERIC(14,2);
    v_mode TEXT := upper(btrim(COALESCE(p_mode, '')));
BEGIN
    IF v_mode NOT IN ('DEPOSIT', 'WITHDRAW', 'SET_BALANCE') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_MODE', 'message', 'Mode must be DEPOSIT, WITHDRAW, or SET_BALANCE.');
    END IF;

    IF v_amount IS NULL OR (v_mode IN ('DEPOSIT', 'WITHDRAW') AND v_amount <= 0) OR (v_mode = 'SET_BALANCE' AND v_amount < 0) THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_AMOUNT', 'message', 'Enter a valid non-negative wallet amount.');
    END IF;

    IF p_idempotency_key IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.wallet_transactions wt
        WHERE wt.user_id = p_user_id AND wt.idempotency_key = p_idempotency_key
    ) THEN
        SELECT * INTO v_wallet FROM public.wallets WHERE user_id = p_user_id;
        RETURN jsonb_build_object(
            'success', true,
            'duplicate', true,
            'wallet', jsonb_build_object(
                'wallet_id', v_wallet.wallet_id,
                'total_balance', v_wallet.total_balance,
                'reserved_balance', v_wallet.reserved_balance,
                'available_balance', v_wallet.available_balance,
                'total_spent', v_wallet.total_spent,
                'total_earned', v_wallet.total_earned
            )
        );
    END IF;

    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'WALLET_NOT_FOUND', 'message', 'Wallet not found.');
    END IF;

    IF v_mode = 'DEPOSIT' THEN
        v_new_total := v_wallet.total_balance + v_amount;
        v_tx_type := 'DEPOSIT';
        v_delta := v_amount;
    ELSIF v_mode = 'WITHDRAW' THEN
        v_new_total := v_wallet.total_balance - v_amount;
        v_tx_type := 'WITHDRAWAL';
        v_delta := v_amount;
    ELSE
        v_new_total := v_amount;
        v_tx_type := 'BALANCE_ADJUSTMENT';
        v_delta := abs(v_new_total - v_wallet.total_balance);
    END IF;

    IF v_new_total < 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'NEGATIVE_BALANCE', 'message', 'Wallet balance cannot be negative.');
    END IF;

    IF v_new_total < v_wallet.reserved_balance THEN
        RETURN jsonb_build_object(
            'success', false,
            'code', 'BELOW_RESERVED_BALANCE',
            'message', format('Wallet balance cannot be reduced below ₹%s currently reserved in active auctions.', to_char(v_wallet.reserved_balance, 'FM9999999990.00'))
        );
    END IF;

    UPDATE public.wallets
    SET total_balance = v_new_total
    WHERE wallet_id = v_wallet.wallet_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, user_id, tx_type, amount,
        balance_before, balance_after,
        reserved_before, reserved_after,
        available_before, available_after,
        description, idempotency_key
    )
    VALUES (
        v_wallet.wallet_id, p_user_id, v_tx_type, v_delta,
        v_wallet.total_balance, v_new_total,
        v_wallet.reserved_balance, v_wallet.reserved_balance,
        v_wallet.available_balance, (v_new_total - v_wallet.reserved_balance),
        COALESCE(p_description, initcap(replace(v_tx_type, '_', ' '))),
        p_idempotency_key
    );

    SELECT * INTO v_wallet FROM public.wallets WHERE wallet_id = v_wallet.wallet_id;

    RETURN jsonb_build_object(
        'success', true,
        'wallet', jsonb_build_object(
            'wallet_id', v_wallet.wallet_id,
            'total_balance', v_wallet.total_balance,
            'reserved_balance', v_wallet.reserved_balance,
            'available_balance', v_wallet.available_balance,
            'total_spent', v_wallet.total_spent,
            'total_earned', v_wallet.total_earned
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_wallet_amount(
    p_user_id BIGINT,
    p_auction_id BIGINT,
    p_bid_id BIGINT,
    p_amount NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_wallet RECORD;
    v_amount NUMERIC(14,2) := round(p_amount, 2);
    v_res_id BIGINT;
BEGIN
    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'WALLET_NOT_FOUND', 'message', 'Wallet not found.');
    END IF;

    IF v_wallet.available_balance < v_amount THEN
        RETURN jsonb_build_object('success', false, 'code', 'INSUFFICIENT_BALANCE', 'message', 'Insufficient available wallet balance.');
    END IF;

    UPDATE public.wallets
    SET reserved_balance = reserved_balance + v_amount
    WHERE wallet_id = v_wallet.wallet_id;

    INSERT INTO public.wallet_reservations (wallet_id, user_id, auction_id, bid_id, amount, status)
    VALUES (v_wallet.wallet_id, p_user_id, p_auction_id, p_bid_id, v_amount, 'ACTIVE')
    RETURNING reservation_id INTO v_res_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, user_id, auction_id, bid_id, tx_type, amount,
        balance_before, balance_after,
        reserved_before, reserved_after,
        available_before, available_after,
        description
    )
    VALUES (
        v_wallet.wallet_id, p_user_id, p_auction_id, p_bid_id, 'RESERVATION', v_amount,
        v_wallet.total_balance, v_wallet.total_balance,
        v_wallet.reserved_balance, v_wallet.reserved_balance + v_amount,
        v_wallet.available_balance, v_wallet.available_balance - v_amount,
        format('Reserved funds for winning bid on Auction #%s', p_auction_id)
    );

    RETURN jsonb_build_object('success', true, 'reservation_id', v_res_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.release_wallet_reservation(
    p_auction_id BIGINT,
    p_reason TEXT DEFAULT 'OUTBID'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_res RECORD;
    v_wallet RECORD;
BEGIN
    SELECT * INTO v_res
    FROM public.wallet_reservations
    WHERE auction_id = p_auction_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', true, 'released', false);
    END IF;

    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE wallet_id = v_res.wallet_id
    FOR UPDATE;

    UPDATE public.wallet_reservations
    SET status = 'RELEASED',
        released_at = now(),
        release_reason = COALESCE(p_reason, 'OUTBID')
    WHERE reservation_id = v_res.reservation_id;

    UPDATE public.wallets
    SET reserved_balance = GREATEST(0, reserved_balance - v_res.amount)
    WHERE wallet_id = v_wallet.wallet_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, user_id, auction_id, bid_id, tx_type, amount,
        balance_before, balance_after,
        reserved_before, reserved_after,
        available_before, available_after,
        description
    )
    VALUES (
        v_wallet.wallet_id, v_res.user_id, p_auction_id, v_res.bid_id, 'RESERVATION_RELEASE', v_res.amount,
        v_wallet.total_balance, v_wallet.total_balance,
        v_wallet.reserved_balance, GREATEST(0, v_wallet.reserved_balance - v_res.amount),
        v_wallet.available_balance, LEAST(v_wallet.total_balance, v_wallet.available_balance + v_res.amount),
        format('Released reservation on Auction #%s (%s)', p_auction_id, COALESCE(p_reason, 'OUTBID'))
    );

    RETURN jsonb_build_object('success', true, 'released', true, 'user_id', v_res.user_id, 'amount', v_res.amount);
END;
$$;

-- ============================================================
-- 5. AUCTION ENGINE FUNCTIONS
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_auction(
    p_seller_id BIGINT,
    p_category_id BIGINT,
    p_product_name TEXT,
    p_product_description TEXT,
    p_product_condition TEXT,
    p_base_price NUMERIC,
    p_starting_price NUMERIC,
    p_min_bid_increment NUMERIC DEFAULT 0.00,
    p_min_duration_seconds INTEGER DEFAULT 300,
    p_max_duration_seconds INTEGER DEFAULT 1200,
    p_bid_duration_seconds INTEGER DEFAULT 30,
    p_start_immediately BOOLEAN DEFAULT true,
    p_start_time TIMESTAMPTZ DEFAULT NULL,
    p_image_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_seller RECORD;
    v_condition TEXT := upper(regexp_replace(btrim(COALESCE(p_product_condition, '')), '[\s-]+', '_', 'g'));
    v_product_id BIGINT;
    v_auction_id BIGINT;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_start TIMESTAMPTZ;
    v_end TIMESTAMPTZ;
    v_min_end TIMESTAMPTZ;
    v_max_end TIMESTAMPTZ;
    v_eff_end TIMESTAMPTZ;
    v_status TEXT;
    v_inc NUMERIC(14,2) := round(COALESCE(p_min_bid_increment, 0), 2);
BEGIN
    SELECT user_id, username, user_status INTO v_seller
    FROM public.users WHERE user_id = p_seller_id;

    IF NOT FOUND OR v_seller.user_status <> 'ACTIVE' THEN
        RETURN jsonb_build_object('success', false, 'code', 'SELLER_INVALID', 'message', 'Seller account is not active.');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.categories WHERE category_id = p_category_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'CATEGORY_INVALID', 'message', 'Invalid product category.');
    END IF;

    IF btrim(COALESCE(p_product_name, '')) = '' OR char_length(btrim(p_product_name)) > 120 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_PRODUCT_NAME', 'message', 'Product name must be 1 to 120 characters.');
    END IF;

    IF v_condition NOT IN ('NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_CONDITION', 'message', 'Condition must be NEW, LIKE_NEW, GOOD, FAIR, or POOR.');
    END IF;

    IF p_base_price IS NULL OR p_base_price <= 0 OR p_starting_price IS NULL OR p_starting_price <= 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_PRICE', 'message', 'Base price and starting price must be greater than zero.');
    END IF;

    IF v_inc < 0 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_INCREMENT', 'message', 'Minimum bid increment cannot be negative.');
    END IF;

    IF p_min_duration_seconds < 30 OR p_max_duration_seconds < p_min_duration_seconds OR p_max_duration_seconds > 2592000 THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_DURATIONS', 'message', 'Minimum duration must be at least 30 seconds and maximum duration must be >= minimum duration (up to 30 days).');
    END IF;

    IF p_bid_duration_seconds < 10 OR p_bid_duration_seconds > p_max_duration_seconds THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_BID_DURATION', 'message', 'Per-bid countdown must be at least 10 seconds and <= maximum duration.');
    END IF;

    IF p_start_immediately OR p_start_time IS NULL OR p_start_time <= v_now THEN
        v_status := 'ACTIVE';
        v_start := v_now;
        v_min_end := v_now + make_interval(secs => p_min_duration_seconds);
        v_max_end := v_now + make_interval(secs => p_max_duration_seconds);
        v_eff_end := LEAST(v_max_end, GREATEST(v_min_end, v_now + make_interval(secs => p_bid_duration_seconds)));
        v_end := v_eff_end;
    ELSE
        v_status := 'SCHEDULED';
        v_start := p_start_time;
        v_min_end := NULL;
        v_max_end := NULL;
        v_eff_end := NULL;
        v_end := p_start_time + make_interval(secs => p_max_duration_seconds);
    END IF;

    INSERT INTO public.products (
        seller_id, category_id, product_name, product_description,
        product_condition, base_price, image_url, listing_date, product_status
    )
    VALUES (
        p_seller_id, p_category_id, btrim(p_product_name), NULLIF(btrim(COALESCE(p_product_description, '')), ''),
        v_condition, round(p_base_price, 2), NULLIF(btrim(COALESCE(p_image_url, '')), ''), v_now, 'IN_AUCTION'
    )
    RETURNING product_id INTO v_product_id;

    INSERT INTO public.auctions (
        product_id, seller_id, starting_price, min_bid_increment,
        current_highest_bid, bid_count,
        min_duration_seconds, max_duration_seconds, bid_duration_seconds,
        start_time, end_time, started_at, min_end_time, max_end_time, effective_end_time,
        auction_status
    )
    VALUES (
        v_product_id, p_seller_id, round(p_starting_price, 2), v_inc,
        NULL, 0,
        p_min_duration_seconds, p_max_duration_seconds, p_bid_duration_seconds,
        v_start, v_end,
        CASE WHEN v_status = 'ACTIVE' THEN v_now ELSE NULL END,
        v_min_end, v_max_end, v_eff_end,
        v_status
    )
    RETURNING auction_id INTO v_auction_id;

    INSERT INTO public.auction_status_history (auction_id, old_status, new_status, changed_by)
    VALUES (v_auction_id, NULL, v_status, v_seller.username);

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        v_auction_id, p_seller_id, 'AUCTION_CREATED',
        format('%s created auction for %s', v_seller.username, btrim(p_product_name)),
        jsonb_build_object(
            'starting_price', round(p_starting_price, 2),
            'min_duration_seconds', p_min_duration_seconds,
            'max_duration_seconds', p_max_duration_seconds,
            'bid_duration_seconds', p_bid_duration_seconds,
            'status', v_status
        )
    );

    IF v_status = 'ACTIVE' THEN
        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (
            v_auction_id, p_seller_id, 'AUCTION_STARTED',
            format('Auction #%s started immediately', v_auction_id),
            jsonb_build_object('started_at', v_now, 'min_end_time', v_min_end, 'max_end_time', v_max_end, 'effective_end_time', v_eff_end)
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'product_id', v_product_id,
        'auction_id', v_auction_id,
        'auction_status', v_status
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.start_auction(
    p_auction_id BIGINT,
    p_actor_user_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_auction RECORD;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_min_end TIMESTAMPTZ;
    v_max_end TIMESTAMPTZ;
    v_eff_end TIMESTAMPTZ;
    v_actor_name TEXT := 'SYSTEM';
BEGIN
    SELECT * INTO v_auction
    FROM public.auctions
    WHERE auction_id = p_auction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_FOUND', 'message', 'Auction not found.');
    END IF;

    IF p_actor_user_id IS NOT NULL THEN
        IF p_actor_user_id <> v_auction.seller_id THEN
            RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'Only the seller can start this auction.');
        END IF;
        SELECT username INTO v_actor_name FROM public.users WHERE user_id = p_actor_user_id;
    END IF;

    IF v_auction.auction_status <> 'SCHEDULED' THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_STATE', 'message', format('Auction is already %s.', v_auction.auction_status));
    END IF;

    v_min_end := v_now + make_interval(secs => v_auction.min_duration_seconds);
    v_max_end := v_now + make_interval(secs => v_auction.max_duration_seconds);
    v_eff_end := LEAST(v_max_end, GREATEST(v_min_end, v_now + make_interval(secs => v_auction.bid_duration_seconds)));

    UPDATE public.auctions
    SET auction_status = 'ACTIVE',
        start_time = v_now,
        started_at = v_now,
        min_end_time = v_min_end,
        max_end_time = v_max_end,
        effective_end_time = v_eff_end,
        end_time = v_eff_end
    WHERE auction_id = p_auction_id;

    INSERT INTO public.auction_status_history (auction_id, old_status, new_status, changed_by)
    VALUES (p_auction_id, 'SCHEDULED', 'ACTIVE', COALESCE(v_actor_name, 'SYSTEM'));

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, p_actor_user_id, 'AUCTION_STARTED',
        format('Auction #%s went live', p_auction_id),
        jsonb_build_object('started_at', v_now, 'min_end_time', v_min_end, 'max_end_time', v_max_end, 'effective_end_time', v_eff_end)
    );

    RETURN jsonb_build_object('success', true, 'auction_id', p_auction_id, 'auction_status', 'ACTIVE', 'effective_end_time', v_eff_end);
END;
$$;

CREATE OR REPLACE FUNCTION public.join_auction(
    p_auction_id BIGINT,
    p_user_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_username TEXT;
    v_existing BIGINT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.auctions WHERE auction_id = p_auction_id) THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_FOUND', 'message', 'Auction not found.');
    END IF;

    SELECT username INTO v_username FROM public.users WHERE user_id = p_user_id AND user_status = 'ACTIVE';
    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'USER_INACTIVE', 'message', 'User is not active.');
    END IF;

    SELECT participant_id INTO v_existing
    FROM public.auction_participants
    WHERE auction_id = p_auction_id AND user_id = p_user_id;

    IF NOT FOUND THEN
        INSERT INTO public.auction_participants (auction_id, user_id)
        VALUES (p_auction_id, p_user_id)
        ON CONFLICT (auction_id, user_id) DO UPDATE SET last_active_at = now();

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary)
        VALUES (p_auction_id, p_user_id, 'PARTICIPANT_JOINED', format('%s joined the auction room', v_username));
    ELSE
        UPDATE public.auction_participants
        SET last_active_at = now()
        WHERE participant_id = v_existing;
    END IF;

    RETURN jsonb_build_object('success', true, 'auction_id', p_auction_id, 'user_id', p_user_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.place_bid(
    p_auction_id BIGINT,
    p_bidder_id BIGINT,
    p_bid_amount NUMERIC,
    p_request_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_auction RECORD;
    v_bidder RECORD;
    v_prev_bidder_id BIGINT;
    v_bid_amount NUMERIC(14,2) := round(COALESCE(p_bid_amount, 0), 2);
    v_now TIMESTAMPTZ := clock_timestamp();
    v_deadline TIMESTAMPTZ;
    v_ref_price NUMERIC(14,2);
    v_min_required NUMERIC(14,2);
    v_existing_bid RECORD;
    v_bidder_wallet RECORD;
    v_prev_wallet RECORD;
    v_wallet_row RECORD;
    v_new_bid_id BIGINT;
    v_attempt_id BIGINT;
    v_new_eff_end TIMESTAMPTZ;
    v_req_id TEXT := NULLIF(btrim(COALESCE(p_request_id, '')), '');
    v_min_reached BOOLEAN := false;
BEGIN
    SELECT a.*, p.product_name
    INTO v_auction
    FROM public.auctions a
    JOIN public.products p ON p.product_id = a.product_id
    WHERE a.auction_id = p_auction_id
    FOR UPDATE OF a;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_FOUND', 'message', 'Auction does not exist.');
    END IF;

    SELECT user_id, username, user_status INTO v_bidder
    FROM public.users
    WHERE user_id = p_bidder_id;

    IF NOT FOUND OR v_bidder.user_status <> 'ACTIVE' THEN
        IF FOUND THEN
            INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
            VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'USER_INACTIVE', 'User account is not active.', v_req_id)
            RETURNING attempt_id INTO v_attempt_id;
        END IF;
        RETURN jsonb_build_object('success', false, 'code', 'USER_INACTIVE', 'message', 'User account is not active.', 'attempt_id', v_attempt_id);
    END IF;

    IF v_req_id IS NOT NULL THEN
        SELECT * INTO v_existing_bid
        FROM public.bids
        WHERE auction_id = p_auction_id
          AND bidder_id = p_bidder_id
          AND request_id = v_req_id;

        IF FOUND THEN
            INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, bid_id, request_id)
            VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'DUPLICATE_REQUEST', 'Duplicate bid request ignored.', v_existing_bid.bid_id, v_req_id)
            RETURNING attempt_id INTO v_attempt_id;

            RETURN jsonb_build_object(
                'success', false,
                'code', 'DUPLICATE_REQUEST',
                'message', 'Duplicate bid request ignored.',
                'bid_id', v_existing_bid.bid_id,
                'attempt_id', v_attempt_id
            );
        END IF;
    END IF;

    IF p_bid_amount IS NULL OR v_bid_amount <= 0 THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (p_auction_id, p_bidder_id, COALESCE(v_bid_amount, 0), 'REJECTED', 'INVALID_AMOUNT', 'Bid amount must be greater than zero.', v_req_id)
        RETURNING attempt_id INTO v_attempt_id;

        RETURN jsonb_build_object('success', false, 'code', 'INVALID_AMOUNT', 'message', 'Bid amount must be greater than zero.', 'attempt_id', v_attempt_id);
    END IF;

    IF v_auction.auction_status <> 'ACTIVE' THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'AUCTION_NOT_ACTIVE', format('Auction is %s.', v_auction.auction_status), v_req_id)
        RETURNING attempt_id INTO v_attempt_id;

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', format('Bid rejected: auction is %s', v_auction.auction_status), jsonb_build_object('reason', 'AUCTION_NOT_ACTIVE'));

        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_ACTIVE', 'message', format('Auction is not active (current status: %s).', v_auction.auction_status), 'attempt_id', v_attempt_id);
    END IF;

    v_deadline := COALESCE(v_auction.effective_end_time, v_auction.end_time);
    IF v_now > v_deadline OR (v_auction.max_end_time IS NOT NULL AND v_now >= v_auction.max_end_time) THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'AUCTION_EXPIRED', 'Auction bidding deadline has already passed.', v_req_id)
        RETURNING attempt_id INTO v_attempt_id;

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', 'Late bid rejected after auction deadline', jsonb_build_object('reason', 'AUCTION_EXPIRED'));

        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_EXPIRED', 'message', 'Auction has expired and is no longer accepting bids.', 'attempt_id', v_attempt_id);
    END IF;

    IF p_bidder_id = v_auction.seller_id THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'SELLER_SELF_BIDDING', 'Seller cannot bid on own product.', v_req_id)
        RETURNING attempt_id INTO v_attempt_id;

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', 'Seller self-bidding attempt blocked', jsonb_build_object('reason', 'SELLER_SELF_BIDDING'));

        RETURN jsonb_build_object('success', false, 'code', 'SELLER_SELF_BIDDING', 'message', 'Seller cannot bid on their own auction.', 'attempt_id', v_attempt_id);
    END IF;

    IF v_auction.current_highest_bidder_id = p_bidder_id THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'ALREADY_HIGHEST_BIDDER', 'You are already the highest bidder. Wait for another bidder to place a higher bid.', v_req_id)
        RETURNING attempt_id INTO v_attempt_id;

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', format('%s attempted consecutive self-bid', v_bidder.username), jsonb_build_object('reason', 'ALREADY_HIGHEST_BIDDER'));

        RETURN jsonb_build_object(
            'success', false,
            'code', 'ALREADY_HIGHEST_BIDDER',
            'message', 'You are already the highest bidder. Wait for another bidder to place a higher bid.',
            'attempt_id', v_attempt_id
        );
    END IF;

    v_ref_price := COALESCE(v_auction.current_highest_bid, v_auction.starting_price);
    IF v_auction.min_bid_increment > 0 THEN
        v_min_required := v_ref_price + v_auction.min_bid_increment;
        IF v_bid_amount < v_min_required THEN
            INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
            VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'BID_TOO_LOW', format('Bid must be at least ₹%s.', to_char(v_min_required, 'FM9999999990.00')), v_req_id)
            RETURNING attempt_id INTO v_attempt_id;

            INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
            VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', format('%s placed a bid below minimum required', v_bidder.username), jsonb_build_object('reason', 'BID_TOO_LOW', 'min_required', v_min_required));

            RETURN jsonb_build_object(
                'success', false,
                'code', 'BID_TOO_LOW',
                'message', format('Bid must be at least ₹%s.', to_char(v_min_required, 'FM9999999990.00')),
                'min_required', v_min_required,
                'attempt_id', v_attempt_id
            );
        END IF;
    ELSE
        IF v_bid_amount <= v_ref_price THEN
            INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
            VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'BID_TOO_LOW', format('Bid must exceed ₹%s.', to_char(v_ref_price, 'FM9999999990.00')), v_req_id)
            RETURNING attempt_id INTO v_attempt_id;

            INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
            VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', format('%s placed a bid not exceeding current price', v_bidder.username), jsonb_build_object('reason', 'BID_TOO_LOW', 'current_reference', v_ref_price));

            RETURN jsonb_build_object(
                'success', false,
                'code', 'BID_TOO_LOW',
                'message', format('Bid must exceed ₹%s.', to_char(v_ref_price, 'FM9999999990.00')),
                'attempt_id', v_attempt_id
            );
        END IF;
    END IF;

    v_prev_bidder_id := v_auction.current_highest_bidder_id;

    FOR v_wallet_row IN
        SELECT *
        FROM public.wallets
        WHERE user_id = p_bidder_id
           OR (v_prev_bidder_id IS NOT NULL AND user_id = v_prev_bidder_id)
        ORDER BY wallet_id ASC
        FOR UPDATE
    LOOP
        IF v_wallet_row.user_id = p_bidder_id THEN
            v_bidder_wallet := v_wallet_row;
        END IF;
        IF v_prev_bidder_id IS NOT NULL AND v_wallet_row.user_id = v_prev_bidder_id THEN
            v_prev_wallet := v_wallet_row;
        END IF;
    END LOOP;

    IF v_bidder_wallet.wallet_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'code', 'WALLET_NOT_FOUND', 'message', 'Bidder wallet not found.');
    END IF;

    IF v_bidder_wallet.available_balance < v_bid_amount THEN
        INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, rejection_reason, detail_message, request_id)
        VALUES (
            p_auction_id, p_bidder_id, v_bid_amount, 'REJECTED', 'INSUFFICIENT_BALANCE',
            format('Available balance ₹%s is less than bid ₹%s.', to_char(v_bidder_wallet.available_balance, 'FM9999999990.00'), to_char(v_bid_amount, 'FM9999999990.00')),
            v_req_id
        )
        RETURNING attempt_id INTO v_attempt_id;

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (p_auction_id, p_bidder_id, 'BID_REJECTED', 'Bid rejected due to insufficient available wallet balance', jsonb_build_object('reason', 'INSUFFICIENT_BALANCE'));

        RETURN jsonb_build_object(
            'success', false,
            'code', 'INSUFFICIENT_BALANCE',
            'message', format('Insufficient available wallet balance (Available: ₹%s).', to_char(v_bidder_wallet.available_balance, 'FM9999999990.00')),
            'available_balance', v_bidder_wallet.available_balance,
            'attempt_id', v_attempt_id
        );
    END IF;

    IF v_prev_bidder_id IS NOT NULL THEN
        UPDATE public.bids
        SET bid_status = 'OUTBID'
        WHERE auction_id = p_auction_id
          AND bid_status = 'WINNING';

        PERFORM public.release_wallet_reservation(p_auction_id, 'OUTBID');
    END IF;

    INSERT INTO public.bids (
        auction_id, bidder_id, bid_amount, previous_highest_bid, bid_time, bid_status, request_id
    )
    VALUES (
        p_auction_id, p_bidder_id, v_bid_amount, v_auction.current_highest_bid, v_now, 'WINNING', v_req_id
    )
    RETURNING bid_id INTO v_new_bid_id;

    PERFORM public.reserve_wallet_amount(p_bidder_id, p_auction_id, v_new_bid_id, v_bid_amount);

    v_new_eff_end := LEAST(
        COALESCE(v_auction.max_end_time, v_auction.end_time),
        GREATEST(
            COALESCE(v_auction.min_end_time, v_now),
            v_now + make_interval(secs => v_auction.bid_duration_seconds)
        )
    );

    UPDATE public.auctions
    SET current_highest_bid = v_bid_amount,
        current_highest_bidder_id = p_bidder_id,
        bid_count = bid_count + 1,
        last_bid_at = v_now,
        effective_end_time = v_new_eff_end,
        end_time = v_new_eff_end
    WHERE auction_id = p_auction_id;

    INSERT INTO public.auction_participants (auction_id, user_id, joined_at, last_active_at, bid_count, highest_bid_amount)
    VALUES (p_auction_id, p_bidder_id, v_now, v_now, 1, v_bid_amount)
    ON CONFLICT (auction_id, user_id) DO UPDATE
    SET last_active_at = v_now,
        bid_count = public.auction_participants.bid_count + 1,
        highest_bid_amount = GREATEST(COALESCE(public.auction_participants.highest_bid_amount, 0), v_bid_amount);

    INSERT INTO public.bid_attempts (auction_id, user_id, attempted_amount, outcome, bid_id, request_id, detail_message)
    VALUES (p_auction_id, p_bidder_id, v_bid_amount, 'ACCEPTED', v_new_bid_id, v_req_id, 'Bid accepted and funds reserved.')
    RETURNING attempt_id INTO v_attempt_id;

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, p_bidder_id, 'BID_ACCEPTED',
        format('%s bid ₹%s', v_bidder.username, to_char(v_bid_amount, 'FM9999999990.00')),
        jsonb_build_object('bid_id', v_new_bid_id, 'bid_amount', v_bid_amount, 'previous_highest_bid', v_auction.current_highest_bid)
    );

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, p_bidder_id, 'HIGHEST_BIDDER_CHANGED',
        format('%s is now the highest bidder at ₹%s', v_bidder.username, to_char(v_bid_amount, 'FM9999999990.00')),
        jsonb_build_object('new_leader_id', p_bidder_id, 'previous_leader_id', v_prev_bidder_id, 'bid_amount', v_bid_amount)
    );

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, p_bidder_id, 'TIMER_RESET',
        format('Per-bid timer reset; closing deadline is now %s', to_char(v_new_eff_end AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"')),
        jsonb_build_object('effective_end_time', v_new_eff_end, 'bid_duration_seconds', v_auction.bid_duration_seconds)
    );

    IF v_auction.min_end_time IS NOT NULL AND v_now >= v_auction.min_end_time THEN
        SELECT EXISTS (
            SELECT 1 FROM public.auction_events
            WHERE auction_id = p_auction_id AND event_type = 'MIN_DURATION_REACHED'
        ) INTO v_min_reached;
        IF NOT v_min_reached THEN
            INSERT INTO public.auction_events (auction_id, event_type, summary)
            VALUES (p_auction_id, 'MIN_DURATION_REACHED', 'Minimum auction duration satisfied; manual closure and inactivity timer now active.');
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'bid_id', v_new_bid_id,
        'attempt_id', v_attempt_id,
        'auction_id', p_auction_id,
        'bidder_id', p_bidder_id,
        'bidder_username', v_bidder.username,
        'bid_amount', v_bid_amount,
        'previous_highest_bidder_id', v_prev_bidder_id,
        'effective_end_time', v_new_eff_end,
        'last_bid_at', v_now,
        'bid_count', v_auction.bid_count + 1
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_auction(
    p_auction_id BIGINT,
    p_close_reason TEXT DEFAULT NULL,
    p_actor_user_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_auction RECORD;
    v_winning_bid RECORD;
    v_res RECORD;
    v_wallet_row RECORD;
    v_buyer_wallet RECORD;
    v_seller_wallet RECORD;
    v_now TIMESTAMPTZ := clock_timestamp();
    v_reason TEXT;
    v_actor_name TEXT := 'SYSTEM';
    v_payment_id BIGINT;
    v_tx_id BIGINT;
    v_pay_ref TEXT;
BEGIN
    SELECT * INTO v_auction
    FROM public.auctions
    WHERE auction_id = p_auction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_FOUND', 'message', 'Auction not found.');
    END IF;

    IF v_auction.auction_status IN ('COMPLETED', 'CANCELLED') THEN
        RETURN jsonb_build_object(
            'success', true,
            'already_finalized', true,
            'auction_id', p_auction_id,
            'auction_status', v_auction.auction_status,
            'close_reason', v_auction.close_reason,
            'winner_id', v_auction.winner_id,
            'final_amount', v_auction.final_amount
        );
    END IF;

    IF p_close_reason = 'MANUAL_SELLER' THEN
        IF p_actor_user_id IS NULL OR p_actor_user_id <> v_auction.seller_id THEN
            RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'Only the auction seller can manually close this auction.');
        END IF;
        IF v_auction.auction_status <> 'ACTIVE' THEN
            RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_ACTIVE', 'message', 'Only active auctions can be manually ended.');
        END IF;
        IF v_auction.min_end_time IS NOT NULL AND v_now < v_auction.min_end_time THEN
            RETURN jsonb_build_object(
                'success', false,
                'code', 'MIN_DURATION_NOT_REACHED',
                'message', 'Auction cannot be manually closed before its minimum duration expires.',
                'min_end_time', v_auction.min_end_time
            );
        END IF;
        SELECT username INTO v_actor_name FROM public.users WHERE user_id = p_actor_user_id;
    END IF;

    SELECT b.*, u.username AS winner_username
    INTO v_winning_bid
    FROM public.bids b
    JOIN public.users u ON u.user_id = b.bidder_id
    WHERE b.auction_id = p_auction_id
      AND b.bid_status = 'WINNING'
    FOR UPDATE OF b;

    IF p_close_reason IS NOT NULL THEN
        v_reason := p_close_reason;
    ELSIF v_winning_bid.bid_id IS NULL THEN
        v_reason := 'UNSOLD_TIMEOUT';
    ELSIF v_auction.max_end_time IS NOT NULL AND v_now >= v_auction.max_end_time THEN
        v_reason := 'MAX_DURATION_REACHED';
    ELSE
        v_reason := 'INACTIVITY_TIMEOUT';
    END IF;

    IF v_winning_bid.bid_id IS NULL THEN
        UPDATE public.auctions
        SET auction_status = 'COMPLETED',
            actual_end_time = v_now,
            end_time = v_now,
            close_reason = v_reason,
            winner_id = NULL,
            winning_bid_id = NULL,
            final_amount = NULL
        WHERE auction_id = p_auction_id;

        UPDATE public.products
        SET product_status = 'AVAILABLE'
        WHERE product_id = v_auction.product_id;

        INSERT INTO public.auction_status_history (auction_id, old_status, new_status, changed_by)
        VALUES (p_auction_id, v_auction.auction_status, 'COMPLETED', COALESCE(v_actor_name, 'SYSTEM'));

        INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
        VALUES (
            p_auction_id, p_actor_user_id,
            CASE WHEN v_reason = 'MANUAL_SELLER' THEN 'MANUAL_CLOSED' ELSE 'AUTO_CLOSED' END,
            format('Auction #%s closed (%s)', p_auction_id, v_reason),
            jsonb_build_object('close_reason', v_reason)
        );

        INSERT INTO public.auction_events (auction_id, event_type, summary)
        VALUES (p_auction_id, 'AUCTION_UNSOLD', 'Auction completed with no bids; product returned to AVAILABLE.');

        RETURN jsonb_build_object(
            'success', true,
            'auction_id', p_auction_id,
            'auction_status', 'COMPLETED',
            'outcome', 'UNSOLD',
            'close_reason', v_reason
        );
    END IF;

    IF EXISTS (SELECT 1 FROM public.payments WHERE auction_id = p_auction_id AND payment_status = 'SUCCESS') THEN
        RETURN jsonb_build_object('success', true, 'already_settled', true, 'auction_id', p_auction_id);
    END IF;

    FOR v_wallet_row IN
        SELECT *
        FROM public.wallets
        WHERE user_id IN (v_winning_bid.bidder_id, v_auction.seller_id)
        ORDER BY wallet_id ASC
        FOR UPDATE
    LOOP
        IF v_wallet_row.user_id = v_winning_bid.bidder_id THEN
            v_buyer_wallet := v_wallet_row;
        END IF;
        IF v_wallet_row.user_id = v_auction.seller_id THEN
            v_seller_wallet := v_wallet_row;
        END IF;
    END LOOP;

    SELECT * INTO v_res
    FROM public.wallet_reservations
    WHERE auction_id = p_auction_id
      AND status = 'ACTIVE'
    FOR UPDATE;

    IF FOUND THEN
        UPDATE public.wallet_reservations
        SET status = 'SETTLED',
            settled_at = v_now,
            release_reason = 'AUCTION_WON'
        WHERE reservation_id = v_res.reservation_id;

        UPDATE public.wallets
        SET total_balance = total_balance - v_winning_bid.bid_amount,
            reserved_balance = GREATEST(0, reserved_balance - v_res.amount),
            total_spent = total_spent + v_winning_bid.bid_amount
        WHERE wallet_id = v_buyer_wallet.wallet_id;

        INSERT INTO public.wallet_transactions (
            wallet_id, user_id, auction_id, bid_id, tx_type, amount,
            balance_before, balance_after,
            reserved_before, reserved_after,
            available_before, available_after,
            description
        )
        VALUES (
            v_buyer_wallet.wallet_id, v_winning_bid.bidder_id, p_auction_id, v_winning_bid.bid_id,
            'PURCHASE_SETTLEMENT', v_winning_bid.bid_amount,
            v_buyer_wallet.total_balance, v_buyer_wallet.total_balance - v_winning_bid.bid_amount,
            v_buyer_wallet.reserved_balance, GREATEST(0, v_buyer_wallet.reserved_balance - v_res.amount),
            v_buyer_wallet.available_balance, (v_buyer_wallet.total_balance - v_winning_bid.bid_amount) - GREATEST(0, v_buyer_wallet.reserved_balance - v_res.amount),
            format('Final settlement for winning Auction #%s', p_auction_id)
        );
    ELSE
        IF v_buyer_wallet.available_balance < v_winning_bid.bid_amount THEN
            RAISE EXCEPTION 'Winner wallet lacks funds for settlement on Auction #%', p_auction_id;
        END IF;

        UPDATE public.wallets
        SET total_balance = total_balance - v_winning_bid.bid_amount,
            total_spent = total_spent + v_winning_bid.bid_amount
        WHERE wallet_id = v_buyer_wallet.wallet_id;

        INSERT INTO public.wallet_transactions (
            wallet_id, user_id, auction_id, bid_id, tx_type, amount,
            balance_before, balance_after,
            reserved_before, reserved_after,
            available_before, available_after,
            description
        )
        VALUES (
            v_buyer_wallet.wallet_id, v_winning_bid.bidder_id, p_auction_id, v_winning_bid.bid_id,
            'PURCHASE_SETTLEMENT', v_winning_bid.bid_amount,
            v_buyer_wallet.total_balance, v_buyer_wallet.total_balance - v_winning_bid.bid_amount,
            v_buyer_wallet.reserved_balance, v_buyer_wallet.reserved_balance,
            v_buyer_wallet.available_balance, v_buyer_wallet.available_balance - v_winning_bid.bid_amount,
            format('Final settlement for winning Auction #%s', p_auction_id)
        );
    END IF;

    UPDATE public.wallets
    SET total_balance = total_balance + v_winning_bid.bid_amount,
        total_earned = total_earned + v_winning_bid.bid_amount
    WHERE wallet_id = v_seller_wallet.wallet_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, user_id, auction_id, bid_id, tx_type, amount,
        balance_before, balance_after,
        reserved_before, reserved_after,
        available_before, available_after,
        description
    )
    VALUES (
        v_seller_wallet.wallet_id, v_auction.seller_id, p_auction_id, v_winning_bid.bid_id,
        'SALE_EARNING', v_winning_bid.bid_amount,
        v_seller_wallet.total_balance, v_seller_wallet.total_balance + v_winning_bid.bid_amount,
        v_seller_wallet.reserved_balance, v_seller_wallet.reserved_balance,
        v_seller_wallet.available_balance, v_seller_wallet.available_balance + v_winning_bid.bid_amount,
        format('Earnings credited from sale of Auction #%s', p_auction_id)
    );

    v_pay_ref := format('BV-WAL-%s-%s', p_auction_id, upper(substr(replace(extensions.gen_random_uuid()::text, '-', ''), 1, 8)));

    INSERT INTO public.payments (
        auction_id, payer_id, amount, payment_date, payment_method, payment_status, transaction_reference
    )
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, v_winning_bid.bid_amount, v_now, 'WALLET', 'SUCCESS', v_pay_ref
    )
    RETURNING payment_id INTO v_payment_id;

    INSERT INTO public.transactions (
        auction_id, buyer_id, seller_id, payment_id, final_amount, transaction_date, transaction_status
    )
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, v_auction.seller_id, v_payment_id, v_winning_bid.bid_amount, v_now, 'COMPLETED'
    )
    RETURNING transaction_id INTO v_tx_id;

    UPDATE public.products
    SET product_status = 'SOLD'
    WHERE product_id = v_auction.product_id;

    UPDATE public.auctions
    SET auction_status = 'COMPLETED',
        actual_end_time = v_now,
        end_time = v_now,
        close_reason = v_reason,
        winner_id = v_winning_bid.bidder_id,
        winning_bid_id = v_winning_bid.bid_id,
        final_amount = v_winning_bid.bid_amount
    WHERE auction_id = p_auction_id;

    INSERT INTO public.auction_status_history (auction_id, old_status, new_status, changed_by)
    VALUES (p_auction_id, v_auction.auction_status, 'COMPLETED', COALESCE(v_actor_name, 'SYSTEM'));

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, p_actor_user_id,
        CASE WHEN v_reason = 'MANUAL_SELLER' THEN 'MANUAL_CLOSED' ELSE 'AUTO_CLOSED' END,
        format('Auction #%s closed (%s)', p_auction_id, v_reason),
        jsonb_build_object('close_reason', v_reason)
    );

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, 'WINNER_DECLARED',
        format('%s won the auction at ₹%s', v_winning_bid.winner_username, to_char(v_winning_bid.bid_amount, 'FM9999999990.00')),
        jsonb_build_object('winner_id', v_winning_bid.bidder_id, 'winning_bid_id', v_winning_bid.bid_id, 'final_amount', v_winning_bid.bid_amount)
    );

    INSERT INTO public.auction_events (auction_id, actor_user_id, event_type, summary, metadata)
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, 'SETTLEMENT_COMPLETED',
        format('Wallet settlement completed (Payment #%s, Transaction #%s)', v_payment_id, v_tx_id),
        jsonb_build_object('payment_id', v_payment_id, 'transaction_id', v_tx_id, 'reference', v_pay_ref)
    );

    RETURN jsonb_build_object(
        'success', true,
        'auction_id', p_auction_id,
        'auction_status', 'COMPLETED',
        'outcome', 'SOLD',
        'close_reason', v_reason,
        'winner_id', v_winning_bid.bidder_id,
        'winner_username', v_winning_bid.winner_username,
        'winning_bid_id', v_winning_bid.bid_id,
        'final_amount', v_winning_bid.bid_amount,
        'payment_id', v_payment_id,
        'transaction_id', v_tx_id,
        'transaction_reference', v_pay_ref
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.process_auction_payment(
    p_auction_id BIGINT,
    p_payment_method TEXT,
    p_transaction_reference TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_auction RECORD;
    v_winning_bid RECORD;
    v_payment_id BIGINT;
    v_tx_id BIGINT;
    v_method TEXT := upper(btrim(COALESCE(p_payment_method, '')));
BEGIN
    IF v_method NOT IN ('WALLET', 'UPI', 'CARD', 'NET_BANKING', 'BANK_TRANSFER') THEN
        RETURN jsonb_build_object('success', false, 'code', 'INVALID_PAYMENT_METHOD', 'message', 'Unsupported payment method.');
    END IF;

    SELECT * INTO v_auction
    FROM public.auctions
    WHERE auction_id = p_auction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_FOUND', 'message', 'Auction not found.');
    END IF;

    IF v_auction.auction_status <> 'COMPLETED' THEN
        RETURN jsonb_build_object('success', false, 'code', 'AUCTION_NOT_COMPLETED', 'message', 'Auction is not completed.');
    END IF;

    IF EXISTS (SELECT 1 FROM public.payments WHERE auction_id = p_auction_id AND payment_status = 'SUCCESS') THEN
        RETURN jsonb_build_object('success', false, 'code', 'DUPLICATE_PAYMENT', 'message', 'Successful payment already exists.');
    END IF;

    SELECT * INTO v_winning_bid
    FROM public.bids
    WHERE auction_id = p_auction_id
      AND bid_status = 'WINNING';

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'code', 'NO_WINNING_BID', 'message', 'No winning bid found for this auction.');
    END IF;

    INSERT INTO public.payments (
        auction_id, payer_id, amount, payment_date, payment_method, payment_status, transaction_reference
    )
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, v_winning_bid.bid_amount, now(), v_method, 'SUCCESS', p_transaction_reference
    )
    RETURNING payment_id INTO v_payment_id;

    INSERT INTO public.transactions (
        auction_id, buyer_id, seller_id, payment_id, final_amount, transaction_date, transaction_status
    )
    VALUES (
        p_auction_id, v_winning_bid.bidder_id, v_auction.seller_id, v_payment_id, v_winning_bid.bid_amount, now(), 'COMPLETED'
    )
    RETURNING transaction_id INTO v_tx_id;

    UPDATE public.products
    SET product_status = 'SOLD'
    WHERE product_id = v_auction.product_id;

    RETURN jsonb_build_object('success', true, 'payment_id', v_payment_id, 'transaction_id', v_tx_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_auction_statuses()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_now TIMESTAMPTZ := clock_timestamp();
    v_rec RECORD;
    v_started INTEGER := 0;
    v_closed INTEGER := 0;
    v_min_marked INTEGER := 0;
    v_res JSONB;
BEGIN
    FOR v_rec IN
        SELECT auction_id
        FROM public.auctions
        WHERE auction_status = 'SCHEDULED'
          AND start_time <= v_now
        ORDER BY auction_id
        FOR UPDATE SKIP LOCKED
    LOOP
        v_res := public.start_auction(v_rec.auction_id, NULL);
        IF COALESCE((v_res->>'success')::boolean, false) THEN
            v_started := v_started + 1;
        END IF;
    END LOOP;

    FOR v_rec IN
        SELECT a.auction_id
        FROM public.auctions a
        WHERE a.auction_status = 'ACTIVE'
          AND a.min_end_time IS NOT NULL
          AND a.min_end_time <= v_now
          AND NOT EXISTS (
              SELECT 1 FROM public.auction_events ae
              WHERE ae.auction_id = a.auction_id
                AND ae.event_type = 'MIN_DURATION_REACHED'
          )
    LOOP
        INSERT INTO public.auction_events (auction_id, event_type, summary)
        VALUES (v_rec.auction_id, 'MIN_DURATION_REACHED', 'Minimum auction duration reached; manual close and inactivity expiry enabled.');
        v_min_marked := v_min_marked + 1;
    END LOOP;

    FOR v_rec IN
        SELECT auction_id
        FROM public.auctions
        WHERE auction_status = 'ACTIVE'
          AND COALESCE(effective_end_time, end_time) <= v_now
        ORDER BY auction_id
        FOR UPDATE SKIP LOCKED
    LOOP
        v_res := public.finalize_auction(v_rec.auction_id, NULL, NULL);
        IF COALESCE((v_res->>'success')::boolean, false) AND NOT COALESCE((v_res->>'already_finalized')::boolean, false) THEN
            v_closed := v_closed + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'success', true,
        'checked_at', v_now,
        'started_count', v_started,
        'closed_count', v_closed,
        'min_marked_count', v_min_marked
    );
END;
$$;

-- ============================================================
-- 6. ROW LEVEL SECURITY & LEAST-PRIVILEGE GRANTS
-- ============================================================

DO $$
DECLARE
    v_tbl TEXT;
    v_tables TEXT[] := ARRAY[
        'users', 'categories', 'products', 'auctions', 'bids',
        'wallets', 'wallet_reservations', 'wallet_transactions',
        'bid_attempts', 'auction_participants', 'auction_events',
        'payments', 'transactions', 'auction_status_history'
    ];
BEGIN
    FOREACH v_tbl IN ARRAY v_tables LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', v_tbl);
        EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY;', v_tbl);
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', v_tbl);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role;', v_tbl);
    END LOOP;
END $$;

CREATE POLICY deny_anon_auth_users ON public.users FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY allow_read_categories ON public.categories FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY deny_write_categories ON public.categories FOR INSERT TO anon, authenticated WITH CHECK (false);
CREATE POLICY deny_anon_auth_products ON public.products FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_auctions ON public.auctions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_bids ON public.bids FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_wallets ON public.wallets FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_wallet_res ON public.wallet_reservations FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_wallet_tx ON public.wallet_transactions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_bid_attempts ON public.bid_attempts FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_participants ON public.auction_participants FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_events ON public.auction_events FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_payments ON public.payments FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_transactions ON public.transactions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_anon_auth_status_history ON public.auction_status_history FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

GRANT SELECT ON public.categories TO anon, authenticated;

REVOKE ALL ON public.vw_active_auctions, public.vw_highest_bidders, public.vw_completed_auctions, public.vw_seller_products, public.vw_revenue_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vw_active_auctions, public.vw_highest_bidders, public.vw_completed_auctions, public.vw_seller_products, public.vw_revenue_summary TO service_role;

REVOKE ALL ON FUNCTION
    public.fn_trg_validate_bid(),
    public.get_auction_winning_amount(BIGINT),
    public.get_total_revenue(),
    public.register_user_account(TEXT, TEXT, NUMERIC),
    public.update_wallet_balance(BIGINT, TEXT, NUMERIC, TEXT, TEXT),
    public.reserve_wallet_amount(BIGINT, BIGINT, BIGINT, NUMERIC),
    public.release_wallet_reservation(BIGINT, TEXT),
    public.create_auction(BIGINT, BIGINT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, INTEGER, INTEGER, INTEGER, BOOLEAN, TIMESTAMPTZ, TEXT),
    public.start_auction(BIGINT, BIGINT),
    public.join_auction(BIGINT, BIGINT),
    public.place_bid(BIGINT, BIGINT, NUMERIC, TEXT),
    public.finalize_auction(BIGINT, TEXT, BIGINT),
    public.process_auction_payment(BIGINT, TEXT, TEXT),
    public.refresh_auction_statuses()
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.get_auction_winning_amount(BIGINT),
    public.get_total_revenue(),
    public.register_user_account(TEXT, TEXT, NUMERIC),
    public.update_wallet_balance(BIGINT, TEXT, NUMERIC, TEXT, TEXT),
    public.reserve_wallet_amount(BIGINT, BIGINT, BIGINT, NUMERIC),
    public.release_wallet_reservation(BIGINT, TEXT),
    public.create_auction(BIGINT, BIGINT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, INTEGER, INTEGER, INTEGER, BOOLEAN, TIMESTAMPTZ, TEXT),
    public.start_auction(BIGINT, BIGINT),
    public.join_auction(BIGINT, BIGINT),
    public.place_bid(BIGINT, BIGINT, NUMERIC, TEXT),
    public.finalize_auction(BIGINT, TEXT, BIGINT),
    public.process_auction_payment(BIGINT, TEXT, TEXT),
    public.refresh_auction_statuses()
TO service_role;

SELECT cron.schedule(
    'bidvault_refresh_auction_statuses',
    '10 seconds',
    $$SELECT public.refresh_auction_statuses();$$
);

