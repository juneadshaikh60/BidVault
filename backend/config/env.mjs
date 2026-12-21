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

const fallbackDevSecret = crypto.randomBytes(32).toString("hex");

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production",
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || "",
  supabaseServiceRoleKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || "",
  sessionSecret: process.env.SESSION_SECRET || fallbackDevSecret,
  sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS || 60 * 60 * 24 * 7),
};

export function hasValidSupabaseConfig() {
  return Boolean(
    env.supabaseUrl &&
      env.supabaseServiceRoleKey &&
      !env.supabaseServiceRoleKey.includes("YOUR_SUPABASE") &&
      !env.supabaseServiceRoleKey.includes("replace_with")
  );
}

