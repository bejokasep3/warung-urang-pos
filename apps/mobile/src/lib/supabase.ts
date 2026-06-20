import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState, Platform } from "react-native";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@pos-kita/shared";

// Saat dirender statis di Node (expo web/SSR) tidak ada window —
// AsyncStorage hanya dipakai di runtime device/browser.
const isRuntime = typeof window !== "undefined" || Platform.OS !== "web";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.warn(
    "WARNING: EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY is missing! " +
    "The app will fall back to placeholders to prevent startup crash."
  );
}

export const supabase = createClient<Database>(
  supabaseUrl || "https://placeholder-url-to-prevent-startup-crash.supabase.co",
  supabaseAnonKey || "placeholder-key",
  {
    auth: {
      ...(isRuntime ? { storage: AsyncStorage } : {}),
      autoRefreshToken: isRuntime,
      persistSession: isRuntime,
      detectSessionInUrl: false,
    },
  },
);

// Refresh token hanya saat app di foreground (rekomendasi Supabase untuk RN)
if (isRuntime) {
  AppState.addEventListener("change", (state) => {
    if (state === "active") {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}
