-- BidVault 2.0 Demonstration Seed Data
-- Note: Original Oracle database records could not be imported (local Oracle rejected configured credentials with ORA-01017 and no export file was present).
-- All seeded accounts and auctions below are clearly flagged with is_demo = true.
-- Demo account password for all demo users: DemoPass#2026

INSERT INTO public.categories (category_name, description, icon_name)
VALUES
    ('Electronics', 'Laptops, audio gear, cameras, and precision hardware', 'laptop'),
    ('Mobiles', 'Flagship smartphones, tablets, and wearable devices', 'smartphone'),
    ('Vehicles', 'Motorcycles, vintage automobiles, and mobility collectibles', 'car'),
    ('Furniture', 'Designer seating, studio desks, and architectural pieces', 'armchair'),
    ('Collectibles', 'Fine art, signed memorabilia, and rare editions', 'sparkles'),
    ('Watches & Luxury', 'Mechanical timepieces and curated luxury pieces', 'watch')
ON CONFLICT (category_name) DO NOTHING;

DO $$
DECLARE
    v_demo_hash CONSTANT TEXT := '$2b$10$ZAxzpKC3Q07qptZchZ0f0uL7TPX53DXHxEXxTcow8B4.EXfCPt/9i';
    v_aarav_id BIGINT;
    v_meera_id BIGINT;
    v_rohan_id BIGINT;
    v_cat_elec BIGINT;
    v_cat_mob BIGINT;
    v_cat_veh BIGINT;
    v_cat_furn BIGINT;
    v_cat_coll BIGINT;
    v_cat_watch BIGINT;
    v_res JSONB;
    v_a1 BIGINT;
    v_a2 BIGINT;
    v_a3 BIGINT;
    v_a4 BIGINT;
    v_a5 BIGINT;
    v_a6 BIGINT;
BEGIN
    -- Skip if demo users already exist
    IF EXISTS (SELECT 1 FROM public.users WHERE lower(username) = 'demo_aarav') THEN
        RETURN;
    END IF;

    v_res := public.register_user_account('demo_aarav', v_demo_hash, 50000.00);
    v_aarav_id := (v_res->>'user_id')::bigint;

    v_res := public.register_user_account('demo_meera', v_demo_hash, 75000.00);
    v_meera_id := (v_res->>'user_id')::bigint;

    v_res := public.register_user_account('demo_rohan', v_demo_hash, 35000.00);
    v_rohan_id := (v_res->>'user_id')::bigint;

    UPDATE public.users
    SET is_demo = true,
        full_name = CASE username
            WHEN 'demo_aarav' THEN 'Aarav Sharma (Demo)'
            WHEN 'demo_meera' THEN 'Meera Nair (Demo)'
            WHEN 'demo_rohan' THEN 'Rohan Verma (Demo)'
            ELSE username
        END
    WHERE user_id IN (v_aarav_id, v_meera_id, v_rohan_id);

    SELECT category_id INTO v_cat_elec FROM public.categories WHERE category_name = 'Electronics';
    SELECT category_id INTO v_cat_mob FROM public.categories WHERE category_name = 'Mobiles';
    SELECT category_id INTO v_cat_veh FROM public.categories WHERE category_name = 'Vehicles';
    SELECT category_id INTO v_cat_furn FROM public.categories WHERE category_name = 'Furniture';
    SELECT category_id INTO v_cat_coll FROM public.categories WHERE category_name = 'Collectibles';
    SELECT category_id INTO v_cat_watch FROM public.categories WHERE category_name = 'Watches & Luxury';

    -- 1. Live Auction: MacBook Pro M3 Studio Edition (Seller: demo_meera)
    v_res := public.create_auction(
        v_meera_id, v_cat_elec,
        'MacBook Pro 16" M3 Max',
        'Space Black workstation, 36GB unified memory, 1TB SSD, battery cycle count 14 with original box.',
        'LIKE_NEW', 95000.00, 12000.00, 500.00,
        900, 7200, 60, true, NULL,
        'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=900&q=80'
    );
    v_a1 := (v_res->>'auction_id')::bigint;
    PERFORM public.place_bid(v_a1, v_rohan_id, 13000.00, 'seed-bid-a1-1');
    PERFORM public.place_bid(v_a1, v_aarav_id, 14500.00, 'seed-bid-a1-2');

    -- 2. Live Auction: Leica Q2 Monochrom Camera (Seller: demo_rohan)
    v_res := public.create_auction(
        v_rohan_id, v_cat_elec,
        'Leica Q2 Rangefinder Kit',
        'Full-frame 47MP sensor with Summilux 28mm f/1.7 ASPH lens, leather half-case, and dual batteries.',
        'LIKE_NEW', 125000.00, 18000.00, 1000.00,
        600, 5400, 45, true, NULL,
        'https://images.unsplash.com/photo-1516035069371-29a1b244cc32?w=900&q=80'
    );
    v_a2 := (v_res->>'auction_id')::bigint;
    PERFORM public.place_bid(v_a2, v_meera_id, 20000.00, 'seed-bid-a2-1');

    -- 3. Live Auction: Triumph Thruxton Café Racer (Seller: demo_aarav)
    v_res := public.create_auction(
        v_aarav_id, v_cat_veh,
        'Heritage Café Racer 650',
        'Custom brushed-alloy tank, Brembo radial calipers, Ohlins rear suspension, 4,200 km on odometer.',
        'GOOD', 240000.00, 22000.00, 1000.00,
        1200, 10800, 60, true, NULL,
        'https://images.unsplash.com/photo-1558981806-ec527fa84c39?w=900&q=80'
    );
    v_a3 := (v_res->>'auction_id')::bigint;

    -- 4. Live Auction: Mid-Century Lounge Chair (Seller: demo_meera)
    v_res := public.create_auction(
        v_meera_id, v_cat_furn,
        'Eames-Style Walnut Lounge Chair',
        'Molded palisander plywood shell with full-grain obsidian leather upholstery and matching ottoman.',
        'NEW', 42000.00, 8000.00, 250.00,
        900, 7200, 45, true, NULL,
        'https://images.unsplash.com/photo-1592078615290-033ee584e267?w=900&q=80'
    );
    v_a4 := (v_res->>'auction_id')::bigint;

    -- 5. Scheduled Auction: Chronograph Automatic Watch (Seller: demo_rohan)
    v_res := public.create_auction(
        v_rohan_id, v_cat_watch,
        'Omega Speedmaster Moonwatch',
        'Calibre 3861 Co-Axial Master Chronometer, sapphire sandwich caseback, complete collector set.',
        'NEW', 310000.00, 25000.00, 1000.00,
        900, 7200, 45, false, now() + interval '2 hours',
        'https://images.unsplash.com/photo-1523170335258-f5ed11844a49?w=900&q=80'
    );
    v_a5 := (v_res->>'auction_id')::bigint;

    -- 6. Completed Auction (Settled Demo Record): Abstract Canvas Artwork (Seller: demo_rohan, Winner: demo_meera)
    v_res := public.create_auction(
        v_rohan_id, v_cat_coll,
        'Gilded Horizon Oil on Linen',
        'Original 36x48 signed contemporary canvas with 24k gold-leaf impasto highlights.',
        'NEW', 18000.00, 6000.00, 500.00,
        300, 1800, 30, true, NULL,
        'https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=900&q=80'
    );
    v_a6 := (v_res->>'auction_id')::bigint;
    PERFORM public.place_bid(v_a6, v_aarav_id, 7000.00, 'seed-bid-a6-1');
    PERFORM public.place_bid(v_a6, v_meera_id, 8500.00, 'seed-bid-a6-2');

    -- Set min_end_time in the past for the demo completed auction so finalize_auction('MANUAL_SELLER') succeeds cleanly
    UPDATE public.auctions
    SET started_at = now() - interval '15 minutes',
        min_end_time = now() - interval '5 minutes'
    WHERE auction_id = v_a6;

    PERFORM public.finalize_auction(v_a6, 'MANUAL_SELLER', v_rohan_id);

    -- Flag demo products and auctions
    UPDATE public.products SET is_demo = true WHERE product_id IN (SELECT product_id FROM public.auctions WHERE auction_id IN (v_a1, v_a2, v_a3, v_a4, v_a5, v_a6));
    UPDATE public.auctions SET is_demo = true WHERE auction_id IN (v_a1, v_a2, v_a3, v_a4, v_a5, v_a6);
END $$;

