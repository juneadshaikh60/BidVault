import express from "express";
import { getSupabaseAdmin } from "../config/supabase.mjs";
import { requireAuth, requireCsrf } from "../middleware/auth.mjs";
import { bidRateLimiter } from "../middleware/auth.mjs";
import { realtimeBroker } from "../realtime/broker.mjs";
import { syncAuctionStatusesIfNeeded } from "../utils/queries.mjs";

const router = express.Router();

const CODE_TO_STATUS = {
  AUCTION_NOT_FOUND: 404,
  USER_INACTIVE: 403,
  DUPLICATE_REQUEST: 409,
  INVALID_AMOUNT: 400,
  AUCTION_NOT_ACTIVE: 409,
  AUCTION_EXPIRED: 409,
  SELLER_SELF_BIDDING: 403,
  ALREADY_HIGHEST_BIDDER: 409,
  BID_TOO_LOW: 422,
  INSUFFICIENT_BALANCE: 422,
  WALLET_NOT_FOUND: 404,
};

// POST /api/bids — place a bid as the authenticated user (never trusts body.bidderId)
router.post("/", requireAuth, requireCsrf, bidRateLimiter, async (req, res, next) => {
  try {
    const { auctionId, bidAmount, requestId } = req.body || {};
    const parsedAuctionId = Number(auctionId);
    const parsedAmount = Number(bidAmount);

    if (!Number.isInteger(parsedAuctionId) || parsedAuctionId <= 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_AUCTION",
        message: "Valid auction ID is required.",
      });
    }

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        code: "INVALID_AMOUNT",
        message: "Bid amount must be greater than zero.",
      });
    }

    // Sync any overdue scheduled/active auctions before validating
    await syncAuctionStatusesIfNeeded(true);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("place_bid", {
      p_auction_id: parsedAuctionId,
      p_bidder_id: req.user.user_id,
      p_bid_amount: Math.round(parsedAmount * 100) / 100,
      p_request_id: requestId ? String(requestId).slice(0, 120) : null,
    });

    if (error) throw error;

    if (!data?.success) {
      // If bid failed because auction expired, trigger immediate finalization
      if (data?.code === "AUCTION_EXPIRED") {
        await syncAuctionStatusesIfNeeded(true);
        realtimeBroker.broadcastAuction(parsedAuctionId, "auction_updated", {
          auction_id: parsedAuctionId,
          serverTime: new Date().toISOString(),
        });
      }

      const httpStatus = CODE_TO_STATUS[data?.code] || 400;
      return res.status(httpStatus).json({
        success: false,
        code: data?.code || "BID_REJECTED",
        message: data?.message || "Bid was rejected.",
        minRequired: data?.min_required ?? null,
        availableBalance: data?.available_balance ?? null,
        attemptId: data?.attempt_id ?? null,
      });
    }

    // Fetch updated wallet snapshot for bidder
    const { data: wallet } = await supabase
      .from("wallets")
      .select("total_balance, reserved_balance, available_balance")
      .eq("user_id", req.user.user_id)
      .single();

    // Push immediate SSE update to all connected clients in this auction room
    realtimeBroker.broadcastAuction(parsedAuctionId, "bid_placed", {
      auction_id: parsedAuctionId,
      bid_id: data.bid_id,
      bidder_id: data.bidder_id,
      bidder_username: data.bidder_username,
      bid_amount: Number(data.bid_amount),
      previous_highest_bidder_id: data.previous_highest_bidder_id,
      effective_end_time: data.effective_end_time,
      last_bid_at: data.last_bid_at,
      bid_count: data.bid_count,
      serverTime: new Date().toISOString(),
    });

    return res.status(201).json({
      success: true,
      message: "Bid placed successfully!",
      bid: {
        bid_id: Number(data.bid_id),
        auction_id: Number(data.auction_id),
        bidder_id: Number(data.bidder_id),
        bidder_username: data.bidder_username,
        bid_amount: Number(data.bid_amount),
        effective_end_time: data.effective_end_time,
        bid_count: Number(data.bid_count),
      },
      wallet: wallet
        ? {
            total_balance: Number(wallet.total_balance),
            reserved_balance: Number(wallet.reserved_balance),
            available_balance: Number(wallet.available_balance),
          }
        : null,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

