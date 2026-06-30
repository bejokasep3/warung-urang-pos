import { useEffect, useState } from "react";
import {
  ActivityIndicator, Pressable, StyleSheet, Text, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";

type Branch = { id: string; name: string; code: string };
type Profile = { display_name: string; branch_id: string | null };

export default function PilihWarungScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace("/login"); return; }

      const [{ data: prof }, { data: brs }] = await Promise.all([
        supabase.from("profiles").select("display_name, branch_id").eq("id", user.id).single(),
        supabase.from("branches").select("id, name, code").eq("is_active", true).order("name"),
      ]);

      if (!prof) { router.replace("/login"); return; }
      setProfile(prof);
      setBranches(brs ?? []);
      setLoading(false);
    })();
  }, [router]);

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
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
      {/* Identitas akun */}
      <View style={styles.identity}>
        <Text style={styles.identityLabel}>MASUK SEBAGAI</Text>
        <Text style={styles.identityName}>{profile?.display_name ?? "—"}</Text>
        <Pressable onPress={handleLogout} style={styles.logoutBtn}>
          <Text style={styles.logoutText}>BUKAN KAMU? KELUAR</Text>
        </Pressable>
      </View>

      <Text style={styles.sectionLabel}>PILIH WARUNG HARI INI</Text>

      {/* Kartu cabang */}
      <View style={styles.branchList}>
        {branches.map((b) => {
          const isHome = b.id === profile?.branch_id;
          const isSelected = b.id === selected;
          return (
            <Pressable
              key={b.id}
              style={[styles.branchCard, isSelected && styles.branchCardSelected]}
              onPress={() => setSelected(b.id)}
            >
              <View style={styles.branchRow}>
                <View>
                  <Text style={[styles.branchCode, isSelected && styles.branchCodeSelected]}>
                    {b.code.toUpperCase()}
                  </Text>
                  <Text style={styles.branchName}>{b.name}</Text>
                </View>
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
            </Pressable>
          );
        })}
      </View>

      <View style={styles.spacer} />

      {/* Tombol lanjut */}
      <Pressable
        style={[styles.lanjutBtn, !selected && styles.lanjutBtnDisabled]}
        onPress={handleLanjut}
        disabled={!selected}
      >
        <Text style={[styles.lanjutText, !selected && styles.lanjutTextDisabled]}>
          {selected ? "LANJUT  →" : "PILIH WARUNG DULU"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    paddingHorizontal: 24,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
  },

  // Identitas
  identity: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 2,
    paddingVertical: 16,
    paddingHorizontal: 16,
    marginBottom: 28,
    gap: 4,
  },
  identityLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: colors.textMuted,
    letterSpacing: 2,
    textTransform: "uppercase",
  },
  identityName: {
    fontSize: 22,
    fontWeight: "900",
    color: colors.text,
    letterSpacing: 1,
    textTransform: "uppercase",
  },
  logoutBtn: {
    alignSelf: "flex-start",
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: 1,
  },
  logoutText: {
    fontSize: 9,
    fontWeight: "800",
    color: colors.danger,
    letterSpacing: 1.5,
  },

  // Label seksi
  sectionLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.textMuted,
    letterSpacing: 3,
    marginBottom: 12,
  },

  // Kartu cabang
  branchList: {
    gap: 10,
  },
  branchCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 2,
    backgroundColor: colors.card,
    paddingVertical: 18,
    paddingHorizontal: 18,
  },
  branchCardSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.field,
  },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  branchCode: {
    fontSize: 24,
    fontWeight: "900",
    color: colors.text,
    letterSpacing: 2,
  },
  branchCodeSelected: {
    color: colors.accent,
  },
  branchName: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.textMuted,
    letterSpacing: 1,
    marginTop: 2,
  },
  homeBadge: {
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 1,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  homeBadgeText: {
    fontSize: 8,
    fontWeight: "800",
    color: colors.accent,
    letterSpacing: 1.5,
  },
  checkMark: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  checkMarkText: {
    color: "#fff",
    fontSize: 14,
    fontWeight: "700",
  },

  spacer: { flex: 1 },

  // Tombol lanjut
  lanjutBtn: {
    backgroundColor: colors.primary,
    borderRadius: 2,
    paddingVertical: 16,
    alignItems: "center",
  },
  lanjutBtnDisabled: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  lanjutText: {
    color: "#fff",
    fontSize: 15,
    fontWeight: "800",
    letterSpacing: 2,
  },
  lanjutTextDisabled: {
    color: colors.textMuted,
  },
});
