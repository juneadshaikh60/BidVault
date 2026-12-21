-- BidVault 2.0 Migration 0005: Covering Indexes for All Foreign Keys

CREATE INDEX IF NOT EXISTS idx_auction_events_actor ON public.auction_events (actor_user_id) WHERE actor_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_auctions_highest_bidder ON public.auctions (current_highest_bidder_id) WHERE current_highest_bidder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_auctions_winning_bid ON public.auctions (winning_bid_id) WHERE winning_bid_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bid_attempts_bid ON public.bid_attempts (bid_id) WHERE bid_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wallet_res_bid ON public.wallet_reservations (bid_id) WHERE bid_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wallet_tx_auction ON public.wallet_transactions (auction_id) WHERE auction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wallet_tx_bid ON public.wallet_transactions (bid_id) WHERE bid_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet ON public.wallet_transactions (wallet_id, created_at DESC);

