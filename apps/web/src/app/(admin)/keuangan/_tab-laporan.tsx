"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileDown, Save, ChevronDown, ChevronUp } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Button, Input, Spinner, EmptyState } from "@/components/ui";
import { buildReportWorkbook, type DayRow, type ReconData, type CashBookDay } from "@/lib/report-xlsx";

function dayNum(dateStr: string): number {
  return parseInt(dateStr.slice(8, 10), 10);
}

function weekOf(day: number): 1 | 2 | 3 | 4 {
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  return 4;
}

const WEEK_RANGES = ["1–7", "8–14", "15–21", "22–akhir"];
const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];


type CashWeekCalc = {
  wi: number;
  rows: CashBookDay[];
  opening: number;
  cash_in: number;
  cash_out: number;
  closing: number;
};

function groupCashBookByWeek(book: CashBookDay[]): CashWeekCalc[] {
  const byWi: CashBookDay[][] = [[], [], [], []];
  for (const r of book) byWi[weekOf(dayNum(r.day)) - 1].push(r);
  return byWi.map((wk, wi) => ({
    wi,
    rows: wk,
    opening: wk[0]?.opening ?? 0,
    cash_in: wk.reduce((s, r) => s + r.cash_in, 0),
    cash_out: wk.reduce((s, r) => s + r.cash_out, 0),
    closing: wk[wk.length - 1]?.closing ?? 0,
  }));
}

const EMPTY_RECON: ReconData = {
  setoran: 0, bpk: 0, karyawan: 0, pinjaman: 0, sisa: 0,
  setbpk: 0, tf: 0, kary2: 0, sisa2: 0, catatan: "",
};

interface TabLaporanProps {
  marginPct: number;
  onMarginChange: (pct: number) => void;
  onMarginSaved: () => void;
}

export function TabLaporan({ marginPct, onMarginChange, onMarginSaved }: TabLaporanProps) {
  const { branchId, branches, ready } = useBranch();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [transitHeld, setTransitHeld] = useState<number | null>(null);
  const [savingMargin, setSavingMargin] = useState(false);
  const [marginSaved, setMarginSaved] = useState(false);
  const [recon, setRecon] = useState<ReconData>(EMPTY_RECON);
  const [showRecon, setShowRecon] = useState(false);
  const [cashBook, setCashBook] = useState<CashBookDay[]>([]);
  const [warungCashBook, setWarungCashBook] = useState<CashBookDay[]>([]);

  const load = useCallback(async () => {
    if (!branchId) return;
    setLoading(true); setError("");
    const [reportRes, transitRes, cashBookRes, warungCashBookRes] = await Promise.all([
      supabase().rpc("report_monthly", { p_year: year, p_month: month, p_branch_id: branchId }),
      supabase().rpc("setoran_transit_overview", { p_branch_id: branchId }),
      supabase().rpc("cash_book_monthly", { p_year: year, p_month: month, p_segment: "konter", p_branch_id: branchId }),
      supabase().rpc("cash_book_monthly", { p_year: year, p_month: month, p_segment: "warung", p_branch_id: branchId }),
    ]);
    setLoading(false);
    if (reportRes.error) { setError(reportRes.error.message); return; }
    setRows((reportRes.data ?? []) as DayRow[]);
    if (!transitRes.error && transitRes.data?.[0]) {
      setTransitHeld(Number(transitRes.data[0].held_total));
    }
    if (!cashBookRes.error) {
      setCashBook((cashBookRes.data ?? []) as CashBookDay[]);
    }
    if (!warungCashBookRes.error) {
      setWarungCashBook((warungCashBookRes.data ?? []) as CashBookDay[]);
    }
  }, [branchId, year, month]);

  useEffect(() => { if (ready && branchId) load(); }, [ready, branchId, load]);

  async function handleSaveMargin() {
    if (!branchId) return;
    setSavingMargin(true);
    const { error: e } = await supabase().rpc("set_warung_margin", { p_branch_id: branchId, p_pct: marginPct });
    setSavingMargin(false);
    if (!e) {
      setMarginSaved(true);
      setTimeout(() => setMarginSaved(false), 2000);
      onMarginSaved();
    }
    else setError(e.message);
  }

  function handleExport() {
    if (!rows || !branchId) return;
    const branch = (branches as Array<{ id: string; name: string; code: string }>).find((b) => b.id === branchId);
    buildReportWorkbook({ branchName: branch?.name ?? "cabang", branchCode: branch?.code ?? "cabang", year, month, marginPct, rows, konterCashBook: cashBook, warungCashBook, recon });
  }

  function setReconField(key: keyof ReconData, val: string | number) {
    setRecon((prev) => ({ ...prev, [key]: val }));
  }

  if (!ready) return <Spinner />;
  if (!branchId) return <EmptyState message="Pilih cabang terlebih dahulu." />;

  const totalWarungOmset   = rows ? rows.reduce((s, r) => s + r.warung_omset, 0) : 0;
  const totalWarungExpense = rows ? rows.reduce((s, r) => s + r.warung_expense, 0) : 0;
  const totalWarungSetoran = rows ? rows.reduce((s, r) => s + r.warung_setoran, 0) : 0;
  const totalKonterLaba   = cashBook.reduce((s, r) => s + r.opening, 0);
  const totalKonterOmset   = rows ? rows.reduce((s, r) => s + r.konter_omset, 0) : 0;
  const totalKonterExpense = rows ? rows.reduce((s, r) => s + r.konter_expense, 0) : 0;
  const totalKonterSetoran = rows ? rows.reduce((s, r) => s + r.konter_setoran, 0) : 0;
  const totalKonterTx      = rows ? rows.reduce((s, r) => s + r.konter_tx, 0) : 0;
  const labaWarung   = totalWarungOmset * (marginPct / 100);
  const totalLaba    = labaWarung + totalKonterLaba;
  const totalSetoran = totalWarungSetoran + totalKonterSetoran;
  const activeDays   = rows ? rows.filter(r => r.warung_omset > 0 || r.konter_profit > 0).length : 0;
  const avgHarian    = activeDays > 0 ? totalWarungOmset / activeDays : 0;
  const warungCashWeekCalcs   = groupCashBookByWeek(warungCashBook);
  const totalWarungIn         = warungCashBook.reduce((s, r) => s + r.cash_in, 0);
  const totalWarungOut        = warungCashBook.reduce((s, r) => s + r.cash_out, 0);
  const warungCashOpeningBulan = warungCashBook[0]?.opening ?? 0;
  const warungCashClosingBulan = warungCashBook[warungCashBook.length - 1]?.closing ?? null;
  const cashWeekCalcs     = groupCashBookByWeek(cashBook);
  const totalKonterIn     = cashBook.reduce((s, r) => s + r.cash_in, 0);
  const totalKonterOut    = cashBook.reduce((s, r) => s + r.cash_out, 0);

  return (
    <div className="space-y-4">
      {/* Kontrol bar */}
      <div className="flex flex-wrap items-center gap-2 border border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-500">Laporan</span>
        <div className="ml-1 flex items-center gap-1">
          <select
            value={month}
            onChange={e => setMonth(Number(e.target.value))}
            className="border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
          >
            {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
          </select>
          <Input
            type="number" value={year} min={2020} max={2099}
            onChange={e => setYear(Number(e.target.value))}
            className="w-20 py-1.5 text-xs"
          />
        </div>
        <div className="mx-1 h-4 w-px bg-zinc-700" />
        <div className="flex items-center gap-1">
          <span className="text-[10px] text-zinc-500">Margin</span>
          <Input
            type="number" value={marginPct} min={0} max={100} step={0.5}
            onChange={e => onMarginChange(Number(e.target.value))}
            className="w-16 py-1.5 text-xs"
          />
          <span className="text-xs text-zinc-500">%</span>
          <Button variant="secondary" onClick={handleSaveMargin} disabled={savingMargin} className="py-1.5 text-xs">
            <Save size={12} />
            {marginSaved ? "Tersimpan" : "Simpan"}
          </Button>
        </div>
        <div className="ml-auto">
          <Button onClick={handleExport} disabled={!rows || rows.length === 0} className="py-1.5 text-xs">
            <FileDown size={13} />
            Export XLS
          </Button>
        </div>
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}
      {loading && <div className="py-6"><Spinner /></div>}

      {!loading && rows && (
        <>
          {/* KPI */}
          <div className="grid grid-cols-1 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-3">
            <div className="flex flex-col gap-2 border-l-2 border-l-amber-700 bg-zinc-900 p-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700">Warung</p>
              <div className="grid grid-cols-3 gap-2">
                <LKpi label="Omset" value={formatIDR(totalWarungOmset)} sub={`avg ${formatIDR(avgHarian)}/hr`} />
                <LKpi label={`Laba ${marginPct}%`} value={formatIDR(labaWarung)} accent />
                <LKpi label="Belanja" value={formatIDR(totalWarungExpense)} muted />
              </div>
            </div>
            <div className="flex flex-col gap-2 border-l-2 border-l-emerald-700 bg-zinc-900 p-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-700">Konter</p>
              <div className="grid grid-cols-3 gap-2">
                <LKpi label="Omset" value={formatIDR(totalKonterOmset)} sub={`${totalKonterTx} tx`} />
                <LKpi label="Bersih" value={formatIDR(totalKonterLaba)} accent />
                <LKpi label="Belanja" value={formatIDR(totalKonterExpense)} muted />
              </div>
            </div>
            <div className="flex flex-col gap-2 border-l-2 border-l-zinc-600 bg-zinc-900 p-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-600">Gabungan</p>
              <div className="grid grid-cols-3 gap-2">
                <LKpi label="Total Laba" value={formatIDR(totalLaba)} accent large />
                <LKpi label="Total Setoran" value={formatIDR(totalSetoran)} sub={totalSetoran > 0 ? "sudah diambil" : "belum ada"} />
                <LKpi label="Uang Transit" value={transitHeld != null ? formatIDR(transitHeld) : "—"} sub="belum ke owner" muted />
              </div>
            </div>
          </div>

          {rows.length === 0 ? (
            <EmptyState message="Tidak ada data di bulan ini." />
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {/* KARTU WARUNG — cash book */}
              <div className="border border-zinc-800 bg-zinc-900">
                <div className="flex items-center border-b border-amber-900/40 bg-amber-950/20 px-4 py-3">
                  <h2 className="text-[10px] font-bold uppercase tracking-widest text-amber-400">Warung — Kelontong</h2>
                  <span className="ml-2 text-[10px] text-zinc-600">Arus kas tunai (dari shifts)</span>
                </div>
                {warungCashBook.length > 0 && (
                  <div className="border-b border-zinc-800 p-3 space-y-1">
                    <BKRow label="SALDO AWAL" value={warungCashOpeningBulan} highlight="neutral" />
                    <BKRow label="Pemasukan (Omset)" value={totalWarungIn} highlight="plus" />
                    <BKRow label="− Pengeluaran" value={totalWarungOut} highlight="minus" />
                    <div className="mt-1 border-t border-zinc-700 pt-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-zinc-300">= Saldo Akhir</span>
                      <span className="tabular-nums text-sm font-bold text-amber-300">{formatIDR(warungCashClosingBulan ?? 0)}</span>
                    </div>
                    <p className="text-[10px] text-zinc-600 pt-0.5">Laba warung (margin {marginPct}%) → lihat strip Total Laba di bawah.</p>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-widest text-zinc-500 bg-zinc-950">
                        <LTh>TGL</LTh><LTh right>SALDO AWAL</LTh><LTh right>PEMASUKAN (OMSET)</LTh><LTh right>PENGELUARAN (BELANJA)</LTh><LTh right>SALDO AKHIR</LTh>
                      </tr>
                    </thead>
                    <tbody>
                      {warungCashWeekCalcs.map(wk => (
                        <React.Fragment key={wk.wi}>
                          <tr className="bg-zinc-800/40">
                            <td colSpan={5} className="py-1 pl-3 text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
                              M{wk.wi + 1} ({WEEK_RANGES[wk.wi]})
                            </td>
                          </tr>
                          {wk.rows.map(r => {
                            const dn = dayNum(r.day);
                            const active = r.cash_in > 0 || r.cash_out > 0;
                            return (
                              <tr key={r.day} className={`border-b border-zinc-800/30 ${active ? "hover:bg-zinc-800/20" : "opacity-20"}`}>
                                <td className="py-1 pl-3 tabular-nums text-zinc-500">{dn}</td>
                                <LTd muted>{formatIDR(r.opening)}</LTd>
                                <LTd accent>{active && r.cash_in > 0 ? formatIDR(r.cash_in) : <Em />}</LTd>
                                <LTd warn>{active && r.cash_out > 0 ? formatIDR(r.cash_out) : <Em />}</LTd>
                                <LTd accent>{formatIDR(r.closing)}</LTd>
                              </tr>
                            );
                          })}
                          {wk.rows.length > 0 && (
                            <tr className="border-b border-zinc-700 bg-zinc-900/80">
                              <td className="py-1 pl-3 text-[10px] uppercase tracking-wider text-zinc-500">SUM</td>
                              <LTd muted small>{formatIDR(wk.opening)}</LTd>
                              <LTd accent small>{wk.cash_in > 0 ? formatIDR(wk.cash_in) : "—"}</LTd>
                              <LTd warn small>{wk.cash_out > 0 ? formatIDR(wk.cash_out) : "—"}</LTd>
                              <LTd accent bold>{formatIDR(wk.closing)}</LTd>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                    </tbody>
                    <tfoot className="border-t-2 border-zinc-700 bg-zinc-950">
                      <tr>
                        <td className="py-2 pl-3 text-[10px] uppercase tracking-wider text-zinc-400">Total</td>
                        <LTd muted small>{formatIDR(warungCashOpeningBulan)}</LTd>
                        <LTd accent small>{formatIDR(totalWarungIn)}</LTd>
                        <LTd warn small>{formatIDR(totalWarungOut)}</LTd>
                        <LTd accent bold>{formatIDR(warungCashClosingBulan ?? 0)}</LTd>
                      </tr>
                      <tr>
                        <td className="pb-2 pl-3 text-[10px] uppercase tracking-wider text-amber-700">Laba Warung {marginPct}%</td>
                        <td /><td /><td />
                        <td className="pb-2 pr-2 text-right tabular-nums font-semibold text-amber-400">{formatIDR(labaWarung)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* KARTU KONTER */}
              <div className="border border-zinc-800 bg-zinc-900">
                <div className="flex items-center border-b border-emerald-900/40 bg-emerald-950/20 px-4 py-3">
                  <h2 className="text-[10px] font-bold uppercase tracking-widest text-emerald-400">Konter — Digital</h2>
                  <span className="ml-2 text-[10px] text-zinc-600">Arus kas tunai (dari shifts)</span>
                </div>
                {cashBook.length > 0 && (
                  <div className="border-b border-zinc-800 p-3 space-y-1">
                    <BKRow label="TOTAL OMSET" value={totalKonterIn} highlight="plus" />
                    <BKRow label="− TOTAL BELANJA" value={totalKonterOut} highlight="minus" />
                    <BKRow label="TOTAL LABA" value={totalKonterLaba} highlight="plus" />
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-widest text-zinc-500 bg-zinc-950">
                        <LTh>TGL</LTh><LTh right>OMSET</LTh><LTh right>BELANJA</LTh><LTh right>LABA</LTh>
                      </tr>
                    </thead>
                    <tbody>
                      {cashWeekCalcs.map(wk => {
                        const wkLaba = wk.rows.reduce((s, r) => s + r.opening, 0);
                        return (
                          <React.Fragment key={wk.wi}>
                            <tr className="bg-zinc-800/40">
                              <td colSpan={4} className="py-1 pl-3 text-[10px] font-semibold uppercase tracking-widest text-zinc-400">
                                M{wk.wi + 1} ({WEEK_RANGES[wk.wi]})
                              </td>
                            </tr>
                            {wk.rows.map(r => {
                              const dn = dayNum(r.day);
                              const active = r.cash_in > 0 || r.cash_out > 0 || r.opening > 0;
                              return (
                                <tr key={r.day} className={`border-b border-zinc-800/30 ${active ? "hover:bg-zinc-800/20" : "opacity-20"}`}>
                                  <td className="py-1 pl-3 tabular-nums text-zinc-500">{dn}</td>
                                  <LTd accent>{active && r.cash_in > 0 ? formatIDR(r.cash_in) : <Em />}</LTd>
                                  <LTd warn>{active && r.cash_out > 0 ? formatIDR(r.cash_out) : <Em />}</LTd>
                                  <LTd accent>{active && r.opening > 0 ? formatIDR(r.opening) : <Em />}</LTd>
                                </tr>
                              );
                            })}
                            {wk.rows.length > 0 && (
                              <tr className="border-b border-zinc-700 bg-zinc-900/80">
                                <td className="py-1 pl-3 text-[10px] uppercase tracking-wider text-zinc-500">SUM</td>
                                <LTd accent small>{wk.cash_in > 0 ? formatIDR(wk.cash_in) : "—"}</LTd>
                                <LTd warn small>{wk.cash_out > 0 ? formatIDR(wk.cash_out) : "—"}</LTd>
                                <LTd accent bold>{wkLaba > 0 ? formatIDR(wkLaba) : "—"}</LTd>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t-2 border-zinc-700 bg-zinc-950">
                      <tr>
                        <td className="py-2 pl-3 text-[10px] uppercase tracking-wider text-zinc-400">Total</td>
                        <LTd accent small>{formatIDR(totalKonterIn)}</LTd>
                        <LTd warn small>{formatIDR(totalKonterOut)}</LTd>
                        <LTd accent bold>{formatIDR(totalKonterLaba)}</LTd>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Total Laba strip */}
          <div className="flex items-center justify-between border border-emerald-900/50 bg-emerald-950/20 px-4 py-3">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-emerald-700">
              Total Laba — {MONTHS[month - 1]} {year}
            </span>
            <span className="text-xl font-bold tabular-nums text-emerald-400">{formatIDR(totalLaba)}</span>
          </div>

          {/* Rekap Kas (opsional) */}
          <div className="border border-zinc-800 bg-zinc-900">
            <button
              onClick={() => setShowRecon(v => !v)}
              className="flex w-full items-center justify-between px-3 py-2"
            >
              <span className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                Rekap Kas <span className="text-zinc-700">(opsional · untuk export FORMAT-LAMA)</span>
              </span>
              {showRecon ? <ChevronUp size={14} className="text-zinc-500" /> : <ChevronDown size={14} className="text-zinc-500" />}
            </button>
            {showRecon && (
              <div className="grid grid-cols-3 gap-2 border-t border-zinc-800 px-3 py-3 sm:grid-cols-5">
                {(
                  [
                    { key: "setoran", label: "Setoran" }, { key: "bpk", label: "BPK" },
                    { key: "karyawan", label: "Karyawan" }, { key: "pinjaman", label: "Pinjaman" },
                    { key: "sisa", label: "Sisa" }, { key: "setbpk", label: "SETBPK" },
                    { key: "tf", label: "Transfer" }, { key: "kary2", label: "Kary (kanan)" },
                    { key: "sisa2", label: "Sisa 2" },
                  ] as { key: keyof ReconData; label: string }[]
                ).map(({ key, label }) => (
                  <label key={key} className="block">
                    <span className="mb-0.5 block text-[10px] uppercase tracking-widest text-zinc-600">{label}</span>
                    <Input
                      type="number"
                      value={(recon[key] as number) || ""}
                      onChange={e => setReconField(key, Number(e.target.value))}
                      className="py-1.5 text-xs"
                    />
                  </label>
                ))}
                <div className="col-span-3 sm:col-span-5">
                  <label className="block">
                    <span className="mb-0.5 block text-[10px] uppercase tracking-widest text-zinc-600">Catatan</span>
                    <Input value={recon.catatan} onChange={e => setReconField("catatan", e.target.value)} className="py-1.5 text-xs" />
                  </label>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function LTh({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`py-2 ${right ? "pr-2 text-right" : "pl-3 text-left"} text-[10px] uppercase tracking-wider text-zinc-500`}>
      {children}
    </th>
  );
}

function LTd({ children, muted, warn, accent, bold, small }: {
  children: React.ReactNode; muted?: boolean; warn?: boolean; accent?: boolean; bold?: boolean; small?: boolean;
}) {
  const color = warn ? "text-amber-500/70" : accent ? "text-emerald-300" : muted ? "text-zinc-600" : "text-zinc-200";
  return (
    <td className={`py-1 pr-2 text-right tabular-nums ${color} ${bold ? "font-bold" : ""} ${small ? "text-[10px]" : ""}`}>
      {children}
    </td>
  );
}

function Em() {
  return <span className="text-zinc-800">—</span>;
}

function BKRow({ label, value, highlight }: { label: string; value: number; highlight: "plus" | "minus" | "neutral" }) {
  const valColor = highlight === "plus" ? "text-zinc-100" : highlight === "minus" ? "text-amber-400" : "text-zinc-300";
  const prefix = highlight === "plus" ? "+" : highlight === "minus" ? "−" : "";
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-[10px] text-zinc-500">{label}</span>
      <span className={`tabular-nums text-sm font-semibold ${valColor}`}>{prefix}{formatIDR(value)}</span>
    </div>
  );
}

function LKpi({ label, value, sub, accent, muted, large }: {
  label: string; value: string; sub?: string; accent?: boolean; muted?: boolean; large?: boolean;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`tabular-nums font-semibold leading-tight ${large ? "text-base" : "text-sm mt-0.5"} ${accent ? "text-emerald-400" : muted ? "text-zinc-500" : "text-zinc-100"}`}>
        {value}
      </p>
      {sub && <p className="text-[10px] text-zinc-600">{sub}</p>}
    </div>
  );
}
