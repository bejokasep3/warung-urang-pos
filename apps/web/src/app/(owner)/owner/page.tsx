"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from "recharts";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Card, Spinner } from "@/components/ui";
import { X, TrendingUp } from "lucide-react";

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

  const [overview, setOverview] = useState<BranchRow[] | null>(null);
  const [series, setSeries] = useState<RevenueRow[]>([]);
  const [segments, setSegments] = useState<SegRow[]>([]);
  const [selectedBranch, setSelectedBranch] = useState<BranchRow | null>(null);
  const [drilldown, setDrilldown] = useState<DrilldownData | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);

  const load = useCallback(async () => {
    const sb = supabase();
    const [overviewRes, seriesRes, segRes] = await Promise.all([
      sb.rpc("branch_overview", { p_from: monthStart.toISOString(), p_to: tomorrow.toISOString() }),
      sb.rpc("revenue_series", { p_from: thirtyDaysAgo.toISOString(), p_to: tomorrow.toISOString() }),
      sb.rpc("segment_summary", { p_from: monthStart.toISOString(), p_to: tomorrow.toISOString() }),
    ]);
    setOverview((overviewRes.data as BranchRow[]) ?? []);
    setSeries((seriesRes.data as RevenueRow[]) ?? []);
    setSegments((segRes.data as SegRow[]) ?? []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleBranchClick(branch: BranchRow) {
    setSelectedBranch(branch);
    setDrilldown(null);
    setDrillLoading(true);
    const sb = supabase();
    const [seriesRes, lbRes] = await Promise.all([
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
    setDrilldown({
      series: (seriesRes.data as RevenueRow[]) ?? [],
      leaderboard: (lbRes.data as LeaderboardRow[]) ?? [],
    });
    setDrillLoading(false);
  }

  if (!overview) return <div className="flex h-64 items-center justify-center"><Spinner /></div>;

  const totalRevenue = overview.reduce((s, b) => s + Number(b.revenue), 0);
  const totalProfit = overview.reduce((s, b) => s + Number(b.net_profit), 0);
  const totalTx = overview.reduce((s, b) => s + Number(b.tx_count), 0);
  const avgDaily = totalRevenue / daysElapsed;

  // TERATAS = cabang dengan rata-rata harian tertinggi
  const topBranchId = overview.length > 0
    ? [...overview].sort((a, b) => avgHarian(b) - avgHarian(a)).find(b => avgHarian(b) > 0)?.branch_id ?? null
    : null;

  const warungRow = segments.find((s) => s.segment === "warung");
  const konterRow = segments.find((s) => s.segment === "konter");

  return (
    <div className="space-y-5 mx-auto max-w-5xl">
      <div className="flex items-baseline gap-3">
        <h1 className="text-lg font-bold tracking-tight">LAPORAN OWNER</h1>
        <span className="text-xs font-semibold uppercase tracking-widest text-amber-600">{monthLabel}</span>
      </div>

      {/* ── Kartu per warung (FOKUS UTAMA, di atas) ── */}
      <div>
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-gray-600">
          Performa per Toko — {monthLabel}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {overview.map((b) => {
            const isTop = b.branch_id === topBranchId;
            const isSelected = selectedBranch?.branch_id === b.branch_id;
            return (
              <button
                key={b.branch_id}
                onClick={() => handleBranchClick(b)}
                className={`w-full rounded-lg text-left border p-4 transition-colors hover:border-amber-500/50 hover:bg-gray-50 ${
                  isSelected
                    ? "border-amber-500 bg-amber-500/5"
                    : "border-gray-200 bg-white"
                }`}
              >
                {/* Header kartu */}
                <div className="mb-3 flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold leading-tight">{b.branch_name}</p>
                    <p className="text-[10px] uppercase tracking-widest text-gray-500">{b.branch_code}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {isTop && (
                      <span className="flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-600">
                        <TrendingUp size={9} />
                        TERATAS
                      </span>
                    )}
                    {Number(b.active_shift_count) > 0 && (
                      <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-blue-600">
                        {Number(b.active_shift_count)} SHIFT AKTIF
                      </span>
                    )}
                    {Number(b.pending_count) > 0 && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-600">
                        {Number(b.pending_count)} PENDING
                      </span>
                    )}
                  </div>
                </div>

                {/* Angka utama: rata-rata harian */}
                <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Rata-rata / Hari</p>
                <p className="mt-0.5 font-mono text-xl font-bold tabular-nums">{formatIDR(avgHarian(b))}</p>
                <p className="mt-1 text-xs text-blue-600">
                  Bersih bulan ini {formatIDR(Number(b.net_profit))}
                </p>

                {/* Mini split warung/konter dalam omset */}
                <div className="mt-2 grid grid-cols-2 gap-x-3 text-[11px] text-gray-500">
                  <span>Warung: <span className="text-gray-700">{formatIDR(Number(b.warung_revenue))}</span></span>
                  <span>Konter: <span className="text-gray-700">{formatIDR(Number(b.konter_revenue))}</span></span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Panel drill-down (muncul saat kartu dipencet) ── */}
      {selectedBranch && (
        <div className="rounded-lg border border-amber-500/30 bg-white p-4">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-bold">{selectedBranch.branch_name}</h2>
              <p className="text-[10px] uppercase tracking-widest text-gray-500">Detail 30 hari terakhir</p>
            </div>
            <button
              onClick={() => { setSelectedBranch(null); setDrilldown(null); }}
              className="p-1 text-gray-500 hover:text-gray-800"
            >
              <X size={16} />
            </button>
          </div>

          {drillLoading ? (
            <div className="flex h-32 items-center justify-center"><Spinner /></div>
          ) : drilldown ? (
            <div className="space-y-4">
              {/* Omset penuh */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Pendapatan bulan ini" value={formatIDR(Number(selectedBranch.revenue))} />
                <StatCard label="Laba bersih" value={formatIDR(Number(selectedBranch.net_profit))} accent="blue" />
                <StatCard label="Saldo dompet" value={formatIDR(Number(selectedBranch.wallet_balance))}
                  warn={Number(selectedBranch.wallet_balance) < LOW_WALLET_THRESHOLD} />
                <StatCard label="Shift aktif" value={String(Number(selectedBranch.active_shift_count))} />
              </div>

              {/* Chart cabang */}
              <div>
                <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-gray-600">Tren 30 Hari</p>
                <div className="h-40">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={drilldown.series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E6EB" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 10, fill: "#65676B" }} stroke="#DCDFE4"
                        tickFormatter={(d: string) => d.slice(5).replace("-", "/")} />
                      <YAxis tick={{ fontSize: 10, fill: "#65676B" }} stroke="#DCDFE4" width={68}
                        tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}rb` : String(v)} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#FFFFFF", border: "1px solid #DCDFE4", borderRadius: 8, color: "#050505" }}
                        formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Pendapatan" : "Bersih"]}
                        labelFormatter={(d) => `Tanggal ${d}`}
                      />
                      <Area type="monotone" dataKey="revenue" stroke="#f59e0b" strokeWidth={2} fill="transparent" />
                      <Area type="monotone" dataKey="net_profit" stroke="#1877F2" strokeWidth={2} fill="transparent" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Leaderboard */}
              {drilldown.leaderboard.length > 0 && (
                <div>
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-gray-600">
                    Ranking Staff — {monthLabel}
                  </p>
                  <div className="divide-y divide-gray-200 border border-gray-200">
                    {drilldown.leaderboard.map((row, i) => (
                      <div key={row.staff_id} className="flex items-center gap-3 px-3 py-2">
                        <span className="w-5 text-center text-xs font-bold text-gray-500">#{i + 1}</span>
                        <span className="flex-1 text-sm font-medium">{row.display_name}</span>
                        <span className="font-mono text-sm tabular-nums">{formatIDR(Number(row.total_sales))}</span>
                        <span className="w-14 text-right text-xs text-gray-500">{Number(row.total_tx)} tx</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      {/* ── Ringkasan semua warung (di bawah, ringkas) ── */}
      <div className="border-t border-gray-200 pt-5">
        <h2 className="mb-3 text-[10px] font-semibold uppercase tracking-widest text-gray-500">
          Ringkasan Semua Warung — {monthLabel}
        </h2>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Pendapatan bulan ini" value={formatIDR(totalRevenue)} />
          <StatCard label="Laba bersih bulan ini" value={formatIDR(totalProfit)} accent="blue" />
          <StatCard label="Rata-rata omset/hari" value={formatIDR(avgDaily)} />
          <StatCard label="Total transaksi" value={String(totalTx)} sub="bulan ini" />
        </div>

        <Card title="Tren Pendapatan 30 Hari (Semua Warung)" className="mt-3">
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 5, right: 5, left: 5, bottom: 0 }}>
                <defs>
                  <linearGradient id="ownerRev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.3} />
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
                  width={68}
                  tickFormatter={(v: number) => v >= 1000 ? `${Math.round(v / 1000)}rb` : String(v)}
                />
                <Tooltip
                  contentStyle={{ backgroundColor: "#FFFFFF", border: "1px solid #DCDFE4", borderRadius: 8, color: "#050505" }}
                  labelStyle={{ color: "#65676B" }}
                  formatter={(value, name) => [formatIDR(Number(value)), name === "revenue" ? "Pendapatan" : "Bersih"]}
                  labelFormatter={(d) => `Tanggal ${d}`}
                />
                <Area type="monotone" dataKey="revenue" stroke="#f59e0b" strokeWidth={2} fill="url(#ownerRev)" />
                <Area type="monotone" dataKey="net_profit" stroke="#1877F2" strokeWidth={2} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <div className="mt-3 grid grid-cols-2 gap-3">
          {(["warung", "konter"] as const).map((seg) => {
            const row = seg === "warung" ? warungRow : konterRow;
            return (
              <div key={seg} className="rounded-lg border border-gray-200 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">
                  {seg === "warung" ? "Warung (kelontong)" : "Konter (digital)"}
                </p>
                <p className="mt-1 font-mono text-base font-bold tabular-nums">
                  {formatIDR(Number(row?.revenue ?? 0))}
                </p>
                <p className="text-xs text-blue-600">Bersih {formatIDR(Number(row?.net_profit ?? 0))}</p>
                <p className="mt-0.5 text-xs text-gray-500">{Number(row?.tx_count ?? 0)} transaksi</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, accent, warn }: {
  label: string;
  value: string;
  sub?: string;
  accent?: "blue";
  warn?: boolean;
}) {
  return (
    <div className={`rounded-lg border p-3 ${
      warn ? "border-red-500/40 bg-red-500/5" : "border-gray-200 bg-white"
    }`}>
      <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">{label}</p>
      <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${
        warn ? "text-red-600" : accent === "blue" ? "text-blue-600" : "text-gray-900"
      }`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-gray-500">{sub}</p>}
    </div>
  );
}
