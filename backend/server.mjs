import { createApp } from "./app.mjs";
import { env, hasValidSupabaseConfig } from "./config/env.mjs";
import { realtimeBroker } from "./realtime/broker.mjs";

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`BidVault 2.0 backend running at http://localhost:${env.port}`);
  if (!hasValidSupabaseConfig()) {
    console.warn(
      "Warning: SUPABASE_SERVICE_ROLE_KEY is not set in backend/.env. Set it before serving Supabase requests."
    );
  } else {
    realtimeBroker.start();
  }
});

const shutdown = async () => {
  await realtimeBroker.stop();
  server.close(() => process.exit(0));
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
