import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Field = "konter" | "warung";

export default function OpeningCashScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { photoPath } = useLocalSearchParams<{ photoPath: string }>();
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
    });
    if (rpcError) {
      if (rpcError.message.includes("shift aktif")) {
        navigation.reset({
          index: 0,
          routes: [{ name: "pos" as never }],
        });
        return;
      }
      setError(rpcError.message);
      setLoading(false);
      return;
    }
    navigation.reset({
      index: 0,
      routes: [{ name: "pos" as never }],
    });
  }

  return (
    <View style={styles.container}>
      <View style={styles.top}>
        <Text style={styles.title}>Saldo Awal Kas</Text>
        <Text style={styles.subtitle}>Hitung uang tunai tiap laci, ketuk untuk pilih.</Text>

        <View style={styles.row}>
          <Box
            label="Konter (digital)"
            value={konterNum}
            active={active === "konter"}
            onPress={() => setActive("konter")}
          />
          <Box
            label="Warung (kelontong)"
            value={warungNum}
            active={active === "warung"}
            onPress={() => setActive("warung")}
          />
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>

      <View style={styles.bottom}>
        <NumPad onDigit={appendDigit} onDelete={deleteDigit} />
        <TouchableOpacity
          style={[styles.button, loading && { opacity: 0.5 }]}
          onPress={startShift}
          disabled={loading}
        >
          <Text style={styles.buttonText}>{loading ? "Memulai shift..." : "Mulai Shift"}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function Box({ label, value, active, onPress }: {
  label: string; value: number; active: boolean; onPress: () => void;
}) {
  return (
    <TouchableOpacity style={[styles.box, active && styles.boxActive]} onPress={onPress}>
      <Text style={[styles.boxLabel, active && { color: colors.accent }]}>{label}</Text>
      <Text style={styles.boxValue}>{formatIDR(value)}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 64, paddingBottom: 24, paddingHorizontal: 24 },
  top: { flex: 1, justifyContent: "center", gap: 10 },
  title: { fontSize: 22, fontWeight: "800", textAlign: "center", color: colors.text },
  subtitle: { fontSize: 13, color: colors.textMuted, textAlign: "center", marginBottom: 10 },
  row: { flexDirection: "row", gap: 10 },
  box: {
    flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 14, paddingHorizontal: 12, gap: 4,
  },
  boxActive: { borderColor: colors.accent, backgroundColor: colors.card },
  boxLabel: {
    fontSize: 10, fontWeight: "700", letterSpacing: 1,
    textTransform: "uppercase", color: colors.textMuted,
  },
  boxValue: { fontSize: 20, fontWeight: "800", color: colors.text },
  bottom: { gap: 14 },
  button: {
    backgroundColor: colors.primary, borderRadius: 2, paddingVertical: 15, alignItems: "center",
  },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  error: { color: colors.danger, fontSize: 13, textAlign: "center" },
});
