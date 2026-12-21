import express from "express";
import { env } from "../config/env.mjs";
import { getSupabaseAdmin } from "../config/supabase.mjs";
import { requireAuth, requireCsrf } from "../middleware/auth.mjs";
import { realtimeBroker } from "../realtime/broker.mjs";
import { fetchUserMap, formatAuctionRow, syncAuctionStatusesIfNeeded } from "../utils/queries.mjs";

const router = express.Router();

// GET /api/auctions — list auctions with search, category, status & sorting
router.get("/", async (req, res, next) => {
  try {
    await syncAuctionStatusesIfNeeded(false);

    const supabase = getSupabaseAdmin();
    const { status, category, search, sort = "ending_soon" } = req.query;

    const [{ data: auctions, error: aErr }, { data: products, error: pErr }, { data: categories, error: cErr }] =
      await Promise.all([
        supabase.from("auctions").select("*"),
        supabase.from("products").select("*"),
        supabase.from("categories").select("*"),
      ]);

    if (aErr) throw aErr;
    if (pErr) throw pErr;
    if (cErr) throw cErr;

    const productMap = new Map((products || []).map((p) => [Number(p.product_id), p]));
    const categoryMap = new Map((categories || []).map((c) => [Number(c.category_id), c]));

    const userIds = [];
    for (const a of auctions || []) {
      userIds.push(a.seller_id, a.current_highest_bidder_id, a.winner_id);
    }
    const userMap = await fetchUserMap(supabase, userIds);

    let items = (auctions || []).map((a) => {
      const p = productMap.get(Number(a.product_id));
      const c = p ? categoryMap.get(Number(p.category_id)) : null;
      return formatAuctionRow(a, p, c, userMap);
    });

    if (status && status !== "ALL") {
      items = items.filter((i) => i.auction_status === String(status).toUpperCase());
    }

    if (category && category !== "All Items" && category !== "ALL") {
      const catLower = String(category).toLowerCase();
      items = items.filter(
        (i) =>
          i.category_name.toLowerCase() === catLower ||
          String(i.category_id) === String(category)
      );
    }

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      items = items.filter(
        (i) =>
          i.product_name.toLowerCase().includes(q) ||
          i.product_description.toLowerCase().includes(q) ||
          i.category_name.toLowerCase().includes(q) ||
          i.seller_username.toLowerCase().includes(q)
      );
    }

    const effectivePrice = (item) => item.current_highest_bid ?? item.starting_price;
    switch (sort) {
      case "price_asc":
        items.sort((a, b) => effectivePrice(a) - effectivePrice(b));
        break;
      case "price_desc":
        items.sort((a, b) => effectivePrice(b) - effectivePrice(a));
        break;
      case "most_bids":
        items.sort((a, b) => b.bid_count - a.bid_count || b.auction_id - a.auction_id);
        break;
      case "newest":
        items.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        break;
      case "ending_soon":
      default:
        items.sort((a, b) => {
          const rank = { ACTIVE: 0, SCHEDULED: 1, COMPLETED: 2, CANCELLED: 3 };
          const rDiff = (rank[a.auction_status] ?? 9) - (rank[b.auction_status] ?? 9);
          if (rDiff !== 0) return rDiff;
          if (a.auction_status === "ACTIVE") {
            return (
              new Date(a.effective_end_time || a.end_time) -
              new Date(b.effective_end_time || b.end_time)
            );
          }
          if (a.auction_status === "SCHEDULED") {
            return new Date(a.start_time) - new Date(b.start_time);
          }
          return new Date(b.actual_end_time || b.end_time) - new Date(a.actual_end_time || a.end_time);
        });
        break;
    }

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      auctions: items,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auctions/:id — full authoritative auction room state
router.get("/:id", async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    await syncAuctionStatusesIfNeeded(false);

    const supabase = getSupabaseAdmin();
    const { data: auction, error: aErr } = await supabase
      .from("auctions")
      .select("*")
      .eq("auction_id", auctionId)
      .maybeSingle();

    if (aErr) throw aErr;
    if (!auction) {
      return res.status(404).json({ success: false, message: "Auction not found." });
    }

    const [
      { data: product, error: pErr },
      { data: bids, error: bErr },
      { data: participants, error: partErr },
      { data: events, error: evErr },
      { data: txRow },
      { data: payRow },
    ] = await Promise.all([
      supabase.from("products").select("*").eq("product_id", auction.product_id).single(),
      supabase
        .from("bids")
        .select("bid_id, auction_id, bidder_id, bid_amount, previous_highest_bid, bid_time, bid_status")
        .eq("auction_id", auctionId)
        .order("bid_time", { ascending: false })
        .limit(100),
      supabase
        .from("auction_participants")
        .select("participant_id, auction_id, user_id, joined_at, last_active_at, bid_count, highest_bid_amount")
        .eq("auction_id", auctionId)
        .order("last_active_at", { ascending: false }),
      supabase
        .from("auction_events")
        .select("event_id, auction_id, actor_user_id, event_type, summary, metadata, created_at")
        .eq("auction_id", auctionId)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase
        .from("transactions")
        .select("transaction_id, final_amount, transaction_date, transaction_status, buyer_id, seller_id")
        .eq("auction_id", auctionId)
        .maybeSingle(),
      supabase
        .from("payments")
        .select("payment_id, payment_method, payment_status, transaction_reference, payment_date")
        .eq("auction_id", auctionId)
        .eq("payment_status", "SUCCESS")
        .maybeSingle(),
    ]);

    if (pErr) throw pErr;
    if (bErr) throw bErr;
    if (partErr) throw partErr;
    if (evErr) throw evErr;

    const { data: category } = await supabase
      .from("categories")
      .select("*")
      .eq("category_id", product.category_id)
      .single();

    const userIds = [
      auction.seller_id,
      auction.current_highest_bidder_id,
      auction.winner_id,
      ...(bids || []).map((b) => b.bidder_id),
      ...(participants || []).map((pt) => pt.user_id),
      ...(events || []).map((e) => e.actor_user_id),
    ];
    const userMap = await fetchUserMap(supabase, userIds);

    const viewerId = req.user?.user_id || null;
    const filteredEvents = (events || []).filter((e) => {
      if (e.event_type === "BID_REJECTED") {
        return viewerId && Number(e.actor_user_id) === viewerId;
      }
      return true;
    });

    const formattedAuction = formatAuctionRow(auction, product, category, userMap, {
      participant_count: (participants || []).length,
      settlement: txRow
        ? {
            transaction_id: Number(txRow.transaction_id),
            final_amount: Number(txRow.final_amount),
            transaction_date: txRow.transaction_date,
            transaction_status: txRow.transaction_status,
            payment_method: payRow?.payment_method || "WALLET",
            payment_status: payRow?.payment_status || "SUCCESS",
            transaction_reference: payRow?.transaction_reference || null,
          }
        : null,
    });

    return res.json({
      success: true,
      serverTime: new Date().toISOString(),
      auction: formattedAuction,
      bids: (bids || []).map((b) => ({
        bid_id: Number(b.bid_id),
        auction_id: Number(b.auction_id),
        bidder_id: Number(b.bidder_id),
        bidder_username: userMap.get(Number(b.bidder_id))?.username || "bidder",
        bid_amount: Number(b.bid_amount),
        previous_highest_bid: b.previous_highest_bid != null ? Number(b.previous_highest_bid) : null,
        bid_time: b.bid_time,
        bid_status: b.bid_status,
      })),
      participants: (participants || []).map((pt) => ({
        participant_id: Number(pt.participant_id),
        user_id: Number(pt.user_id),
        username: userMap.get(Number(pt.user_id))?.username || "user",
        joined_at: pt.joined_at,
        last_active_at: pt.last_active_at,
        bid_count: Number(pt.bid_count),
        highest_bid_amount: pt.highest_bid_amount != null ? Number(pt.highest_bid_amount) : null,
      })),
      events: filteredEvents.map((e) => ({
        event_id: Number(e.event_id),
        event_type: e.event_type,
        actor_username: e.actor_user_id ? userMap.get(Number(e.actor_user_id))?.username || null : null,
        summary: e.summary,
        metadata: e.metadata || {},
        created_at: e.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auctions — create a new auction as the authenticated seller
router.post("/", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const {
      categoryId,
      productName,
      description,
      condition,
      imageUrl,
      basePrice,
      startingPrice,
      minBidIncrement = 0,
      minDurationSeconds = 300,
      maxDurationSeconds = 1200,
      bidDurationSeconds = 30,
      startImmediately = true,
      startTime = null,
    } = req.body || {};

    const parsedCategoryId = Number(categoryId);
    const parsedBase = Number(basePrice);
    const parsedStart = Number(startingPrice);
    const parsedInc = Number(minBidIncrement || 0);
    const parsedMinDur = Number(minDurationSeconds);
    const parsedMaxDur = Number(maxDurationSeconds);
    const parsedBidDur = Number(bidDurationSeconds);

    if (!Number.isInteger(parsedCategoryId) || parsedCategoryId <= 0) {
      return res.status(400).json({ success: false, message: "Please select a valid category." });
    }
    if (!String(productName || "").trim()) {
      return res.status(400).json({ success: false, message: "Product name is required." });
    }
    if (!Number.isFinite(parsedBase) || parsedBase <= 0 || !Number.isFinite(parsedStart) || parsedStart <= 0) {
      return res.status(400).json({ success: false, message: "Base price and starting price must be greater than zero." });
    }
    if (!Number.isFinite(parsedInc) || parsedInc < 0) {
      return res.status(400).json({ success: false, message: "Minimum bid increment cannot be negative." });
    }
    if (
      !Number.isInteger(parsedMinDur) ||
      parsedMinDur < 30 ||
      !Number.isInteger(parsedMaxDur) ||
      parsedMaxDur < parsedMinDur ||
      !Number.isInteger(parsedBidDur) ||
      parsedBidDur < 10 ||
      parsedBidDur > parsedMaxDur
    ) {
      return res.status(400).json({
        success: false,
        message: "Check timing settings: min >= 30s, max >= min, and per-bid timer >= 10s and <= max.",
      });
    }

    let scheduledStartIso = null;
    if (!startImmediately) {
      const startObj = new Date(startTime);
      if (Number.isNaN(startObj.getTime()) || startObj.getTime() <= Date.now() + 5000) {
        return res.status(400).json({
          success: false,
          message: "Scheduled start time must be in the future.",
        });
      }
      scheduledStartIso = startObj.toISOString();
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("create_auction", {
      p_seller_id: req.user.user_id,
      p_category_id: parsedCategoryId,
      p_product_name: String(productName).trim(),
      p_product_description: description ? String(description).trim() : null,
      p_product_condition: String(condition || "GOOD"),
      p_base_price: Math.round(parsedBase * 100) / 100,
      p_starting_price: Math.round(parsedStart * 100) / 100,
      p_min_bid_increment: Math.round(parsedInc * 100) / 100,
      p_min_duration_seconds: parsedMinDur,
      p_max_duration_seconds: parsedMaxDur,
      p_bid_duration_seconds: parsedBidDur,
      p_start_immediately: Boolean(startImmediately),
      p_start_time: scheduledStartIso,
      p_image_url: imageUrl ? String(imageUrl).trim() : null,
    });

    if (error) throw error;
    if (!data?.success) {
      return res.status(400).json({
        success: false,
        code: data?.code || "CREATE_AUCTION_FAILED",
        message: data?.message || "Could not create auction.",
      });
    }

    realtimeBroker.broadcastGlobal("auction_created", {
      auction_id: data.auction_id,
      auction_status: data.auction_status,
      serverTime: new Date().toISOString(),
    });

    return res.status(201).json({
      success: true,
      message: "Auction created successfully!",
      productId: Number(data.product_id),
      auctionId: Number(data.auction_id),
      auctionStatus: data.auction_status,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auctions/:id/start — seller starts a SCHEDULED auction immediately
router.post("/:id/start", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("start_auction", {
      p_auction_id: auctionId,
      p_actor_user_id: req.user.user_id,
    });

    if (error) throw error;
    if (!data?.success) {
      const status = data?.code === "FORBIDDEN" ? 403 : data?.code === "AUCTION_NOT_FOUND" ? 404 : 409;
      return res.status(status).json({
        success: false,
        code: data?.code,
        message: data?.message || "Could not start auction.",
      });
    }

    realtimeBroker.broadcastAuction(auctionId, "auction_started", {
      auction_id: auctionId,
      auction_status: "ACTIVE",
      effective_end_time: data.effective_end_time,
      serverTime: new Date().toISOString(),
    });

    return res.json({
      success: true,
      message: "Auction is now live!",
      auction_id: auctionId,
      auction_status: "ACTIVE",
      effective_end_time: data.effective_end_time,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auctions/:id/join — register authenticated user as a participant
router.post("/:id/join", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("join_auction", {
      p_auction_id: auctionId,
      p_user_id: req.user.user_id,
    });

    if (error) throw error;
    if (!data?.success) {
      return res.status(data?.code === "AUCTION_NOT_FOUND" ? 404 : 400).json({
        success: false,
        code: data?.code,
        message: data?.message || "Could not join auction.",
      });
    }

    realtimeBroker.broadcastAuction(auctionId, "participant_joined", {
      auction_id: auctionId,
      user_id: req.user.user_id,
      username: req.user.username,
      serverTime: new Date().toISOString(),
    });

    return res.json({ success: true, auction_id: auctionId });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auctions/:id/end — seller manually ends auction after minimum duration
router.post("/:id/end", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("finalize_auction", {
      p_auction_id: auctionId,
      p_close_reason: "MANUAL_SELLER",
      p_actor_user_id: req.user.user_id,
    });

    if (error) throw error;
    if (!data?.success) {
      const status =
        data?.code === "FORBIDDEN"
          ? 403
          : data?.code === "AUCTION_NOT_FOUND"
          ? 404
          : data?.code === "MIN_DURATION_NOT_REACHED"
          ? 409
          : 400;
      return res.status(status).json({
        success: false,
        code: data?.code,
        message: data?.message || "Could not close auction.",
        minEndTime: data?.min_end_time || null,
      });
    }

    realtimeBroker.broadcastAuction(auctionId, "auction_completed", {
      auction_id: auctionId,
      outcome: data.outcome,
      winner_id: data.winner_id || null,
      winner_username: data.winner_username || null,
      final_amount: data.final_amount || null,
      close_reason: data.close_reason,
      serverTime: new Date().toISOString(),
    });

    return res.json({
      success: true,
      message:
        data.outcome === "SOLD"
          ? `Auction closed and settled! Winner: ${data.winner_username}.`
          : "Auction closed with no bids.",
      result: data,
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auctions/:id/bids — paginated bid history
router.get("/:id/bids", async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const offset = Math.max(Number(req.query.offset || 0), 0);

    const supabase = getSupabaseAdmin();
    const { data: bids, error, count } = await supabase
      .from("bids")
      .select("bid_id, auction_id, bidder_id, bid_amount, previous_highest_bid, bid_time, bid_status", { count: "exact" })
      .eq("auction_id", auctionId)
      .order("bid_time", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;
    const userMap = await fetchUserMap(supabase, (bids || []).map((b) => b.bidder_id));

    return res.json({
      success: true,
      total: count || 0,
      bids: (bids || []).map((b) => ({
        bid_id: Number(b.bid_id),
        auction_id: Number(b.auction_id),
        bidder_id: Number(b.bidder_id),
        bidder_username: userMap.get(Number(b.bidder_id))?.username || "bidder",
        bid_amount: Number(b.bid_amount),
        previous_highest_bid: b.previous_highest_bid != null ? Number(b.previous_highest_bid) : null,
        bid_time: b.bid_time,
        bid_status: b.bid_status,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auctions/:id/events — auction timeline (redacts other users' private rejected bids)
router.get("/:id/events", async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    const supabase = getSupabaseAdmin();
    const { data: events, error } = await supabase
      .from("auction_events")
      .select("*")
      .eq("auction_id", auctionId)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) throw error;

    const viewerId = req.user?.user_id || null;
    const safeEvents = (events || []).filter((e) => {
      if (e.event_type === "BID_REJECTED") {
        return viewerId && Number(e.actor_user_id) === viewerId;
      }
      return true;
    });

    const userMap = await fetchUserMap(supabase, safeEvents.map((e) => e.actor_user_id));

    return res.json({
      success: true,
      events: safeEvents.map((e) => ({
        event_id: Number(e.event_id),
        event_type: e.event_type,
        actor_username: e.actor_user_id ? userMap.get(Number(e.actor_user_id))?.username || null : null,
        summary: e.summary,
        metadata: e.metadata || {},
        created_at: e.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auctions/:id/participants
router.get("/:id/participants", async (req, res, next) => {
  try {
    const auctionId = Number(req.params.id);
    if (!Number.isInteger(auctionId) || auctionId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid auction ID." });
    }

    const supabase = getSupabaseAdmin();
    const { data: participants, error } = await supabase
      .from("auction_participants")
      .select("*")
      .eq("auction_id", auctionId)
      .order("last_active_at", { ascending: false });

    if (error) throw error;
    const userMap = await fetchUserMap(supabase, (participants || []).map((pt) => pt.user_id));

    return res.json({
      success: true,
      participants: (participants || []).map((pt) => ({
        participant_id: Number(pt.participant_id),
        user_id: Number(pt.user_id),
        username: userMap.get(Number(pt.user_id))?.username || "user",
        joined_at: pt.joined_at,
        last_active_at: pt.last_active_at,
        bid_count: Number(pt.bid_count),
        highest_bid_amount: pt.highest_bid_amount != null ? Number(pt.highest_bid_amount) : null,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auctions/:id/stream — SSE live updates (switches gracefully to polling on Vercel serverless)
router.get("/:id/stream", (req, res) => {
  const auctionId = Number(req.params.id);
  if (!Number.isInteger(auctionId) || auctionId <= 0) {
    return res.status(400).json({ success: false, message: "Invalid auction ID." });
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });

  if (env.isVercel) {
    realtimeBroker.sendEvent(res, "fallback", {
      auction_id: auctionId,
      mode: "polling",
      pollIntervalMs: 2500,
      serverTime: new Date().toISOString(),
    });
    return res.end();
  }

  realtimeBroker.sendEvent(res, "connected", {
    auction_id: auctionId,
    serverTime: new Date().toISOString(),
  });

  const unsubscribe = realtimeBroker.addAuctionClient(auctionId, res);
  req.on("close", () => {
    unsubscribe();
  });
});

export default router;

