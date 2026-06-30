"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, TrendingUp } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Spinner, EmptyState } from "@/components/ui";
import { parseDanaPdf, type ParsedLine } from "@/lib/dana-parser";
import { parseGopayPdf } from "@/lib/gopay-parser";

type TxItem = { product_name: string; qty: number; unit_price: number; unit_cost: number };

type PosMut = {
  id: string;
  amount: number;
  created_at: string;
  transaction_id: string | null;
  profit: number | null;
  items: TxItem[];
};

type AnalysisLine = ParsedLine & {
  matched: boolean;
  profit: number | null;
  items: TxItem[];
};

type DepositSource = { id: string; name: string };

// ── Helpers ──────────────────────────────────────────────────────────────────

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseMuts(rows: any[]): PosMut[] {
  return rows.map((m) => {
    const items: TxItem[] = (m.transactions?.transaction_items ?? []).map((i: TxItem) => ({
      product_name: i.product_name,
      qty: Number(i.qty),
      unit_price: Number(i.unit_price),
      unit_cost: Number(i.unit_cost),
    }));
    const profit = items.length > 0
      ? items.reduce((s, i) => s + (i.unit_price - i.unit_cost) * i.qty, 0)
      : null;
    return {
      id: m.id,
      amount: Number(m.amount),
      created_at: m.created_at,
      transaction_id: m.transaction_id ?? null,
      profit,
      items,
    };
  });
}

// ── Komponen utama ────────────────────────────────────────────────────────────

export function TabAnalisisLaba() {
  const { branchId, ready } = useBranch();
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [lines, setLines] = useState<AnalysisLine[]>([]);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState("");
  const [detectedRange, setDetectedRange] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    if (!ready || !branchId) return;
    supabase()
      .from("deposit_sources")
      .select("id, name")
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => {
        const list = (data ?? []) as DepositSource[];
        setSources(list);
        if (list.length > 0 && !sourceId) setSourceId(list[0].id);
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, branchId]);

  async function handlePdf(file: File, parse: (buf: ArrayBuffer) => Promise<ParsedLine[]>) {
    if (!sourceId) { setError("Pilih dompet terlebih dahulu."); return; }
    setError(""); setParsing(true); setLines([]); setDetectedRange(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parse(buf);
      if (parsed.length === 0) { setError("Tidak ada transaksi di PDF ini."); return; }

      // Deteksi rentang tanggal dari PDF
      const days = parsed
        .map((l) => (l.occurred_at ? jktDay(l.occurred_at) : null))
        .filter(Boolean) as string[];
      const minDay = days.reduce((a, b) => (a < b ? a : b));
      const maxDay = days.reduce((a, b) => (a > b ? a : b));
      const from = `${minDay}T00:00:00+07:00`;
      const to = `${maxDay}T23:59:59+07:00`;
      setDetectedRange({ from: minDay, to: maxDay });

      // Ambil deposit_mutations POS untuk rentang itu
      const { data, error: e } = await supabase()
        .from("deposit_mutations")
        .select("id, amount, created_at, transaction_id, transactions(transaction_items(product_name, qty, unit_price, unit_cost))")
        .eq("source_id", sourceId)
        .gte("created_at", from)
        .lte("created_at", to);
      if (e) { setError(e.message); return; }

      const muts = parseMuts(data ?? []);

      // Cocokkan PDF line ↔ POS mutation (nominal + hari sama, greedy)
      const pool = muts.map((m) => ({ ...m, taken: false }));
      const result: AnalysisLine[] = parsed.map((l) => {
        const day = l.occurred_at ? jktDay(l.occurred_at) : null;
        const hit = pool.find(
          (m) => !m.taken && m.amount === l.amount &&
            (day ? jktDay(m.created_at) === day : true),
        );
        if (hit) {
          hit.taken = true;
          return { ...l, matched: true, profit: hit.profit, items: hit.items };
        }
        return { ...l, matched: false, profit: null, items: [] };
      });

      setLines(result);
    } catch (e) {
      setError("Gagal membaca PDF: " + (e as Error).message);
    } finally {
      setParsing(false);
    }
  }

  // Group per hari
  const byDay = useMemo(() => {
    const map = new Map<string, AnalysisLine[]>();
    for (const l of lines) {
      const day = l.occurred_at ? jktDay(l.occurred_at) : "tanpa-tanggal";
      const arr = map.get(day) ?? [];
      arr.push(l);
      map.set(day, arr);
    }
    return [...map.entries()].sort(([a], [b]) => (a < b ? 1 : -1));
  }, [lines]);

  // KPI
  const matchedLines = lines.filter((l) => l.matched);
  const unmatchedLines = lines.filter((l) => !l.matched);
  const linesWithProfit = matchedLines.filter((l) => l.profit != null);
  const totalProfit = linesWithProfit.reduce((s, l) => s + (l.profit ?? 0), 0);
  const totalModal = matchedLines.flatMap((l) => l.items).reduce((s, i) => s + i.unit_cost * i.qty, 0);
  const totalOmzet = matchedLines.flatMap((l) => l.items).reduce((s, i) => s + i.unit_price * i.qty, 0);

  if (!ready) return <Spinner />;
  if (!branchId) return <EmptyState message="Pilih cabang terlebih dahulu." />;

  const hasData = lines.length > 0;

  return (
    <div className="space-y-4">
      {/* Kontrol */}
      <div className="flex flex-wrap items-center gap-2 border border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-500">Analisis Laba</span>
        <select
          value={sourceId}
          onChange={(e) => { setSourceId(e.target.value); setLines([]); setDetectedRange(null); }}
          className="border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
        >
          {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <label className="flex cursor-pointer items-center gap-1 border border-emerald-800 bg-emerald-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-emerald-300 hover:bg-emerald-950/40">
            <FileText size={11} /> {parsing ? "Membaca…" : "PDF DANA"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, parseDanaPdf); e.target.value = ""; }} />
          </label>
          <label className="flex cursor-pointer items-center gap-1 border border-sky-800 bg-sky-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-sky-300 hover:bg-sky-950/40">
            <FileText size={11} /> {parsing ? "Membaca…" : "PDF GoPay"}
            <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, parseGopayPdf); e.target.value = ""; }} />
          </label>
        </div>
      </div>

      {error && <p className="border border-red-800 bg-red-950/30 px-3 py-2 text-xs text-red-400">{error}</p>}
      {parsing && <div className="py-6"><Spinner /></div>}

      {/* Info rentang tanggal terdeteksi */}
      {detectedRange && (
        <p className="text-[10px] text-zinc-500">
          Rentang PDF: <span className="text-zinc-300">{detectedRange.from}</span> s/d <span className="text-zinc-300">{detectedRange.to}</span>
          {" · "}{lines.length} baris · {matchedLines.length} terbaca di POS
        </p>
      )}

      {/* KPI */}
      {hasData && (
        <div className="grid grid-cols-2 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-4">
          <Kpi label="Terbaca di POS" value={`${matchedLines.length} / ${lines.length}`} accent={unmatchedLines.length === 0} danger={unmatchedLines.length > 0} />
          <Kpi label="Total Modal" value={formatIDR(totalModal)} />
          <Kpi label="Total Omzet" value={formatIDR(totalOmzet)} />
          <Kpi
            label={`Laba Bersih (${linesWithProfit.length} tx)`}
            value={linesWithProfit.length > 0 ? formatIDR(totalProfit) : "—"}
            accent={totalProfit > 0}
          />
        </div>
      )}

      {/* List per hari */}
      {hasData && (
        <div className="space-y-3">
          {byDay.map(([day, dayLines]) => {
            const dayMatched = dayLines.filter((l) => l.matched);
            const dayProfit = dayMatched
              .filter((l) => l.profit != null)
              .reduce((s, l) => s + (l.profit ?? 0), 0);
            const dayUnmatched = dayLines.filter((l) => !l.matched).length;
            return (
              <div key={day} className="border border-zinc-800 bg-zinc-900">
                {/* Header hari */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/40 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      {day === "tanpa-tanggal" ? "Tanpa Tanggal" : fmtDayLabel(day)}
                    </span>
                    <span className="text-[10px] text-zinc-600">{dayLines.length} transaksi</span>
                  </div>
                  <div className="flex items-center gap-3 text-[10px]">
                    {dayUnmatched > 0 && (
                      <span className="text-amber-500">{dayUnmatched} tidak ditemukan</span>
                    )}
                    {dayMatched.some((l) => l.profit != null) && (
                      <span className="flex items-center gap-1 font-mono font-bold tabular-nums text-emerald-400">
                        <TrendingUp size={10} /> {formatIDR(dayProfit)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Baris */}
                <div className="divide-y divide-zinc-800/50">
                  {dayLines.map((l, i) => (
                    <AnalysisRow key={i} line={l} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!hasData && !parsing && (
        <EmptyState message="Upload PDF mutasi DANA atau GoPay untuk melihat laba per transaksi." />
      )}
    </div>
  );
}

// ── Sub-komponen ──────────────────────────────────────────────────────────────

function AnalysisRow({ line }: { line: AnalysisLine }) {
  return (
    <div className={`border-l-2 ${line.matched ? "border-l-emerald-700" : "border-l-zinc-700"}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="w-10 shrink-0 font-mono text-[10px] text-zinc-600">{fmtTime(line.occurred_at)}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-zinc-300">{line.description || "—"}</span>
        <span className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${line.amount < 0 ? "text-red-400" : "text-emerald-400"}`}>
          {line.amount > 0 ? "+" : ""}{formatIDR(line.amount)}
        </span>
        {!line.matched && (
          <span className="shrink-0 border border-zinc-700 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-zinc-500">
            tidak ditemukan
          </span>
        )}
      </div>
      {/* Detail produk — hanya jika matched dan ada items */}
      {line.matched && line.items.length > 0 && (
        <div className="mx-3 mb-2 border border-zinc-800/60 bg-zinc-950/60 px-2 py-1.5">
          {line.items.map((item, i) => {
            const itemProfit = (item.unit_price - item.unit_cost) * item.qty;
            return (
              <div key={i} className="flex items-center justify-between gap-2 text-[10px]">
                <span className="truncate text-zinc-400">
                  {item.product_name}{item.qty !== 1 ? ` ×${item.qty}` : ""}
                </span>
                <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums">
                  <span className="text-zinc-600">modal {formatIDR(item.unit_cost * item.qty)}</span>
                  <span className="text-zinc-500">jual {formatIDR(item.unit_price * item.qty)}</span>
                  <span className={`font-semibold ${itemProfit >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                    laba {itemProfit >= 0 ? "+" : ""}{formatIDR(itemProfit)}
                  </span>
                </div>
              </div>
            );
          })}
          {line.items.length > 1 && line.profit != null && (
            <div className="mt-1 flex justify-end border-t border-zinc-800 pt-1">
              <span className="font-mono text-[10px] font-bold tabular-nums text-emerald-300">
                Total laba: {line.profit >= 0 ? "+" : ""}{formatIDR(line.profit)}
              </span>
            </div>
          )}
        </div>
      )}
      {/* Matched tapi tidak ada items (koreksi manual / top-up) */}
      {line.matched && line.items.length === 0 && (
        <p className="px-3 pb-1.5 text-[10px] text-zinc-600">Terbaca di POS — bukan transaksi penjualan</p>
      )}
    </div>
  );
}

function Kpi({ label, value, accent, danger }: { label: string; value: string; accent?: boolean; danger?: boolean }) {
  return (
    <div className="bg-zinc-900 p-3">
      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${danger ? "text-red-400" : accent ? "text-emerald-400" : "text-zinc-100"}`}>
        {value}
      </p>
    </div>
  );
}
