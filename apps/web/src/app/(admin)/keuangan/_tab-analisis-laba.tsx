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
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
  });
}
function fmtDayLabel(day: string) {
  return new Date(`${day}T00:00:00+07:00`).toLocaleDateString("en-US", {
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
    if (!data) { setError("Product settings not loaded yet."); return; }
    setError(""); setParsing(true); setRows([]); setRange(null); setApp(which);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parse(buf);
      if (parsed.length === 0) { setError("No transactions found in this PDF."); return; }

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
      setError("Failed to read PDF: " + (e as Error).message);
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
  if (!branchId) return <EmptyState message="Please select a branch first." />;

  const hasData = rows.length > 0;

  return (
    <div className="space-y-4">
      {/* Kontrol */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-gray-500">Profit Analysis</span>
        <span className="text-[10px] text-gray-400">Read PDF mutations → assign products → compute profit (no POS data)</span>
        <div className="ml-auto flex gap-2">
          <label className="flex cursor-pointer items-center gap-1 border border-blue-200 bg-blue-50 px-2 py-1 text-[10px] uppercase tracking-wider text-blue-700 hover:bg-blue-100">
            <FileText size={11} /> {parsing ? "Reading…" : "PDF DANA"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing || !data}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, "dana", parseDanaPdf); e.target.value = ""; }} />
          </label>
          <label className="flex cursor-pointer items-center gap-1 border border-sky-200 bg-sky-50 px-2 py-1 text-[10px] uppercase tracking-wider text-sky-700 hover:bg-sky-100">
            <FileText size={11} /> {parsing ? "Reading…" : "PDF GoPay"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing || !data}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, "gopay", parseGopayPdf); e.target.value = ""; }} />
          </label>
        </div>
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>}
      {parsing && <div className="py-6"><Spinner /></div>}

      {range && (
        <p className="text-[10px] text-gray-500">
          {app?.toUpperCase()} · PDF range: <span className="text-gray-700">{range.from}</span> to <span className="text-gray-700">{range.to}</span>
          {" · "}{rows.length} rows · {counted.length} sales · {ignoredCount} ignored
        </p>
      )}

      {/* KPI */}
      {hasData && (
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-gray-200 bg-gray-100 sm:grid-cols-4">
          <Kpi label="Total sales" value={`${counted.length} tx`} />
          <Kpi label="Ignored" value={`${ignoredCount} rows`} />
          <Kpi label="Breakdown" value={kindBreakdown(byKind)} small />
          <Kpi label="Total net profit" value={formatIDR(totalProfit)} accent={totalProfit > 0} />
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
              <div key={day} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-100/60 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-gray-800">
                      {day === "tanpa-tanggal" ? "No date" : fmtDayLabel(day)}
                    </span>
                    <span className="text-[10px] text-gray-400">{dayRows.length} transactions</span>
                  </div>
                  <span className="flex items-center gap-1 font-mono text-xs font-bold tabular-nums text-blue-600">
                    <TrendingUp size={10} /> {formatIDR(dayProfit)}
                  </span>
                </div>
                <div className="divide-y divide-gray-200/60">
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
        <EmptyState message="Upload a DANA or GoPay mutation PDF — each transaction is auto-assigned a product and its profit is computed." />
      )}
    </div>
  );
}

// ── Sub-komponen ──────────────────────────────────────────────────────────────

function AnalysisRow({ row, onChangeKind }: { row: Row; onChangeKind: (k: ProductKind) => void }) {
  const ignored = row.kind === "ignore";
  const tone = ignored ? "border-l-gray-400" : "border-l-green-600";
  return (
    <div className={`border-l-2 ${tone} ${ignored ? "opacity-60" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="w-10 shrink-0 font-mono text-[10px] text-gray-400">{fmtTime(row.occurred_at)}</span>
        {/* Dropdown pilih produk */}
        <select
          value={row.kind}
          onChange={(e) => onChangeKind(e.target.value as ProductKind)}
          className="shrink-0 border border-gray-200 bg-gray-50 px-1 py-1 text-[11px] text-gray-700 focus:border-blue-500 focus:outline-none"
        >
          {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        {/* Keterangan detail (lengkap, termasuk nama tujuan GoPay) */}
        <span className="min-w-0 flex-1 truncate text-xs text-gray-700" title={row.description}>{row.description}</span>
        <span className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${row.amount < 0 ? "text-red-600" : "text-blue-600"}`}>
          {row.amount > 0 ? "+" : ""}{formatIDR(row.amount)}
        </span>
        {/* Laba */}
        {!ignored && row.profit != null ? (
          <span className={`w-24 shrink-0 text-right font-mono text-xs font-bold tabular-nums ${row.profit >= 0 ? "text-blue-600" : "text-red-600"}`}>
            {row.profit >= 0 ? "+" : ""}{formatIDR(row.profit)}
          </span>
        ) : (
          <span className="w-24 shrink-0 text-right font-mono text-[10px] text-gray-400">
            {ignored ? "—" : "?"}
          </span>
        )}
      </div>
      {!ignored && (
        <p className="px-3 pb-1.5 pl-[52px] text-[10px] text-gray-400">{row.matchLabel}</p>
      )}
    </div>
  );
}

function Kpi({ label, value, accent, small }: { label: string; value: string; accent?: boolean; small?: boolean }) {
  return (
    <div className="bg-white p-3">
      <p className="text-[10px] uppercase tracking-widest text-gray-500">{label}</p>
      <p className={`mt-0.5 font-mono font-bold tabular-nums ${small ? "text-[10px] leading-relaxed" : "text-sm"} ${accent ? "text-blue-600" : "text-gray-900"}`}>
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
