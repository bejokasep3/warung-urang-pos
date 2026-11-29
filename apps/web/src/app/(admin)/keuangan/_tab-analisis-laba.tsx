"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, TrendingUp, Sparkles, AlertCircle } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { BentoCard, StatusPill, Spinner, EmptyState } from "@/components/ui";
import { parseDanaPdf, type ParsedLine } from "@/lib/dana-parser";
import { parseGopayPdf } from "@/lib/gopay-parser";
import {
  analyzeLine, computeProfit, KIND_LABEL,
  type ProductData, type ProductKind, type WalletApp,
} from "@/lib/wallet-profit";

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

export function TabAnalisisLaba() {
  const { branchId, ready } = useBranch();
  const [data, setData] = useState<ProductData | null>(null);
  const [app, setApp] = useState<WalletApp | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState("");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);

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

  function changeKind(key: string, kind: ProductKind) {
    if (!data) return;
    setRows((prev) => prev.map((r) => {
      if (r.key !== key) return r;
      const extra = kind === "topup" ? r.extraCost : 0;
      const res = computeProfit(kind, r.amount, extra, data);
      return { ...r, kind, extraCost: extra, profit: res.profit, matchLabel: res.matchLabel };
    }));
  }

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

  if (!ready) return <div className="p-8 flex justify-center"><Spinner /></div>;
  if (!branchId) return <EmptyState message="Please select a branch first." />;

  const hasData = rows.length > 0;

  return (
    <div className="space-y-6">
      {/* ── Top Controls Bento Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 backdrop-blur-md shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-stone-900 font-display">
            External Statement Profit Calculator
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            Parses raw statement PDF, infers transaction type, and calculates margin without requiring prior POS entry
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 shadow-2xs transition-all">
            <FileText size={13} className="text-blue-600" />
            <span>{parsing ? "Parsing…" : "PDF DANA"}</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              disabled={parsing || !data}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handlePdf(f, "dana", parseDanaPdf);
                e.target.value = "";
              }}
            />
          </label>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 shadow-2xs transition-all">
            <FileText size={13} className="text-emerald-600" />
            <span>{parsing ? "Parsing…" : "PDF GoPay"}</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              disabled={parsing || !data}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handlePdf(f, "gopay", parseGopayPdf);
                e.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {parsing && (
        <div className="py-12 flex justify-center">
          <Spinner />
        </div>
      )}

      {range && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-stone-100/70 border border-stone-200/60 text-xs text-stone-600 font-mono">
          <span className="font-bold text-stone-800 uppercase">{app}</span>
          <span>·</span>
          <span>Period: {range.from} → {range.to}</span>
          <span>·</span>
          <span>{rows.length} total rows</span>
          <span>·</span>
          <span className="text-emerald-700 font-semibold">{counted.length} analyzed sales</span>
          <span>·</span>
          <span className="text-stone-400">{ignoredCount} ignored</span>
        </div>
      )}

      {/* ── Summary KPI Strip ── */}
      {hasData && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Total Sales Analyzed</p>
            <p className="mt-1 font-mono text-base font-bold text-stone-900">{counted.length} transactions</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Ignored / Non-sales</p>
            <p className="mt-1 font-mono text-base font-bold text-stone-500">{ignoredCount} rows</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Volume Breakdown</p>
            <p className="mt-1 text-xs font-semibold text-stone-700 leading-snug">{kindBreakdown(byKind)}</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Estimated Total Net Profit</p>
            <p className="mt-1 font-mono text-base font-bold text-emerald-700">{formatIDR(totalProfit)}</p>
          </div>
        </div>
      )}

      {/* ── List Per Hari ── */}
      {hasData && (
        <div className="space-y-4">
          {byDay.map(([day, dayRows]) => {
            const dayProfit = dayRows
              .filter((r) => r.kind !== "ignore" && r.profit != null)
              .reduce((s, r) => s + (r.profit ?? 0), 0);

            return (
              <div
                key={day}
                className="rounded-2xl border border-stone-200/80 bg-white/80 backdrop-blur-md shadow-xs overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/70 bg-stone-50/80 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-stone-800">
                      {day === "tanpa-tanggal" ? "Undated Transactions" : fmtDayLabel(day)}
                    </span>
                    <span className="text-[10px] text-stone-400 font-mono">({dayRows.length} transactions)</span>
                  </div>

                  <span className="flex items-center gap-1.5 font-mono text-xs font-bold tabular-nums text-emerald-800 bg-emerald-100/60 px-2 py-0.5 rounded-full">
                    <TrendingUp size={12} className="text-emerald-700" />
                    <span>{formatIDR(dayProfit)}</span>
                  </span>
                </div>

                <div className="divide-y divide-stone-100">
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
        <div className="py-12 bg-white/70 rounded-2xl border border-stone-200/70 p-6 text-center">
          <EmptyState message="Upload a DANA or GoPay mutation PDF above to compute transaction profits based on your store pricing tiers." />
        </div>
      )}
    </div>
  );
}

function AnalysisRow({ row, onChangeKind }: { row: Row; onChangeKind: (k: ProductKind) => void }) {
  const ignored = row.kind === "ignore";
  const tone = ignored ? "border-l-stone-300" : "border-l-emerald-600";

  return (
    <div className={`border-l-4 ${tone} ${ignored ? "opacity-50" : ""} hover:bg-stone-50/60 transition-colors`}>
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-2">
        <span className="w-10 shrink-0 font-mono text-[10px] text-stone-400">{fmtTime(row.occurred_at)}</span>

        <select
          value={row.kind}
          onChange={(e) => onChangeKind(e.target.value as ProductKind)}
          className="shrink-0 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-semibold text-stone-800 focus:outline-none"
        >
          {KIND_ORDER.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>

        <span className="min-w-0 flex-1 truncate text-xs text-stone-800 font-medium" title={row.description}>
          {row.description}
        </span>

        <span
          className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
            row.amount < 0 ? "text-rose-700" : "text-stone-900"
          }`}
        >
          {row.amount > 0 ? "+" : ""}
          {formatIDR(row.amount)}
        </span>

        {!ignored && row.profit != null ? (
          <span
            className={`w-28 shrink-0 text-right font-mono text-xs font-bold tabular-nums ${
              row.profit >= 0 ? "text-emerald-700" : "text-rose-700"
            }`}
          >
            {row.profit >= 0 ? "+" : ""}
            {formatIDR(row.profit)}
          </span>
        ) : (
          <span className="w-28 shrink-0 text-right font-mono text-[11px] text-stone-400 font-medium">
            {ignored ? "Ignored" : "—"}
          </span>
        )}
      </div>

      {!ignored && (
        <p className="px-4 pb-1.5 pl-[56px] text-[10px] text-stone-400 font-mono">{row.matchLabel}</p>
      )}
    </div>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildProductData(prods: any[]): ProductData {
  const find = (name: string) => prods.find((p) => String(p.name).toLowerCase() === name);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const opts = (name: string) =>
    ((find(name)?.product_options ?? []) as any[])
      .filter((o) => o.is_active)
      .map((o) => ({ label: o.label ?? "", amount: Number(o.amount), price: Number(o.price), cost: Number(o.cost) }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tiers = (name: string) =>
    ((find(name)?.fee_tiers ?? []) as any[])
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
    if (e && e.n > 0) parts.push(`${KIND_LABEL[k]} (${e.n})`);
  }
  return parts.length ? parts.join(" · ") : "—";
}
