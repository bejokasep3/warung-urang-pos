import { useEffect, useState } from "react";
import {
  ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View,
} from "react-native";
import { useRouter } from "expo-router";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Shift = Database["public"]["Tables"]["shifts"]["Row"];
type Wallet = { id: string; name: string; balance: number };

// Field tetap (konter/warung/expKonter/expWarung) + field dompet dinamis `w:<sourceId>`.

export default function EndShiftScreen() {
  const router = useRouter();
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

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace("/login"); return; }
      const { data: activeShift } = await supabase
        .from("shifts").select("*")
        .eq("staff_id", user.id).eq("status", "active").maybeSingle();
      if (!activeShift) { router.replace("/"); return; }
      setShift(activeShift);

      const { data: txs } = await supabase
        .from("transactions")
        .select("total, payment_method, segment")
        .eq("shift_id", activeShift.id)
        .eq("status", "confirmed");
      const all = txs ?? [];
      setTxCount(all.length);
      setTotalSales(all.reduce((sum, t) => sum + Number(t.total), 0));
      const cash = all.filter((t) => t.payment_method === "cash");
      setKonterCash(cash.filter((t) => t.segment === "konter").reduce((s, t) => s + Number(t.total), 0));
      setWarungCash(cash.filter((t) => t.segment === "warung").reduce((s, t) => s + Number(t.total), 0));

      // Dompet aktif cabang ini → checkpoint saldo
      const { data: srcs } = await supabase
        .from("deposit_sources")
        .select("id, name, balance")
        .eq("branch_id", activeShift.branch_id ?? "")
        .eq("is_active", true)
        .order("name");
      const ws = (srcs ?? []).map((s) => ({ id: s.id, name: s.name, balance: Number(s.balance) }));
      setWallets(ws);
      setValues((prev) => {
        const next = { ...prev };
        for (const w of ws) if (!(`w:${w.id}` in next)) next[`w:${w.id}`] = "";
        return next;
      });
    })();
  }, [router]);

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

  if (!shift) {
    return <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} /></View>;
  }

  if (closed) {
    const durasiMs = new Date(closed.ended_at!).getTime() - new Date(closed.started_at).getTime();
    const h = Math.floor(durasiMs / 3_600_000);
    const m = Math.floor((durasiMs % 3_600_000) / 60_000);
    const countedWallets = wallets.filter((w) => (values[`w:${w.id}`] ?? "") !== "");
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.doneHeader}>
          <View style={styles.doneAccent} />
          <Text style={styles.title}>Shift Selesai</Text>
          <Text style={styles.subtitle}>{`${h}j ${m}m · ${txCount} transaksi · ${formatIDR(totalSales)}`}</Text>
        </View>

        <SegmentCard
          title="Konter (digital)"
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
            <Text style={styles.cardTitle}>Cek Saldo Dompet</Text>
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
                  <Text style={[styles.walletResultVar, { color: exact ? colors.primary : colors.danger }]}>
                    {exact ? "✓ COCOK" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                  </Text>
                </View>
              );
            })}
          </View>
        )}

        <TouchableOpacity style={styles.button} onPress={handleFinish}>
          <Text style={styles.buttonText}>Selesai & Keluar</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <View style={styles.formContainer}>
      <ScrollView contentContainerStyle={styles.formTop} showsVerticalScrollIndicator={false}>
        <Text style={styles.title}>Tutup Shift</Text>
        <Text style={styles.subtitle}>Hitung uang tunai tiap laci, ketuk kotak untuk pilih.</Text>

        <SectionLabel>Saldo Akhir</SectionLabel>
        <View style={styles.row}>
          <Box
            label="Konter (digital)"
            value={num("konter")}
            active={active === "konter"}
            onPress={() => setActive("konter")}
          />
          <Box
            label="Warung (kelontong)"
            value={num("warung")}
            active={active === "warung"}
            onPress={() => setActive("warung")}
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
              Selisih dicatat otomatis — tidak mengubah saldo aplikasi.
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
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.boxLabel, active === key && { color: colors.accent }]}>{w.name}</Text>
                    <Text style={styles.boxHint}>{`POS: ${formatIDR(w.balance)}`}</Text>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={styles.walletValue}>{formatIDR(num(key))}</Text>
                    {entered && (
                      <Text style={[styles.walletVarSmall, { color: variance === 0 ? colors.primary : colors.danger }]}>
                        {variance === 0 ? "cocok" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                      </Text>
                    )}
                  </View>
                </TouchableOpacity>
              );
            })}
          </>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}
      </ScrollView>

      <View style={styles.formBottom}>
        <NumPad onDigit={appendDigit} onDelete={deleteDigit} />
        <TouchableOpacity
          style={[styles.button, saving && { opacity: 0.5 }]}
          onPress={handleClose}
          disabled={saving}
        >
          <Text style={styles.buttonText}>{saving ? "Menutup shift..." : "Tutup Shift"}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.buttonGhost} onPress={() => router.back()}>
          <Text style={styles.buttonGhostText}>Batal, kembali ke POS</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Text style={styles.sectionLabel}>{children}</Text>
  );
}

function Box({ label, hint, value, active, onPress, accent = "default" }: {
  label: string; hint?: string; value: number; active: boolean; onPress: () => void;
  accent?: "default" | "expense";
}) {
  const isExpense = accent === "expense";
  return (
    <TouchableOpacity
      style={[styles.box, active && (isExpense ? styles.boxActiveExpense : styles.boxActive)]}
      onPress={onPress}
    >
      <Text style={[styles.boxLabel, active && { color: isExpense ? colors.warning : colors.accent }]}>
        {label}
      </Text>
      {hint && <Text style={styles.boxHint}>{hint}</Text>}
      <Text style={[styles.boxValue, isExpense && value > 0 && { color: colors.warning }]}>
        {formatIDR(value)}
      </Text>
    </TouchableOpacity>
  );
}

function SegmentCard({ title, opening, sales, expense, expected, counted, variance, mode = "normal", hideSales = false }: {
  title: string; opening: number; sales: number; expense: number;
  expected: number; counted: number; variance: number; mode?: "strict" | "omset" | "normal";
  hideSales?: boolean;
}) {
  const isExact = variance === 0;
  const isOmset = mode === "omset";
  const isStrict = mode === "strict";

  const omsetVal = counted - opening;

  const varColor = isStrict
    ? (isExact ? colors.primary : colors.danger)
    : isOmset
      ? (omsetVal > 0 ? colors.primary : omsetVal === 0 ? colors.warning : colors.danger)
      : (isExact ? colors.primary : variance < 0 ? colors.danger : colors.warning);

  const varBg = isStrict
    ? (isExact ? "rgba(5,150,105,0.08)" : "rgba(248,113,113,0.12)")
    : isOmset
      ? (omsetVal > 0 ? "rgba(5,150,105,0.08)" : omsetVal === 0 ? "rgba(245,158,11,0.12)" : "rgba(248,113,113,0.12)")
      : (isExact ? "rgba(5,150,105,0.08)" : variance < 0 ? "rgba(248,113,113,0.12)" : "rgba(245,158,11,0.12)");

  const varLabel = isStrict
    ? (isExact ? "✓  SESUAI" : "⚠  TIDAK SESUAI")
    : isOmset
      ? "OMSET SHIFT"
      : (isExact ? "✓  PAS" : variance > 0 ? "LEBIH" : "KURANG");

  const varNote = isStrict && !isExact
    ? (variance > 0
      ? "Ada uang lebih di laci — periksa apakah ada tarik tunai/kembalian yang belum tercatat."
      : "Ada uang kurang di laci — periksa transaksi yang mungkin terlewat.")
    : null;

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      <SummaryRow label="Kas awal" value={formatIDR(opening)} />
      {!hideSales && (
        <SummaryRow label="Penjualan tunai" value={formatIDR(sales)} />
      )}
      {expense > 0 && (
        <SummaryRow label="Pengeluaran" value={`−${formatIDR(expense)}`} valueColor={colors.warning} />
      )}
      <SummaryRow label="Kas seharusnya" value={formatIDR(expected)} />
      <SummaryRow label="Kas dihitung" value={formatIDR(counted)} />
      {isOmset && (
        <SummaryRow
          label="Selisih Kas"
          value={`${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
          valueColor={variance === 0 ? colors.text : variance < 0 ? colors.danger : colors.warning}
        />
      )}
      <View style={[styles.varianceBanner, { backgroundColor: varBg, borderColor: varColor }]}>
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
  container: { padding: 24, paddingTop: 64, gap: 12 },
  formContainer: { flex: 1, paddingTop: 64, paddingBottom: 24, paddingHorizontal: 24 },
  formTop: { gap: 8, paddingBottom: 16 },
  formBottom: { gap: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  doneHeader: { alignItems: "center", gap: 8, marginBottom: 4 },
  doneAccent: { width: 40, height: 3, backgroundColor: colors.primary },
  title: { fontSize: 22, fontWeight: "800", textAlign: "center", color: colors.text },
  subtitle: { fontSize: 13, color: colors.textMuted, textAlign: "center" },
  helpText: { fontSize: 11, color: colors.textMuted, lineHeight: 16, marginBottom: 2 },
  sectionLabel: {
    fontSize: 10, fontWeight: "700", letterSpacing: 1.5, textTransform: "uppercase",
    color: colors.textMuted, marginTop: 8,
  },
  row: { flexDirection: "row", gap: 10 },
  box: {
    flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 12, paddingHorizontal: 12, gap: 2,
  },
  boxActive: { borderColor: colors.accent, backgroundColor: colors.card },
  boxActiveExpense: { borderColor: colors.warning, backgroundColor: colors.card },
  boxLabel: {
    fontSize: 10, fontWeight: "700", letterSpacing: 1,
    textTransform: "uppercase", color: colors.textMuted,
  },
  boxHint: { fontSize: 9, color: colors.textMuted, opacity: 0.6 },
  boxValue: { fontSize: 18, fontWeight: "800", color: colors.text, marginTop: 2 },
  walletRow: {
    flexDirection: "row", alignItems: "center", gap: 10,
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 10, paddingHorizontal: 12,
  },
  walletRowActive: { borderColor: colors.accent, backgroundColor: colors.card },
  walletValue: { fontSize: 16, fontWeight: "800", color: colors.text },
  walletVarSmall: { fontSize: 10, fontWeight: "700" },
  walletResultRow: {
    flexDirection: "row", alignItems: "center", gap: 10,
    paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
  },
  walletResultName: { fontSize: 13, fontWeight: "700", color: colors.text },
  walletResultSub: { fontSize: 10, color: colors.textMuted },
  walletResultVar: { fontSize: 13, fontWeight: "800" },
  card: {
    backgroundColor: colors.card, borderRadius: 2, padding: 16,
    borderWidth: 1, borderColor: colors.border, gap: 8,
  },
  cardTitle: {
    fontSize: 11, fontWeight: "800", letterSpacing: 1, textTransform: "uppercase",
    color: colors.accent, marginBottom: 2,
  },
  error: { color: colors.danger, fontSize: 13, textAlign: "center" },
  button: {
    backgroundColor: colors.primary, borderRadius: 2, paddingVertical: 15, alignItems: "center",
  },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  buttonGhost: { alignItems: "center", padding: 8 },
  buttonGhostText: { color: colors.textMuted, fontSize: 13 },
  summaryRow: { flexDirection: "row", justifyContent: "space-between" },
  summaryLabel: { fontSize: 14, color: colors.textMuted },
  summaryValue: { fontSize: 14, fontWeight: "700", color: colors.text },
  varianceBanner: {
    borderWidth: 1, borderRadius: 2, padding: 12, gap: 4, marginTop: 4,
  },
  varianceBannerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  varianceBannerLabel: {
    fontSize: 11, fontWeight: "800", letterSpacing: 1.5, textTransform: "uppercase",
  },
  varianceBannerValue: { fontSize: 18, fontWeight: "800" },
  varianceBannerNote: { fontSize: 11, lineHeight: 16, opacity: 0.85 },
});
