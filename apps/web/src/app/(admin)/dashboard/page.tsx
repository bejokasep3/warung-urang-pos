"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";
import { formatIDR, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Card, Badge, Spinner, EmptyState, Lightbox, StatCard } from "@/components/ui";
import { useBranch } from "@/lib/branch";
import { TrendingUp } from "lucide-react";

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
type LeaderboardRow = {
  staff_id: string;
  display_name: string;
  shift_count: number;
  total_sales: number;
  total_tx: number;
  total_minutes: number;
};

const PERIODS = [
  { label: "7 hari", days: 7 },
  { label: "14 hari", days: 14 },
  { label: "30 hari", days: 30 },
];

const LOW_WALLET = 50_000;

function formatElapsed(startedAt: string): string {
  const total = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

export default function DashboardPage() {
  const { branchId, isSuper, ready } = useBranch();
  const [scope, setScope] = useState<"global" | "branch">("branch");
  const [days, setDays] = useState(14);

  // branch-mode state
  const [series, setSeries] = useState<RevenueRow[] | null>(null);
  const [shifts, setShifts] = useState<ActiveShift[]>([]);
  const [recent, setRecent] = useState<RecentTx[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [segments, setSegments] = useState<SegRow[]>([]);
  const [photoView, setPhotoView] = useState<string | null>(null);

  // global-mode state
  const [overview, setOverview] = useState<BranchOverviewRow[]>([]);
  const [globalShifts, setGlobalShifts] = useState<GlobalShift[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);

  const [, forceTick] = useState(0);

  // set global as default for super-admin once auth is ready
  useEffect(() => {
    if (ready && isSuper) setScope("global");
  }, [ready, isSuper]);

  const load = useCallback(async () => {
    const sb = supabase();
    const from = new Date();
    from.setDate(from.getDate() - (days - 1));
    from.setHours(0, 0, 0, 0);
    const to = new Date();
    to.setDate(to.getDate() + 1);

    if (scope === "global") {
      const [seriesRes, segRes, overviewRes, lbRes, shiftsRes, pendingRes] = await Promise.all([
        sb.rpc("revenue_series", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("segment_summary", { p_from: from.toISOString(), p_to: to.toISOString() }),
        sb.rpc("branch_overview", { p_from: from.toISOString(), p_to: to.toISOString() }),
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
  }, [days, branchId, scope]);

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

  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  if (!series) return <Spinner />;

  const today = new Date();
  const todayKey = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const todayRow = series.find((r) => r.day === todayKey);
  const totalRevenue = series.reduce((sum, r) => sum + Number(r.revenue), 0);
  const totalProfit = series.reduce((sum, r) => sum + Number(r.net_profit), 0);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Dashboard</h1>
        <div className="flex items-center gap-2">
          {isSuper && (
            <div className="flex gap-0 border border-zinc-700 bg-zinc-900">
              <button
                onClick={() => setScope("global")}
                className={`px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors ${
                  scope === "global" ? "bg-amber-500 text-zinc-950" : "text-zinc-400 hover:bg-zinc-800"
                }`}
              >
                Global
              </button>
              <button
                onClick={() => setScope("branch")}
                className={`px-2.5 py-1 text-xs font-semibold uppercase tracking-wide transition-colors ${
                  scope === "branch" ? "bg-emerald-600 text-white" : "text-zinc-400 hover:bg-zinc-800"
                }`}
              >
                Per Cabang
              </button>
            </div>
          )}
          <div className="flex gap-0 border border-zinc-800 bg-zinc-900 p-0.5">
            {PERIODS.map((p) => (
              <button
                key={p.days}
                onClick={() => setDays(p.days)}
                className={`px-2.5 py-1 text-xs font-medium transition-colors ${
                  days === p.days ? "bg-emerald-600 text-white" : "text-zinc-400 hover:bg-zinc-800"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {scope === "global" ? (
        <GlobalView
          days={days}
          series={series}
          segments={segments}
          overview={overview}
          globalShifts={globalShifts}
          leaderboard={leaderboard}
          pendingCount={pendingCount}
          todayRow={todayRow}
          totalRevenue={totalRevenue}
          totalProfit={totalProfit}
          forceTick={forceTick}
          photoView={photoView}
          setPhotoView={setPhotoView}
        />
      ) : (
        <BranchView
          days={days}
          series={series}
          segments={segments}
          shifts={shifts}
          recent={recent}
          pendingCount={pendingCount}
          todayRow={todayRow}
          totalRevenue={totalRevenue}
          totalProfit={totalProfit}
          photoView={photoView}
          setPhotoView={setPhotoView}
          forceTick={forceTick}
        />
      )}
      <Lightbox url={photoView} onClose={() => setPhotoView(null)} />
    </div>
  );
}

/* ── Komponen mode Global ─────────────────────────────────────────────────── */
function GlobalView({
  days, series, segments, overview, globalShifts, leaderboard,
  pendingCount, todayRow, totalRevenue, totalProfit,
  photoView, setPhotoView,
}: {
  days: number;
  series: RevenueRow[];
  segments: SegRow[];
  overview: BranchOverviewRow[];
  globalShifts: GlobalShift[];
  leaderboard: LeaderboardRow[];
  pendingCount: number;
  todayRow: RevenueRow | undefined;
  totalRevenue: number;
  totalProfit: number;
  forceTick: React.Dispatch<React.SetStateAction<number>>;
  photoView: string | null;
  setPhotoView: (url: string | null) => void;
}) {
  const totalPending = overview.reduce((s, b) => s + Number(b.pending_count), 0);
  const daysElapsed = Math.max(1, new Date().getDate());
  const avgDaily = totalRevenue / daysElapsed;
  const topBranchId = overview.length > 0
    ? [...overview].sort((a, b) => Number(b.revenue) - Number(a.revenue))[0].branch_id
    : null;
  const warungRow = segments.find((s) => s.segment === "warung");
  const konterRow = segments.find((s) => s.segment === "konter");

  return (
    <div className="space-y-4">
      {/* KPI global */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={`Pendapatan ${days} hari`} value={formatIDR(totalRevenue)} sub={`Hari ini ${formatIDR(Number(todayRow?.revenue ?? 0))}`} />
        <StatCard label={`Bersih ${days} hari`} value={formatIDR(totalProfit)} />
        <StatCard label="Rata-rata omset/hari" value={formatIDR(avgDaily)} />
        <StatCard
          label="Perlu review (total)"
          value={String(totalPending)}
          sub={totalPending > 0 ? "lintas semua cabang" : "semua bersih"}
          highlight={totalPending > 0}
        />
      </div>

      {/* Chart global */}
      <Card title={`Grafik Pendapatan ${days} Hari (Semua Cabang)`}>
        <div className="h-52">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
              <defs>
                <linearGradient id="gRev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="#f59e0b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: "#a1a1aa" }} stroke="#3f3f46"
                tickFormatter={(d: string) => d.slice(5).replace("-", "/")} />
              <YAxis tick={{ fontSize: 10, fill: "#a1a1aa" }} stroke="#3f3f46" width={70}
                tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}rb` : String(v)} />
              <Tooltip
                contentStyle={{ backgroundColor: "#18181b", border: "1px solid #3f3f46", color: "#f4f4f5" }}
                labelStyle={{ color: "#a1a1aa" }}
                formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Pendapatan" : "Bersih"]}
                labelFormatter={(d) => `Tanggal ${d}`}
              />
              <Area type="monotone" dataKey="revenue" stroke="#f59e0b" strokeWidth={2} fill="url(#gRev)" />
              <Area type="monotone" dataKey="net_profit" stroke="#10b981" strokeWidth={2} fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Tabel performa per cabang */}
      <Card title="Performa per Toko — Semua Cabang">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-widest text-zinc-500">
                <th className="pb-2 text-left font-semibold">Cabang</th>
                <th className="pb-2 text-right font-semibold">Pendapatan</th>
                <th className="pb-2 text-right font-semibold">Bersih</th>
                <th className="pb-2 text-right font-semibold">Tx</th>
                <th className="pb-2 text-right font-semibold">Saldo Dompet</th>
                <th className="pb-2 text-right font-semibold">Shift</th>
                <th className="pb-2 text-right font-semibold">Pending</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {overview.map((b) => {
                const isTop = b.branch_id === topBranchId && Number(b.revenue) > 0;
                const walletLow = Number(b.wallet_balance) < LOW_WALLET;
                return (
                  <tr key={b.branch_id} className="group">
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-zinc-200">{b.branch_name}</span>
                        {isTop && (
                          <span className="flex items-center gap-0.5 bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-400">
                            <TrendingUp size={8} />TOP
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] uppercase tracking-widest text-zinc-600">{b.branch_code}</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-zinc-200">{formatIDR(Number(b.revenue))}</td>
                    <td className="py-2 text-right font-mono tabular-nums text-emerald-400">{formatIDR(Number(b.net_profit))}</td>
                    <td className="py-2 text-right tabular-nums text-zinc-400">{Number(b.tx_count)}</td>
                    <td className={`py-2 text-right font-mono tabular-nums ${walletLow ? "text-red-400" : "text-zinc-400"}`}>
                      {formatIDR(Number(b.wallet_balance))}
                      {walletLow && <span className="ml-1 text-[9px]">▼</span>}
                    </td>
                    <td className="py-2 text-right">
                      {Number(b.active_shift_count) > 0 ? (
                        <Badge color="green">{Number(b.active_shift_count)}</Badge>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {Number(b.pending_count) > 0 ? (
                        <Badge color="yellow">{Number(b.pending_count)}</Badge>
                      ) : (
                        <span className="text-zinc-600">—</span>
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
        <Card title={`Warung vs Konter — ${days} Hari`}>
          <div className="grid grid-cols-2 gap-3">
            {(["warung", "konter"] as const).map((seg) => {
              const row = seg === "warung" ? warungRow : konterRow;
              return (
                <div key={seg} className="border border-zinc-800 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                    {seg === "warung" ? "Warung (kelontong)" : "Konter (digital)"}
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                    {formatIDR(Number(row?.revenue ?? 0))}
                  </p>
                  <p className="text-xs text-emerald-400">Bersih {formatIDR(Number(row?.net_profit ?? 0))}</p>
                  <p className="mt-0.5 text-xs text-zinc-500">{Number(row?.tx_count ?? 0)} transaksi</p>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Shift aktif lintas cabang */}
        <Card title={`Shift Aktif — Semua Cabang (${globalShifts.length})`}>
          {globalShifts.length === 0 ? (
            <EmptyState message="Tidak ada shift yang sedang berjalan" />
          ) : (
            <div className="space-y-3">
              {globalShifts.map((s) => (
                <div key={s.id} className="flex items-center gap-3 border border-zinc-800 p-3">
                  {s.photoUrl ? (
                    <button onClick={() => setPhotoView(s.photoUrl!)} title="Lihat foto absen">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={s.photoUrl} alt="Foto absen"
                        className="h-14 w-14 cursor-zoom-in object-cover ring-2 ring-emerald-500/30" />
                    </button>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center bg-zinc-800 text-xs text-zinc-500">
                      No foto
                    </div>
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-semibold">{s.profiles?.display_name ?? "—"}</p>
                    <p className="text-xs text-zinc-500">
                      {s.branches?.name ?? "—"} · Mulai {new Date(s.started_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                  <Badge color="green">
                    <span className="font-mono tabular-nums">{formatElapsed(s.started_at)}</span>
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Leaderboard global */}
      {leaderboard.length > 0 && (
        <Card title={`Leaderboard Staff — ${days} Hari (Semua Cabang)`}>
          <div className="divide-y divide-zinc-800">
            {leaderboard.slice(0, 10).map((row, i) => (
              <div key={row.staff_id} className="flex items-center gap-3 py-2">
                <span className="w-5 text-center text-xs font-bold text-zinc-500">#{i + 1}</span>
                <span className="flex-1 text-sm font-medium">{row.display_name}</span>
                <span className="font-mono text-sm tabular-nums">{formatIDR(Number(row.total_sales))}</span>
                <span className="w-14 text-right text-xs text-zinc-500">{Number(row.total_tx)} tx</span>
                <span className="w-16 text-right text-xs text-zinc-500">{Number(row.shift_count)} shift</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ── Komponen mode Per Cabang (perilaku sebelumnya) ──────────────────────── */
function BranchView({
  days, series, segments, shifts, recent, pendingCount,
  todayRow, totalRevenue, totalProfit, photoView, setPhotoView,
}: {
  days: number;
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
  forceTick: React.Dispatch<React.SetStateAction<number>>;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Pendapatan hari ini" value={formatIDR(Number(todayRow?.revenue ?? 0))} />
        <StatCard label="Bersih hari ini" value={formatIDR(Number(todayRow?.net_profit ?? 0))} />
        <StatCard label={`Pendapatan ${days} hari`} value={formatIDR(totalRevenue)} sub={`Bersih ${formatIDR(totalProfit)}`} />
        <StatCard
          label="Perlu review"
          value={String(pendingCount)}
          sub={pendingCount > 0 ? "transaksi webhook belum dikenal" : "semua sudah dikategorikan"}
          highlight={pendingCount > 0}
        />
      </div>

      <Card title="Grafik Pendapatan">
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
              <defs>
                <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10b981" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#a1a1aa" }} stroke="#3f3f46"
                tickFormatter={(d: string) => d.slice(5).replace("-", "/")} />
              <YAxis tick={{ fontSize: 11, fill: "#a1a1aa" }} stroke="#3f3f46" width={70}
                tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}rb` : String(v))} />
              <Tooltip
                contentStyle={{ backgroundColor: "#18181b", border: "1px solid #3f3f46", borderRadius: 8, color: "#f4f4f5" }}
                labelStyle={{ color: "#a1a1aa" }}
                formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Pendapatan" : "Bersih"]}
                labelFormatter={(d) => `Tanggal ${d}`}
              />
              <Area type="monotone" dataKey="revenue" stroke="#10b981" strokeWidth={2} fill="url(#rev)" />
              <Area type="monotone" dataKey="net_profit" stroke="#38bdf8" strokeWidth={2} fill="transparent" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card title={`Pembukuan ${days} hari — Warung vs Konter`}>
        <div className="grid grid-cols-2 gap-3">
          {(["konter", "warung"] as const).map((seg) => {
            const row = segments.find((s) => s.segment === seg);
            const isKonter = seg === "konter";
            return (
              <div key={seg} className="border border-zinc-800 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                  {isKonter ? "Konter (digital)" : "Warung (kelontong)"}
                </p>
                <p className="mt-1 font-mono text-lg font-bold tabular-nums">
                  {formatIDR(Number(row?.revenue ?? 0))}
                </p>
                <p className="text-xs text-emerald-400">Bersih {formatIDR(Number(row?.net_profit ?? 0))}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{Number(row?.tx_count ?? 0)} transaksi</p>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Shift Aktif (${shifts.length})`}>
          {shifts.length === 0 ? (
            <EmptyState message="Tidak ada shift yang sedang berjalan" />
          ) : (
            <div className="space-y-3">
              {shifts.map((s) => (
                <div key={s.id} className="flex items-center gap-3 border border-zinc-800 p-3">
                  {s.photoUrl ? (
                    <button onClick={() => setPhotoView(s.photoUrl!)} title="Lihat foto absen">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={s.photoUrl} alt="Foto absen"
                        className="h-14 w-14 cursor-zoom-in object-cover ring-2 ring-emerald-500/30" />
                    </button>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center bg-zinc-800 text-xs text-zinc-500">
                      No foto
                    </div>
                  )}
                  <div className="flex-1">
                    <p className="text-sm font-semibold">{s.profiles?.display_name ?? "—"}</p>
                    <p className="text-xs text-zinc-500">
                      Mulai {new Date(s.started_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                      {" · "}Kas awal {formatIDR(Number(s.opening_cash))}
                    </p>
                  </div>
                  <Badge color="green">
                    <span className="font-mono tabular-nums">{formatElapsed(s.started_at)}</span>
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Transaksi Terbaru">
          {recent.length === 0 ? (
            <EmptyState message="Belum ada transaksi" />
          ) : (
            <div className="divide-y divide-zinc-800">
              {recent.map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {tx.transaction_items.length > 0
                        ? tx.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
                        : tx.note ?? "(tanpa item)"}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {new Date(tx.created_at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      {" · "}{tx.profiles?.display_name ?? (tx.source === "webhook" ? "Webhook" : "—")}
                      {" · "}{PAYMENT_METHOD_LABELS[tx.payment_method]}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {tx.status === "pending_review" && <Badge color="yellow">Review</Badge>}
                    {tx.status === "voided" && <Badge color="red">Void</Badge>}
                    {tx.source === "webhook" && tx.status === "confirmed" && <Badge color="blue">Auto</Badge>}
                    <span className="text-sm font-semibold">{formatIDR(Number(tx.total))}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Lightbox url={photoView} onClose={() => setPhotoView(null)} />
    </div>
  );
}
