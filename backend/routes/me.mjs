import express from "express";
import { getSupabaseAdmin } from "../config/supabase.mjs";
import { requireAuth } from "../middleware/auth.mjs";
import { fetchUserMap, formatAuctionRow, syncAuctionStatusesIfNeeded } from "../utils/queries.mjs";

const router = express.Router();

// GET /api/me/bids — all bids + personal rejected attempts for authenticated user
router.get("/bids", requireAuth, async (req, res, next) => {
  try {
    await syncAuctionStatusesIfNeeded(false);

    const supabase = getSupabaseAdmin();
    const userId = req.user.user_id;

    const [{ data: bids, error: bErr }, { data: attempts, error: attErr }] = await Promise.all([
      supabase
        .from("bids")
        .select("bid_id, auction_id, bid_amount, previous_highest_bid, bid_time, bid_status")
        .eq("bidder_id", userId)
        .order("bid_time", { ascending: false })
        .limit(200),
      supabase
        .from("bid_attempts")
        .select("attempt_id, auction_id, attempted_amount, outcome, rejection_reason, detail_message, attempted_at")
        .eq("user_id", userId)
        .eq("outcome", "REJECTED")
        .order("attempted_at", { ascending: false })
        .limit(50),
    ]);

    if (bErr) throw bErr;
    if (attErr) throw attErr;

    const auctionIds = [
      ...new Set([
        ...(bids || []).map((b) => b.auction_id),
        ...(attempts || []).map((a) => a.auction_id),
      ]),
    ];

    let auctionMap = new Map();
    if (auctionIds.length > 0) {
      const { data: aucs } = await supabase
        .from("auctions")
        .select("auction_id, product_id, auction_status, current_highest_bid, current_highest_bidder_id, winner_id, final_amount, effective_end_time, end_time")
        .in("auction_id", auctionIds);

      const prodIds = (aucs || []).map((a) => a.product_id);
      const { data: prods } = await supabase
        .from("products")
        .select("product_id, product_name, image_url")
        .in("product_id", prodIds);
      const prodMap = new Map((prods || []).map((p) => [Number(p.product_id), p]));

      for (const a of aucs || []) {
        const p = prodMap.get(Number(a.product_id));
        auctionMap.set(Number(a.auction_id), { ...a, product_name: p?.product_name, image_url: p?.image_url });
      }
    }

    return res.json({
      success: true,
      bids: (bids || []).map((b) => {
        const a = auctionMap.get(Number(b.auction_id));
        return {
          bid_id: Number(b.bid_id),
          auction_id: Number(b.auction_id),
          product_name: a?.product_name || `Auction #${b.auction_id}`,
          image_url: a?.image_url || null,
          bid_amount: Number(b.bid_amount),
          bid_time: b.bid_time,
          bid_status: b.bid_status,
          auction_status: a?.auction_status || "UNKNOWN",
          current_highest_bid: a?.current_highest_bid != null ? Number(a.current_highest_bid) : null,
          is_winner: a?.auction_status === "COMPLETED" && Number(a?.winner_id) === userId && b.bid_status === "WINNING",
          effective_end_time: a?.effective_end_time || a?.end_time || null,
        };
      }),
      rejectedAttempts: (attempts || []).map((att) => {
        const a = auctionMap.get(Number(att.auction_id));
        return {
          attempt_id: Number(att.attempt_id),
          auction_id: Number(att.auction_id),
          product_name: a?.product_name || `Auction #${att.auction_id}`,
          attempted_amount: Number(att.attempted_amount),
          rejection_reason: att.rejection_reason,
          detail_message: att.detail_message,
          attempted_at: att.attempted_at,
        };
      }),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/me/auctions — auctions hosted by the authenticated user
router.get("/auctions", requireAuth, async (req, res, next) => {
  try {
    await syncAuctionStatusesIfNeeded(false);

    const supabase = getSupabaseAdmin();
    const userId = req.user.user_id;

    const { data: auctions, error: aErr } = await supabase
      .from("auctions")
      .select("*")
      .eq("seller_id", userId)
      .order("created_at", { ascending: false });

    if (aErr) throw aErr;
    if (!auctions || auctions.length === 0) {
      return res.json({ success: true, auctions: [] });
    }

    const productIds = auctions.map((a) => a.product_id);
    const [{ data: products }, { data: categories }] = await Promise.all([
      supabase.from("products").select("*").in("product_id", productIds),
      supabase.from("categories").select("*"),
    ]);

    const productMap = new Map((products || []).map((p) => [Number(p.product_id), p]));
    const categoryMap = new Map((categories || []).map((c) => [Number(c.category_id), c]));
    const userMap = await fetchUserMap(
      supabase,
      auctions.flatMap((a) => [a.seller_id, a.current_highest_bidder_id, a.winner_id])
    );

    return res.json({
      success: true,
      auctions: auctions.map((a) => {
        const p = productMap.get(Number(a.product_id));
        const c = p ? categoryMap.get(Number(p.category_id)) : null;
        return formatAuctionRow(a, p, c, userMap);
      }),
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/me/transactions — completed purchases & sales for authenticated user
router.get("/transactions", requireAuth, async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const userId = req.user.user_id;

    const { data: txRows, error: tErr } = await supabase
      .from("transactions")
      .select("*")
      .or(`buyer_id.eq.${userId},seller_id.eq.${userId}`)
      .order("transaction_date", { ascending: false });

    if (tErr) throw tErr;
    if (!txRows || txRows.length === 0) {
      return res.json({ success: true, transactions: [] });
    }

    const auctionIds = txRows.map((t) => t.auction_id);
    const paymentIds = txRows.map((t) => t.payment_id);

    const [{ data: aucs }, { data: pays }] = await Promise.all([
      supabase.from("auctions").select("auction_id, product_id").in("auction_id", auctionIds),
      supabase.from("payments").select("*").in("payment_id", paymentIds),
    ]);

    const prodIds = (aucs || []).map((a) => a.product_id);
    const { data: prods } = await supabase
      .from("products")
      .select("product_id, product_name, image_url")
      .in("product_id", prodIds);

    const prodMap = new Map((prods || []).map((p) => [Number(p.product_id), p]));
    const aucProdMap = new Map((aucs || []).map((a) => [Number(a.auction_id), prodMap.get(Number(a.product_id))]));
    const payMap = new Map((pays || []).map((p) => [Number(p.payment_id), p]));
    const userMap = await fetchUserMap(
      supabase,
      txRows.flatMap((t) => [t.buyer_id, t.seller_id])
    );

    return res.json({
      success: true,
      transactions: txRows.map((t) => {
        const prod = aucProdMap.get(Number(t.auction_id));
        const pay = payMap.get(Number(t.payment_id));
        const buyer = userMap.get(Number(t.buyer_id));
        const seller = userMap.get(Number(t.seller_id));
        return {
          transaction_id: Number(t.transaction_id),
          auction_id: Number(t.auction_id),
          product_name: prod?.product_name || `Auction #${t.auction_id}`,
          image_url: prod?.image_url || null,
          buyer_id: Number(t.buyer_id),
          buyer_username: buyer?.username || "buyer",
          seller_id: Number(t.seller_id),
          seller_username: seller?.username || "seller",
          role: Number(t.buyer_id) === userId ? "BUYER" : "SELLER",
          final_amount: Number(t.final_amount),
          transaction_date: t.transaction_date,
          transaction_status: t.transaction_status,
          payment_method: pay?.payment_method || "WALLET",
          payment_status: pay?.payment_status || "SUCCESS",
          transaction_reference: pay?.transaction_reference || null,
        };
      }),
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

