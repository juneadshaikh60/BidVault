import express from "express";
import { getSupabaseAdmin } from "../config/supabase.mjs";
import { requireAuth, requireCsrf } from "../middleware/auth.mjs";

const router = express.Router();

// GET /api/wallet — authenticated user's own wallet & active reservations
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const userId = req.user.user_id;

    const [{ data: wallet, error: wErr }, { data: reservations, error: rErr }] = await Promise.all([
      supabase
        .from("wallets")
        .select("wallet_id, user_id, total_balance, reserved_balance, available_balance, total_spent, total_earned, updated_at")
        .eq("user_id", userId)
        .single(),
      supabase
        .from("wallet_reservations")
        .select("reservation_id, auction_id, bid_id, amount, status, created_at")
        .eq("user_id", userId)
        .eq("status", "ACTIVE")
        .order("created_at", { ascending: false }),
    ]);

    if (wErr) throw wErr;
    if (rErr) throw rErr;

    const auctionIds = (reservations || []).map((r) => r.auction_id);
    let auctionNames = new Map();
    if (auctionIds.length > 0) {
      const { data: aucs } = await supabase
        .from("auctions")
        .select("auction_id, product_id, products(product_name)")
        .in("auction_id", auctionIds);
      for (const a of aucs || []) {
        auctionNames.set(Number(a.auction_id), a.products?.product_name || `Auction #${a.auction_id}`);
      }
    }

    return res.json({
      success: true,
      wallet: {
        wallet_id: Number(wallet.wallet_id),
        total_balance: Number(wallet.total_balance),
        reserved_balance: Number(wallet.reserved_balance),
        available_balance: Number(wallet.available_balance),
        total_spent: Number(wallet.total_spent),
        total_earned: Number(wallet.total_earned),
        updated_at: wallet.updated_at,
      },
      activeReservations: (reservations || []).map((r) => ({
        reservation_id: Number(r.reservation_id),
        auction_id: Number(r.auction_id),
        product_name: auctionNames.get(Number(r.auction_id)) || `Auction #${r.auction_id}`,
        bid_id: r.bid_id ? Number(r.bid_id) : null,
        amount: Number(r.amount),
        status: r.status,
        created_at: r.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/wallet — modify authenticated user's own wallet balance safely
router.patch("/", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    const { mode, amount, description, idempotencyKey } = req.body || {};
    const parsedAmount = Number(amount);

    if (!["DEPOSIT", "WITHDRAW", "SET_BALANCE"].includes(String(mode || "").toUpperCase())) {
      return res.status(400).json({
        success: false,
        code: "INVALID_MODE",
        message: "Wallet action must be DEPOSIT, WITHDRAW, or SET_BALANCE.",
      });
    }

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0 || parsedAmount > 100000000) {
      return res.status(400).json({
        success: false,
        code: "INVALID_AMOUNT",
        message: "Please enter a valid wallet amount.",
      });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.rpc("update_wallet_balance", {
      p_user_id: req.user.user_id,
      p_mode: String(mode).toUpperCase(),
      p_amount: Math.round(parsedAmount * 100) / 100,
      p_description: description ? String(description).slice(0, 200) : null,
      p_idempotency_key: idempotencyKey ? String(idempotencyKey).slice(0, 120) : null,
    });

    if (error) throw error;
    if (!data?.success) {
      const status = data?.code === "BELOW_RESERVED_BALANCE" ? 409 : 400;
      return res.status(status).json({
        success: false,
        code: data?.code || "WALLET_UPDATE_FAILED",
        message: data?.message || "Could not update wallet balance.",
      });
    }

    return res.json({
      success: true,
      message: "Wallet updated successfully.",
      wallet: {
        wallet_id: Number(data.wallet.wallet_id),
        total_balance: Number(data.wallet.total_balance),
        reserved_balance: Number(data.wallet.reserved_balance),
        available_balance: Number(data.wallet.available_balance),
        total_spent: Number(data.wallet.total_spent),
        total_earned: Number(data.wallet.total_earned),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/wallet/history — wallet transaction audit history
router.get("/history", requireAuth, async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit || 50), 1), 200);
    const offset = Math.max(Number(req.query.offset || 0), 0);

    const supabase = getSupabaseAdmin();
    const { data, error, count } = await supabase
      .from("wallet_transactions")
      .select("*", { count: "exact" })
      .eq("user_id", req.user.user_id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) throw error;

    return res.json({
      success: true,
      total: count || 0,
      history: (data || []).map((tx) => ({
        wallet_tx_id: Number(tx.wallet_tx_id),
        auction_id: tx.auction_id != null ? Number(tx.auction_id) : null,
        bid_id: tx.bid_id != null ? Number(tx.bid_id) : null,
        tx_type: tx.tx_type,
        amount: Number(tx.amount),
        balance_before: Number(tx.balance_before),
        balance_after: Number(tx.balance_after),
        reserved_before: Number(tx.reserved_before),
        reserved_after: Number(tx.reserved_after),
        available_before: Number(tx.available_before),
        available_after: Number(tx.available_after),
        description: tx.description,
        created_at: tx.created_at,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

