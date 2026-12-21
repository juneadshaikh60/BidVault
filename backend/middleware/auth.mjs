import crypto from "crypto";
import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.mjs";
import { getSupabaseAdmin } from "../config/supabase.mjs";

export const SESSION_COOKIE_NAME = "bidvault_sid";

export function hashSessionToken(rawToken) {
  return crypto
    .createHmac("sha256", env.sessionSecret)
    .update(String(rawToken))
    .digest("hex");
}

export function generateSessionTokens() {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const csrfToken = crypto.randomBytes(24).toString("hex");
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
    csrfToken,
  };
}

export function getCookieOptions(req = null) {
  const origin = req?.get?.("origin");
  const host = req?.get?.("host");
  let isCrossOrigin = false;
  if (origin && host) {
    try {
      isCrossOrigin = new URL(origin).host !== host;
    } catch {
      isCrossOrigin = false;
    }
  }

  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd && isCrossOrigin ? "none" : "lax",
    path: "/",
    maxAge: env.sessionTtlSeconds * 1000,
  };
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.nodeEnv === "test",
  message: {
    success: false,
    code: "RATE_LIMITED",
    message: "Too many authentication attempts. Please wait a few minutes and try again.",
  },
});

export const bidRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.nodeEnv === "test",
  message: {
    success: false,
    code: "RATE_LIMITED",
    message: "Too many bid requests. Please slow down.",
  },
});

export async function attachSession(req, _res, next) {
  req.user = null;
  req.csrfToken = null;
  req.sessionTokenHash = null;

  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (!rawToken) return next();

  try {
    const supabase = getSupabaseAdmin();
    const tokenHash = hashSessionToken(rawToken);
    const { data, error } = await supabase.rpc("auth_validate_session", {
      p_token_hash: tokenHash,
    });

    if (!error && data?.valid) {
      req.user = {
        user_id: Number(data.user_id),
        username: data.username,
        full_name: data.full_name,
        is_demo: Boolean(data.is_demo),
        session_id: data.session_id,
      };
      req.csrfToken = data.csrf_token;
      req.sessionTokenHash = tokenHash;
    }
  } catch (err) {
    // Allow public endpoints to continue if session validation fails due to config
    if (err.code !== "SUPABASE_NOT_CONFIGURED") {
      console.error("Session validation error:", err.message);
    }
  }

  return next();
}

export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      code: "UNAUTHORIZED",
      message: "Authentication required. Please log in.",
    });
  }
  return next();
}

export function requireCsrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!req.user) return next();

  const headerToken = req.get("x-csrf-token");
  if (!headerToken || !req.csrfToken) {
    return res.status(403).json({
      success: false,
      code: "CSRF_INVALID",
      message: "Missing or invalid security token. Please refresh the page.",
    });
  }

  const a = Buffer.from(String(headerToken));
  const b = Buffer.from(String(req.csrfToken));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({
      success: false,
      code: "CSRF_INVALID",
      message: "Security token mismatch. Please refresh the page.",
    });
  }

  return next();
}
