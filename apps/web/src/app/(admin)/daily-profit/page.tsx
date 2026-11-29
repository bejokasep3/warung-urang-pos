"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Building2,
  Store,
  TrendingUp,
  ShoppingBag,
  Smartphone,
  Wallet,
  ArrowUpRight,
} from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard,
  PillTabs,
  StatusPill,
  Spinner,
  EmptyState,
  RapportChartTooltip,
  RAPPORT_CHART_COLORS,
  formatShortIDR,
} from "@/components/ui";

type BranchMeta = {
  id: string;
  name: string;
  code: string;
  warung_margin_pct: number;
};

type RevenueDayRow = {
  day: string;
  revenue: number;
  net_profit: number;
  tx_count: number;
};

type KonterTxItem = {
  product_name: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
};

type KonterTxRow = {
  id: string;
  branch_id: string | null;
  created_at: string;
  total: number;
  payment_method: string;
  note: string | null;
  profiles: { display_name: string } | null;
  branches: { name: string } | null;
  source_wallet: { name: string } | null;
  transaction_items: KonterTxItem[];
};

type ShiftDayRow = {
  id: string;
  branch_id: string | null;
  started_at: string;
  ended_at: string | null;
  opening_cash_warung: number;
  closing_cash_warung: number | null;
  expense_warung: number;
  expense_konter: number;
  profiles: { display_name: string } | null;
  branches: { name: string } | null;
};

type SetoranDayRow = {
  id: string;
  branch_id: string | null;
  amount: number;
  note: string | null;
  occurred_at: string;
  status: string;
  branches: { name: string } | null;
};

const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function todayJakartaStr(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

function shiftDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function dayBoundsJakarta(dateStr: string): [Date, Date] {
  const from = new Date(`${dateStr}T00:00:00+07:00`);
  const to = new Date(`${shiftDateStr(dateStr, 1)}T00:00:00+07:00`);
  return [from, to];
}

function monthBoundsJakarta(dateStr: string): [Date, Date] {
  const [y, m] = dateStr.split("-").map(Number);
  const ymStart = `${y}-${String(m).padStart(2, "0")}-01`;
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const ymNext = `${nextY}-${String(nextM).padStart(2, "0")}-01`;

  const today = todayJakartaStr();
  const tomorrow = shiftDateStr(today, 1);
  const clampedEnd = ymNext > tomorrow ? tomorrow : ymNext;
  const safeEnd = clampedEnd <= ymStart ? shiftDateStr(ymStart, 1) : clampedEnd;

  return [
    new Date(`${ymStart}T00:00:00+07:00`),
    new Date(`${safeEnd}T00:00:00+07:00`),
  ];
}

function fmtDateHeading(dateStr: string): string {
  const dt = new Date(`${dateStr}T00:00:00+07:00`);
  return dt.toLocaleDateString("en-US", {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  });
}

function fmtTimeJakarta(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  });
}

export default function DailyProfitPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[60vh] items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <DailyProfitContent />
    </Suspense>
  );
}

function DailyProfitContent() {
  const searchParams = useSearchParams();
  const { branches, branchId, setBranchId, viewAllBranches, setViewAllBranches, isSuper, ready } = useBranch();
  const isGlobal = isSuper && viewAllBranches;

  const initialDate = useMemo(() => {
    const param = searchParams.get("date");
    const today = todayJakartaStr();
    if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && param <= today) {
      return param;
    }
    return today;
  }, [searchParams]);

  const [selectedDate, setSelectedDate] = useState<string>(initialDate);
  const [detailTab, setDetailTab] = useState<"konter" | "warung" | "month">("konter");
  const [loading, setLoading] = useState<boolean>(true);
  const [branchMetas, setBranchMetas] = useState<BranchMeta[]>([]);
  const [monthSeries, setMonthSeries] = useState<RevenueDayRow[]>([]);
  const [konterTxs, setKonterTxs] = useState<KonterTxRow[]>([]);
  const [shiftsDay, setShiftsDay] = useState<ShiftDayRow[]>([]);
  const [setoranDay, setSetoranDay] = useState<SetoranDayRow[]>([]);

  const todayStr = todayJakartaStr();
  const yesterdayStr = shiftDateStr(todayStr, -1);
  const selectedMonthKey = selectedDate.slice(0, 7);

  const load = useCallback(async () => {
    if (!ready) return;
    if (!isGlobal && !branchId) return;

    setLoading(true);
    const sb = supabase();
    const [dayFrom, dayTo] = dayBoundsJakarta(selectedDate);
    const [monthFrom, monthTo] = monthBoundsJakarta(selectedDate);
    const branchArg = isGlobal ? {} : { p_branch_id: branchId! };

    let branchQuery = sb
      .from("branches")
      .select("id, name, code, warung_margin_pct")
      .order("name");
    if (!isGlobal && branchId) {
      branchQuery = branchQuery.eq("id", branchId);
    }

    let txQuery = sb
      .from("transactions")
      .select(
        "id, branch_id, created_at, total, payment_method, note, profiles(display_name), branches(name), source_wallet:deposit_sources(name), transaction_items(product_name, qty, unit_price, unit_cost)"
      )
      .eq("status", "confirmed")
      .eq("segment", "konter")
      .gte("created_at", dayFrom.toISOString())
      .lt("created_at", dayTo.toISOString())
      .order("created_at", { ascending: false });
    if (!isGlobal && branchId) {
      txQuery = txQuery.eq("branch_id", branchId);
    }

    let shiftQuery = sb
      .from("shifts")
      .select(
        "id, branch_id, started_at, ended_at, opening_cash_warung, closing_cash_warung, expense_warung, expense_konter, profiles(display_name), branches(name)"
      )
      .eq("status", "closed")
      .gte("started_at", dayFrom.toISOString())
      .lt("started_at", dayTo.toISOString())
      .order("started_at", { ascending: false });
    if (!isGlobal && branchId) {
      shiftQuery = shiftQuery.eq("branch_id", branchId);
    }

    let setoranQuery = sb
      .from("setoran")
      .select("id, branch_id, amount, note, occurred_at, status, branches(name)")
      .eq("segment", "warung")
      .gte("occurred_at", dayFrom.toISOString())
      .lt("occurred_at", dayTo.toISOString())
      .order("occurred_at", { ascending: false });
    if (!isGlobal && branchId) {
      setoranQuery = setoranQuery.eq("branch_id", branchId);
    }

    const [branchRes, seriesRes, txRes, shiftRes, setoranRes] = await Promise.all([
      branchQuery,
      sb.rpc("revenue_series", {
        p_from: monthFrom.toISOString(),
        p_to: monthTo.toISOString(),
        ...branchArg,
      }),
      txQuery,
      shiftQuery,
      setoranQuery,
    ]);

    setBranchMetas((branchRes.data as unknown as BranchMeta[]) ?? []);
    setMonthSeries((seriesRes.data as RevenueDayRow[]) ?? []);
    setKonterTxs((txRes.data as unknown as KonterTxRow[]) ?? []);
    setShiftsDay((shiftRes.data as unknown as ShiftDayRow[]) ?? []);
    setSetoranDay((setoranRes.data as unknown as SetoranDayRow[]) ?? []);
    setLoading(false);
  }, [ready, isGlobal, branchId, selectedDate]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  // ── Derived calculations for selectedDate ──
  const konterComputed = useMemo(() => {
    let revenue = 0;
    let cost = 0;
    let profit = 0;
    const byPayment = new Map<string, { count: number; revenue: number; profit: number }>();
    const items: Array<KonterTxRow & { txRev: number; txCost: number; txProfit: number }> = [];

    for (const tx of konterTxs) {
      const txRev = Number(tx.total) || 0;
      const txCost = (tx.transaction_items ?? []).reduce(
        (s, it) => s + Number(it.unit_cost) * Number(it.qty),
        0
      );
      const txProfit = (tx.transaction_items ?? []).reduce(
        (s, it) => s + (Number(it.unit_price) - Number(it.unit_cost)) * Number(it.qty),
        0
      );
      revenue += txRev;
      cost += txCost;
      profit += txProfit;

      const payKey = tx.source_wallet?.name
        ? `${tx.payment_method.toUpperCase()} · ${tx.source_wallet.name}`
        : tx.payment_method.toUpperCase();
      const prev = byPayment.get(payKey) ?? { count: 0, revenue: 0, profit: 0 };
      prev.count += 1;
      prev.revenue += txRev;
      prev.profit += txProfit;
      byPayment.set(payKey, prev);

      items.push({ ...tx, txRev, txCost, txProfit });
    }

    const marginPct = revenue > 0 ? (profit / revenue) * 100 : 0;
    const avgProfitPerTx = konterTxs.length > 0 ? profit / konterTxs.length : 0;
    const paymentBreakdown = [...byPayment.entries()]
      .map(([label, v]) => ({ label, ...v }))
      .sort((a, b) => b.profit - a.profit);

    return { items, revenue, cost, profit, marginPct, avgProfitPerTx, paymentBreakdown };
  }, [konterTxs]);

  const warungComputed = useMemo(() => {
    const byBranch = new Map<
      string,
      {
        id: string;
        name: string;
        marginPct: number;
        kasDelta: number;
        setoran: number;
        revenue: number;
        profit: number;
        expenseWarung: number;
        expenseKonter: number;
        shiftCount: number;
      }
    >();

    for (const b of branchMetas) {
      byBranch.set(b.id, {
        id: b.id,
        name: b.name,
        marginPct: Number(b.warung_margin_pct ?? 13),
        kasDelta: 0,
        setoran: 0,
        revenue: 0,
        profit: 0,
        expenseWarung: 0,
        expenseKonter: 0,
        shiftCount: 0,
      });
    }

    for (const sh of shiftsDay) {
      const bid = sh.branch_id ?? "unknown";
      const cur = byBranch.get(bid) ?? {
        id: bid,
        name: sh.branches?.name ?? "Branch",
        marginPct: 13,
        kasDelta: 0,
        setoran: 0,
        revenue: 0,
        profit: 0,
        expenseWarung: 0,
        expenseKonter: 0,
        shiftCount: 0,
      };
      cur.kasDelta += Number(sh.closing_cash_warung ?? 0) - Number(sh.opening_cash_warung ?? 0);
      cur.expenseWarung += Number(sh.expense_warung ?? 0);
      cur.expenseKonter += Number(sh.expense_konter ?? 0);
      cur.shiftCount += 1;
      byBranch.set(bid, cur);
    }

    for (const st of setoranDay) {
      const bid = st.branch_id ?? "unknown";
      const cur = byBranch.get(bid) ?? {
        id: bid,
        name: st.branches?.name ?? "Branch",
        marginPct: 13,
        kasDelta: 0,
        setoran: 0,
        revenue: 0,
        profit: 0,
        expenseWarung: 0,
        expenseKonter: 0,
        shiftCount: 0,
      };
      cur.setoran += Number(st.amount ?? 0);
      byBranch.set(bid, cur);
    }

    let totalKasDelta = 0;
    let totalSetoran = 0;
    let totalRevenue = 0;
    let totalProfit = 0;
    let totalExpenseWarung = 0;
    let totalExpenseKonter = 0;

    const branchRows = [...byBranch.values()].map((row) => {
      const rev = row.kasDelta + row.setoran;
      const prof = rev * (row.marginPct / 100);
      totalKasDelta += row.kasDelta;
      totalSetoran += row.setoran;
      totalRevenue += rev;
      totalProfit += prof;
      totalExpenseWarung += row.expenseWarung;
      totalExpenseKonter += row.expenseKonter;
      return { ...row, revenue: rev, profit: prof };
    });

    const effectiveMarginPct =
      totalRevenue > 0
        ? (totalProfit / totalRevenue) * 100
        : branchMetas[0]?.warung_margin_pct ?? 13;

    return {
      branchRows,
      kasDelta: totalKasDelta,
      setoran: totalSetoran,
      revenue: totalRevenue,
      profit: totalProfit,
      effectiveMarginPct,
      expenseWarung: totalExpenseWarung,
      expenseKonter: totalExpenseKonter,
    };
  }, [branchMetas, shiftsDay, setoranDay]);

  const totalDayRevenue = warungComputed.revenue + konterComputed.revenue;
  const totalDayProfit = warungComputed.profit + konterComputed.profit;
  const overallMarginPct = totalDayRevenue > 0 ? (totalDayProfit / totalDayRevenue) * 100 : 0;

  const warungSharePct =
    totalDayProfit > 0 ? Math.round((warungComputed.profit / totalDayProfit) * 100) : 50;
  const konterSharePct = totalDayProfit > 0 ? Math.max(0, 100 - warungSharePct) : 50;

  const monthStats = useMemo(() => {
    const totalMonthProfit = monthSeries.reduce((s, r) => s + Number(r.net_profit), 0);
    const totalMonthRevenue = monthSeries.reduce((s, r) => s + Number(r.revenue), 0);
    const activeDays = monthSeries.filter(
      (r) => Number(r.revenue) > 0 || Number(r.net_profit) > 0
    ).length;
    const avgDailyProfit = activeDays > 0 ? totalMonthProfit / activeDays : 0;
    const bestDay = monthSeries.reduce<RevenueDayRow | null>(
      (best, r) => (!best || Number(r.net_profit) > Number(best.net_profit) ? r : best),
      null
    );
    return { totalMonthProfit, totalMonthRevenue, activeDays, avgDailyProfit, bestDay };
  }, [monthSeries]);

  const currentBranchName = branches.find((b) => b.id === branchId)?.name ?? "Branch";
  const [selYear, selMonth] = selectedMonthKey.split("-").map(Number);
  const monthLabel = `${MONTHS_EN[(selMonth || 1) - 1]} ${selYear}`;

  const canGoNext = selectedDate < todayStr;

  function stepDate(delta: number) {
    const next = shiftDateStr(selectedDate, delta);
    if (next > todayStr) return;
    setSelectedDate(next);
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* ── Top Bar: Title + Branch Context + Date Picker Controls ── */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
              Daily Profit Detail
            </h1>
            {isSuper && !isGlobal && (
              <button
                type="button"
                onClick={() => setViewAllBranches(true)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] border border-border-hairline text-xs font-bold text-ink transition-colors cursor-pointer"
              >
                <Building2 className="w-3.5 h-3.5 text-konter" />
                <span>View All Branches</span>
              </button>
            )}
          </div>
          <p className="text-xs sm:text-sm text-ink-muted mt-1 flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">
              {isGlobal ? `All Branches (${branches.length})` : currentBranchName}
            </span>
            <span>•</span>
            <span>{fmtDateHeading(selectedDate)}</span>
            {selectedDate === todayStr && (
              <span className="px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink text-[10px] font-bold">
                Today
              </span>
            )}
          </p>
        </div>

        {/* Date Controls: Today | Yesterday | < Date Input > */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-surface-subtle p-1 rounded-full border border-border-hairline">
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                selectedDate === todayStr
                  ? "bg-ink text-white shadow-sm"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(yesterdayStr)}
              className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                selectedDate === yesterdayStr
                  ? "bg-ink text-white shadow-sm"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              Yesterday
            </button>
          </div>

          <div className="inline-flex items-center gap-1 bg-white/90 px-1.5 py-1 rounded-full border border-border-hairline shadow-2xs">
            <button
              type="button"
              onClick={() => stepDate(-1)}
              className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-black/[0.04] cursor-pointer"
              title="Previous Day"
            >
              <ChevronLeft size={14} />
            </button>
            <label className="inline-flex items-center gap-1.5 px-2 cursor-pointer">
              <Calendar size={13} className="text-ink-muted shrink-0" />
              <input
                type="date"
                value={selectedDate}
                max={todayStr}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val && val <= todayStr) setSelectedDate(val);
                }}
                aria-label="Select date"
                className="text-xs font-bold text-ink bg-transparent focus:outline-none cursor-pointer"
              />
            </label>
            <button
              type="button"
              onClick={() => stepDate(1)}
              disabled={!canGoNext}
              className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-black/[0.04] disabled:opacity-30 cursor-pointer"
              title="Next Day"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>

      {/* ── Quick Branch Filter Pills (Super Admin) ── */}
      {isSuper && branches.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setViewAllBranches(true)}
            className={`px-3 py-1 rounded-full text-xs font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
              isGlobal
                ? "bg-ink text-white shadow-xs"
                : "bg-white/80 border border-border-hairline text-ink-muted hover:text-ink"
            }`}
          >
            All Branches ({branches.length})
          </button>
          {branches.map((b) => {
            const active = !isGlobal && branchId === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setBranchId(b.id);
                  setViewAllBranches(false);
                }}
                className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
                  active
                    ? "bg-warung text-white font-bold shadow-xs"
                    : "bg-white/80 border border-border-hairline text-ink-muted hover:text-ink"
                }`}
              >
                <Store className="w-3 h-3" />
                <span>{b.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {loading && monthSeries.length === 0 ? (
        <div className="flex min-h-[50vh] items-center justify-center">
          <Spinner />
        </div>
      ) : (
        <>
          {/* ── 4 Selected-Date KPI Cards ── */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-ink text-white flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between gap-2">
                  <span>Total Net Profit</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink">
                    {overallMarginPct.toFixed(1)}% margin
                  </span>
                </div>
                <div className="text-lg font-extrabold idr-num text-ink mt-0.5">
                  {formatIDR(totalDayProfit)}
                </div>
              </div>
            </div>

            <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-warung-soft flex items-center justify-center shrink-0 text-warung">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between gap-2">
                  <span>Warung Net Profit</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink">
                    {warungComputed.effectiveMarginPct.toFixed(1)}%
                  </span>
                </div>
                <div className="text-lg font-extrabold idr-num text-warung mt-0.5">
                  {formatIDR(warungComputed.profit)}
                </div>
              </div>
            </div>

            <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-konter-soft flex items-center justify-center shrink-0 text-konter">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between gap-2">
                  <span>Konter Net Profit</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-konter-soft text-konter-ink">
                    {konterComputed.marginPct.toFixed(1)}%
                  </span>
                </div>
                <div className="text-lg font-extrabold idr-num text-konter mt-0.5">
                  {formatIDR(konterComputed.profit)}
                </div>
              </div>
            </div>

            <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-surface-subtle border border-border-hairline flex items-center justify-center shrink-0 text-ink">
                <Wallet className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between gap-2">
                  <span>Selected Day Revenue</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-soft text-ink-muted">
                    {konterTxs.length} tx · {shiftsDay.length} shift
                  </span>
                </div>
                <div className="text-lg font-extrabold idr-num text-ink mt-0.5">
                  {formatIDR(totalDayRevenue)}
                </div>
              </div>
            </div>
          </section>

          {/* ── Row 1: Warung vs Konter Selected Date Breakdown ── */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Warung Retail Card */}
            <BentoCard variant="frosted" padding="md" className="border-l-4 border-l-warung space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-warung">
                    <span className="w-2 h-2 rounded-full bg-warung" />
                    Warung Retail Profit
                  </span>
                  <p className="text-[11px] text-ink-muted mt-0.5">
                    Calculated from closed shift drawer delta + Warung setoran × branch margin %
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-warung-soft text-warung-ink font-mono text-xs font-bold shrink-0">
                  {warungComputed.effectiveMarginPct.toFixed(1)}% margin
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-2xl bg-canvas border border-black/[0.05]">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Warung Revenue
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-ink mt-0.5">
                    {formatIDR(warungComputed.revenue)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5">
                    {shiftsDay.length} closed shift{shiftsDay.length === 1 ? "" : "s"}
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-warung-soft/60 border border-warung/15">
                  <div className="text-[10px] font-bold uppercase text-warung-ink">
                    Est. Net Profit
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-warung mt-0.5">
                    {formatIDR(warungComputed.profit)}
                  </div>
                  <div className="text-[10px] text-warung-ink/80 mt-0.5">
                    {warungSharePct}% of day profit
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-canvas border border-black/[0.05] col-span-2 sm:col-span-1">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Shift Expense
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-ink mt-0.5">
                    {formatIDR(warungComputed.expenseWarung)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5">
                    Drawer + Setoran: {formatShortIDR(warungComputed.setoran)}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-black/[0.05] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-ink-muted">
                  Cash drawer delta:{" "}
                  <strong className="text-ink font-mono">{formatIDR(warungComputed.kasDelta)}</strong>
                </span>
                <span className="text-ink-muted">
                  Warung setoran:{" "}
                  <strong className="text-ink font-mono">{formatIDR(warungComputed.setoran)}</strong>
                </span>
              </div>

              {isGlobal && warungComputed.branchRows.length > 0 && (
                <div className="pt-2 border-t border-black/[0.05] space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    By Branch
                  </div>
                  {warungComputed.branchRows.map((br) => (
                    <div
                      key={br.id}
                      className="flex items-center justify-between text-xs py-1 px-2.5 rounded-xl bg-canvas/80"
                    >
                      <span className="font-semibold text-ink truncate">
                        {br.name}{" "}
                        <span className="text-[10px] font-mono text-ink-muted">
                          ({br.marginPct}%)
                        </span>
                      </span>
                      <span className="font-mono font-bold text-warung idr-num">
                        {formatIDR(br.profit)}
                        <span className="text-[10px] font-normal text-ink-muted ml-1.5">
                          / {formatShortIDR(br.revenue)}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </BentoCard>

            {/* Konter Digital Card */}
            <BentoCard variant="frosted" padding="md" className="border-l-4 border-l-konter space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-konter">
                    <span className="w-2 h-2 rounded-full bg-konter" />
                    Konter Digital Profit
                  </span>
                  <p className="text-[11px] text-ink-muted mt-0.5">
                    Exact margin from confirmed transactions (selling price − item modal cost)
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-konter-soft text-konter-ink font-mono text-xs font-bold shrink-0">
                  {konterComputed.marginPct.toFixed(1)}% margin
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-2xl bg-canvas border border-black/[0.05]">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Konter Revenue
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-ink mt-0.5">
                    {formatIDR(konterComputed.revenue)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5">
                    Cost: {formatShortIDR(konterComputed.cost)}
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-konter-soft/60 border border-konter/15">
                  <div className="text-[10px] font-bold uppercase text-konter-ink">
                    Exact Net Profit
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-konter mt-0.5">
                    {formatIDR(konterComputed.profit)}
                  </div>
                  <div className="text-[10px] text-konter-ink/80 mt-0.5">
                    {konterSharePct}% of day profit
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-canvas border border-black/[0.05] col-span-2 sm:col-span-1">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Avg Profit / Tx
                  </div>
                  <div className="text-sm sm:text-base font-extrabold idr-num text-ink mt-0.5">
                    {formatIDR(konterComputed.avgProfitPerTx)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5">
                    Shift expense: {formatShortIDR(warungComputed.expenseKonter)}
                  </div>
                </div>
              </div>

              {konterComputed.paymentBreakdown.length > 0 ? (
                <div className="pt-2 border-t border-black/[0.05] space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    Channel &amp; Wallet Profit Mix
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {konterComputed.paymentBreakdown.map((pm) => (
                      <div
                        key={pm.label}
                        className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-canvas border border-black/[0.06] text-[11px]"
                      >
                        <span className="font-bold text-ink">{pm.label}</span>
                        <span className="text-ink-muted">{pm.count}×</span>
                        <span className="font-mono font-bold text-konter">
                          +{formatIDR(pm.profit)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="pt-2 border-t border-black/[0.05] text-xs text-ink-muted">
                  No confirmed Konter transactions recorded on {selectedDate}.
                </div>
              )}
            </BentoCard>
          </section>

          {/* ── Row 2: Interactive Monthly Bar Chart (Click any day to inspect its detail) ── */}
          <BentoCard variant="frosted" padding="md" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold tracking-tight text-ink">
                  {monthLabel} Daily Net Profit — Click any bar to select date
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Highlighted bar shows{" "}
                  <strong className="text-konter font-mono">{selectedDate}</strong> · Monthly total{" "}
                  <strong className="text-ink idr-num">
                    {formatIDR(monthStats.totalMonthProfit)}
                  </strong>{" "}
                  across {monthStats.activeDays} active day{monthStats.activeDays === 1 ? "" : "s"}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {monthStats.bestDay && Number(monthStats.bestDay.net_profit) > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(monthStats.bestDay!.day)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-target-soft text-target-ink text-[11px] font-bold hover:opacity-90 cursor-pointer"
                  >
                    <span>
                      Peak: {monthStats.bestDay.day.slice(5)} ({formatShortIDR(Number(monthStats.bestDay.net_profit))})
                    </span>
                    <ArrowUpRight size={12} />
                  </button>
                )}
                <span className="px-2.5 py-1 rounded-full bg-surface-subtle text-ink font-mono text-xs font-bold">
                  Avg {formatShortIDR(monthStats.avgDailyProfit)}/day
                </span>
              </div>
            </div>

            {monthSeries.length === 0 ? (
              <EmptyState message={`No daily profit data found for ${monthLabel}.`} />
            ) : (
              <div className="h-56 w-full min-w-0 overflow-hidden">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart
                    data={monthSeries}
                    margin={{ top: 8, right: 10, left: -16, bottom: 0 }}
                    onClick={(state) => {
                      const label = state?.activeLabel;
                      if (typeof label === "string" && /^\d{4}-\d{2}-\d{2}$/.test(label) && label <= todayStr) {
                        setSelectedDate(label);
                      }
                    }}
                  >
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                      tickFormatter={(d: string) => d.slice(8)}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                      tickFormatter={(v) => formatShortIDR(v)}
                    />
                    <Tooltip
                      content={<RapportChartTooltip />}
                      cursor={{ fill: "rgba(20, 20, 20, 0.04)" }}
                    />
                    <Bar
                      dataKey="net_profit"
                      name="Net Profit"
                      radius={[8, 8, 2, 2]}
                      className="cursor-pointer"
                    >
                      {monthSeries.map((entry) => {
                        const isSelected = entry.day === selectedDate;
                        return (
                          <Cell
                            key={entry.day}
                            fill={
                              isSelected
                                ? RAPPORT_CHART_COLORS.konter
                                : RAPPORT_CHART_COLORS.warung
                            }
                            fillOpacity={isSelected ? 1 : 0.72}
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </BentoCard>

          {/* ── Row 3: Selected Date Detailed Breakdown Ledger ── */}
          <BentoCard variant="frosted" padding="none" className="overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-black/[0.06]">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-ink tracking-tight">
                  Date Detail Ledger — {selectedDate}
                </h2>
                <p className="text-[11px] text-ink-muted mt-0.5">
                  Transaction-level profit, shift drawers, or switch quickly between active days
                </p>
              </div>

              <PillTabs
                tabs={[
                  { id: "konter", label: "Konter Sales", count: konterComputed.items.length },
                  { id: "warung", label: "Shifts & Setoran", count: shiftsDay.length + setoranDay.length },
                  { id: "month", label: `${MONTHS_EN[(selMonth || 1) - 1]} Days`, count: monthSeries.length },
                ]}
                activeId={detailTab}
                onChange={(id) => setDetailTab(id as "konter" | "warung" | "month")}
              />
            </div>

            {detailTab === "konter" && (
              konterComputed.items.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    message={`No confirmed Konter transactions on ${selectedDate}.`}
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-surface-subtle/70 border-b border-black/[0.06]">
                      <tr className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                        <th className="py-2.5 pl-5 pr-3">Time &amp; Staff</th>
                        <th className="py-2.5 px-3">Items</th>
                        <th className="py-2.5 px-3">Channel</th>
                        <th className="py-2.5 px-3 text-right">Revenue</th>
                        <th className="py-2.5 px-3 text-right">Cost (Modal)</th>
                        <th className="py-2.5 pr-5 pl-3 text-right">Net Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {konterComputed.items.map((tx) => {
                        const itemNames = (tx.transaction_items ?? [])
                          .map((i) => `${i.product_name}${i.qty > 1 ? ` ×${i.qty}` : ""}`)
                          .join(", ");
                        const txMargin = tx.txRev > 0 ? (tx.txProfit / tx.txRev) * 100 : 0;
                        return (
                          <tr key={tx.id} className="hover:bg-black/[0.02] transition-colors">
                            <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                              <div className="font-mono font-bold text-ink">
                                {fmtTimeJakarta(tx.created_at)}
                              </div>
                              <div className="text-[11px] text-ink-muted">
                                {tx.profiles?.display_name ?? "Cashier"}
                                {isGlobal && tx.branches?.name ? ` · ${tx.branches.name}` : ""}
                              </div>
                            </td>
                            <td className="py-3 px-3 min-w-[180px]">
                              <div className="font-semibold text-ink">
                                {itemNames || tx.note || "Konter Transaction"}
                              </div>
                              {tx.note && itemNames && (
                                <div className="text-[11px] text-ink-muted truncate max-w-xs">
                                  {tx.note}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <StatusPill
                                tone="neutral"
                                label={
                                  tx.source_wallet?.name
                                    ? `${tx.payment_method.toUpperCase()} · ${tx.source_wallet.name}`
                                    : tx.payment_method.toUpperCase()
                                }
                              />
                            </td>
                            <td className="py-3 px-3 text-right font-mono font-semibold text-ink idr-num">
                              {formatIDR(tx.txRev)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-ink-muted idr-num">
                              {formatIDR(tx.txCost)}
                            </td>
                            <td className="py-3 pr-5 pl-3 text-right whitespace-nowrap">
                              <div
                                className={`font-mono font-extrabold idr-num ${
                                  tx.txProfit >= 0 ? "text-warung" : "text-konter"
                                }`}
                              >
                                {tx.txProfit >= 0 ? "+" : ""}
                                {formatIDR(tx.txProfit)}
                              </div>
                              <div className="text-[10px] font-mono text-ink-muted">
                                {txMargin.toFixed(1)}%
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {detailTab === "warung" && (
              shiftsDay.length === 0 && setoranDay.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    message={`No closed shifts or Warung setoran on ${selectedDate}.`}
                  />
                </div>
              ) : (
                <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                      Closed Shifts ({shiftsDay.length})
                    </div>
                    {shiftsDay.length === 0 ? (
                      <div className="p-4 rounded-2xl bg-canvas text-xs text-ink-muted">
                        No closed shifts started on {selectedDate}.
                      </div>
                    ) : (
                      shiftsDay.map((sh) => {
                        const delta =
                          Number(sh.closing_cash_warung ?? 0) - Number(sh.opening_cash_warung ?? 0);
                        return (
                          <div
                            key={sh.id}
                            className="p-3.5 rounded-2xl bg-canvas border border-black/[0.06] space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-xs text-ink">
                                {sh.profiles?.display_name ?? "Cashier"}
                                {isGlobal && sh.branches?.name ? ` · ${sh.branches.name}` : ""}
                              </span>
                              <span className="font-mono text-[11px] text-ink-muted">
                                {fmtTimeJakarta(sh.started_at)}
                                {sh.ended_at ? ` – ${fmtTimeJakarta(sh.ended_at)}` : ""}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <span className="text-ink-muted block">Warung Open</span>
                                <span className="font-mono font-semibold text-ink">
                                  {formatIDR(sh.opening_cash_warung)}
                                </span>
                              </div>
                              <div>
                                <span className="text-ink-muted block">Warung Close</span>
                                <span className="font-mono font-semibold text-ink">
                                  {formatIDR(sh.closing_cash_warung ?? 0)}
                                </span>
                              </div>
                              <div className="text-right">
                                <span className="text-ink-muted block">Cash Delta</span>
                                <span className="font-mono font-bold text-warung">
                                  {formatIDR(delta)}
                                </span>
                              </div>
                            </div>
                            {(sh.expense_warung > 0 || sh.expense_konter > 0) && (
                              <div className="pt-1.5 border-t border-black/[0.05] flex items-center justify-between text-[11px] text-ink-muted">
                                <span>Warung exp: {formatIDR(sh.expense_warung)}</span>
                                <span>Konter exp: {formatIDR(sh.expense_konter)}</span>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                      Warung Setoran ({setoranDay.length})
                    </div>
                    {setoranDay.length === 0 ? (
                      <div className="p-4 rounded-2xl bg-canvas text-xs text-ink-muted">
                        No Warung setoran logged on {selectedDate}.
                      </div>
                    ) : (
                      setoranDay.map((st) => (
                        <div
                          key={st.id}
                          className="p-3.5 rounded-2xl bg-canvas border border-black/[0.06] flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-ink">
                                {fmtTimeJakarta(st.occurred_at)}
                              </span>
                              <StatusPill
                                status={st.status === "deposited" ? "completed" : "open_amount"}
                                label={st.status}
                              />
                            </div>
                            <div className="text-[11px] text-ink-muted truncate mt-1">
                              {st.note || "Warung deposit"}
                              {isGlobal && st.branches?.name ? ` · ${st.branches.name}` : ""}
                            </div>
                          </div>
                          <div className="font-mono font-extrabold text-sm text-warung idr-num shrink-0">
                            {formatIDR(st.amount)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )
            )}

            {detailTab === "month" && (
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="sticky top-0 bg-surface-subtle border-b border-black/[0.06]">
                    <tr className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                      <th className="py-2.5 pl-5 pr-3">Date</th>
                      <th className="py-2.5 px-3 text-right">Konter Tx</th>
                      <th className="py-2.5 px-3 text-right">Total Revenue</th>
                      <th className="py-2.5 pr-5 pl-3 text-right">Total Net Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {[...monthSeries].reverse().map((r) => {
                      const isSel = r.day === selectedDate;
                      return (
                        <tr
                          key={r.day}
                          onClick={() => setSelectedDate(r.day)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? "bg-konter-soft/50 font-bold"
                              : "hover:bg-black/[0.02]"
                          }`}
                        >
                          <td className="py-2.5 pl-5 pr-3 font-mono text-ink flex items-center gap-2">
                            <span>{r.day}</span>
                            {isSel && (
                              <span className="px-2 py-0.5 rounded-full bg-konter text-white text-[10px] font-sans font-bold">
                                Selected
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-ink-muted">
                            {r.tx_count}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-ink idr-num">
                            {formatIDR(r.revenue)}
                          </td>
                          <td className="py-2.5 pr-5 pl-3 text-right font-mono font-bold text-warung idr-num">
                            {formatIDR(r.net_profit)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </BentoCard>
        </>
      )}
    </div>
  );
}
