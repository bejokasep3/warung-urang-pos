import { useRef, useState } from "react";
import {
  ActivityIndicator, Image, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import { decode } from "base64-arraybuffer";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";

export default function AttendanceScreen() {
  const router = useRouter();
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
    return <View style={styles.center}><ActivityIndicator color={colors.primary} /></View>;
  }

  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>Izin Kamera</Text>
        <Text style={styles.subtitle}>
          Absensi shift butuh foto selfie. Izinkan akses kamera untuk lanjut.
        </Text>
        <TouchableOpacity style={styles.button} onPress={requestPermission}>
          <Text style={styles.buttonText}>Izinkan Kamera</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleLogout}>
          <Text style={styles.linkText}>Keluar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Absensi Shift</Text>
        <Text style={styles.subtitle}>Ambil selfie sebagai bukti mulai shift</Text>
      </View>

      <View style={styles.cameraWrap}>
        {photo ? (
          <Image source={{ uri: photo.uri }} style={styles.camera} />
        ) : (
          <CameraView ref={cameraRef} style={styles.camera} facing="front" />
        )}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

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
          >
            <Text style={styles.buttonText}>{uploading ? "Mengunggah..." : "Lanjut"}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity style={styles.shutterWrap} onPress={takePhoto}>
          <View style={styles.shutter} />
        </TouchableOpacity>
      )}

      <TouchableOpacity onPress={handleLogout}>
        <Text style={styles.linkText}>Keluar dari akun</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, paddingTop: 64, gap: 16 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  header: { alignItems: "center" },
  title: { fontSize: 20, fontWeight: "800", color: colors.text },
  subtitle: { fontSize: 13, color: colors.textMuted, textAlign: "center", marginTop: 4 },
  cameraWrap: {
    flex: 1, borderRadius: 2, overflow: "hidden",
    borderWidth: 2, borderColor: colors.primary,
  },
  camera: { flex: 1 },
  row: { flexDirection: "row", gap: 12 },
  shutterWrap: {
    alignSelf: "center", width: 72, height: 72, borderRadius: 36,
    borderWidth: 4, borderColor: colors.primary, alignItems: "center", justifyContent: "center",
  },
  shutter: { width: 54, height: 54, borderRadius: 27, backgroundColor: colors.primary },
  button: {
    backgroundColor: colors.primary, borderRadius: 2, paddingVertical: 14,
    paddingHorizontal: 20, alignItems: "center",
  },
  buttonText: { color: "#fff", fontWeight: "700" },
  buttonSecondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  buttonSecondaryText: { color: colors.text, fontWeight: "700" },
  linkText: { color: colors.textMuted, textAlign: "center", fontSize: 13, padding: 4 },
  error: { color: colors.danger, textAlign: "center", fontSize: 13 },
});
