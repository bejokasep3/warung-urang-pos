import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";

type Branch = { id: string; name: string; code: string };
type Profile = { display_name: string; branch_id: string | null };

export default function PilihWarungScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) {
      setLoadError("Gagal memeriksa sesi akun. Coba lagi.");
      setLoading(false);
      return;
    }
    if (!user) {
      router.replace("/login");
      return;
    }

    const [profRes, brRes] = await Promise.all([
      supabase.from("profiles").select("display_name, branch_id").eq("id", user.id).single(),
      supabase.from("branches").select("id, name, code").eq("is_active", true).order("name"),
    ]);

    if (profRes.error || brRes.error) {
      setLoadError(profRes.error?.message || brRes.error?.message || "Gagal memuat data cabang.");
      setLoading(false);
      return;
    }
    if (!profRes.data) {
      router.replace("/login");
      return;
    }
    setProfile(profRes.data);
    setBranches(brRes.data ?? []);
    setLoading(false);
  }, [router]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  function handleLanjut() {
    if (!selected) return;
    router.replace({ pathname: "/attendance", params: { branchId: selected } });
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.warung} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={[styles.center, { paddingHorizontal: 24 }]}>
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Gagal memuat cabang</Text>
          <Text style={styles.errorBody}>{loadError}</Text>
          <Pressable
            style={styles.retryBtn}
            onPress={loadData}
            accessibilityRole="button"
          >
            <Text style={styles.retryBtnText}>Coba Lagi</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
      {/* Identitas akun */}
      <View style={styles.identity}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.identityLabel}>MASUK SEBAGAI</Text>
          <Text style={styles.identityName} numberOfLines={1}>
            {profile?.display_name ?? "-"}
          </Text>
        </View>
        <Pressable
          onPress={handleLogout}
          style={styles.logoutBtn}
          accessibilityRole="button"
          accessibilityLabel="Keluar dari akun"
        >
          <Text style={styles.logoutText}>KELUAR</Text>
        </Pressable>
      </View>

      <Text style={styles.sectionLabel}>PILIH CABANG HARI INI</Text>

      {/* Kartu cabang */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={styles.branchList}
        showsVerticalScrollIndicator={false}
      >
        {branches.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Belum ada cabang aktif</Text>
            <Text style={styles.emptySub}>Hubungi admin untuk mengaktifkan cabang.</Text>
          </View>
        ) : (
          branches.map((b) => {
            const isHome = b.id === profile?.branch_id;
            const isSelected = b.id === selected;
            return (
              <Pressable
                key={b.id}
                style={[styles.branchCard, isSelected && styles.branchCardSelected]}
                onPress={() => setSelected(b.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: isSelected }}
              >
                <View style={styles.branchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.branchCode, isSelected && styles.branchCodeSelected]}>
                      {b.code.toUpperCase()}
                    </Text>
                    <Text style={styles.branchName}>{b.name}</Text>
                  </View>

                  <View style={styles.rightCluster}>
                    {isHome && (
                      <View style={styles.homeBadge}>
                        <Text style={styles.homeBadgeText}>BIASANYA DI SINI</Text>
                      </View>
                    )}
                    {isSelected && (
                      <View style={styles.checkMark}>
                        <Text style={styles.checkMarkText}>✓</Text>
                      </View>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          })
        )}
      </ScrollView>

      {/* Tombol lanjut */}
      <Pressable
        style={[styles.lanjutBtn, !selected && styles.lanjutBtnDisabled]}
        onPress={handleLanjut}
        disabled={!selected}
        accessibilityRole="button"
      >
        <Text style={[styles.lanjutText, !selected && styles.lanjutTextDisabled]}>
          {selected ? "Lanjut ke Absensi" : "Pilih Cabang Dulu"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
    paddingHorizontal: 22,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.canvas,
  },
  errorCard: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: radii.bento,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 20,
    gap: 8,
    alignItems: "center",
  },
  errorTitle: { fontSize: 16, fontWeight: "800", color: colors.ink },
  errorBody: { fontSize: 13, color: colors.inkMuted, textAlign: "center" },
  retryBtn: {
    marginTop: 6,
    minHeight: 44,
    paddingHorizontal: 24,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  retryBtnText: { fontSize: 14, fontWeight: "800", color: colors.surface },

  // Identitas
  identity: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.bento,
    paddingVertical: 14,
    paddingHorizontal: 18,
    marginBottom: 24,
    gap: 12,
  },
  identityLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    letterSpacing: 1.8,
    textTransform: "uppercase",
  },
  identityName: {
    fontSize: 20,
    fontWeight: "900",
    color: colors.ink,
    letterSpacing: -0.3,
  },
  logoutBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.konterSoft,
    borderRadius: radii.pill,
  },
  logoutText: {
    fontSize: 11,
    fontWeight: "800",
    color: colors.konterInk,
    letterSpacing: 0.8,
  },

  sectionLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    letterSpacing: 2,
    marginBottom: 12,
  },

  branchList: {
    gap: 12,
    paddingBottom: 16,
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.bento,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 20,
    gap: 4,
  },
  emptyTitle: { fontSize: 14, fontWeight: "800", color: colors.ink },
  emptySub: { fontSize: 12, color: colors.inkMuted },
  branchCard: {
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.bento,
    backgroundColor: colors.surface,
    paddingVertical: 18,
    paddingHorizontal: 18,
  },
  branchCardSelected: {
    borderColor: colors.warung,
    backgroundColor: colors.warungSoft,
  },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  branchCode: {
    fontSize: 22,
    fontWeight: "900",
    color: colors.ink,
    letterSpacing: 0.5,
  },
  branchCodeSelected: {
    color: colors.warungInk,
  },
  branchName: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.inkMuted,
    marginTop: 2,
  },
  rightCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  homeBadge: {
    backgroundColor: colors.targetSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  homeBadgeText: {
    fontSize: 9,
    fontWeight: "800",
    color: colors.targetInk,
    letterSpacing: 0.8,
  },
  checkMark: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.warung,
    alignItems: "center",
    justifyContent: "center",
  },
  checkMarkText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: "800",
  },

  lanjutBtn: {
    minHeight: 50,
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  lanjutBtnDisabled: {
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.borderHairline,
  },
  lanjutText: {
    color: colors.surface,
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  lanjutTextDisabled: {
    color: colors.inkMuted,
  },
});
