import { createClient } from "@supabase/supabase-js";
import { env, hasValidSupabaseConfig } from "./env.mjs";

let client = null;

export function getSupabaseAdmin() {
  if (!hasValidSupabaseConfig()) {
    const err = new Error(
      "Supabase backend configuration is incomplete. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your environment variables."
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

