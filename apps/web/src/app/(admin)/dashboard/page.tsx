"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";
import { formatIDR, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Card, Badge, Spinner, EmptyState, Lightbox, StatCard } from "@/components/ui";
import { useBranch } from "@/lib/branch";
import { TrendingUp, ChevronLeft, ChevronRight, Trophy } from "lucide-react";

type RevenueRow = { day: string; revenue: number; net_profit: number; tx_count: number };
type SegRow = { segment: string; revenue: number; net_profit: number; tx_count: number };
type ActiveShift = {
  id: string;
  started_at: string;
  opening_cash: number;
  attendance_photo_path: string | null;
  profiles: { display_name: string } | null;
  photoUrl?: string | null;
};
type GlobalShift = {
  id: string;
  started_at: string;
  opening_cash: number;
  attendance_photo_path: string | null;
  profiles: { display_name: string } | null;
  branches: { name: string } | null;
  photoUrl?: string | null;
};
type RecentTx = {
  id: string;
  total: number;
  status: string;
  source: string;
  payment_method: PaymentMethod;
  note: string | null;
  created_at: string;
  profiles: { display_name: string } | null;
  transaction_items: { product_name: string; qty: number }[];
};
type BranchOverviewRow = {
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
};
type BranchWarungStatsRow = {
  branch_id: string;
  branch_name: string;
  branch_code: string;
  warung_revenue: number;
  warung_active_days: number;
  warung_day_min: number;
  warung_day_max: number;
};
type LeaderboardRow = {
  staff_id: string;
  display_name: string;
  shift_count: number;
  total_sales: number;
  total_tx: number;
  total_minutes: number;
};

const PERIODS = [
  { label: "7 days", days: 7 },
  { label: "14 days", days: 14 },
  { label: "30 days", days: 30 },
];
const MONTHS_EN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const LOW_WALLET = 50_000;

function getPeriodRange(periodMode: "rolling" | "month", days: number, monthAnchor: Date): [Date, Date] {
  const monthStart = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth(), 1, 0, 0, 0, 0);
  const monthEnd = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 1, 0, 0, 0, 0);

  if (periodMode === "month") {
    return [monthStart, monthEnd];
  }

  // Rolling mode (7/14/30 days): clamp to monthStart and monthEnd of selected month
  const rollingFrom = new Date();
  rollingFrom.setDate(rollingFrom.getDate() - (days - 1));
  rollingFrom.setHours(0, 0, 0, 0);

  const from = rollingFrom < monthStart ? monthStart : rollingFrom;

  const rollingTo = new Date();
  rollingTo.setDate(rollingTo.getDate() + 1);
  rollingTo.setHours(0, 0, 0, 0);

  const to = rollingTo > monthEnd ? monthEnd : rollingTo;

  return [from, to];
}

function getPeriodDays(periodMode: "rolling" | "month", days: number, monthAnchor: Date, fromDate?: Date): number {
  if (periodMode === "month") {
    const now = new Date();
    const isCurrentMonth =
      monthAnchor.getFullYear() === now.getFullYear() &&
      monthAnchor.getMonth() === now.getMonth();
    if (isCurrentMonth) return Math.max(1, now.getDate());
    return new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 0).getDate();
  }
  if (fromDate) {
    const now = new Date();
    const diffMs = now.getTime() - fromDate.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return Math.max(1, Math.min(days, diffDays));
  }
  return days;
}

function formatElapsed(startedAt: string): string {
  const total = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function fmtAxis(v: number): string {
  if (v >= 1_000_000) return `${(v / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 })}jt`;
  if (v >= 1000) return `${Math.round(v / 1000)}rb`;
  return String(v);
}

function ElapsedBadge({ startedAt }: { startedAt: string }) {
  const [elapsed, setElapsed] = useState(() => formatElapsed(startedAt));
  useEffect(() => {
    setElapsed(formatElapsed(startedAt));
    const t = setInterval(() => setElapsed(formatElapsed(startedAt)), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return (
    <Badge color="green">
      <span className="font-mono tabular-nums">{elapsed}</span>
    </Badge>
  );
}

export default function DashboardPage() {
  const { branchId, isSuper, ready } = useBranch();
  const [scope, setScope] = useState<"global" | "branch">("branch");
  const [days, setDays] = useState(14);
  const [periodMode, setPeriodMode] = useState<"rolling" | "month">("month");
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // branch-mode state
  const [series, setSeries] = useState<RevenueRow[] | null>(null);
  const [shifts, setShifts] = useState<ActiveShift[]>([]);
  const [recent, setRecent] = useState<RecentTx[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [segments, setSegments] = useState<SegRow[]>([]);
  const [photoView, setPhotoView] = useState<string | null>(null);

  // global-mode state
  const [overview, setOverview] = useState<BranchOverviewRow[]>([]);
  const [warungStats, setWarungStats] = useState<BranchWarungStatsRow[]>([]);
  const [globalShifts, setGlobalShifts] = useState<GlobalShift[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);

  useEffect(() => {
    if (ready && isSuper) setScope("global");
  }, [ready, isSuper]);

  const load = useCallback(async () => {
    const sb = supabase();
    const [from, to] = getPeriodRange(periodMode, days, monthAnchor);

    if (scope === "global") {
      const [seriesRes, segRes, overviewRes, warungStatsRes, lbRes, shiftsRes, pendingRes] = await Promise.all([
        sb.rpc("revenue_series", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("segment_summary", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("branch_overview", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("branch_warung_stats", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("shift_leaderboard", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.from("shifts")
          .select("id, started_at, opening_cash, attendance_photo_path, profiles(display_name), branches(name)")
          .eq("status", "active")
          .order("started_at"),
        sb.from("transactions")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_review"),
      ]);
      setSeries((seriesRes.data as RevenueRow[]) ?? []);
      setSegments((segRes.data as SegRow[]) ?? []);
      setOverview((overviewRes.data as BranchOverviewRow[]) ?? []);
      setWarungStats((warungStatsRes.data as BranchWarungStatsRow[]) ?? []);
      setLeaderboard((lbRes.data as LeaderboardRow[]) ?? []);

      const active = (shiftsRes.data as unknown as GlobalShift[]) ?? [];
      const withPhotos = await Promise.all(
        active.map(async (s) => {
          if (!s.attendance_photo_path) return { ...s, photoUrl: null };
          const { data } = await sb.storage.from("attendance").createSignedUrl(s.attendance_photo_path, 3600);
          return { ...s, photoUrl: data?.signedUrl ?? null };
        }),
      );
      setGlobalShifts(withPhotos);
      setPendingCount(pendingRes.count ?? 0);
      setShifts([]);
      setRecent([]);
    } else {
      if (!branchId) return;
      const [seriesRes, segRes, shiftsRes, recentRes, pendingRes] = await Promise.all([
        sb.rpc("revenue_series", { p_from: from.toISOString(), p_to: to.toISOString(), p_branch_id: branchId }),
        sb.rpc("segment_summary", { p_from: from.toISOString(), p_to: to.toISOString(), p_branch_id: branchId }),
        sb.from("shifts")
          .select("id, started_at, opening_cash, attendance_photo_path, profiles(display_name)")
          .eq("status", "active")
          .eq("branch_id", branchId)
          .order("started_at"),
        sb.from("transactions")
          .select("id, total, status, source, payment_method, note, created_at, profiles(display_name), transaction_items(product_name, qty)")
          .eq("branch_id", branchId)
          .order("created_at", { ascending: false })
          .limit(10),
        sb.from("transactions")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending_review")
          .eq("branch_id", branchId),
      ]);
      setSeries((seriesRes.data as RevenueRow[]) ?? []);
      setSegments((segRes.data as SegRow[]) ?? []);
      setPendingCount(pendingRes.count ?? 0);
      setRecent((recentRes.data as unknown as RecentTx[]) ?? []);

      const active = (shiftsRes.data as unknown as ActiveShift[]) ?? [];
      const withPhotos = await Promise.all(
        active.map(async (s) => {
          if (!s.attendance_photo_path) return { ...s, photoUrl: null };
          const { data } = await sb.storage.from("attendance").createSignedUrl(s.attendance_photo_path, 3600);
          return { ...s, photoUrl: data?.signedUrl ?? null };
        }),
      );
      setShifts(withPhotos);
    }
  }, [days, branchId, scope, periodMode, monthAnchor]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const sb = supabase();
    const channel = sb
      .channel("dashboard")
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "shifts" }, load)
      .subscribe();
    return () => { sb.removeChannel(channel); };
  }, [load]);

  if (!series) return <Spinner />;

  const now = new Date();
  const nowIsCurrentMonth =
    monthAnchor.getFullYear() === now.getFullYear() &&
    monthAnchor.getMonth() === now.getMonth();
  const [from] = getPeriodRange(periodMode, days, monthAnchor);
  const periodDays = getPeriodDays(periodMode, days, monthAnchor, from);
  const periodLabel =
    periodMode === "month"
      ? `${MONTHS_EN[monthAnchor.getMonth()]} ${monthAnchor.getFullYear()}`
      : `${days} days`;

  const todayKey = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const todayRow = series.find((r) => r.day === todayKey);
  const showTodayRow = periodMode === "rolling" || (periodMode === "month" && nowIsCurrentMonth);
  const totalRevenue = series.reduce((sum, r) => sum + Number(r.revenue), 0);
  const totalProfit = series.reduce((sum, r) => sum + Number(r.net_profit), 0);

  function prevMonth() {
    setMonthAnchor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
    setPeriodMode("month");
  }
  function nextMonth() {
    if (nowIsCurrentMonth) return;
    setMonthAnchor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
    setPeriodMode("month");
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold text-gray-900">Dashboard</h1>
        <div className="flex flex-wrap items-center gap-2">
          {isSuper && (
            <div className="flex gap-1 rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
              <button
                onClick={() => setScope("global")}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors ${
                  scope === "global" ? "bg-amber-500 text-white shadow-sm" : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                Global
              </button>
              <button
                onClick={() => setScope("branch")}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors ${
                  scope === "branch" ? "bg-blue-600 text-white shadow-sm" : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                Per Branch
              </button>
            </div>
          )}
          {/* Rolling window selector */}
          <div className="flex gap-1 rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
            {PERIODS.map((p) => (
              <button
                key={p.days}
                onClick={() => { setDays(p.days); setPeriodMode("rolling"); }}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  periodMode === "rolling" && days === p.days
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {/* Month navigator */}
          <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
            <button
              onClick={prevMonth}
              className="rounded-md px-2 py-1 text-gray-600 transition-colors hover:bg-gray-100"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={() => setPeriodMode("month")}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                periodMode === "month"
                  ? "bg-amber-500 text-white shadow-sm"
                  : "text-gray-600 hover:bg-gray-100"
              }`}
            >
              {MONTHS_EN[monthAnchor.getMonth()].slice(0, 3)} {monthAnchor.getFullYear()}
            </button>
            <button
              onClick={nextMonth}
              disabled={nowIsCurrentMonth}
              className="rounded-md px-2 py-1 text-gray-600 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {scope === "global" ? (
        <GlobalView
          periodLabel={periodLabel}
          periodDays={periodDays}
          series={series}
          segments={segments}
          overview={overview}
          warungStats={warungStats}
          globalShifts={globalShifts}
          pendingCount={pendingCount}
          todayRow={showTodayRow ? todayRow : undefined}
          totalRevenue={totalRevenue}
          totalProfit={totalProfit}
          setPhotoView={setPhotoView}
        />
      ) : (
        <BranchView
          branchId={branchId ?? undefined}
          periodLabel={periodLabel}
          periodDays={periodDays}
          series={series}
          segments={segments}
          shifts={shifts}
          recent={recent}
          pendingCount={pendingCount}
          todayRow={showTodayRow ? todayRow : undefined}
          totalRevenue={totalRevenue}
          totalProfit={totalProfit}
          photoView={photoView}
          setPhotoView={setPhotoView}
        />
      )}
      <Lightbox url={photoView} onClose={() => setPhotoView(null)} />
    </div>
  );
}

/* ── Split Warung vs Konter (dipakai global & cabang) ─────────────────────── */
function SegmentSplit({ title, warungRow, konterRow }: {
  title: string;
  warungRow: SegRow | undefined;
  konterRow: SegRow | undefined;
}) {
  const warungRev = Number(warungRow?.revenue ?? 0);
  const konterRev = Number(konterRow?.revenue ?? 0);
  const total = warungRev + konterRev;
  const rows = [
    {
      key: "warung",
      name: "Warung",
      desc: "Grocery",
      bar: "bg-amber-500",
      rev: warungRev,
      profit: Number(warungRow?.net_profit ?? 0),
      pct: total > 0 ? (warungRev / total) * 100 : 0,
      tx: null as number | null,
    },
    {
      key: "konter",
      name: "Konter",
      desc: "Digital",
      bar: "bg-sky-500",
      rev: konterRev,
      profit: Number(konterRow?.net_profit ?? 0),
      pct: total > 0 ? (konterRev / total) * 100 : 0,
      tx: Number(konterRow?.tx_count ?? 0),
    },
  ];

  return (
    <Card title={title}>
      {/* Bar proporsi pendapatan */}
      <div className="mb-4 flex h-1.5 gap-px overflow-hidden rounded-full bg-gray-100">
        {total > 0 && (
          <>
            <div className="bg-amber-500" style={{ width: `${rows[0].pct}%` }} />
            <div className="bg-sky-500" style={{ width: `${rows[1].pct}%` }} />
          </>
        )}
      </div>
      <div className="divide-y divide-gray-200">
        {rows.map((r) => (
          <div key={r.key} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="flex items-center gap-2.5">
              <span className={`h-3 w-3 shrink-0 rounded-full ${r.bar}`} />
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-gray-800">{r.name}</p>
                <p className="text-[10px] uppercase tracking-widest text-gray-500">
                  {r.desc}
                  {total > 0 && ` · ${r.pct.toFixed(0)}%`}
                  {r.tx !== null && ` · ${r.tx} tx`}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-mono text-base font-bold tabular-nums text-gray-900">{formatIDR(r.rev)}</p>
              <p className="mt-0.5 text-[11px] uppercase tracking-wider text-gray-500">
                Profit{" "}
                <span className="font-mono font-semibold tabular-nums text-blue-600">
                  {formatIDR(r.profit)}
                </span>
              </p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ── Staff Leaderboard with Month/Overall toggle ─────────────────────────── */
function StaffLeaderboard({ periodLabel, branchId }: { periodLabel: string; branchId?: string }) {
  const [lbMode, setLbMode] = useState<"month" | "overall">("month");
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLb = useCallback(async () => {
    setLoading(true);
    const sb = supabase();
    const now = new Date();
    let from: Date;
    let to: Date;
    if (lbMode === "month") {
      from = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      to = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
    } else {
      from = new Date(2020, 0, 1);
      to = new Date(now.getFullYear() + 1, 0, 1);
    }
    const params: { p_from: string; p_to: string; p_branch_id?: string } = {
      p_from: from.toISOString(),
      p_to: to.toISOString(),
    };
    if (branchId) params.p_branch_id = branchId;
    const { data } = await sb.rpc("shift_leaderboard", params);
    setRows((data as LeaderboardRow[]) ?? []);
    setLoading(false);
  }, [lbMode, branchId]);

  useEffect(() => { loadLb(); }, [loadLb]);

  const now = new Date();
  const monthLabel = `${MONTHS_EN[now.getMonth()]} ${now.getFullYear()}`;
  const titleSuffix = branchId ? "" : " (All Branches)";

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy size={16} className="text-amber-500" />
          <h3 className="text-sm font-bold text-gray-800">
            Staff Leaderboard{titleSuffix}
          </h3>
        </div>
        <div className="flex gap-1 rounded-lg border border-gray-200 bg-white p-1 shadow-sm">
          <button
            onClick={() => setLbMode("month")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              lbMode === "month" ? "bg-amber-500 text-white shadow-sm" : "text-gray-600 hover:bg-gray-100"
            }`}
          >
            {monthLabel}
          </button>
          <button
            onClick={() => setLbMode("overall")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              lbMode === "overall" ? "bg-blue-600 text-white shadow-sm" : "text-gray-600 hover:bg-gray-100"
            }`}
          >
            Overall
          </button>
        </div>
      </div>
      {loading ? (
        <div className="flex justify-center py-6"><Spinner /></div>
      ) : rows.length === 0 ? (
        <EmptyState message="No shift data yet" />
      ) : (
        <div className="divide-y divide-gray-200">
          {rows.slice(0, 10).map((row, i) => (
            <div key={row.staff_id} className="flex items-center gap-3 py-2">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                i === 0 ? "bg-amber-500 text-white" : i === 1 ? "bg-gray-300 text-gray-700" : i === 2 ? "bg-amber-700/70 text-white" : "bg-gray-100 text-gray-500"
              }`}>{i + 1}</span>
              <span className="flex-1 text-sm font-medium text-gray-800">{row.display_name}</span>
              <span className="font-mono text-sm font-semibold tabular-nums text-blue-600">{formatIDR(Number(row.total_sales))}</span>
              <span className="w-14 text-right text-xs text-gray-500">{Number(row.total_tx)} tx</span>
              <span className="w-16 text-right text-xs text-gray-500">{Number(row.shift_count)} shift</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ── Komponen mode Global ─────────────────────────────────────────────────── */
function GlobalView({
  periodLabel, periodDays, series, segments, overview, warungStats, globalShifts,
  pendingCount, todayRow, totalRevenue, totalProfit,
  setPhotoView,
}: {
  periodLabel: string;
  periodDays: number;
  series: RevenueRow[];
  segments: SegRow[];
  overview: BranchOverviewRow[];
  warungStats: BranchWarungStatsRow[];
  globalShifts: GlobalShift[];
  pendingCount: number;
  todayRow: RevenueRow | undefined;
  totalRevenue: number;
  totalProfit: number;
  setPhotoView: (url: string | null) => void;
}) {
  const totalPending = overview.reduce((s, b) => s + Number(b.pending_count), 0);
  const warungRow = segments.find((s) => s.segment === "warung");
  const konterRow = segments.find((s) => s.segment === "konter");
  const warungRevenue = Number(warungRow?.revenue ?? 0);
  const avgWarungDaily = periodDays > 0 ? warungRevenue / periodDays : 0;

  const warungStatsMap = new Map(warungStats.map((w) => [w.branch_id, w]));
  const sortedOverview = [...overview].sort((a, b) => {
    const aRev = Number(warungStatsMap.get(a.branch_id)?.warung_revenue ?? 0);
    const bRev = Number(warungStatsMap.get(b.branch_id)?.warung_revenue ?? 0);
    return bRev - aRev;
  });
  const topBranchId = sortedOverview.length > 0 && Number(warungStatsMap.get(sortedOverview[0].branch_id)?.warung_revenue ?? 0) > 0
    ? sortedOverview[0].branch_id
    : null;

  return (
    <div className="space-y-4">
      {/* KPI global */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={`Revenue ${periodLabel}`}
          value={formatIDR(totalRevenue)}
          sub={todayRow ? `Today ${formatIDR(Number(todayRow.revenue))}` : undefined}
        />
        <StatCard
          label={`Net ${periodLabel}`}
          value={formatIDR(totalProfit)}
          sub={todayRow ? `Today ${formatIDR(Number(todayRow.net_profit))}` : undefined}
        />
        <StatCard label="Avg. warung/day" value={formatIDR(avgWarungDaily)} />
        <StatCard
          label="Needs review (total)"
          value={String(totalPending)}
          sub={totalPending > 0 ? "across all branches" : "all clear"}
          highlight={totalPending > 0}
        />
      </div>

      {/* Chart global */}
      <Card title={`Revenue Chart ${periodLabel} — All Branches`}>
        <div className="h-52">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
              <defs>
                <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="#f59e0b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EB" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 10, fill: "#65676B" }}
                stroke="#DCDFE4"
                tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "#65676B" }}
                stroke="#DCDFE4"
                width={70}
                tickFormatter={fmtAxis}
              />
              <Tooltip
                contentStyle={{ backgroundColor: "#FFFFFF", border: "1px solid #DCDFE4", borderRadius: 8, color: "#050505" }}
                labelStyle={{ color: "#65676B" }}
                formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Revenue" : "Net"]}
                labelFormatter={(d) => `Date ${d}`}
              />
              <Area type="monotone" dataKey="revenue" stroke="#f59e0b" strokeWidth={2} fill="url(#gRev)" />
              <Area type="monotone" dataKey="net_profit" stroke="#1877F2" strokeWidth={2} fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Tabel performa per cabang — fokus warung */}
      <Card title="Performance per Store — All Branches">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-gray-200 text-[10px] uppercase tracking-widest text-gray-500">
                <th className="pb-2 text-left font-semibold">Branch</th>
                <th className="pb-2 text-right font-semibold">Warung Revenue</th>
                <th className="pb-2 text-right font-semibold">Avg/day</th>
                <th className="pb-2 text-right font-semibold">Lowest</th>
                <th className="pb-2 text-right font-semibold">Highest</th>
                <th className="pb-2 text-right font-semibold">Wallet Balance</th>
                <th className="pb-2 text-right font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200/70">
              {sortedOverview.map((b) => {
                const ws = warungStatsMap.get(b.branch_id);
                const bWarungRev = Number(ws?.warung_revenue ?? 0);
                const bAvg = periodDays > 0 ? bWarungRev / periodDays : 0;
                const bMin = Number(ws?.warung_day_min ?? 0);
                const bMax = Number(ws?.warung_day_max ?? 0);
                const isTop = b.branch_id === topBranchId && bWarungRev > 0;
                const walletLow = Number(b.wallet_balance) < LOW_WALLET;
                return (
                  <tr key={b.branch_id} className="group">
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-gray-800">{b.branch_name}</span>
                        {isTop && (
                          <span className="flex items-center gap-0.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-600">
                            <TrendingUp size={8} />TOP
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] uppercase tracking-widest text-gray-400">{b.branch_code}</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-gray-800">
                      {formatIDR(bWarungRev)}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-gray-600">
                      {formatIDR(bAvg)}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-gray-500">
                      {bMin > 0 ? formatIDR(bMin) : "—"}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-blue-600">
                      {bMax > 0 ? formatIDR(bMax) : "—"}
                    </td>
                    <td className={`py-2 text-right font-mono tabular-nums ${walletLow ? "text-red-600" : "text-gray-600"}`}>
                      {formatIDR(Number(b.wallet_balance))}
                      {walletLow && <span className="ml-1 text-[9px]">▼</span>}
                    </td>
                    <td className="py-2 text-right">
                      {Number(b.pending_count) > 0 ? (
                        <Badge color="yellow">{Number(b.pending_count)}</Badge>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Split warung/konter global */}
        <SegmentSplit
          title={`Warung vs Konter — ${periodLabel}`}
          warungRow={warungRow}
          konterRow={konterRow}
        />

        {/* Shift aktif lintas cabang */}
        <Card title={`Active Shifts — All Branches (${globalShifts.length})`}>
          {globalShifts.length === 0 ? (
            <EmptyState message="No active shifts" />
          ) : (
            <div className="space-y-3">
              {globalShifts.map((s) => (
                <div key={s.id} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3">
                  {s.photoUrl ? (
                    <button onClick={() => setPhotoView(s.photoUrl!)} title="View attendance photo">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={s.photoUrl}
                        alt="Attendance photo"
                        className="h-14 w-14 cursor-zoom-in object-cover ring-2 ring-blue-500/30"
                      />
                    </button>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center bg-gray-100 text-xs text-gray-500">
                      No photo
                    </div>
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-gray-800">{s.profiles?.display_name ?? "—"}</p>
                    <p className="text-xs text-gray-500">
                      {s.branches?.name ?? "—"} · Started{" "}
                      {new Date(s.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                  <ElapsedBadge startedAt={s.started_at} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <StaffLeaderboard periodLabel={periodLabel} />
    </div>
  );
}

/* ── Komponen mode Per Cabang ─────────────────────────────────────────────── */
function BranchView({
  branchId, periodLabel, periodDays, series, segments, shifts, recent, pendingCount,
  todayRow, totalRevenue, totalProfit, photoView, setPhotoView,
}: {
  branchId: string | undefined;
  periodLabel: string;
  periodDays: number;
  series: RevenueRow[];
  segments: SegRow[];
  shifts: ActiveShift[];
  recent: RecentTx[];
  pendingCount: number;
  todayRow: RevenueRow | undefined;
  totalRevenue: number;
  totalProfit: number;
  photoView: string | null;
  setPhotoView: (url: string | null) => void;
}) {
  const warungRow = segments.find((s) => s.segment === "warung");
  const konterRow = segments.find((s) => s.segment === "konter");
  const avgWarungDaily = periodDays > 0 ? Number(warungRow?.revenue ?? 0) / periodDays : 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label={`Revenue ${periodLabel}`}
          value={formatIDR(totalRevenue)}
          sub={todayRow ? `Today ${formatIDR(Number(todayRow.revenue))}` : undefined}
        />
        <StatCard
          label={`Net ${periodLabel}`}
          value={formatIDR(totalProfit)}
          sub={todayRow ? `Today ${formatIDR(Number(todayRow.net_profit))}` : undefined}
        />
        <StatCard label="Avg. warung/day" value={formatIDR(avgWarungDaily)} />
        <StatCard
          label="Needs review"
          value={String(pendingCount)}
          sub={pendingCount > 0 ? "unrecognised webhook transactions" : "all categorised"}
          highlight={pendingCount > 0}
        />
      </div>

      <Card title={`Revenue Chart — ${periodLabel}`}>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
              <defs>
                <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1877F2" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#1877F2" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EB" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 11, fill: "#65676B" }}
                stroke="#DCDFE4"
                tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "#65676B" }}
                stroke="#DCDFE4"
                width={70}
                tickFormatter={fmtAxis}
              />
              <Tooltip
                contentStyle={{ backgroundColor: "#FFFFFF", border: "1px solid #DCDFE4", borderRadius: 8, color: "#050505" }}
                labelStyle={{ color: "#65676B" }}
                formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Revenue" : "Net"]}
                labelFormatter={(d) => `Date ${d}`}
              />
              <Area type="monotone" dataKey="revenue" stroke="#1877F2" strokeWidth={2} fill="url(#rev)" />
              <Area type="monotone" dataKey="net_profit" stroke="#38bdf8" strokeWidth={2} fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <SegmentSplit
        title={`Breakdown ${periodLabel} — Warung vs Konter`}
        warungRow={warungRow}
        konterRow={konterRow}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Active Shifts (${shifts.length})`}>
          {shifts.length === 0 ? (
            <EmptyState message="No active shifts" />
          ) : (
            <div className="space-y-3">
              {shifts.map((s) => (
                <div key={s.id} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3">
                  {s.photoUrl ? (
                    <button onClick={() => setPhotoView(s.photoUrl!)} title="View attendance photo">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={s.photoUrl}
                        alt="Attendance photo"
                        className="h-14 w-14 cursor-zoom-in object-cover ring-2 ring-blue-500/30"
                      />
                    </button>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center bg-gray-100 text-xs text-gray-500">
                      No photo
                    </div>
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-gray-800">{s.profiles?.display_name ?? "—"}</p>
                    <p className="text-xs text-gray-500">
                      Started {new Date(s.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                      {" · "}Opening cash {formatIDR(Number(s.opening_cash))}
                    </p>
                  </div>
                  <ElapsedBadge startedAt={s.started_at} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Recent Transactions">
          {recent.length === 0 ? (
            <EmptyState message="No transactions yet" />
          ) : (
            <div className="divide-y divide-gray-200">
              {recent.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-800">
                      {tx.transaction_items.length > 0
                        ? tx.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
                        : tx.note ?? "(no items)"}
                    </p>
                    <p className="text-xs text-gray-500">
                      {new Date(tx.created_at).toLocaleString("en-US", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {" · "}{tx.profiles?.display_name ?? (tx.source === "webhook" ? "Webhook" : "—")}
                      {" · "}{PAYMENT_METHOD_LABELS[tx.payment_method]}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {tx.status === "pending_review" && <Badge color="yellow">Review</Badge>}
                    {tx.status === "voided" && <Badge color="red">Void</Badge>}
                    {tx.source === "webhook" && tx.status === "confirmed" && <Badge color="blue">Auto</Badge>}
                    <span className="text-sm font-semibold text-gray-900">{formatIDR(Number(tx.total))}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <StaffLeaderboard periodLabel={periodLabel} branchId={branchId} />
    </div>
  );
}
