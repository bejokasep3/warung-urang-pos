"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import {
  BentoCard,
  KpiStrip,
  StatusPill,
  Spinner,
  formatShortIDR,
  RapportChartTooltip,
  RAPPORT_CHART_COLORS,
} from "@/components/ui";
import {
  X,
  TrendingUp,
  Store,
  Wallet,
  ShoppingBag,
  Smartphone,
  Trophy,
  Building2,
  Shield,
  ArrowRight,
} from "lucide-react";

type BranchRow = {
  branch_id: string;
  branch_name: string;
  branch_code: string;
  revenue: number;
  net_profit: number;
  tx_count: number;
  warung_revenue: number;
  konter_revenue: number;
  active_shift_count: number;
  wallet_balance: number;
  pending_count: number;
  active_days: number;
};

type RevenueRow = { day: string; revenue: number; net_profit: number; tx_count: number };
type SegRow = { segment: string; revenue: number; net_profit: number; tx_count: number };
type LeaderboardRow = {
  staff_id: string;
  display_name: string;
  shift_count: number;
  total_sales: number;
  total_tx: number;
  total_minutes: number;
};

type DrilldownData = {
  series: RevenueRow[];
  leaderboard: LeaderboardRow[];
};

const LOW_WALLET_THRESHOLD = 50_000;

function avgHarian(b: BranchRow): number {
  return Number(b.active_days) > 0 ? Number(b.revenue) / Number(b.active_days) : 0;
}

export default function OwnerPage() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  const thirtyDaysAgo = new Date(now);
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 29);
  thirtyDaysAgo.setHours(0, 0, 0, 0);

  const monthLabel = now.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
  const daysElapsed = Math.max(1, now.getDate());

  const [branches, setBranches] = useState<BranchRow[] | null>(null);
  const [globalSeries, setGlobalSeries] = useState<RevenueRow[]>([]);
  const [globalSegs, setGlobalSegs] = useState<SegRow[]>([]);
  const [globalLeaderboard, setGlobalLeaderboard] = useState<LeaderboardRow[]>([]);
  const [drilldownBranch, setDrilldownBranch] = useState<BranchRow | null>(null);
  const [drilldownData, setDrilldownData] = useState<DrilldownData | null>(null);
  const [drilldownLoading, setDrilldownLoading] = useState(false);

  const load = useCallback(async () => {
    const sb = supabase();
    const [bRes, sRes, segRes, lbRes] = await Promise.all([
      sb.rpc("branch_overview", {
        p_from: monthStart.toISOString(),
        p_to: tomorrow.toISOString(),
      }),
      sb.rpc("revenue_series", {
        p_from: thirtyDaysAgo.toISOString(),
        p_to: tomorrow.toISOString(),
      }),
      sb.rpc("segment_summary", {
        p_from: monthStart.toISOString(),
        p_to: tomorrow.toISOString(),
      }),
      sb.rpc("shift_leaderboard", {
        p_from: monthStart.toISOString(),
        p_to: tomorrow.toISOString(),
      }),
    ]);
    setBranches((bRes.data as BranchRow[]) ?? []);
    setGlobalSeries((sRes.data as RevenueRow[]) ?? []);
    setGlobalSegs((segRes.data as SegRow[]) ?? []);
    setGlobalLeaderboard((lbRes.data as LeaderboardRow[]) ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openDrilldown = useCallback(
    async (branch: BranchRow) => {
      setDrilldownBranch(branch);
      setDrilldownData(null);
      setDrilldownLoading(true);
      const sb = supabase();
      const [sRes, lbRes] = await Promise.all([
        sb.rpc("revenue_series", {
          p_from: thirtyDaysAgo.toISOString(),
          p_to: tomorrow.toISOString(),
          p_branch_id: branch.branch_id,
        }),
        sb.rpc("shift_leaderboard", {
          p_from: monthStart.toISOString(),
          p_to: tomorrow.toISOString(),
          p_branch_id: branch.branch_id,
        }),
      ]);
      setDrilldownData({
        series: (sRes.data as RevenueRow[]) ?? [],
        leaderboard: (lbRes.data as LeaderboardRow[]) ?? [],
      });
      setDrilldownLoading(false);
    },
    [thirtyDaysAgo, tomorrow, monthStart]
  );

  const closeDrilldown = () => {
    setDrilldownBranch(null);
    setDrilldownData(null);
  };

  if (!branches) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const totalRevenue = branches.reduce((s, b) => s + Number(b.revenue), 0);
  const totalProfit = branches.reduce((s, b) => s + Number(b.net_profit), 0);
  const totalWarung = branches.reduce((s, b) => s + Number(b.warung_revenue), 0);
  const totalKonter = branches.reduce((s, b) => s + Number(b.konter_revenue), 0);
  const totalPending = branches.reduce((s, b) => s + Number(b.pending_count), 0);
  const avgDaily = daysElapsed > 0 ? totalRevenue / daysElapsed : 0;

  const warungPct = totalRevenue > 0 ? Math.round((totalWarung / totalRevenue) * 100) : 50;
  const konterPct = 100 - warungPct;

  const sorted = [...branches].sort((a, b) => Number(b.revenue) - Number(a.revenue));
  const topBranch = sorted[0];

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Hero Row */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
              Owner Network Overview
            </h1>
            <span className="px-3 py-1 rounded-full bg-ink text-target text-[11px] font-bold border border-target/30">
              Read-Only Global
            </span>
          </div>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Network-wide consolidation · {monthLabel} ({daysElapsed} days elapsed)
          </p>
        </div>

        {/* 3-Item KPI Strip */}
        <KpiStrip
          items={[
            {
              id: "tot-rev",
              label: "Network Revenue",
              value: formatShortIDR(totalRevenue),
              icon: <Wallet className="w-4 h-4" />,
              iconBg: "canvas",
              iconColor: "ink",
              delta: { text: `Profit ${formatShortIDR(totalProfit)}`, tone: "positive" },
            },
            {
              id: "warung-rev",
              label: "Warung Retail",
              value: formatShortIDR(totalWarung),
              icon: <ShoppingBag className="w-4 h-4" />,
              iconBg: "warung-soft",
              iconColor: "warung",
              delta: { text: `${warungPct}%`, tone: "positive" },
            },
            {
              id: "konter-rev",
              label: "Konter Digital",
              value: formatShortIDR(totalKonter),
              icon: <Smartphone className="w-4 h-4" />,
              iconBg: "konter-soft",
              iconColor: "konter",
              delta: { text: `${konterPct}%`, tone: "neutral" },
            },
          ]}
        />
      </section>

      {/* Row 1: Cross-Branch Comparison Bento Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {branches.map((b) => {
          const isTop = topBranch && b.branch_id === topBranch.branch_id && Number(b.revenue) > 0;
          const avgD = avgHarian(b);
          const walletLow = Number(b.wallet_balance) < LOW_WALLET_THRESHOLD;

          return (
            <BentoCard
              key={b.branch_id}
              variant={isTop ? "charcoal" : "frosted"}
              padding="md"
              className="flex flex-col justify-between cursor-pointer transition-transform hover:-translate-y-1"
            >
              <div onClick={() => openDrilldown(b)}>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className={`text-base font-bold ${isTop ? "text-white" : "text-ink"}`}>
                        {b.branch_name}
                      </span>
                      {isTop && (
                        <span className="flex items-center gap-0.5 rounded-full bg-target text-ink px-2 py-0.5 text-[9px] font-extrabold">
                          <TrendingUp size={9} /> TOP
                        </span>
                      )}
                    </div>
                    <span
                      className={`text-[10px] font-mono uppercase tracking-wider ${
                        isTop ? "text-white/60" : "text-ink-muted"
                      }`}
                    >
                      {b.branch_code}
                    </span>
                  </div>

                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      Number(b.active_shift_count) > 0
                        ? "bg-warung-soft text-warung-ink"
                        : "bg-black/10 text-ink-muted"
                    }`}
                  >
                    {b.active_shift_count} Active Shift
                  </span>
                </div>

                <div className="mt-4">
                  <div
                    className={`text-2xl font-extrabold idr-num ${
                      isTop ? "text-white" : "text-ink"
                    }`}
                  >
                    {formatIDR(Number(b.revenue))}
                  </div>
                  <div
                    className={`text-xs mt-0.5 ${
                      isTop ? "text-white/70" : "text-ink-muted"
                    }`}
                  >
                    Net profit: <b className="font-semibold">{formatIDR(Number(b.net_profit))}</b>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-4 pt-3 border-t border-black/[0.06]">
                  <div>
                    <span
                      className={`block text-[10px] font-bold uppercase ${
                        isTop ? "text-white/60" : "text-ink-muted"
                      }`}
                    >
                      Warung Retail
                    </span>
                    <span className="font-bold idr-num text-xs text-warung">
                      {formatShortIDR(Number(b.warung_revenue))}
                    </span>
                  </div>
                  <div>
                    <span
                      className={`block text-[10px] font-bold uppercase ${
                        isTop ? "text-white/60" : "text-ink-muted"
                      }`}
                    >
                      Konter Digital
                    </span>
                    <span className="font-bold idr-num text-xs text-konter">
                      {formatShortIDR(Number(b.konter_revenue))}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-black/[0.06] flex items-center justify-between text-xs">
                <span className={isTop ? "text-white/70" : "text-ink-muted"}>
                  Wallet: {formatShortIDR(Number(b.wallet_balance))}
                </span>
                <button
                  type="button"
                  onClick={() => openDrilldown(b)}
                  className={`font-bold inline-flex items-center gap-1 ${
                    isTop ? "text-target hover:underline" : "text-ink hover:text-warung"
                  }`}
                >
                  Drill down <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </BentoCard>
          );
        })}
      </section>

      {/* Row 2: 12-Column Asymmetric Spline + Segment Mix */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left 7 cols: 30-Day Revenue Spline */}
        <div className="xl:col-span-7">
          <BentoCard variant="frosted" padding="md">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-ink">Network Revenue Trend (30 Days)</h2>
                <div className="flex items-center gap-3 mt-1 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="w-2.5 h-2.5 rounded-full bg-warung" />
                    Gross Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="w-2.5 h-2.5 rounded-full bg-konter" />
                    Net Profit
                  </span>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-surface-subtle text-ink font-mono text-xs font-bold">
                {globalSeries.length} Days
              </span>
            </div>

            <div className="h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={globalSeries}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="ownerRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={RAPPORT_CHART_COLORS.warung} stopOpacity={0.24} />
                      <stop offset="95%" stopColor={RAPPORT_CHART_COLORS.warung} stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="day"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                    tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                    tickFormatter={(v) => formatShortIDR(v)}
                  />
                  <Tooltip content={<RapportChartTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke={RAPPORT_CHART_COLORS.warung}
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#ownerRevGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="net_profit"
                    name="Net Profit"
                    stroke={RAPPORT_CHART_COLORS.konter}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    fillOpacity={0}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </BentoCard>
        </div>

        {/* Right 5 cols: Segment Mix & Network Shift Leaderboard */}
        <div className="xl:col-span-5 flex flex-col gap-5">
          {/* Segment Mix */}
          <BentoCard variant="frosted" padding="sm" className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-muted">Segment Contribution</span>
              <span className="text-xs font-bold idr-num text-ink">
                {warungPct}% Warung / {konterPct}% Konter
              </span>
            </div>
            <div className="w-full h-4 rounded-full bg-[#EFECE4] overflow-hidden flex">
              <div style={{ width: `${warungPct}%` }} className="bg-warung h-full transition-all" />
              <div style={{ width: `${konterPct}%` }} className="bg-konter h-full transition-all" />
            </div>
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-warung">Warung: {formatShortIDR(totalWarung)}</span>
              <span className="text-konter">Konter: {formatShortIDR(totalKonter)}</span>
            </div>
          </BentoCard>

          {/* Network Shift Leaderboard */}
          <BentoCard variant="frosted" padding="md" className="flex-1 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trophy size={16} className="text-target" />
                <h3 className="text-sm font-bold text-ink">Network Staff Leaderboard</h3>
              </div>
              <span className="text-[11px] font-semibold text-ink-muted">{monthLabel}</span>
            </div>

            <div className="space-y-2.5 max-h-52 overflow-y-auto">
              {globalLeaderboard.slice(0, 5).map((row, i) => (
                <div key={row.staff_id} className="flex items-center justify-between text-xs py-1">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[10px] ${
                        i === 0
                          ? "bg-ink text-target"
                          : i === 1
                          ? "bg-neutral-soft text-ink"
                          : "bg-surface-subtle text-ink-muted"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <span className="font-semibold text-ink">{row.display_name}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-extrabold idr-num text-ink">
                      {formatShortIDR(Number(row.total_sales))}
                    </span>
                    <span className="text-[10px] text-ink-muted block">{row.shift_count} shifts</span>
                  </div>
                </div>
              ))}
            </div>
          </BentoCard>
        </div>
      </section>

      {/* Drilldown Modal */}
      {drilldownBranch && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-extrabold text-ink tracking-tight">
                  {drilldownBranch.branch_name} ({drilldownBranch.branch_code})
                </h2>
                <p className="text-xs text-ink-muted">Branch performance drilldown · {monthLabel}</p>
              </div>
              <button
                type="button"
                onClick={closeDrilldown}
                className="w-8 h-8 rounded-full bg-surface-subtle flex items-center justify-center text-ink hover:bg-[#EAE5DA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drilldownLoading ? (
              <div className="py-12 flex justify-center">
                <Spinner />
              </div>
            ) : drilldownData ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-3 rounded-2xl bg-surface-subtle">
                    <div className="text-[10px] font-bold text-ink-muted uppercase">Revenue</div>
                    <div className="text-base font-extrabold idr-num text-ink mt-0.5">
                      {formatIDR(Number(drilldownBranch.revenue))}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-surface-subtle">
                    <div className="text-[10px] font-bold text-ink-muted uppercase">Net Profit</div>
                    <div className="text-base font-extrabold idr-num text-ink mt-0.5">
                      {formatIDR(Number(drilldownBranch.net_profit))}
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-surface-subtle">
                    <div className="text-[10px] font-bold text-ink-muted uppercase">Transactions</div>
                    <div className="text-base font-extrabold idr-num text-ink mt-0.5">
                      {drilldownBranch.tx_count}
                    </div>
                  </div>
                </div>

                <div className="h-48 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={drilldownData.series}
                      margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                    >
                      <XAxis
                        dataKey="day"
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                        tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: RAPPORT_CHART_COLORS.muted, fontSize: 10 }}
                        tickFormatter={(v) => formatShortIDR(v)}
                      />
                      <Tooltip content={<RapportChartTooltip />} />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        stroke={RAPPORT_CHART_COLORS.warung}
                        strokeWidth={2}
                        fill={RAPPORT_CHART_COLORS.warungFill}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
