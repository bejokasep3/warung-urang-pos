import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "@/lib/theme";

const ROWS: string[][] = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["000", "0", "del"],
];

/**
 * Numpad angka kustom — dipakai di seluruh input nominal (top up, saldo,
 * tutup shift) supaya keyboard sistem tidak pernah muncul dan menutupi layar.
 */
export function NumPad({
  onDigit,
  onDelete,
}: {
  onDigit: (value: string) => void;
  onDelete: () => void;
}) {
  return (
    <View style={styles.pad}>
      {ROWS.map((row, r) => (
        <View key={r} style={styles.row}>
          {row.map((key) => (
            <Pressable
              key={key}
              onPress={() => (key === "del" ? onDelete() : onDigit(key))}
              style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
            >
              <Text style={[styles.keyText, key === "del" && styles.keyDel]}>
                {key === "del" ? "⌫" : key}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { gap: 8 },
  row: { flexDirection: "row", gap: 8 },
  key: {
    flex: 1, height: 56, borderRadius: 2,
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
    alignItems: "center", justifyContent: "center",
  },
  keyPressed: { backgroundColor: colors.primaryDark, borderColor: colors.primary },
  keyText: { fontSize: 24, fontWeight: "600", color: colors.text },
  keyDel: { fontSize: 20, color: colors.textMuted },
});
