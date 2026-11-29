"use client";

import React, { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, Save, ChevronDown, ChevronUp, Calendar, Percent, Check } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { BentoCard, Spinner, EmptyState, Button, Input } from "@/components/ui";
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

const WEEK_RANGES = ["1–7", "8–14", "15–21", "22–end"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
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
    setLoading(true);
    setError("");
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
    } else {
      setError(e.message);
    }
  }

  function handleExport() {
    if (!rows || !branchId) return;
    const branch = (branches as Array<{ id: string; name: string; code: string }>).find((b) => b.id === branchId);
    buildReportWorkbook({
      branchName: branch?.name ?? "cabang",
      branchCode: branch?.code ?? "cabang",
      year,
      month,
      marginPct,
      rows,
      konterCashBook: cashBook,
      warungCashBook,
      recon,
    });
  }

  function setReconField(key: keyof ReconData, val: string | number) {
    setRecon((prev) => ({ ...prev, [key]: val }));
  }

  if (!ready) return <div className="p-8 flex justify-center"><Spinner /></div>;
  if (!branchId) return <EmptyState message="Please select a branch first." />;

  const totalWarungOmset = rows ? rows.reduce((s, r) => s + r.warung_omset, 0) : 0;
  const totalWarungExpense = rows ? rows.reduce((s, r) => s + r.warung_expense, 0) : 0;
  const totalWarungSetoran = rows ? rows.reduce((s, r) => s + r.warung_setoran, 0) : 0;
  const totalKonterLaba = cashBook.reduce((s, r) => s + r.opening, 0);
  const totalKonterOmset = rows ? rows.reduce((s, r) => s + r.konter_omset, 0) : 0;
  const totalKonterExpense = rows ? rows.reduce((s, r) => s + r.konter_expense, 0) : 0;
  const totalKonterSetoran = rows ? rows.reduce((s, r) => s + r.konter_setoran, 0) : 0;
  const totalKonterTx = rows ? rows.reduce((s, r) => s + r.konter_tx, 0) : 0;
  const labaWarung = totalWarungOmset * (marginPct / 100);
  const totalLaba = labaWarung + totalKonterLaba;
  const totalSetoran = totalWarungSetoran + totalKonterSetoran;
  const activeDays = rows ? rows.filter(r => r.warung_omset > 0 || r.konter_profit > 0).length : 0;
  const avgHarian = activeDays > 0 ? totalWarungOmset / activeDays : 0;
  const warungCashWeekCalcs = groupCashBookByWeek(warungCashBook);
  const totalWarungIn = warungCashBook.reduce((s, r) => s + r.cash_in, 0);
  const totalWarungOut = warungCashBook.reduce((s, r) => s + r.cash_out, 0);
  const warungCashOpeningBulan = warungCashBook[0]?.opening ?? 0;
  const warungCashClosingBulan = warungCashBook[warungCashBook.length - 1]?.closing ?? null;
  const cashWeekCalcs = groupCashBookByWeek(cashBook);
  const totalKonterIn = cashBook.reduce((s, r) => s + r.cash_in, 0);
  const totalKonterOut = cashBook.reduce((s, r) => s + r.cash_out, 0);

  return (
    <div className="space-y-6">
      {/* ── Top Controls Bento Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 backdrop-blur-md shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 px-2 py-1 bg-stone-100 rounded-lg text-stone-500 text-xs font-bold uppercase tracking-wider">
            <Calendar size={13} className="text-stone-400" />
            <span>Report Period</span>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-1.5 text-xs font-semibold text-stone-800 focus:border-stone-900 focus:bg-white focus:outline-none transition-colors"
            >
              {MONTHS.map((m, i) => (
                <option key={i + 1} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <input
              type="number"
              value={year}
              min={2020}
              max={2099}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-20 rounded-xl border border-stone-200 bg-stone-50/80 px-2.5 py-1.5 text-xs font-semibold font-mono text-stone-800 text-center focus:border-stone-900 focus:bg-white focus:outline-none transition-colors"
            />
          </div>

          <div className="h-4 w-px bg-stone-200 mx-1 hidden sm:block" />

          {/* Warung Margin Config */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
              Retail Margin
            </span>
            <div className="relative flex items-center">
              <input
                type="number"
                value={marginPct}
                min={0}
                max={100}
                step={0.5}
                onChange={(e) => onMarginChange(Number(e.target.value))}
                className="w-16 rounded-xl border border-stone-200 bg-stone-50/80 pl-2 pr-5 py-1.5 text-xs font-semibold font-mono text-stone-800 text-center focus:border-stone-900 focus:bg-white focus:outline-none transition-colors"
              />
              <span className="absolute right-2 text-xs font-semibold text-stone-400 pointer-events-none">%</span>
            </div>

            <button
              onClick={handleSaveMargin}
              disabled={savingMargin}
              className={`flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl border transition-all ${
                marginSaved
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100"
              }`}
            >
              {marginSaved ? <Check size={12} className="text-emerald-700" /> : <Save size={12} />}
              <span>{marginSaved ? "Saved" : savingMargin ? "Saving..." : "Save"}</span>
            </button>
          </div>
        </div>

        {/* Export Button */}
        <div>
          <button
            onClick={handleExport}
            disabled={!rows || rows.length === 0}
            className="flex items-center gap-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white px-4 py-2 text-xs font-bold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <FileSpreadsheet size={15} className="text-emerald-400" />
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="py-12 flex justify-center">
          <Spinner />
        </div>
      )}

      {!loading && rows && (
        <>
          {/* ── Summary KPI Bento Cards ── */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Warung Card (Forest Green Accent) */}
            <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-4.5 backdrop-blur-md shadow-xs border-l-4 border-l-warung">
              <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                <span className="text-[11px] font-bold uppercase tracking-wider text-warung">
                  Warung Grocery
                </span>
                <span className="px-2 py-0.5 rounded-full bg-warung/10 text-warung text-[10px] font-bold font-mono">
                  {marginPct}% margin
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3">
                <ReportKpi
                  label="Revenue"
                  value={formatIDR(totalWarungOmset)}
                  sub={`avg ${formatIDR(avgHarian)}/d`}
                />
                <ReportKpi
                  label={`Profit (${marginPct}%)`}
                  value={formatIDR(labaWarung)}
                  accent="warung"
                />
                <ReportKpi
                  label="Expenses"
                  value={formatIDR(totalWarungExpense)}
                  muted
                />
              </div>
            </div>

            {/* Konter Card (Terracotta Accent) */}
            <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-4.5 backdrop-blur-md shadow-xs border-l-4 border-l-konter">
              <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                <span className="text-[11px] font-bold uppercase tracking-wider text-konter">
                  Konter Digital
                </span>
                <span className="px-2 py-0.5 rounded-full bg-konter/10 text-konter text-[10px] font-bold font-mono">
                  {totalKonterTx} tx
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3">
                <ReportKpi
                  label="Revenue"
                  value={formatIDR(totalKonterOmset)}
                  sub={`${totalKonterTx} completed`}
                />
                <ReportKpi
                  label="Net Profit"
                  value={formatIDR(totalKonterLaba)}
                  accent="konter"
                />
                <ReportKpi
                  label="Expenses"
                  value={formatIDR(totalKonterExpense)}
                  muted
                />
              </div>
            </div>

            {/* Combined Card (Charcoal Accent) */}
            <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-4.5 backdrop-blur-md shadow-xs border-l-4 border-l-stone-900">
              <div className="flex items-center justify-between pb-2 border-b border-stone-100">
                <span className="text-[11px] font-bold uppercase tracking-wider text-stone-900">
                  Combined Total
                </span>
                <span className="text-[11px] font-medium text-stone-400">
                  Store net
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3">
                <ReportKpi
                  label="Total Profit"
                  value={formatIDR(totalLaba)}
                  accent="emerald"
                  large
                />
                <ReportKpi
                  label="Withdrawn"
                  value={formatIDR(totalSetoran)}
                  sub={totalSetoran > 0 ? "owner vault" : "none yet"}
                />
                <ReportKpi
                  label="In Transit"
                  value={transitHeld != null ? formatIDR(transitHeld) : "—"}
                  sub="pending deposit"
                  muted
                />
              </div>
            </div>
          </div>

          {/* ── Dual Cash Flow Bento Cards ── */}
          {rows.length === 0 ? (
            <div className="py-12 bg-white/70 rounded-2xl border border-stone-200/70 p-6 text-center">
              <EmptyState message="No transaction or shift data recorded for this month." />
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* WARUNG CASH BOOK */}
              <BentoCard variant="frosted" padding="none" className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-stone-200/70 bg-stone-50/70 px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-warung" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-warung">
                      Warung — Grocery Cash Flow
                    </h2>
                  </div>
                  <span className="text-[11px] text-stone-400 font-medium">Shift physical drawer</span>
                </div>

                {warungCashBook.length > 0 && (
                  <div className="border-b border-stone-200/70 bg-stone-50/30 p-4 space-y-1.5 text-xs">
                    <CashSummaryRow label="OPENING BALANCE" value={warungCashOpeningBulan} highlight="neutral" />
                    <CashSummaryRow label="Income (Revenue)" value={totalWarungIn} highlight="plus" />
                    <CashSummaryRow label="− Expenses" value={totalWarungOut} highlight="minus" />
                    <div className="mt-2 border-t border-stone-200 pt-2 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-stone-700">
                        = Closing Balance
                      </span>
                      <span className="font-mono font-bold text-sm text-stone-900">
                        {formatIDR(warungCashClosingBulan ?? 0)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto max-h-[500px]">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-stone-100/90 backdrop-blur-xs z-10 border-b border-stone-200/80">
                      <tr className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                        <th className="py-2.5 pl-4 pr-2">Date</th>
                        <th className="py-2.5 px-2 text-right">Opening</th>
                        <th className="py-2.5 px-2 text-right">Revenue</th>
                        <th className="py-2.5 px-2 text-right">Expenses</th>
                        <th className="py-2.5 pr-4 pl-2 text-right">Closing</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {warungCashWeekCalcs.map((wk) => (
                        <React.Fragment key={wk.wi}>
                          <tr className="bg-stone-200/40">
                            <td colSpan={5} className="py-1.5 pl-4 text-[10px] font-bold uppercase tracking-widest text-stone-600">
                              Week {wk.wi + 1} ({WEEK_RANGES[wk.wi]})
                            </td>
                          </tr>
                          {wk.rows.map((r) => {
                            const dn = dayNum(r.day);
                            const active = r.cash_in > 0 || r.cash_out > 0;
                            return (
                              <tr
                                key={r.day}
                                className={`transition-colors ${
                                  active ? "hover:bg-stone-50 text-stone-800" : "text-stone-300 opacity-60"
                                }`}
                              >
                                <td className="py-1.5 pl-4 pr-2 font-mono text-stone-500">{dn}</td>
                                <td className="py-1.5 px-2 text-right font-mono text-stone-500">
                                  {formatIDR(r.opening)}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-medium text-stone-900">
                                  {active && r.cash_in > 0 ? formatIDR(r.cash_in) : "—"}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono text-amber-700">
                                  {active && r.cash_out > 0 ? formatIDR(r.cash_out) : "—"}
                                </td>
                                <td className="py-1.5 pr-4 pl-2 text-right font-mono font-semibold text-stone-900">
                                  {formatIDR(r.closing)}
                                </td>
                              </tr>
                            );
                          })}
                          {wk.rows.length > 0 && (
                            <tr className="bg-stone-50/70 border-t border-stone-200 font-semibold text-[11px]">
                              <td className="py-1.5 pl-4 text-[10px] uppercase tracking-wider text-stone-500 font-bold">
                                Sum W{wk.wi + 1}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono text-stone-400">
                                {formatIDR(wk.opening)}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono text-stone-900">
                                {wk.cash_in > 0 ? formatIDR(wk.cash_in) : "—"}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono text-amber-700">
                                {wk.cash_out > 0 ? formatIDR(wk.cash_out) : "—"}
                              </td>
                              <td className="py-1.5 pr-4 pl-2 text-right font-mono font-bold text-stone-900">
                                {formatIDR(wk.closing)}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                    </tbody>
                    <tfoot className="sticky bottom-0 bg-stone-100 border-t-2 border-stone-300 font-bold">
                      <tr>
                        <td className="py-2.5 pl-4 text-[10px] uppercase tracking-wider text-stone-700">
                          Total Warung
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-xs text-stone-500">
                          {formatIDR(warungCashOpeningBulan)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-xs text-stone-900">
                          {formatIDR(totalWarungIn)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-xs text-amber-700">
                          {formatIDR(totalWarungOut)}
                        </td>
                        <td className="py-2.5 pr-4 pl-2 text-right font-mono text-xs text-warung">
                          {formatIDR(warungCashClosingBulan ?? 0)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </BentoCard>

              {/* KONTER CASH BOOK */}
              <BentoCard variant="frosted" padding="none" className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-stone-200/70 bg-stone-50/70 px-5 py-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-konter" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-konter">
                      Konter — Digital Services
                    </h2>
                  </div>
                  <span className="text-[11px] text-stone-400 font-medium">Digital transaction margins</span>
                </div>

                {cashBook.length > 0 && (
                  <div className="border-b border-stone-200/70 bg-stone-50/30 p-4 space-y-1.5 text-xs">
                    <CashSummaryRow label="TOTAL REVENUE" value={totalKonterIn} highlight="plus" />
                    <CashSummaryRow label="− TOTAL EXPENSES" value={totalKonterOut} highlight="minus" />
                    <div className="mt-2 border-t border-stone-200 pt-2 flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-stone-700">
                        = Total Konter Profit
                      </span>
                      <span className="font-mono font-bold text-sm text-konter">
                        {formatIDR(totalKonterLaba)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto max-h-[500px]">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="sticky top-0 bg-stone-100/90 backdrop-blur-xs z-10 border-b border-stone-200/80">
                      <tr className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                        <th className="py-2.5 pl-4 pr-2">Date</th>
                        <th className="py-2.5 px-2 text-right">Revenue</th>
                        <th className="py-2.5 px-2 text-right">Expenses</th>
                        <th className="py-2.5 pr-4 pl-2 text-right">Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {cashWeekCalcs.map((wk) => {
                        const wkLaba = wk.rows.reduce((s, r) => s + r.opening, 0);
                        return (
                          <React.Fragment key={wk.wi}>
                            <tr className="bg-stone-200/40">
                              <td colSpan={4} className="py-1.5 pl-4 text-[10px] font-bold uppercase tracking-widest text-stone-600">
                                Week {wk.wi + 1} ({WEEK_RANGES[wk.wi]})
                              </td>
                            </tr>
                            {wk.rows.map((r) => {
                              const dn = dayNum(r.day);
                              const active = r.cash_in > 0 || r.cash_out > 0 || r.opening > 0;
                              return (
                                <tr
                                  key={r.day}
                                  className={`transition-colors ${
                                    active ? "hover:bg-stone-50 text-stone-800" : "text-stone-300 opacity-60"
                                  }`}
                                >
                                  <td className="py-1.5 pl-4 pr-2 font-mono text-stone-500">{dn}</td>
                                  <td className="py-1.5 px-2 text-right font-mono font-medium text-stone-900">
                                    {active && r.cash_in > 0 ? formatIDR(r.cash_in) : "—"}
                                  </td>
                                  <td className="py-1.5 px-2 text-right font-mono text-amber-700">
                                    {active && r.cash_out > 0 ? formatIDR(r.cash_out) : "—"}
                                  </td>
                                  <td className="py-1.5 pr-4 pl-2 text-right font-mono font-semibold text-konter">
                                    {active && r.opening > 0 ? formatIDR(r.opening) : "—"}
                                  </td>
                                </tr>
                              );
                            })}
                            {wk.rows.length > 0 && (
                              <tr className="bg-stone-50/70 border-t border-stone-200 font-semibold text-[11px]">
                                <td className="py-1.5 pl-4 text-[10px] uppercase tracking-wider text-stone-500 font-bold">
                                  Sum W{wk.wi + 1}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono text-stone-900">
                                  {wk.cash_in > 0 ? formatIDR(wk.cash_in) : "—"}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono text-amber-700">
                                  {wk.cash_out > 0 ? formatIDR(wk.cash_out) : "—"}
                                </td>
                                <td className="py-1.5 pr-4 pl-2 text-right font-mono font-bold text-konter">
                                  {wkLaba > 0 ? formatIDR(wkLaba) : "—"}
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                    <tfoot className="sticky bottom-0 bg-stone-100 border-t-2 border-stone-300 font-bold">
                      <tr>
                        <td className="py-2.5 pl-4 text-[10px] uppercase tracking-wider text-stone-700">
                          Total Konter
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-xs text-stone-900">
                          {formatIDR(totalKonterIn)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono text-xs text-amber-700">
                          {formatIDR(totalKonterOut)}
                        </td>
                        <td className="py-2.5 pr-4 pl-2 text-right font-mono text-xs text-konter">
                          {formatIDR(totalKonterLaba)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </BentoCard>
            </div>
          )}

          {/* ── Total Profit Spotlight Card ── */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-2xl border border-stone-200/80 bg-white/80 p-5 backdrop-blur-md shadow-xs">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400">
                Total Store Net Profit
              </p>
              <p className="text-xs text-stone-500 mt-0.5">
                Warung grocery margin ({marginPct}%) + Konter digital net margins for {MONTHS[month - 1]} {year}
              </p>
            </div>
            <div className="text-right">
              <span className="font-mono text-2xl sm:text-3xl font-bold tracking-tight text-emerald-700">
                {formatIDR(totalLaba)}
              </span>
            </div>
          </div>

          {/* ── Optional Cash Reconciliation Drawer ── */}
          <div className="rounded-2xl border border-stone-200/80 bg-white/80 backdrop-blur-md shadow-xs overflow-hidden">
            <button
              onClick={() => setShowRecon((v) => !v)}
              className="flex w-full items-center justify-between p-4 text-left hover:bg-stone-50/70 transition-colors"
            >
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-stone-800">
                  Cash Reconciliation Fields
                </span>
                <span className="text-[11px] text-stone-400 ml-2">
                  (optional · exported into legacy accounting spreadsheets)
                </span>
              </div>
              <div className="h-6 w-6 rounded-lg bg-stone-100 flex items-center justify-center text-stone-600">
                {showRecon ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </div>
            </button>

            {showRecon && (
              <div className="border-t border-stone-100 p-4 space-y-3 bg-stone-50/40">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {(
                    [
                      { key: "setoran", label: "Setoran" },
                      { key: "bpk", label: "BPK" },
                      { key: "karyawan", label: "Karyawan" },
                      { key: "pinjaman", label: "Pinjaman" },
                      { key: "sisa", label: "Sisa" },
                      { key: "setbpk", label: "SETBPK" },
                      { key: "tf", label: "Transfer" },
                      { key: "kary2", label: "Karyawan 2" },
                      { key: "sisa2", label: "Sisa 2" },
                    ] as { key: keyof ReconData; label: string }[]
                  ).map(({ key, label }) => (
                    <label key={key} className="block">
                      <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                        {label}
                      </span>
                      <input
                        type="number"
                        value={(recon[key] as number) || ""}
                        onChange={(e) => setReconField(key, Number(e.target.value))}
                        className="w-full rounded-xl border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-mono font-semibold text-stone-800 focus:border-stone-900 focus:outline-none"
                      />
                    </label>
                  ))}
                </div>
                <div>
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-500">
                      Additional Reconciliation Notes
                    </span>
                    <input
                      value={recon.catatan}
                      onChange={(e) => setReconField("catatan", e.target.value)}
                      placeholder="e.g. Catatan penyesuaian kas bulan ini"
                      className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 focus:border-stone-900 focus:outline-none"
                    />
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

// ── Sub-components ──────────────────────────────────────────────────────────

function CashSummaryRow({
  label,
  value,
  highlight,
}: {
  label: string;
  value: number;
  highlight: "plus" | "minus" | "neutral";
}) {
  const valColor =
    highlight === "plus"
      ? "text-stone-900 font-semibold"
      : highlight === "minus"
      ? "text-amber-700 font-semibold"
      : "text-stone-700 font-medium";
  const prefix = highlight === "plus" ? "+" : highlight === "minus" ? "−" : "";
  return (
    <div className="flex items-baseline justify-between">
      <span className="text-[11px] text-stone-500 font-medium">{label}</span>
      <span className={`font-mono text-xs tabular-nums ${valColor}`}>
        {prefix}{formatIDR(value)}
      </span>
    </div>
  );
}

function ReportKpi({
  label,
  value,
  sub,
  accent,
  muted,
  large,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: "warung" | "konter" | "emerald";
  muted?: boolean;
  large?: boolean;
}) {
  const accentColor =
    accent === "warung"
      ? "text-warung"
      : accent === "konter"
      ? "text-konter"
      : accent === "emerald"
      ? "text-emerald-700"
      : muted
      ? "text-stone-400"
      : "text-stone-900";

  return (
    <div className="flex sm:flex-col justify-between sm:justify-start items-baseline sm:items-start gap-1 py-1 sm:py-0 border-b border-stone-100/70 sm:border-0 last:border-0">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
          {label}
        </p>
        {sub && <p className="text-[10px] text-stone-400 mt-0.5 font-medium hidden sm:block">{sub}</p>}
      </div>
      <div className="text-right sm:text-left">
        <p className={`font-mono font-bold leading-tight ${large ? "text-base sm:text-lg" : "text-xs sm:text-sm"} ${accentColor}`}>
          {value}
        </p>
        {sub && <p className="text-[10px] text-stone-400 mt-0.5 font-medium sm:hidden">{sub}</p>}
      </div>
    </div>
  );
}
