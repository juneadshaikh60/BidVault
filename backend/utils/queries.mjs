import { getSupabaseAdmin } from "../config/supabase.mjs";

let lastRefreshMs = 0;
let inFlight = null;

/**
 * Throttled call to Postgres refresh_auction_statuses() so expired auctions
 * finalize promptly even between 10-second pg_cron ticks.
 */
export async function syncAuctionStatusesIfNeeded(force = false) {
  const now = Date.now();
  if (!force && now - lastRefreshMs < 2000) {
    return null;
  }
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase.rpc("refresh_auction_statuses");
      lastRefreshMs = Date.now();
      if (error) throw error;
      return data;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/**
 * Fetches safe public user identity fields (never exposes email, phone, or credentials).
 */
export async function fetchUserMap(supabase, userIds) {
  const uniqueIds = [...new Set(userIds.filter((id) => id != null).map(Number))];
  const map = new Map();
  if (uniqueIds.length === 0) return map;

  const { data, error } = await supabase
    .from("users")
    .select("user_id, username, full_name, is_demo")
    .in("user_id", uniqueIds);

  if (error) throw error;
  for (const u of data || []) {
    map.set(Number(u.user_id), {
      user_id: Number(u.user_id),
      username: u.username,
      full_name: u.full_name || u.username,
      is_demo: Boolean(u.is_demo),
    });
  }
  return map;
}

export function formatAuctionRow(auction, product, category, userMap, extras = {}) {
  const seller = userMap.get(Number(auction.seller_id)) || null;
  const highestBidder = auction.current_highest_bidder_id
    ? userMap.get(Number(auction.current_highest_bidder_id)) || null
    : null;
  const winner = auction.winner_id ? userMap.get(Number(auction.winner_id)) || null : null;

  return {
    auction_id: Number(auction.auction_id),
    product_id: Number(auction.product_id),
    product_name: product?.product_name || "",
    product_description: product?.product_description || "",
    product_condition: product?.product_condition || "GOOD",
    base_price: product ? Number(product.base_price) : 0,
    image_url: product?.image_url || null,
    product_status: product?.product_status || "IN_AUCTION",
    category_id: category ? Number(category.category_id) : product?.category_id ? Number(product.category_id) : null,
    category_name: category?.category_name || "General",
    seller_id: Number(auction.seller_id),
    seller_username: seller?.username || "unknown",
    seller_name: seller?.full_name || seller?.username || "Unknown",
    starting_price: Number(auction.starting_price),
    min_bid_increment: Number(auction.min_bid_increment || 0),
    current_highest_bid: auction.current_highest_bid != null ? Number(auction.current_highest_bid) : null,
    current_highest_bidder_id: auction.current_highest_bidder_id != null ? Number(auction.current_highest_bidder_id) : null,
    current_highest_bidder_username: highestBidder?.username || null,
    bid_count: Number(auction.bid_count || 0),
    min_duration_seconds: Number(auction.min_duration_seconds),
    max_duration_seconds: Number(auction.max_duration_seconds),
    bid_duration_seconds: Number(auction.bid_duration_seconds),
    start_time: auction.start_time,
    end_time: auction.end_time,
    started_at: auction.started_at,
    min_end_time: auction.min_end_time,
    max_end_time: auction.max_end_time,
    last_bid_at: auction.last_bid_at,
    effective_end_time: auction.effective_end_time,
    actual_end_time: auction.actual_end_time,
    auction_status: auction.auction_status,
    close_reason: auction.close_reason,
    winner_id: auction.winner_id != null ? Number(auction.winner_id) : null,
    winner_username: winner?.username || null,
    winning_bid_id: auction.winning_bid_id != null ? Number(auction.winning_bid_id) : null,
    final_amount: auction.final_amount != null ? Number(auction.final_amount) : null,
    is_demo: Boolean(auction.is_demo),
    created_at: auction.created_at,
    ...extras,
  };
}

