import { createClient } from "@supabase/supabase-js";
import { env, hasValidBackendConfig } from "./env.mjs";

let client = null;

export function getSupabaseAdmin() {
  if (!hasValidBackendConfig()) {
    const err = new Error(
      "Backend configuration is incomplete. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SESSION_SECRET in your environment variables."
    );
    err.statusCode = 503;
    err.code = "SUPABASE_NOT_CONFIGURED";
    throw err;
  }

  if (!client) {
    client = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 20,
        },
      },
    });
  }

  return client;
}

export function setSupabaseAdminForTest(mockClient) {
  client = mockClient;
}

