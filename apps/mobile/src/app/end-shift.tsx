import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Shift = Database["public"]["Tables"]["shifts"]["Row"];
type Wallet = { id: string; name: string; balance: number };

// Field tetap (konter/warung/expKonter/expWarung) + field dompet dinamis `w:<sourceId>`.

export default function EndShiftScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [shift, setShift] = useState<Shift | null>(null);
  const [totalSales, setTotalSales] = useState(0);
  const [txCount, setTxCount] = useState(0);
  const [konterCash, setKonterCash] = useState(0);
  const [warungCash, setWarungCash] = useState(0);
  const [wallets, setWallets] = useState<Wallet[]>([]);

  const [values, setValues] = useState<Record<string, string>>({
    konter: "", warung: "", expKonter: "", expWarung: "",
  });
  const [active, setActive] = useState<string>("konter");
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [closed, setClosed] = useState<Shift | null>(null);

  const num = (f: string) => Number(values[f]) || 0;

  function appendDigit(digit: string) {
    setValues((prev) => {
      const cur = prev[active] ?? "";
      const next = (cur + digit).replace(/^0+/, "");
      return next.length > 12 ? prev : { ...prev, [active]: next };
    });
  }

  function deleteDigit() {
    setValues((prev) => ({ ...prev, [active]: (prev[active] ?? "").slice(0, -1) }));
  }

  const loadShiftData = useCallback(async () => {
    setLoadError("");
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError) {
      setLoadError("Gagal memeriksa akun. Coba lagi.");
      return;
    }
    if (!user) { router.replace("/login"); return; }

    const { data: activeShift, error: shiftErr } = await supabase
      .from("shifts").select("*")
      .eq("staff_id", user.id).eq("status", "active").maybeSingle();
    if (shiftErr) {
      setLoadError(shiftErr.message);
      return;
    }
    if (!activeShift) { router.replace("/"); return; }
    setShift(activeShift);

    const [txRes, srcRes] = await Promise.all([
      supabase
        .from("transactions")
        .select("total, payment_method, segment")
        .eq("shift_id", activeShift.id)
        .eq("status", "confirmed"),
      supabase
        .from("deposit_sources")
        .select("id, name, balance")
        .eq("branch_id", activeShift.branch_id ?? "")
        .eq("is_active", true)
        .order("name"),
    ]);

    if (txRes.error || srcRes.error) {
      setLoadError(txRes.error?.message || srcRes.error?.message || "Gagal memuat data shift.");
      return;
    }

    const all = txRes.data ?? [];
    setTxCount(all.length);
    setTotalSales(all.reduce((sum, t) => sum + Number(t.total), 0));
    const cash = all.filter((t) => t.payment_method === "cash");
    setKonterCash(cash.filter((t) => t.segment === "konter").reduce((s, t) => s + Number(t.total), 0));
    setWarungCash(cash.filter((t) => t.segment === "warung").reduce((s, t) => s + Number(t.total), 0));

    const ws = (srcRes.data ?? []).map((s) => ({ id: s.id, name: s.name, balance: Number(s.balance) }));
    setWallets(ws);
    setValues((prev) => {
      const next = { ...prev };
      for (const w of ws) if (!(`w:${w.id}` in next)) next[`w:${w.id}`] = "";
      return next;
    });
  }, [router]);

  useEffect(() => {
    void loadShiftData();
  }, [loadShiftData]);

  async function handleClose() {
    if (!shift) return;
    setSaving(true);
    setError("");
    const walletCounts = wallets
      .filter((w) => (values[`w:${w.id}`] ?? "") !== "")
      .map((w) => ({ source_id: w.id, counted: num(`w:${w.id}`) }));
    const { data, error: rpcError } = await supabase.rpc("close_shift", {
      p_shift_id: shift.id,
      p_closing_cash: num("konter"),
      p_closing_cash_warung: num("warung"),
      p_expense_konter: num("expKonter"),
      p_expense_warung: num("expWarung"),
      p_wallet_counts: walletCounts as never,
    });
    setSaving(false);
    if (rpcError) { setError(rpcError.message); return; }
    setClosed(data as Shift);
  }

  async function handleFinish() {
    await supabase.auth.signOut();
    router.dismissAll();
    router.replace("/login");
  }

  if (loadError) {
    return (
      <View style={[styles.center, { paddingHorizontal: 24 }]}>
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Gagal memuat data shift</Text>
          <Text style={styles.errorBody}>{loadError}</Text>
          <TouchableOpacity style={styles.button} onPress={loadShiftData} accessibilityRole="button">
            <Text style={styles.buttonText}>Coba Lagi</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.buttonGhost} onPress={() => router.back()} accessibilityRole="button">
            <Text style={styles.buttonGhostText}>Kembali ke POS</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (!shift) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.warung} />
      </View>
    );
  }

  if (closed) {
    const durasiMs = new Date(closed.ended_at!).getTime() - new Date(closed.started_at).getTime();
    const h = Math.floor(durasiMs / 3_600_000);
    const m = Math.floor((durasiMs % 3_600_000) / 60_000);
    const countedWallets = wallets.filter((w) => (values[`w:${w.id}`] ?? "") !== "");
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.canvas }}
        contentContainerStyle={[
          styles.container,
          { paddingTop: insets.top + 18, paddingBottom: Math.max(insets.bottom, 24) + 12 },
        ]}
      >
        <View style={styles.doneHero}>
          <View style={{ gap: 4 }}>
            <Text style={styles.doneBadgeText}>SHIFT DITUTUP</Text>
            <Text style={styles.doneTitle}>Shift Selesai</Text>
            <Text style={styles.doneMeta}>{`${h}j ${m}m · ${txCount} transaksi`}</Text>
          </View>
          <View style={{ alignItems: "flex-end", gap: 2 }}>
            <Text style={styles.doneSalesLabel}>TOTAL OMSET</Text>
            <Text style={styles.doneSalesValue}>{formatIDR(totalSales)}</Text>
          </View>
        </View>

        <SegmentCard
          title="Konter (digital)"
          segment="konter"
          opening={Number(closed.opening_cash)}
          sales={konterCash}
          expense={Number(closed.expense_konter ?? 0)}
          expected={Number(closed.expected_cash ?? 0)}
          counted={Number(closed.closing_cash ?? 0)}
          variance={Number(closed.cash_variance ?? 0)}
          mode="strict"
          hideSales={true}
        />
        <SegmentCard
          title="Warung (kelontong)"
          segment="warung"
          opening={Number(closed.opening_cash_warung)}
          sales={warungCash}
          expense={Number(closed.expense_warung ?? 0)}
          expected={Number(closed.expected_cash_warung ?? 0)}
          counted={Number(closed.closing_cash_warung ?? 0)}
          variance={Number(closed.cash_variance_warung ?? 0)}
          mode="omset"
        />

        {countedWallets.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Cek Saldo Dompet Digital</Text>
            {countedWallets.map((w) => {
              const counted = num(`w:${w.id}`);
              const variance = counted - w.balance;
              const exact = variance === 0;
              return (
                <View key={w.id} style={styles.walletResultRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.walletResultName}>{w.name}</Text>
                    <Text style={styles.walletResultSub}>
                      {`POS ${formatIDR(w.balance)} · nyata ${formatIDR(counted)}`}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.walletStatusPill,
                      { backgroundColor: exact ? colors.warungSoft : colors.konterSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.walletResultVar,
                        { color: exact ? colors.warungInk : colors.konterInk },
                      ]}
                    >
                      {exact ? "COCOK" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                    </Text>
                  </View>
                </View>
              );
            })}
          </View>
        )}

        <TouchableOpacity style={styles.button} onPress={handleFinish} accessibilityRole="button">
          <Text style={styles.buttonText}>Selesai &amp; Keluar</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <View
      style={[
        styles.formContainer,
        { paddingTop: insets.top + 16, paddingBottom: Math.max(insets.bottom, 16) },
      ]}
    >
      <ScrollView contentContainerStyle={styles.formTop} showsVerticalScrollIndicator={false}>
        <View style={styles.headerBlock}>
          <Text style={styles.title}>Tutup Shift</Text>
          <Text style={styles.subtitle}>Hitung uang tunai tiap laci, ketuk kartu untuk memilih.</Text>
        </View>

        <SectionLabel>Saldo Akhir</SectionLabel>
        <View style={styles.row}>
          <Box
            label="Konter (digital)"
            value={num("konter")}
            active={active === "konter"}
            onPress={() => setActive("konter")}
            accent="konter"
          />
          <Box
            label="Warung (kelontong)"
            value={num("warung")}
            active={active === "warung"}
            onPress={() => setActive("warung")}
            accent="warung"
          />
        </View>

        <SectionLabel>Pengeluaran / Belanja</SectionLabel>
        <View style={styles.row}>
          <Box
            label="Konter"
            hint="mis. beli voucher fisik"
            value={num("expKonter")}
            active={active === "expKonter"}
            onPress={() => setActive("expKonter")}
            accent="expense"
          />
          <Box
            label="Warung"
            hint="mis. belanja stok"
            value={num("expWarung")}
            active={active === "expWarung"}
            onPress={() => setActive("expWarung")}
            accent="expense"
          />
        </View>

        {wallets.length > 0 && (
          <>
            <SectionLabel>Cek Saldo Dompet (opsional)</SectionLabel>
            <Text style={styles.helpText}>
              Buka aplikasi dompet di HP, baca saldo nyata sekarang, lalu ketik di sini.
              Selisih dicatat otomatis dan tidak mengubah saldo aplikasi.
            </Text>
            {wallets.map((w) => {
              const key = `w:${w.id}`;
              const entered = (values[key] ?? "") !== "";
              const variance = num(key) - w.balance;
              return (
                <TouchableOpacity
                  key={w.id}
                  style={[styles.walletRow, active === key && styles.walletRowActive]}
                  onPress={() => setActive(key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active === key }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.boxLabel, active === key && { color: colors.warungInk }]}>{w.name}</Text>
                    <Text style={styles.boxHint}>{`POS: ${formatIDR(w.balance)}`}</Text>
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 2 }}>
                    <Text style={styles.walletValue}>{formatIDR(num(key))}</Text>
                    {entered && (
                      <Text
                        style={[
                          styles.walletVarSmall,
                          { color: variance === 0 ? colors.warung : colors.konter },
                        ]}
                      >
                        {variance === 0 ? "cocok" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}

        {error ? (
          <View style={styles.errorBox}>
            <Text style={styles.error}>{error}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.formBottom}>
        <NumPad onDigit={appendDigit} onDelete={deleteDigit} />
        <TouchableOpacity
          style={[styles.button, saving && { opacity: 0.5 }]}
          onPress={handleClose}
          disabled={saving}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>{saving ? "Menutup shift..." : "Tutup Shift"}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.buttonGhost}
          onPress={() => router.back()}
          accessibilityRole="button"
        >
          <Text style={styles.buttonGhostText}>Batal, kembali ke POS</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return <Text style={styles.sectionLabel}>{children}</Text>;
}

function Box({ label, hint, value, active, onPress, accent = "warung" }: {
  label: string; hint?: string; value: number; active: boolean; onPress: () => void;
  accent?: "warung" | "konter" | "expense";
}) {
  const isExpense = accent === "expense";
  const isKonter = accent === "konter";
  const borderAccent = isExpense ? colors.target : isKonter ? colors.konter : colors.warung;
  const activeBg = isExpense ? colors.targetSoft : isKonter ? colors.konterSoft : colors.warungSoft;
  const activeLabel = isExpense ? colors.targetInk : isKonter ? colors.konterInk : colors.warungInk;

  return (
    <TouchableOpacity
      style={[
        styles.box,
        active && { borderColor: borderAccent, backgroundColor: activeBg },
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <View style={styles.boxLabelRow}>
        <View style={[styles.boxDot, { backgroundColor: borderAccent }]} />
        <Text style={[styles.boxLabel, active && { color: activeLabel }]} numberOfLines={1}>
          {label}
        </Text>
      </View>
      {hint && <Text style={styles.boxHint}>{hint}</Text>}
      <Text style={[styles.boxValue, isExpense && value > 0 && { color: colors.targetInk }]}>
        {formatIDR(value)}
      </Text>
    </TouchableOpacity>
  );
}

function SegmentCard({ title, segment, opening, sales, expense, expected, counted, variance, mode = "normal", hideSales = false }: {
  title: string; segment: "konter" | "warung"; opening: number; sales: number; expense: number;
  expected: number; counted: number; variance: number; mode?: "strict" | "omset" | "normal";
  hideSales?: boolean;
}) {
  const isExact = variance === 0;
  const isOmset = mode === "omset";
  const isStrict = mode === "strict";

  const omsetVal = counted - opening;

  const varColor = isStrict
    ? (isExact ? colors.warungInk : colors.konterInk)
    : isOmset
      ? (omsetVal > 0 ? colors.warungInk : omsetVal === 0 ? colors.targetInk : colors.konterInk)
      : (isExact ? colors.warungInk : variance < 0 ? colors.konterInk : colors.targetInk);

  const varBg = isStrict
    ? (isExact ? colors.warungSoft : colors.konterSoft)
    : isOmset
      ? (omsetVal > 0 ? colors.warungSoft : omsetVal === 0 ? colors.targetSoft : colors.konterSoft)
      : (isExact ? colors.warungSoft : variance < 0 ? colors.konterSoft : colors.targetSoft);

  const varLabel = isStrict
    ? (isExact ? "SESUAI" : "TIDAK SESUAI")
    : isOmset
      ? "OMSET SHIFT"
      : (isExact ? "PAS" : variance > 0 ? "LEBIH" : "KURANG");

  const varNote = isStrict && !isExact
    ? (variance > 0
      ? "Ada uang lebih di laci. Periksa apakah ada tarik tunai atau kembalian yang belum tercatat."
      : "Ada uang kurang di laci. Periksa transaksi yang mungkin terlewat.")
    : null;

  const isKonter = segment === "konter";
  const pillBg = isKonter ? colors.konterSoft : colors.warungSoft;
  const pillFg = isKonter ? colors.konterInk : colors.warungInk;

  return (
    <View style={styles.card}>
      <View style={[styles.segmentBadge, { backgroundColor: pillBg }]}>
        <Text style={[styles.segmentBadgeText, { color: pillFg }]}>{title}</Text>
      </View>
      <SummaryRow label="Kas awal" value={formatIDR(opening)} />
      {!hideSales && (
        <SummaryRow label="Penjualan tunai" value={formatIDR(sales)} />
      )}
      {expense > 0 && (
        <SummaryRow label="Pengeluaran" value={`-${formatIDR(expense)}`} valueColor={colors.targetInk} />
      )}
      <SummaryRow label="Kas seharusnya" value={formatIDR(expected)} />
      <SummaryRow label="Kas dihitung" value={formatIDR(counted)} />
      {isOmset && (
        <SummaryRow
          label="Selisih Kas"
          value={`${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
          valueColor={variance === 0 ? colors.ink : variance < 0 ? colors.konter : colors.targetInk}
        />
      )}
      <View style={[styles.varianceBanner, { backgroundColor: varBg }]}>
        <View style={styles.varianceBannerRow}>
          <Text style={[styles.varianceBannerLabel, { color: varColor }]}>{varLabel}</Text>
          <Text style={[styles.varianceBannerValue, { color: varColor }]}>
            {isOmset ? formatIDR(omsetVal) : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
          </Text>
        </View>
        {varNote && (
          <Text style={[styles.varianceBannerNote, { color: varColor }]}>{varNote}</Text>
        )}
      </View>
    </View>
  );
}

function SummaryRow({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={[styles.summaryValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 20, gap: 14, backgroundColor: colors.canvas },
  formContainer: { flex: 1, paddingHorizontal: 20, backgroundColor: colors.canvas },
  formTop: { gap: 8, paddingBottom: 14 },
  formBottom: { gap: 10, paddingTop: 6 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.canvas },

  errorCard: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: radii.bento,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 20,
    gap: 10,
  },
  errorTitle: { fontSize: 16, fontWeight: "800", color: colors.ink, textAlign: "center" },
  errorBody: { fontSize: 13, color: colors.inkMuted, textAlign: "center" },

  headerBlock: { alignItems: "center", gap: 4, marginBottom: 4 },
  title: { fontSize: 22, fontWeight: "900", textAlign: "center", color: colors.ink, letterSpacing: -0.4 },
  subtitle: { fontSize: 13, color: colors.inkMuted, textAlign: "center" },
  helpText: { fontSize: 11, color: colors.inkMuted, lineHeight: 16, marginBottom: 2 },
  sectionLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.4,
    textTransform: "uppercase",
    color: colors.inkMuted,
    marginTop: 8,
  },

  doneHero: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.ink,
    borderRadius: radii.bento,
    padding: 18,
  },
  doneBadgeText: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.target,
    letterSpacing: 1.4,
  },
  doneTitle: { fontSize: 20, fontWeight: "900", color: colors.surface },
  doneMeta: { fontSize: 12, color: colors.heroTextMuted, fontWeight: "600" },
  doneSalesLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: colors.heroTextMuted,
    letterSpacing: 1.2,
  },
  doneSalesValue: {
    fontSize: 18,
    fontWeight: "900",
    color: colors.surface,
    fontVariant: ["tabular-nums"],
  },

  row: { flexDirection: "row", gap: 10 },
  box: {
    flex: 1,
    minHeight: 72,
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    paddingVertical: 13,
    paddingHorizontal: 13,
    gap: 3,
  },
  boxLabelRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  boxDot: { width: 7, height: 7, borderRadius: 4 },
  boxLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    color: colors.inkMuted,
    flexShrink: 1,
  },
  boxHint: { fontSize: 10, color: colors.inkMuted },
  boxValue: {
    fontSize: 17,
    fontWeight: "900",
    color: colors.ink,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },

  walletRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 54,
    gap: 10,
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.tile,
    backgroundColor: colors.surface,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  walletRowActive: { borderColor: colors.warung, backgroundColor: colors.warungSoft },
  walletValue: { fontSize: 16, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  walletVarSmall: { fontSize: 11, fontWeight: "800" },

  walletResultRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderHairline,
  },
  walletResultName: { fontSize: 13, fontWeight: "800", color: colors.ink },
  walletResultSub: { fontSize: 11, color: colors.inkMuted, marginTop: 1 },
  walletStatusPill: {
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  walletResultVar: { fontSize: 11, fontWeight: "800" },

  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.bento,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    gap: 9,
  },
  segmentBadge: {
    alignSelf: "flex-start",
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 2,
  },
  segmentBadgeText: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  cardTitle: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.warung,
    marginBottom: 2,
  },

  errorBox: {
    backgroundColor: colors.konterSoft,
    borderRadius: radii.tile,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  error: { color: colors.konterInk, fontSize: 12, fontWeight: "700", textAlign: "center" },

  button: {
    minHeight: 48,
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonText: { color: colors.surface, fontWeight: "800", fontSize: 15 },
  buttonGhost: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    padding: 8,
  },
  buttonGhostText: { color: colors.inkMuted, fontSize: 13, fontWeight: "600" },

  summaryRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  summaryLabel: { fontSize: 13, fontWeight: "500", color: colors.inkMuted },
  summaryValue: { fontSize: 13, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },

  varianceBanner: {
    borderRadius: radii.tile,
    padding: 14,
    gap: 4,
    marginTop: 4,
  },
  varianceBannerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  varianceBannerLabel: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  varianceBannerValue: { fontSize: 18, fontWeight: "900", fontVariant: ["tabular-nums"] },
  varianceBannerNote: { fontSize: 11, lineHeight: 16, fontWeight: "600" },
});
