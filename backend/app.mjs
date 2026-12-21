import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { env, hasValidBackendConfig, hasValidSessionSecret } from "./config/env.mjs";
import { getSupabaseAdmin } from "./config/supabase.mjs";
import { attachSession, requireAuth } from "./middleware/auth.mjs";
import { realtimeBroker } from "./realtime/broker.mjs";
import { syncAuctionStatusesIfNeeded } from "./utils/queries.mjs";
import authRoutes from "./routes/auth.mjs";
import walletRoutes from "./routes/wallet.mjs";
import auctionRoutes from "./routes/auctions.mjs";
import bidRoutes from "./routes/bids.mjs";
import meRoutes from "./routes/me.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (
          env.allowedOrigins.includes(origin) ||
          (env.isVercel && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) ||
          !env.isProd
        ) {
          return callback(null, true);
        }
        return callback(new Error("Not allowed by CORS"));
      },
      credentials: true,
      allowedHeaders: ["Content-Type", "x-csrf-token"],
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    })
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(attachSession);

  // Health check
  app.get("/api/health", async (_req, res) => {
    if (!hasValidBackendConfig()) {
      return res.status(503).json({
        success: false,
        configured: false,
        hasUrl: Boolean(env.supabaseUrl),
        hasServiceKey: Boolean(env.supabaseServiceRoleKey),
        hasSessionSecret: hasValidSessionSecret(),
        message:
          "Backend is not configured yet. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SESSION_SECRET in your environment variables.",
      });
    }

    try {
      const supabase = getSupabaseAdmin();
      const { error } = await supabase.from("categories").select("category_id").limit(1);
      if (error) throw error;

      return res.json({
        success: true,
        configured: true,
        database: "Supabase PostgreSQL",
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: error.message,
      });
    }
  });

  // Global SSE stream for live marketplace updates (switches gracefully to polling on Vercel serverless)
  app.get("/api/stream", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });

    if (env.isVercel) {
      realtimeBroker.sendEvent(res, "fallback", {
        mode: "polling",
        pollIntervalMs: 2500,
        serverTime: new Date().toISOString(),
      });
      return res.end();
    }

    realtimeBroker.sendEvent(res, "connected", {
      scope: "global",
      serverTime: new Date().toISOString(),
    });

    const unsubscribe = realtimeBroker.addGlobalClient(res);
    req.on("close", () => unsubscribe());
  });

  // Categories
  app.get("/api/categories", async (_req, res, next) => {
    try {
      const supabase = getSupabaseAdmin();
      const { data, error } = await supabase
        .from("categories")
        .select("category_id, category_name, description, icon_name")
        .order("category_name", { ascending: true });

      if (error) throw error;
      return res.json({ success: true, categories: data || [] });
    } catch (err) {
      return next(err);
    }
  });

  // Personalized & marketplace dashboard stats
  app.get("/api/dashboard-stats", async (req, res, next) => {
    try {
      await syncAuctionStatusesIfNeeded(false);
      const supabase = getSupabaseAdmin();

      const [
        { count: activeAuctions },
        { count: scheduledAuctions },
        { count: completedAuctions },
        { data: revData },
      ] = await Promise.all([
        supabase.from("auctions").select("*", { count: "exact", head: true }).eq("auction_status", "ACTIVE"),
        supabase.from("auctions").select("*", { count: "exact", head: true }).eq("auction_status", "SCHEDULED"),
        supabase.from("auctions").select("*", { count: "exact", head: true }).eq("auction_status", "COMPLETED"),
        supabase.rpc("get_total_revenue"),
      ]);

      let personal = {
        activeBids: 0,
        winningNow: 0,
        auctionsWon: 0,
        auctionsHosted: 0,
        wallet: null,
      };

      if (req.user) {
        const uid = req.user.user_id;
        const [
          { count: winningNow },
          { count: totalUserBids },
          { count: auctionsWon },
          { count: auctionsHosted },
          { data: wallet },
        ] = await Promise.all([
          supabase.from("bids").select("*", { count: "exact", head: true }).eq("bidder_id", uid).eq("bid_status", "WINNING"),
          supabase.from("bids").select("*", { count: "exact", head: true }).eq("bidder_id", uid),
          supabase.from("transactions").select("*", { count: "exact", head: true }).eq("buyer_id", uid).eq("transaction_status", "COMPLETED"),
          supabase.from("auctions").select("*", { count: "exact", head: true }).eq("seller_id", uid),
          supabase
            .from("wallets")
            .select("total_balance, reserved_balance, available_balance, total_spent, total_earned")
            .eq("user_id", uid)
            .single(),
        ]);

        personal = {
          activeBids: totalUserBids || 0,
          winningNow: winningNow || 0,
          auctionsWon: auctionsWon || 0,
          auctionsHosted: auctionsHosted || 0,
          wallet: wallet
            ? {
                total_balance: Number(wallet.total_balance),
                reserved_balance: Number(wallet.reserved_balance),
                available_balance: Number(wallet.available_balance),
                total_spent: Number(wallet.total_spent),
                total_earned: Number(wallet.total_earned),
              }
            : null,
        };
      }

      return res.json({
        success: true,
        stats: {
          activeAuctions: activeAuctions || 0,
          scheduledAuctions: scheduledAuctions || 0,
          completedAuctions: completedAuctions || 0,
          marketplaceValue: Number(revData || 0),
          activeBids: personal.winningNow,
          totalBidsPlaced: personal.activeBids,
          successfulWins: personal.auctionsWon,
          auctionsHosted: personal.auctionsHosted,
          wallet: personal.wallet,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  // Feature routers
  app.use("/api/auth", authRoutes);
  app.use("/api/wallet", walletRoutes);
  app.use("/api/auctions", auctionRoutes);
  app.use("/api/bids", bidRoutes);
  app.use("/api/me", meRoutes);

  // Backwards-compatible user-scoped endpoints with strict ownership enforcement
  app.get("/api/users/:userId/bids", requireAuth, (req, res, next) => {
    if (Number(req.params.userId) !== req.user.user_id) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: "You cannot access another user's bids.",
      });
    }
    req.url = "/bids";
    return meRoutes(req, res, next);
  });

  app.get("/api/users/:userId/transactions", requireAuth, (req, res, next) => {
    if (Number(req.params.userId) !== req.user.user_id) {
      return res.status(403).json({
        success: false,
        code: "FORBIDDEN",
        message: "You cannot access another user's transactions.",
      });
    }
    req.url = "/transactions";
    return meRoutes(req, res, next);
  });

  // Serve built Vite SPA in non-Vercel production when dist/ exists
  if (!env.isVercel) {
    const distDir = path.join(rootDir, "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get(/^(?!\/api).*/, (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  // Centralized error handler — never expose internal secrets or env var names to browser UI
  app.use((err, _req, res, _next) => {
    const status = err.statusCode || 500;
    if (status >= 500) {
      console.error("Server error:", err.code || "SERVER_ERROR", err.message);
    }
    if (err.code === "SUPABASE_NOT_CONFIGURED") {
      return res.status(503).json({
        success: false,
        code: "SERVICE_UNAVAILABLE",
        message:
          "Service is temporarily unavailable because the database connection is not ready. Please try again shortly.",
      });
    }
    const exposeMessage = !env.isProd || status < 500;
    return res.status(status).json({
      success: false,
      code: err.code || "SERVER_ERROR",
      message: exposeMessage ? err.message : "Something went wrong on the server. Please try again.",
    });
  });

  return app;
}

