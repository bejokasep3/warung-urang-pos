import { useEffect, useRef, useState } from "react";
import {
  Animated, Keyboard, Pressable, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { usernameToEmail } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";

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
        Animated.timing(dotScales[idx], { toValue: 1.45, duration: 80, useNativeDriver: true }),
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
          <Text style={styles.logoMarkText}>POS</Text>
        </View>
        <View style={styles.brandText}>
          <Text style={styles.appName}>WARUNG-URANG</Text>
          <Text style={styles.appSub}>KASIR STAFF</Text>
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
            placeholderTextColor={colors.textMuted}
            editable={!loading}
          />
        ) : (
          <Pressable onPress={() => setEditingName(true)} style={styles.usernameRow}>
            <Text style={[styles.usernameValue, !hasUsername && styles.usernamePlaceholder]}>
              {hasUsername ? username : "— ketuk untuk isi username —"}
            </Text>
            <Text style={styles.usernameEditBadge}>UBAH</Text>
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
        <Text style={[styles.statusText, error ? styles.statusError : null]}>
          {loading ? "Memeriksa..." : error || (hasUsername ? "Masukkan PIN" : "Isi username terlebih dulu")}
        </Text>

        {/* Numpad */}
        <View style={styles.pad}>
          {PAD_ROWS.map((row, r) => (
            <View key={r} style={styles.padRow}>
              {row.map((key, i) => (
                <Pressable
                  key={i}
                  onPress={() => pressKey(key)}
                  disabled={key === "" || loading}
                  style={({ pressed }) => [
                    styles.padKey,
                    key !== "" && styles.padKeyDefined,
                    pressed && key !== "" && styles.padKeyPressed,
                    key === "" && styles.padKeyEmpty,
                  ]}
                >
                  <Text style={[styles.padKeyText, key === "del" && styles.padDelText]}>
                    {key === "del" ? "⌫" : key}
                  </Text>
                </Pressable>
              ))}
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
    backgroundColor: colors.bg,
    paddingHorizontal: 28,
  },

  // Brand
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 32,
  },
  logoMark: {
    width: 52,
    height: 52,
    borderRadius: 2,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 8,
  },
  logoMarkText: {
    color: "#fff",
    fontWeight: "900",
    fontSize: 14,
    letterSpacing: 2,
  },
  brandText: {
    gap: 2,
  },
  appName: {
    fontSize: 20,
    fontWeight: "900",
    color: colors.text,
    letterSpacing: 3,
  },
  appSub: {
    fontSize: 9,
    fontWeight: "700",
    color: colors.textMuted,
    letterSpacing: 3,
  },

  // Identitas
  identity: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 2,
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 6,
  },
  identityLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: colors.textMuted,
    letterSpacing: 2,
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
    fontWeight: "700",
    color: colors.text,
    flex: 1,
  },
  usernamePlaceholder: {
    color: colors.textMuted,
    fontWeight: "400",
    fontSize: 14,
  },
  usernameEditBadge: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1.5,
    color: colors.accent,
    borderWidth: 1,
    borderColor: colors.accent,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  usernameInput: {
    fontSize: 17,
    fontWeight: "700",
    color: colors.text,
    borderBottomWidth: 1,
    borderBottomColor: colors.accent,
    paddingVertical: 4,
    letterSpacing: 0.5,
  },

  spacer: { flex: 1 },

  // PIN area
  pinArea: {
    gap: 20,
  },
  dotsRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 20,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: "transparent",
  },
  dotFilled: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
    shadowColor: colors.accent,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 4,
    elevation: 4,
  },
  statusText: {
    textAlign: "center",
    fontSize: 13,
    color: colors.textMuted,
    minHeight: 18,
    letterSpacing: 0.3,
  },
  statusError: {
    color: colors.danger,
    fontWeight: "600",
  },

  // Numpad
  pad: {
    gap: 8,
  },
  padRow: {
    flexDirection: "row",
    gap: 8,
  },
  padKey: {
    flex: 1,
    height: 68,
    borderRadius: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  padKeyDefined: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  padKeyEmpty: {
    backgroundColor: "transparent",
  },
  padKeyPressed: {
    backgroundColor: colors.field,
    borderColor: colors.accent,
  },
  padKeyText: {
    fontSize: 26,
    fontWeight: "400",
    color: colors.text,
    fontVariant: ["tabular-nums"],
  },
  padDelText: {
    fontSize: 20,
    color: colors.textMuted,
  },
});
