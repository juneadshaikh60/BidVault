-- ============================================================
-- BIDVAULT 2.0: POSTGRESQL EQUIVALENT QUERIES & REPORTS
-- Migrated from Oracle SQL (sql queries.txt Section 16 & Diagnostics)
-- ============================================================

-- 1. Display all registered users alphabetically
SELECT user_id, username, full_name, user_status, registration_date
FROM public.users
ORDER BY username ASC;

-- 2. Display products with their category names (INNER JOIN)
SELECT
    p.product_id,
    p.product_name,
    c.category_name,
    p.base_price,
    p.product_status
FROM public.products p
INNER JOIN public.categories c ON p.category_id = c.category_id
ORDER BY p.product_id;

-- 3. Display auctions with product and seller details
SELECT
    a.auction_id,
    p.product_name,
    u.username AS seller_username,
    a.starting_price,
    a.current_highest_bid,
    a.auction_status,
    COALESCE(a.effective_end_time, a.end_time) AS closing_deadline
FROM public.auctions a
JOIN public.products p ON a.product_id = p.product_id
JOIN public.users u ON a.seller_id = u.user_id
ORDER BY a.auction_id;

-- 4. Count products in each category (GROUP BY & COUNT)
SELECT
    c.category_name,
    COUNT(p.product_id) AS total_products
FROM public.categories c
LEFT JOIN public.products p ON c.category_id = p.category_id
GROUP BY c.category_name
ORDER BY c.category_name;

-- 5. Users who placed more than one bid (GROUP BY & HAVING)
SELECT
    u.user_id,
    u.username,
    COUNT(b.bid_id) AS total_bids
FROM public.users u
JOIN public.bids b ON u.user_id = b.bidder_id
GROUP BY u.user_id, u.username
HAVING COUNT(b.bid_id) > 1
ORDER BY total_bids DESC;

-- 6. Highest bid placed in the system
SELECT MAX(bid_amount) AS highest_bid
FROM public.bids;

-- 7. Average bid amount for each auction
SELECT
    a.auction_id,
    p.product_name,
    ROUND(AVG(b.bid_amount), 2) AS average_bid,
    COUNT(b.bid_id) AS bid_count
FROM public.auctions a
JOIN public.products p ON a.product_id = p.product_id
JOIN public.bids b ON a.auction_id = b.auction_id
GROUP BY a.auction_id, p.product_name
ORDER BY a.auction_id;

-- 8. Bids greater than the system-wide average bid amount
SELECT
    bid_id,
    auction_id,
    bidder_id,
    bid_amount,
    bid_status
FROM public.bids
WHERE bid_amount > (SELECT AVG(bid_amount) FROM public.bids)
ORDER BY bid_amount DESC;

-- 9. Users who have never placed a bid (NOT EXISTS)
SELECT u.user_id, u.username
FROM public.users u
WHERE NOT EXISTS (
    SELECT 1 FROM public.bids b WHERE b.bidder_id = u.user_id
)
ORDER BY u.user_id;

-- 10. Products with base price above average base price
SELECT product_id, product_name, base_price
FROM public.products
WHERE base_price > (SELECT AVG(base_price) FROM public.products)
ORDER BY base_price DESC;

-- 11. Total successful payment amount by payment method
SELECT
    payment_method,
    COUNT(*) AS total_payments,
    SUM(amount) AS total_amount
FROM public.payments
WHERE payment_status = 'SUCCESS'
GROUP BY payment_method
ORDER BY total_amount DESC;

-- 12. Count of auctions by status
SELECT auction_status, COUNT(*) AS total_auctions
FROM public.auctions
GROUP BY auction_status
ORDER BY auction_status;

-- 13. Top 3 highest bids
SELECT bid_id, auction_id, bidder_id, bid_amount, bid_status
FROM public.bids
ORDER BY bid_amount DESC
FETCH FIRST 3 ROWS ONLY;

-- 14. Users who have won or currently lead an auction
SELECT DISTINCT u.user_id, u.username
FROM public.users u
JOIN public.bids b ON u.user_id = b.bidder_id
WHERE b.bid_status = 'WINNING'
ORDER BY u.user_id;

-- 15. Wallet conservation & reservation audit check
SELECT
    u.username,
    w.total_balance,
    w.reserved_balance,
    w.available_balance,
    COALESCE(SUM(r.amount) FILTER (WHERE r.status = 'ACTIVE'), 0.00) AS active_reservations_sum,
    (w.reserved_balance - COALESCE(SUM(r.amount) FILTER (WHERE r.status = 'ACTIVE'), 0.00)) AS reservation_discrepancy
FROM public.wallets w
JOIN public.users u ON u.user_id = w.user_id
LEFT JOIN public.wallet_reservations r ON r.wallet_id = w.wallet_id
GROUP BY u.username, w.total_balance, w.reserved_balance, w.available_balance
ORDER BY u.username;

-- 16. Execution plan check for active auction discovery
EXPLAIN (ANALYZE, BUFFERS)
SELECT a.auction_id, a.effective_end_time, a.current_highest_bid
FROM public.auctions a
WHERE a.auction_status = 'ACTIVE'
  AND a.effective_end_time > now()
ORDER BY a.effective_end_time ASC;

-- 17. Transaction & SAVEPOINT demonstration (PostgreSQL equivalent)
BEGIN;
    SAVEPOINT before_status_check;
    -- Example transactional update rolled back to savepoint
    UPDATE public.users SET user_status = 'INACTIVE' WHERE user_id = 1;
    ROLLBACK TO SAVEPOINT before_status_check;
COMMIT;

