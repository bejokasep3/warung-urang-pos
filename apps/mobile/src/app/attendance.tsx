import { useRef, useState } from "react";
import {
  ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import { decode } from "base64-arraybuffer";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";

export default function AttendanceScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { branchId } = useLocalSearchParams<{ branchId: string }>();
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [photo, setPhoto] = useState<{ uri: string; base64: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function takePhoto() {
    const result = await cameraRef.current?.takePictureAsync({
      quality: 0.5,
      base64: true,
    });
    if (result?.base64) {
      setPhoto({ uri: result.uri, base64: result.base64 });
    }
  }

  async function confirmPhoto() {
    if (!photo) return;
    setUploading(true);
    setError("");

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      router.replace("/login");
      return;
    }
    const path = `${user.id}/${Date.now()}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from("attendance")
      .upload(path, decode(photo.base64), { contentType: "image/jpeg" });
    setUploading(false);
    if (uploadError) {
      setError(`Gagal upload: ${uploadError.message}`);
      return;
    }
    router.replace({ pathname: "/opening-cash", params: { photoPath: path, branchId: branchId ?? "" } });
  }

  async function handleLogout() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  if (!permission) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.warung} />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.center, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.permissionCard}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>ABSENSI SHIFT</Text>
          </View>
          <Text style={styles.title}>Izin Kamera Diperlukan</Text>
          <Text style={styles.subtitle}>
            Absensi shift butuh foto selfie sebagai bukti check-in. Izinkan akses kamera untuk lanjut.
          </Text>
          <TouchableOpacity style={styles.button} onPress={requestPermission}>
            <Text style={styles.buttonText}>Izinkan Kamera</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={handleLogout} style={{ marginTop: 4 }}>
            <Text style={styles.linkText}>Keluar dari akun</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]}>
      <View style={styles.header}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>SELFIE CHECK-IN</Text>
        </View>
        <Text style={styles.title}>Absensi Shift</Text>
        <Text style={styles.subtitle}>Ambil foto selfie sebagai bukti mulai shift</Text>
      </View>

      <View style={styles.cameraWrap}>
        {photo ? (
          <Image source={{ uri: photo.uri }} style={styles.camera} />
        ) : (
          <CameraView ref={cameraRef} style={styles.camera} facing="front" />
        )}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.error}>{error}</Text>
        </View>
      ) : null}

      {photo ? (
        <View style={styles.row}>
          <TouchableOpacity
            style={[styles.button, styles.buttonSecondary, { flex: 1 }]}
            onPress={() => setPhoto(null)}
            disabled={uploading}
          >
            <Text style={styles.buttonSecondaryText}>Ulangi</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, { flex: 1 }, uploading && { opacity: 0.5 }]}
            onPress={confirmPhoto}
            disabled={uploading}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{uploading ? "Mengunggah..." : "Lanjut"}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity
          style={styles.shutterWrap}
          onPress={takePhoto}
          accessibilityRole="button"
          accessibilityLabel="Ambil foto selfie"
        >
          <View style={styles.shutter} />
        </TouchableOpacity>
      )}

      <TouchableOpacity onPress={handleLogout} style={styles.logoutLinkBtn} accessibilityRole="button">
        <Text style={styles.linkText}>Keluar dari akun</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 22,
    gap: 16,
    backgroundColor: colors.canvas,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    backgroundColor: colors.canvas,
  },
  permissionCard: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: radii.bento,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  header: { alignItems: "center", gap: 4 },
  badge: {
    backgroundColor: colors.warungSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 4,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.warungInk,
    letterSpacing: 1.5,
  },
  title: { fontSize: 22, fontWeight: "900", color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: 13, color: colors.inkMuted, textAlign: "center" },
  cameraWrap: {
    flex: 1,
    borderRadius: 28,
    overflow: "hidden",
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.ink,
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.14,
    shadowRadius: 20,
    elevation: 6,
  },
  camera: { flex: 1 },
  row: { flexDirection: "row", gap: 10 },
  shutterWrap: {
    alignSelf: "center",
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: colors.warung,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#141414",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 4,
  },
  shutter: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.warung },
  button: {
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 15,
    paddingHorizontal: 22,
    alignItems: "center",
  },
  buttonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  buttonSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
  },
  buttonSecondaryText: { color: colors.ink, fontWeight: "800", fontSize: 14 },
  logoutLinkBtn: { minHeight: 44, justifyContent: "center", alignItems: "center" },
  linkText: { color: colors.inkMuted, textAlign: "center", fontSize: 13, fontWeight: "600", padding: 6 },
  errorBox: {
    backgroundColor: colors.konterSoft,
    borderRadius: radii.tile,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  error: { color: colors.konterInk, textAlign: "center", fontSize: 12, fontWeight: "700" },
});
