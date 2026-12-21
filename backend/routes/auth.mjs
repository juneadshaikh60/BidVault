import express from "express";
import bcrypt from "bcryptjs";
import { getSupabaseAdmin } from "../config/supabase.mjs";
import {
  SESSION_COOKIE_NAME,
  authRateLimiter,
  generateSessionTokens,
  getCookieOptions,
  requireAuth,
  requireCsrf,
} from "../middleware/auth.mjs";
import { env } from "../config/env.mjs";

const router = express.Router();

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;

async function getWalletSnapshot(supabase, userId) {
  const { data, error } = await supabase
    .from("wallets")
    .select("wallet_id, user_id, total_balance, reserved_balance, available_balance, total_spent, total_earned, updated_at")
    .eq("user_id", userId)
    .single();

  if (error) throw error;
  return {
    wallet_id: Number(data.wallet_id),
    total_balance: Number(data.total_balance),
    reserved_balance: Number(data.reserved_balance),
    available_balance: Number(data.available_balance),
    total_spent: Number(data.total_spent),
    total_earned: Number(data.total_earned),
    updated_at: data.updated_at,
  };
}

// POST /api/auth/register — requires ONLY username (User ID), password, and initialBalance
router.post("/register", authRateLimiter, async (req, res, next) => {
  try {
    const { username, password, initialBalance } = req.body || {};
    const cleanUsername = String(username || "").trim();

    if (!USERNAME_RE.test(cleanUsername)) {
      return res.status(400).json({
        success: false,
        code: "INVALID_USERNAME",
        message: "User ID must be 3 to 32 characters using letters, numbers, underscores, dots, or hyphens.",
      });
    }

    if (typeof password !== "string" || password.length < 6 || password.length > 128) {
      return res.status(400).json({
        success: false,
        code: "INVALID_PASSWORD",
        message: "Password must be between 6 and 128 characters.",
      });
    }

    const parsedBalance = Number(initialBalance);
    if (!Number.isFinite(parsedBalance) || parsedBalance < 0 || parsedBalance > 100000000) {
      return res.status(400).json({
        success: false,
        code: "INVALID_BALANCE",
        message: "Initial wallet balance must be a valid non-negative number.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase.rpc("register_user_account", {
      p_username: cleanUsername,
      p_password_hash: passwordHash,
      p_initial_balance: Math.round(parsedBalance * 100) / 100,
    });

    if (error) throw error;
    if (!data?.success) {
      const status = data?.code === "USERNAME_TAKEN" ? 409 : 400;
      return res.status(status).json({
        success: false,
        code: data?.code || "REGISTRATION_FAILED",
        message: data?.message || "Could not register account.",
      });
    }

    const { rawToken, tokenHash, csrfToken } = generateSessionTokens();
    const { error: sessErr } = await supabase.rpc("auth_create_session", {
      p_user_id: data.user_id,
      p_token_hash: tokenHash,
      p_csrf_token: csrfToken,
      p_user_agent: req.get("user-agent") || "",
      p_ip_address: req.ip || "",
      p_ttl_seconds: env.sessionTtlSeconds,
    });

    if (sessErr) throw sessErr;

    const wallet = await getWalletSnapshot(supabase, data.user_id);

    res.cookie(SESSION_COOKIE_NAME, rawToken, getCookieOptions(req));
    return res.status(201).json({
      success: true,
      message: "Account registered successfully.",
      user: {
        user_id: Number(data.user_id),
        username: data.username,
        full_name: data.username,
        is_demo: false,
      },
      wallet,
      csrfToken,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/login — User ID + Password only
router.post("/login", authRateLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const cleanUsername = String(username || "").trim();

    if (!cleanUsername || typeof password !== "string" || !password) {
      return res.status(400).json({
        success: false,
        code: "MISSING_CREDENTIALS",
        message: "Please enter both User ID and password.",
      });
    }

    const supabase = getSupabaseAdmin();
    const { data: userRecord, error: lookupErr } = await supabase.rpc("auth_get_user_for_login", {
      p_username: cleanUsername,
    });

    if (lookupErr) throw lookupErr;

    if (!userRecord?.found) {
      // Constant-time mitigation against user enumeration
      await bcrypt.compare(password, "$2b$10$ZAxzpKC3Q07qptZchZ0f0uL7TPX53DXHxEXxTcow8B4.EXfCPt/9i");
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid User ID or password.",
      });
    }

    if (userRecord.user_status !== "ACTIVE") {
      return res.status(403).json({
        success: false,
        code: "ACCOUNT_INACTIVE",
        message: "This account is currently inactive or blocked.",
      });
    }

    if (userRecord.locked_until && new Date(userRecord.locked_until).getTime() > Date.now()) {
      return res.status(429).json({
        success: false,
        code: "ACCOUNT_LOCKED",
        message: "Too many failed login attempts. Account temporarily locked for 15 minutes.",
      });
    }

    const validPassword = await bcrypt.compare(password, userRecord.password_hash);
    await supabase.rpc("auth_record_login_result", {
      p_user_id: userRecord.user_id,
      p_success: validPassword,
    });

    if (!validPassword) {
      return res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid User ID or password.",
      });
    }

    const { rawToken, tokenHash, csrfToken } = generateSessionTokens();
    const { error: sessErr } = await supabase.rpc("auth_create_session", {
      p_user_id: userRecord.user_id,
      p_token_hash: tokenHash,
      p_csrf_token: csrfToken,
      p_user_agent: req.get("user-agent") || "",
      p_ip_address: req.ip || "",
      p_ttl_seconds: env.sessionTtlSeconds,
    });

    if (sessErr) throw sessErr;

    const wallet = await getWalletSnapshot(supabase, userRecord.user_id);

    res.cookie(SESSION_COOKIE_NAME, rawToken, getCookieOptions(req));
    return res.json({
      success: true,
      message: "Signed in successfully.",
      user: {
        user_id: Number(userRecord.user_id),
        username: userRecord.username,
        full_name: userRecord.full_name || userRecord.username,
        is_demo: Boolean(userRecord.is_demo),
      },
      wallet,
      csrfToken,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/auth/logout
router.post("/logout", requireAuth, requireCsrf, async (req, res, next) => {
  try {
    if (req.sessionTokenHash) {
      const supabase = getSupabaseAdmin();
      await supabase.rpc("auth_revoke_session", {
        p_token_hash: req.sessionTokenHash,
      });
    }
    const opts = getCookieOptions(req);
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: opts.httpOnly,
      secure: opts.secure,
      sameSite: opts.sameSite,
      path: opts.path,
    });
    return res.json({ success: true, message: "Logged out successfully." });
  } catch (err) {
    return next(err);
  }
});

// GET /api/auth/me
router.get("/me", async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHENTICATED",
        message: "Not signed in.",
      });
    }

    const supabase = getSupabaseAdmin();
    const wallet = await getWalletSnapshot(supabase, req.user.user_id);

    return res.json({
      success: true,
      user: {
        user_id: req.user.user_id,
        username: req.user.username,
        full_name: req.user.full_name,
        is_demo: req.user.is_demo,
      },
      wallet,
      csrfToken: req.csrfToken,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

