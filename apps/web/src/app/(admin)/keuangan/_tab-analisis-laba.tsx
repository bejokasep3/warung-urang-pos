"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, TrendingUp } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Spinner, EmptyState } from "@/components/ui";
import { parseDanaPdf, type ParsedLine } from "@/lib/dana-parser";
import { parseGopayPdf } from "@/lib/gopay-parser";
import {
  analyzeLine, computeProfit, KIND_LABEL,
  type ProductData, type ProductKind, type WalletApp,
} from "@/lib/wallet-profit";

// Baris kerja (editable). Produk bisa dioverride user → laba dihitung ulang.
type Row = {
  key: string;
  occurred_at: string | null;
  amount: number;
  description: string;
  kind: ProductKind;
  extraCost: number;
  profit: number | null;
  matchLabel: string;
};

const KIND_ORDER: ProductKind[] = ["pulsa", "token", "transfer", "topup", "tarik", "ignore"];

// ── Helpers tanggal ───────────────────────────────────────────────────────────

function jktDay(iso: string) {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}
function fmtTime(iso: string | null) {
  if (!iso) return "--:--";
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
  });
}
function fmtDayLabel(day: string) {
  return new Date(`${day}T00:00:00+07:00`).toLocaleDateString("id-ID", {
    weekday: "short", day: "2-digit", month: "short",
  }).toUpperCase();
}

const newKey = () =>
  (globalThis.crypto?.randomUUID?.() ?? `k${Math.random().toString(36).slice(2)}`);

// ── Komponen utama ────────────────────────────────────────────────────────────

export function TabAnalisisLaba() {
  const { branchId, ready } = useBranch();
  const [data, setData] = useState<ProductData | null>(null);
  const [app, setApp] = useState<WalletApp | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState("");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);

  // Muat setting produk cabang (opsi pulsa/token + fee_tiers) sekali.
  useEffect(() => {
    if (!ready || !branchId) return;
    supabase()
      .from("products")
      .select("name, pricing_mode, product_options(label, amount, price, cost, is_active), fee_tiers(min_amount, max_amount, fee)")
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .then(({ data: prods, error: e }) => {
        if (e) { setError(e.message); return; }
        setData(buildProductData(prods ?? []));
      });
  }, [ready, branchId]);

  async function handlePdf(file: File, which: WalletApp, parse: (buf: ArrayBuffer) => Promise<ParsedLine[]>) {
    if (!data) { setError("Setting produk belum termuat."); return; }
    setError(""); setParsing(true); setRows([]); setRange(null); setApp(which);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parse(buf);
      if (parsed.length === 0) { setError("Tidak ada transaksi di PDF ini."); return; }

      const days = parsed.map((l) => (l.occurred_at ? jktDay(l.occurred_at) : null)).filter(Boolean) as string[];
      if (days.length) {
        setRange({ from: days.reduce((a, b) => (a < b ? a : b)), to: days.reduce((a, b) => (a > b ? a : b)) });
      }

      const next: Row[] = parsed.map((l) => {
        const res = analyzeLine(which, l.description, l.amount, data);
        return {
          key: newKey(),
          occurred_at: l.occurred_at,
          amount: l.amount,
          description: l.description || l.raw || "—",
          kind: res.kind,
          extraCost: res.extraCost,
          profit: res.profit,
          matchLabel: res.matchLabel,
        };
      });
      setRows(next);
    } catch (e) {
      setError("Gagal membaca PDF: " + (e as Error).message);
    } finally {
      setParsing(false);
    }
  }

  // User ganti produk suatu baris → hitung ulang laba.
  function changeKind(key: string, kind: ProductKind) {
    if (!data) return;
    setRows((prev) => prev.map((r) => {
      if (r.key !== key) return r;
      // Pertahankan extraCost hanya jika tetap Top Up (biaya admin GoPay→DANA).
      const extra = kind === "topup" ? r.extraCost : 0;
      const res = computeProfit(kind, r.amount, extra, data);
      return { ...r, kind, extraCost: extra, profit: res.profit, matchLabel: res.matchLabel };
    }));
  }

  // Kelompokkan per hari.
  const byDay = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const r of rows) {
      const day = r.occurred_at ? jktDay(r.occurred_at) : "tanpa-tanggal";
      const arr = map.get(day) ?? [];
      arr.push(r);
      map.set(day, arr);
    }
    return [...map.entries()].sort(([a], [b]) => (a < b ? 1 : -1));
  }, [rows]);

  // KPI
  const counted = rows.filter((r) => r.kind !== "ignore" && r.profit != null);
  const totalProfit = counted.reduce((s, r) => s + (r.profit ?? 0), 0);
  const ignoredCount = rows.filter((r) => r.kind === "ignore").length;
  const byKind = useMemo(() => {
    const m = new Map<ProductKind, { n: number; profit: number }>();
    for (const r of counted) {
      const e = m.get(r.kind) ?? { n: 0, profit: 0 };
      e.n++; e.profit += r.profit ?? 0;
      m.set(r.kind, e);
    }
    return m;
  }, [counted]);

  if (!ready) return <Spinner />;
  if (!branchId) return <EmptyState message="Pilih cabang terlebih dahulu." />;

  const hasData = rows.length > 0;

  return (
    <div className="space-y-4">
      {/* Kontrol */}
      <div className="flex flex-wrap items-center gap-2 border border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-500">Analisis Laba</span>
        <span className="text-[10px] text-zinc-600">Baca mutasi PDF → tentukan produk → hitung laba (tanpa data POS)</span>
        <div className="ml-auto flex gap-2">
          <label className="flex cursor-pointer items-center gap-1 border border-emerald-800 bg-emerald-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-emerald-300 hover:bg-emerald-950/40">
            <FileText size={11} /> {parsing ? "Membaca…" : "PDF DANA"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing || !data}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, "dana", parseDanaPdf); e.target.value = ""; }} />
          </label>
          <label className="flex cursor-pointer items-center gap-1 border border-sky-800 bg-sky-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-sky-300 hover:bg-sky-950/40">
            <FileText size={11} /> {parsing ? "Membaca…" : "PDF GoPay"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing || !data}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, "gopay", parseGopayPdf); e.target.value = ""; }} />
          </label>
        </div>
      </div>

      {error && <p className="border border-red-800 bg-red-950/30 px-3 py-2 text-xs text-red-400">{error}</p>}
      {parsing && <div className="py-6"><Spinner /></div>}

      {range && (
        <p className="text-[10px] text-zinc-500">
          {app?.toUpperCase()} · Rentang PDF: <span className="text-zinc-300">{range.from}</span> s/d <span className="text-zinc-300">{range.to}</span>
          {" · "}{rows.length} baris · {counted.length} penjualan · {ignoredCount} diabaikan
        </p>
      )}

      {/* KPI */}
      {hasData && (
        <div className="grid grid-cols-2 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-4">
          <Kpi label="Total penjualan" value={`${counted.length} tx`} />
          <Kpi label="Diabaikan" value={`${ignoredCount} baris`} />
          <Kpi label="Rincian" value={kindBreakdown(byKind)} small />
          <Kpi label="Total laba bersih" value={formatIDR(totalProfit)} accent={totalProfit > 0} />
        </div>
      )}

      {/* List per hari */}
      {hasData && (
        <div className="space-y-3">
          {byDay.map(([day, dayRows]) => {
            const dayProfit = dayRows
              .filter((r) => r.kind !== "ignore" && r.profit != null)
              .reduce((s, r) => s + (r.profit ?? 0), 0);
            return (
              <div key={day} className="border border-zinc-800 bg-zinc-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/40 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      {day === "tanpa-tanggal" ? "Tanpa Tanggal" : fmtDayLabel(day)}
                    </span>
                    <span className="text-[10px] text-zinc-600">{dayRows.length} transaksi</span>
                  </div>
                  <span className="flex items-center gap-1 font-mono text-xs font-bold tabular-nums text-emerald-400">
                    <TrendingUp size={10} /> {formatIDR(dayProfit)}
                  </span>
                </div>
                <div className="divide-y divide-zinc-800/50">
                  {dayRows.map((r) => (
                    <AnalysisRow key={r.key} row={r} onChangeKind={(k) => changeKind(r.key, k)} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!hasData && !parsing && (
        <EmptyState message="Upload PDF mutasi DANA atau GoPay — tiap transaksi otomatis ditentukan produknya & dihitung labanya." />
      )}
    </div>
  );
}

// ── Sub-komponen ──────────────────────────────────────────────────────────────

function AnalysisRow({ row, onChangeKind }: { row: Row; onChangeKind: (k: ProductKind) => void }) {
  const ignored = row.kind === "ignore";
  const tone = ignored ? "border-l-zinc-700" : "border-l-emerald-700";
  return (
    <div className={`border-l-2 ${tone} ${ignored ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="w-10 shrink-0 font-mono text-[10px] text-zinc-600">{fmtTime(row.occurred_at)}</span>
        {/* Dropdown pilih produk */}
        <select
          value={row.kind}
          onChange={(e) => onChangeKind(e.target.value as ProductKind)}
          className="shrink-0 border border-zinc-800 bg-zinc-950 px-1 py-1 text-[11px] text-zinc-300 focus:border-emerald-500 focus:outline-none"
        >
          {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        {/* Keterangan detail (lengkap, termasuk nama tujuan GoPay) */}
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-300" title={row.description}>{row.description}</span>
        <span className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${row.amount < 0 ? "text-red-400" : "text-emerald-400"}`}>
          {row.amount > 0 ? "+" : ""}{formatIDR(row.amount)}
        </span>
        {/* Laba */}
        {!ignored && row.profit != null ? (
          <span className={`w-24 shrink-0 text-right font-mono text-xs font-bold tabular-nums ${row.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>
            {row.profit >= 0 ? "+" : ""}{formatIDR(row.profit)}
          </span>
        ) : (
          <span className="w-24 shrink-0 text-right font-mono text-[10px] text-zinc-600">
            {ignored ? "—" : "?"}
          </span>
        )}
      </div>
      {!ignored && (
        <p className="px-3 pb-1.5 pl-[52px] text-[10px] text-zinc-600">{row.matchLabel}</p>
      )}
    </div>
  );
}

function Kpi({ label, value, accent, small }: { label: string; value: string; accent?: boolean; small?: boolean }) {
  return (
    <div className="bg-zinc-900 p-3">
      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`mt-0.5 font-mono font-bold tabular-nums ${small ? "text-[10px] leading-relaxed" : "text-sm"} ${accent ? "text-emerald-400" : "text-zinc-100"}`}>
        {value}
      </p>
    </div>
  );
}

// ── Bantu ─────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildProductData(prods: any[]): ProductData {
  const find = (name: string) => prods.find((p) => String(p.name).toLowerCase() === name);
  const opts = (name: string) =>
    ((find(name)?.product_options ?? []) as any[]) // eslint-disable-line @typescript-eslint/no-explicit-any
      .filter((o) => o.is_active)
      .map((o) => ({ label: o.label ?? "", amount: Number(o.amount), price: Number(o.price), cost: Number(o.cost) }));
  const tiers = (name: string) =>
    ((find(name)?.fee_tiers ?? []) as any[]) // eslint-disable-line @typescript-eslint/no-explicit-any
      .map((t) => ({ min: Number(t.min_amount), max: Number(t.max_amount), fee: Number(t.fee) }));
  return {
    pulsa: opts("pulsa"),
    token: opts("token listrik"),
    transferTiers: tiers("transfer"),
    topupTiers: tiers("top up"),
    tarikTiers: tiers("tarik tunai"),
  };
}

function kindBreakdown(m: Map<ProductKind, { n: number; profit: number }>): string {
  const parts: string[] = [];
  for (const k of KIND_ORDER) {
    const e = m.get(k);
    if (e && e.n > 0) parts.push(`${KIND_LABEL[k]} ${e.n}`);
  }
  return parts.length ? parts.join(" · ") : "—";
}
