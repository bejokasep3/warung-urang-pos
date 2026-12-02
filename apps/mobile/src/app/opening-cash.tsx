import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Field = "konter" | "warung";

export default function OpeningCashScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { photoPath, branchId } = useLocalSearchParams<{ photoPath: string; branchId: string }>();
  const [konter, setKonter] = useState("");
  const [warung, setWarung] = useState("");
  const [active, setActive] = useState<Field>("konter");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const konterNum = Number(konter) || 0;
  const warungNum = Number(warung) || 0;

  function appendDigit(value: string) {
    const set = active === "konter" ? setKonter : setWarung;
    set((prev) => {
      const next = (prev + value).replace(/^0+/, "");
      return next.length > 9 ? prev : next;
    });
  }
  function deleteDigit() {
    const set = active === "konter" ? setKonter : setWarung;
    set((prev) => prev.slice(0, -1));
  }

  async function startShift() {
    setLoading(true);
    setError("");
    const { error: rpcError } = await supabase.rpc("start_shift", {
      p_opening_cash: konterNum,
      p_opening_cash_warung: warungNum,
      p_photo_path: photoPath ?? "",
      p_branch_id: branchId || undefined,
    });
    if (rpcError) {
      if (rpcError.message.includes("shift aktif")) {
        router.replace("/pos");
        return;
      }
      setError(rpcError.message);
      setLoading(false);
      return;
    }
    router.replace("/pos");
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
      <View style={styles.top}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>BUKA SHIFT</Text>
        </View>
        <Text style={styles.title}>Saldo Awal Kas</Text>
        <Text style={styles.subtitle}>Hitung uang tunai tiap laci, ketuk kartu untuk memilih.</Text>

        <View style={styles.row}>
          <Box
            label="Konter (digital)"
            segment="konter"
            value={konterNum}
            active={active === "konter"}
            onPress={() => setActive("konter")}
          />
          <Box
            label="Warung (kelontong)"
            segment="warung"
            value={warungNum}
            active={active === "warung"}
            onPress={() => setActive("warung")}
          />
        </View>

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.error}>{error}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.bottom}>
        <NumPad onDigit={appendDigit} onDelete={deleteDigit} />
        <TouchableOpacity
          style={[styles.button, loading && { opacity: 0.5 }]}
          onPress={startShift}
          disabled={loading}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{loading ? "Memulai shift..." : "Mulai Shift"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Box({ label, segment, value, active, onPress }: {
  label: string; segment: "konter" | "warung"; value: number; active: boolean; onPress: () => void;
}) {
  const isKonter = segment === "konter";
  const accentColor = isKonter ? colors.konter : colors.warung;
  const activeBg = isKonter ? colors.konterSoft : colors.warungSoft;
  const activeLabelColor = isKonter ? colors.konterInk : colors.warungInk;

  return (
    <TouchableOpacity
      style={[
        styles.box,
        active && { borderColor: accentColor, backgroundColor: activeBg },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <View style={styles.boxLabelRow}>
        <View style={[styles.dot, { backgroundColor: accentColor }]} />
        <Text style={[styles.boxLabel, active && { color: activeLabelColor }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.boxValue}>{formatIDR(value)}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 22,
    backgroundColor: colors.canvas,
  },
  top: { flex: 1, justifyContent: "center", gap: 10 },
  badge: {
    alignSelf: "center",
    backgroundColor: colors.warungSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 2,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.warungInk,
    letterSpacing: 1.5,
  },
  title: { fontSize: 24, fontWeight: "900", textAlign: "center", color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: 13, color: colors.inkMuted, textAlign: "center", marginBottom: 10 },
  row: { flexDirection: "row", gap: 10 },
  box: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    paddingVertical: 16,
    paddingHorizontal: 14,
    gap: 6,
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  boxLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  boxLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    color: colors.inkMuted,
    flexShrink: 1,
  },
  boxValue: {
    fontSize: 18,
    fontWeight: "900",
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  bottom: { gap: 14 },
  button: {
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 16,
    alignItems: "center",
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 4,
  },
  buttonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  errorBox: {
    backgroundColor: colors.konterSoft,
    borderRadius: radii.tile,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 4,
  },
  error: { color: colors.konterInk, fontSize: 12, fontWeight: "700", textAlign: "center" },
});
