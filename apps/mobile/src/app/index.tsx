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
      <View style={styles.logoMark}>
        <Text style={styles.logoMarkText}>W</Text>
      </View>
      <Text style={styles.text}>warung urang</Text>
      <Text style={styles.sub}>KASIR POS</Text>
      <ActivityIndicator size="small" color={colors.warung} style={{ marginTop: 12 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.canvas,
    gap: 6,
  },
  logoMark: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 6,
  },
  logoMarkText: {
    fontSize: 24,
    fontWeight: "900",
    color: "#FFFFFF",
  },
  text: {
    fontSize: 20,
    fontWeight: "800",
    color: colors.ink,
    letterSpacing: -0.5,
  },
  sub: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    letterSpacing: 3,
  },
});
