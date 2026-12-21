import { createApp } from "./app.mjs";
import { env, hasValidBackendConfig, hasValidSupabaseConfig } from "./config/env.mjs";
import { realtimeBroker } from "./realtime/broker.mjs";

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`BidVault 2.0 backend running at http://localhost:${env.port}`);
  if (!hasValidBackendConfig()) {
    console.warn(
      "Warning: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or production SESSION_SECRET is not set. Configure .env before serving requests."
    );
  }
  if (hasValidSupabaseConfig()) {
    realtimeBroker.start();
  }
});

const shutdown = async () => {
  await realtimeBroker.stop();
  server.close(() => process.exit(0));
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
