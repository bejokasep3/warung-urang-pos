import "react-native-url-polyfill/auto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { AppState } from "react-native";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@pos-kita/shared";

// Saat dirender statis di Node (expo web/SSR) tidak ada window —
// AsyncStorage hanya dipakai di runtime device/browser.
const isRuntime = typeof window !== "undefined";

export const supabase = createClient<Database>(
  process.env.EXPO_PUBLIC_SUPABASE_URL!,
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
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
