import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";

import { getCloudConfig } from "./config";
import { createChunkedStorage } from "./storage";

// The one Supabase client. It is created only when the build has a valid project address and a PUBLISHABLE key, and it
// keeps the sign-in session in the phone's secure store (never in the database or in plain files). The app never holds a
// secret key: everything it may do is decided by the database's row security and functions.

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient | null {
  if (client) return client;
  const config = getCloudConfig();
  if (!config.ok) return null;
  client = createClient(config.config.url, config.config.key, {
    auth: {
      storage: createChunkedStorage(SecureStore),
      autoRefreshToken: true,
      persistSession: true,
      // This is not a web page: there is no address bar to read a sign-in from.
      detectSessionInUrl: false,
    },
  });
  return client;
}
