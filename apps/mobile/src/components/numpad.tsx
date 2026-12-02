import { Pressable, StyleSheet, Text, View } from "react-native";
import { Delete } from "lucide-react-native";
import { colors } from "@/lib/theme";

const ROWS: string[][] = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["000", "0", "del"],
];

/**
 * Numpad angka kustom - dipakai di seluruh input nominal (top up, saldo,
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
          {row.map((key) => {
            const isDel = key === "del";
            const isTripleZero = key === "000";
            return (
              <Pressable
                key={key}
                onPress={() => (isDel ? onDelete() : onDigit(key))}
                accessibilityRole="button"
                accessibilityLabel={isDel ? "Hapus angka" : `Angka ${key}`}
                style={({ pressed }) => [
                  styles.key,
                  isDel && styles.keyDelBg,
                  pressed && styles.keyPressed,
                ]}
              >
                {({ pressed }) =>
                  isDel ? (
                    <Delete
                      size={22}
                      color={pressed ? colors.surface : colors.inkMuted}
                      strokeWidth={2}
                    />
                  ) : (
                    <Text
                      style={[
                        styles.keyText,
                        isTripleZero && styles.keySmallText,
                        pressed && styles.keyTextPressed,
                      ]}
                    >
                      {key}
                    </Text>
                  )
                }
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { gap: 8 },
  row: { flexDirection: "row", gap: 8 },
  key: {
    flex: 1,
    height: 54,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  keyDelBg: {
    backgroundColor: colors.surfaceSubtle,
  },
  keyPressed: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  keyText: {
    fontSize: 22,
    fontWeight: "700",
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  keySmallText: {
    fontSize: 16,
    fontWeight: "800",
  },
  keyTextPressed: {
    color: colors.surface,
  },
});
