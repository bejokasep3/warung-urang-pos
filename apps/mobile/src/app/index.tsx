import { useEffect } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";

/**
 * Gerbang aplikasi: kalau masih ada sesi login + shift aktif, langsung masuk
 * POS (app ditutup tidak mengulang onboarding). Kalau login tapi belum mulai
 * shift, masuk ke absensi. Kalau belum login, ke halaman login.
 */
export default function Gate() {
  const router = useRouter();

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.replace("/login");
        return;
      }
      const { data: shift } = await supabase
        .from("shifts")
        .select("id")
        .eq("staff_id", session.user.id)
        .eq("status", "active")
        .maybeSingle();
      router.replace(shift ? "/pos" : "/pilih-warung");
    })();
  }, [router]);

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={styles.text}>WARUNG-URANG</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  text: { fontSize: 18, fontWeight: "700", color: colors.accent },
});
