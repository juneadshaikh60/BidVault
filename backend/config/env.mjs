import dotenv from "dotenv";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..", "..");

function isPlaceholder(val) {
  if (!val) return true;
  return (
    val.includes("YOUR_") ||
    val.includes("your_") ||
    val.includes("replace_with") ||
    val.includes("your-project-ref")
  );
}

function loadEnvWithoutPlaceholders(filePath) {
  if (!fs.existsSync(filePath)) return;
  const parsed = dotenv.parse(fs.readFileSync(filePath, "utf8"));
  for (const [k, v] of Object.entries(parsed)) {
    if (!isPlaceholder(v) && isPlaceholder(process.env[k])) {
      process.env[k] = v;
    }
  }
}

loadEnvWithoutPlaceholders(path.join(rootDir, ".env"));
loadEnvWithoutPlaceholders(path.join(rootDir, "backend", ".env"));

const isVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
const isProd = process.env.NODE_ENV === "production" || isVercel;

const supabaseUrl =
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  "";
const serviceKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "";

const rawSessionSecret = process.env.SESSION_SECRET || "";
const hasExplicitSessionSecret =
  !isPlaceholder(rawSessionSecret) && rawSessionSecret.length >= 32;
const devOnlySessionSecret = !isProd ? crypto.randomBytes(32).toString("hex") : "";

const origins = [
  process.env.FRONTEND_URL,
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "",
  process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "",
  "https://bidvault-nine.vercel.app",
  "http://localhost:5173",
]
  .flatMap((v) => String(v || "").split(","))
  .map((s) => s.trim())
  .filter(Boolean);

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || (isVercel ? "production" : "development"),
  isVercel,
  isProd,
  frontendUrl: origins.join(","),
  allowedOrigins: [...new Set(origins)],
  supabaseUrl,
  supabasePublishableKey:
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    "",
  supabaseServiceRoleKey: serviceKey,
  sessionSecret: hasExplicitSessionSecret ? rawSessionSecret : devOnlySessionSecret,
  hasExplicitSessionSecret,
  sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS || 60 * 60 * 24 * 7),
};

export function hasValidSupabaseConfig() {
  return Boolean(
    env.supabaseUrl &&
      env.supabaseServiceRoleKey &&
      !isPlaceholder(env.supabaseServiceRoleKey)
  );
}

export function hasValidSessionSecret() {
  if (env.isProd) {
    return env.hasExplicitSessionSecret;
  }
  return Boolean(env.sessionSecret);
}

export function hasValidBackendConfig() {
  return hasValidSupabaseConfig() && hasValidSessionSecret();
}
