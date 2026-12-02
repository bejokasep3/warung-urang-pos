import { useEffect, useRef, useState } from "react";
import {
  Animated, Keyboard, Pressable, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Delete } from "lucide-react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { usernameToEmail } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";

const PIN_LENGTH = 6;
const LAST_USERNAME_KEY = "last_username";
const PAD_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["", "0", "del"],
] as const;

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [editingName, setEditingName] = useState(false);

  // Animasi dot saat PIN terisi
  const dotScales = useRef(
    Array.from({ length: PIN_LENGTH }, () => new Animated.Value(1)),
  ).current;

  useEffect(() => {
    // username sengaja tidak di-pre-fill — staff harus ketik sendiri tiap kali
    // untuk mencegah salah login karena akun sebelumnya masih terisi
  }, []);

  // Animasi: dot terakhir yang baru terisi
  useEffect(() => {
    const idx = pin.length - 1;
    if (idx >= 0 && idx < PIN_LENGTH) {
      Animated.sequence([
        Animated.timing(dotScales[idx], { toValue: 1.4, duration: 80, useNativeDriver: true }),
        Animated.timing(dotScales[idx], { toValue: 1, duration: 80, useNativeDriver: true }),
      ]).start();
    }
  }, [pin, dotScales]);

  // Auto-submit begitu PIN lengkap 6 digit (ala lockscreen)
  useEffect(() => {
    if (pin.length === PIN_LENGTH && !loading) {
      handleLogin();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin]);

  function pressKey(key: string) {
    if (loading) return;
    Keyboard.dismiss();
    setEditingName(false);
    setError("");
    if (key === "del") {
      setPin((p) => p.slice(0, -1));
    } else if (key !== "" && pin.length < PIN_LENGTH) {
      setPin((p) => p + key);
    }
  }

  async function handleLogin() {
    const uname = username.trim().toLowerCase();
    if (!uname) {
      setError("Isi username dulu");
      setPin("");
      setEditingName(true);
      return;
    }
    setLoading(true);
    Keyboard.dismiss();

    const { data: auth, error: authError } = await supabase.auth.signInWithPassword({
      email: usernameToEmail(uname),
      password: pin,
    });
    if (authError || !auth.user) {
      const msg = authError?.message || "";
      if (msg.includes("Invalid login credentials")) {
        setError("Username atau PIN salah");
      } else if (msg.includes("Email logins are temporarily blocked") || msg.includes("blocked")) {
        setError("PIN salah berkali-kali. Akun diblokir sementara, coba lagi nanti.");
      } else if (msg.includes("Too many requests") || msg.includes("rate limit")) {
        setError("Terlalu banyak percobaan. Silakan tunggu beberapa saat.");
      } else {
        setError(msg || "Username atau PIN salah");
      }
      setPin("");
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("is_active")
      .eq("id", auth.user.id)
      .single();
    if (!profile?.is_active) {
      await supabase.auth.signOut();
      setError("Akun dinonaktifkan, hubungi admin");
      setPin("");
      setLoading(false);
      return;
    }

    await AsyncStorage.setItem(LAST_USERNAME_KEY, uname);

    const { data: shift } = await supabase
      .from("shifts")
      .select("id")
      .eq("staff_id", auth.user.id)
      .eq("status", "active")
      .maybeSingle();
    router.replace(shift ? "/pos" : "/pilih-warung");
  }

  const hasUsername = username.trim().length > 0;

  return (
    <View style={[styles.root, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}>
      {/* ── Brand lockup ── */}
      <View style={styles.brand}>
        <View style={styles.logoMark}>
          <Text style={styles.logoMarkText}>W</Text>
        </View>
        <View style={styles.brandText}>
          <Text style={styles.appName}>warung urang</Text>
          <Text style={styles.appSub}>KASIR POS</Text>
        </View>
      </View>

      {/* ── Identitas pengguna ── */}
      <View style={styles.identity}>
        <Text style={styles.identityLabel}>MASUK SEBAGAI</Text>
        {editingName ? (
          <TextInput
            style={styles.usernameInput}
            value={username}
            onChangeText={(v) => { setUsername(v); setError(""); }}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={() => { setEditingName(false); Keyboard.dismiss(); }}
            onBlur={() => setEditingName(false)}
            placeholder="ketuk untuk mengisi username"
            placeholderTextColor={colors.inkMuted}
            editable={!loading}
          />
        ) : (
          <Pressable
            onPress={() => setEditingName(true)}
            style={styles.usernameRow}
            accessibilityRole="button"
            accessibilityLabel="Ubah username"
          >
            <Text style={[styles.usernameValue, !hasUsername && styles.usernamePlaceholder]}>
              {hasUsername ? username : "Ketuk untuk isi username"}
            </Text>
            <View style={styles.usernameEditBadge}>
              <Text style={styles.usernameEditBadgeText}>UBAH</Text>
            </View>
          </Pressable>
        )}
      </View>

      <View style={styles.spacer} />

      {/* ── Area PIN (zona jempol) ── */}
      <View style={styles.pinArea}>
        {/* Dots */}
        <View style={styles.dotsRow}>
          {Array.from({ length: PIN_LENGTH }).map((_, i) => {
            const filled = i < pin.length;
            return (
              <Animated.View
                key={i}
                style={[
                  styles.dot,
                  filled && styles.dotFilled,
                  { transform: [{ scale: dotScales[i] }] },
                ]}
              />
            );
          })}
        </View>

        {/* Status / error */}
        <View style={styles.statusWrap}>
          <Text style={[styles.statusText, error ? styles.statusError : null]}>
            {loading ? "Memeriksa kredensial..." : error || (hasUsername ? "Masukkan 6 digit PIN" : "Isi username terlebih dulu")}
          </Text>
        </View>

        {/* Numpad */}
        <View style={styles.pad}>
          {PAD_ROWS.map((row, r) => (
            <View key={r} style={styles.padRow}>
              {row.map((key, i) => {
                const isDel = key === "del";
                const isEmpty = key === "";
                return (
                  <Pressable
                    key={i}
                    onPress={() => pressKey(key)}
                    disabled={isEmpty || loading}
                    accessibilityRole="button"
                    accessibilityLabel={isDel ? "Hapus digit PIN" : key}
                    style={({ pressed }) => [
                      styles.padKey,
                      !isEmpty && styles.padKeyDefined,
                      isDel && styles.padKeyDelBg,
                      pressed && !isEmpty && styles.padKeyPressed,
                      isEmpty && styles.padKeyEmpty,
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
                            styles.padKeyText,
                            pressed && !isEmpty && styles.padKeyTextPressed,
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
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
    paddingHorizontal: 24,
  },

  // Brand
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 26,
  },
  logoMark: {
    width: 50,
    height: 50,
    borderRadius: 16,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 6,
  },
  logoMarkText: {
    color: "#FFFFFF",
    fontWeight: "900",
    fontSize: 22,
  },
  brandText: {
    gap: 2,
  },
  appName: {
    fontSize: 22,
    fontWeight: "900",
    color: colors.ink,
    letterSpacing: -0.6,
  },
  appSub: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    letterSpacing: 2.5,
  },

  // Identitas Bento Card
  identity: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.bento,
    paddingVertical: 16,
    paddingHorizontal: 18,
    gap: 8,
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 14,
    elevation: 2,
  },
  identityLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    letterSpacing: 1.8,
    textTransform: "uppercase",
  },
  usernameRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  usernameValue: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.ink,
    flex: 1,
  },
  usernamePlaceholder: {
    color: colors.inkMuted,
    fontWeight: "500",
    fontSize: 14,
  },
  usernameEditBadge: {
    backgroundColor: colors.warungSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  usernameEditBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1,
    color: colors.warungInk,
  },
  usernameInput: {
    fontSize: 17,
    fontWeight: "800",
    color: colors.ink,
    borderBottomWidth: 2,
    borderBottomColor: colors.warung,
    paddingVertical: 4,
  },

  spacer: { flex: 1 },

  // PIN area
  pinArea: {
    gap: 18,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 18,
  },
  dot: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.borderHairline,
    backgroundColor: colors.surface,
  },
  dotFilled: {
    backgroundColor: colors.warung,
    borderColor: colors.warung,
    shadowColor: colors.warung,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 3,
  },
  statusWrap: {
    minHeight: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  statusText: {
    textAlign: "center",
    fontSize: 13,
    fontWeight: "600",
    color: colors.inkMuted,
  },
  statusError: {
    color: colors.konter,
    fontWeight: "700",
  },

  // Numpad
  pad: {
    gap: 9,
  },
  padRow: {
    flexDirection: "row",
    gap: 9,
  },
  padKey: {
    flex: 1,
    height: 64,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  padKeyDefined: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  padKeyDelBg: {
    backgroundColor: colors.surfaceSubtle,
  },
  padKeyEmpty: {
    backgroundColor: "transparent",
  },
  padKeyPressed: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  padKeyText: {
    fontSize: 25,
    fontWeight: "600",
    color: colors.ink,
    fontVariant: ["tabular-nums"],
  },
  padDelText: {
    fontSize: 20,
    color: colors.inkMuted,
  },
  padKeyTextPressed: {
    color: "#FFFFFF",
  },
});
