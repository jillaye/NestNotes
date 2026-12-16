import "expo-sqlite/localStorage/install";

import { createClient } from "@supabase/supabase-js";
import { AppState } from "react-native";

// Expo inlines only static `process.env.EXPO_PUBLIC_*` dot access at bundle time,
// so read each key directly — destructuring `process.env` would not be inlined.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY;

if (!url || !key) {
  throw new Error(
    "Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_KEY. " +
      "Add both to .env and restart the dev server (Expo inlines them at build time).",
  );
}

/**
 * The phone's Supabase client.
 *
 * Sessions persist through the SQLite-backed `localStorage` global installed
 * above, which is what lets the app open offline as the last signed-in user.
 *
 * ponytail: no `react-native-url-polyfill`. If supabase-js throws URL errors on
 * a device, install it and add `import "react-native-url-polyfill/auto"` here
 * (ask first — it is an extra dependency).
 */
// localStorage is undefined in Node when Expo Router evaluates routes during a web export.
const storage = typeof localStorage === "undefined" ? undefined : localStorage;

export const supabase = createClient(url, key, {
  auth: {
    storage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Refresh the token only while the app is foregrounded: backgrounded JS timers
// are unreliable on both platforms, so we hand ownership back to the OS.
AppState.addEventListener("change", (state) => {
  if (state === "active") {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});
