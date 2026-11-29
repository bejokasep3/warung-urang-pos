"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  formatIDR,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
} from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import {
  BentoCard,
  StatusPill,
  ActionDrawer,
  RapportChartTooltip,
  formatShortIDR,
  RAPPORT_CHART_COLORS,
  Lightbox,
  Spinner,
} from "@/components/ui";
import { useBranch } from "@/lib/branch";
import {
  Wallet,
  ShoppingBag,
  Smartphone,
  ArrowUpRight,
  ArrowRight,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  Trophy,
  Store,
  Building2,
  AlertTriangle,
  Package,
  Ban,
  CheckCircle2,
  Banknote,
} from "lucide-react";

type RevenueRow = { day: string; revenue: number; net_profit: number; tx_count: number };
type SegRow = { segment: string; revenue: number; net_profit: number; tx_count: number };
type ActiveShift = {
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
  segment: string;
  payment_method: PaymentMethod;
  note: string | null;
  created_at: string;
  profiles: { display_name: string } | null;
  branches: { name: string } | null;
  transaction_items: { product_name: string; qty: number }[];
};
type PendingTx = {
  id: string;
  branch_id: string | null;
  total: number;
  status: string;
  source: string;
  payment_method: PaymentMethod;
  note: string | null;
  customer_ref: string | null;
  created_at: string;
  source_id: string | null;
  branches: { name: string } | null;
  source_wallet: { id: string; name: string } | null;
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
type WalletRow = {
  id: string;
  name: string;
  balance: number;
  branch_id: string | null;
  branches?: { name: string } | null;
};
type LowStockProduct = {
  id: string;
  name: string;
  stock_qty: number | null;
  branch_id: string | null;
  branches?: { name: string } | null;
};
type ProductAssignOption = {
  id: string;
  name: string;
  price: number;
  pricing_mode: string;
  product_options: { id: string; label: string; price: number }[];
};

const PERIODS = [
  { label: "Today", days: 1 },
  { label: "7D", days: 7 },
  { label: "14D", days: 14 },
  { label: "30D", days: 30 },
];
const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const LOW_WALLET = 50_000;
const LOW_STOCK = 5;

function getPeriodRange(
  periodMode: "rolling" | "month",
  days: number,
  monthAnchor: Date
): [Date, Date] {
  const monthStart = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth(), 1, 0, 0, 0, 0);
  const monthEnd = new Date(monthAnchor.getFullYear(), monthAnchor.getMonth() + 1, 1, 0, 0, 0, 0);

  if (periodMode === "month") {
    return [monthStart, monthEnd];
  }

  // Clamp rolling periods strictly inside the selected month boundary (matching 708e962)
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

function getTodayRange(): [Date, Date] {
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return [from, to];
}

function getPeriodDays(
  periodMode: "rolling" | "month",
  days: number,
  monthAnchor: Date,
  fromDate?: Date
): number {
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
  return Math.max(1, days);
}

function formatElapsed(startedAt: string): string {
  const total = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function ElapsedBadge({ startedAt }: { startedAt: string }) {
  const [elapsed, setElapsed] = useState(() => formatElapsed(startedAt));
  useEffect(() => {
    const t = setInterval(() => setElapsed(formatElapsed(startedAt)), 1000);
    return () => clearInterval(t);
  }, [startedAt]);
  return (
    <span className="px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink font-mono text-[10px] font-bold shrink-0">
      {elapsed}
    </span>
  );
}

export default function DashboardPage() {
  const {
    branches,
    branchId,
    setBranchId,
    viewAllBranches,
    setViewAllBranches,
    isSuper,
    ready,
  } = useBranch();

  const isGlobal = isSuper && viewAllBranches;

  const [days, setDays] = useState(14);
  const [periodMode, setPeriodMode] = useState<"rolling" | "month">("month");
  const [monthAnchor, setMonthAnchor] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Core overview metrics
  const [series, setSeries] = useState<RevenueRow[] | null>(null);
  const [segments, setSegments] = useState<SegRow[]>([]);
  const [todaySegments, setTodaySegments] = useState<SegRow[]>([]);
  const [activeShifts, setActiveShifts] = useState<ActiveShift[]>([]);
  const [recent, setRecent] = useState<RecentTx[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [pendingTxs, setPendingTxs] = useState<PendingTx[]>([]);
  const [depositWallets, setDepositWallets] = useState<WalletRow[]>([]);
  const [physicalCashTotal, setPhysicalCashTotal] = useState<number | null>(null);
  const [lowStockItems, setLowStockItems] = useState<LowStockProduct[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRow[]>([]);

  // All-Branches comparison stats
  const [overview, setOverview] = useState<BranchOverviewRow[]>([]);

  // UI interactions
  const [photoView, setPhotoView] = useState<string | null>(null);
  const [activityTabOverride, setActivityTabOverride] = useState<"leaderboard" | "feed" | null>(null);
  const activityTab = activityTabOverride ?? (isGlobal ? "leaderboard" : "feed");

  // Inline ActionDrawer for pending webhook review
  const [drawerTx, setDrawerTx] = useState<PendingTx | null>(null);
  const [drawerProducts, setDrawerProducts] = useState<ProductAssignOption[]>([]);
  const [drawerSources, setDrawerSources] = useState<{ id: string; name: string }[]>([]);
  const [assignProductId, setAssignProductId] = useState("");
  const [assignOptionId, setAssignOptionId] = useState("");
  const [assignQty, setAssignQty] = useState("1");
  const [isDepositMode, setIsDepositMode] = useState(false);
  const [depositSourceId, setDepositSourceId] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [depositNote, setDepositNote] = useState("");
  const [drawerSaving, setDrawerSaving] = useState(false);
  const [drawerError, setDrawerError] = useState("");

  const load = useCallback(async () => {
    if (!ready) return;
    if (!isGlobal && !branchId) return;

    const sb = supabase();
    const [from, to] = getPeriodRange(periodMode, days, monthAnchor);
    const [todayFrom, todayTo] = getTodayRange();
    const branchArg = isGlobal ? {} : { p_branch_id: branchId! };

    // Queries common to both All Branches and Single Branch
    let walletQuery = sb
      .from("deposit_sources")
      .select("id, name, balance, branch_id, branches(name)")
      .eq("is_active", true)
      .order("name");
    if (!isGlobal && branchId) {
      walletQuery = walletQuery.eq("branch_id", branchId);
    }

    let lowStockQuery = sb
      .from("products")
      .select("id, name, stock_qty, branch_id, branches(name)")
      .eq("is_active", true)
      .not("stock_qty", "is", null)
      .lte("stock_qty", LOW_STOCK)
      .order("stock_qty", { ascending: true })
      .limit(5);
    if (!isGlobal && branchId) {
      lowStockQuery = lowStockQuery.eq("branch_id", branchId);
    }

    let shiftsQuery = sb
      .from("shifts")
      .select("id, started_at, opening_cash, attendance_photo_path, profiles(display_name), branches(name)")
      .eq("status", "active")
      .order("started_at");
    if (!isGlobal && branchId) {
      shiftsQuery = shiftsQuery.eq("branch_id", branchId);
    }

    let recentQuery = sb
      .from("transactions")
      .select(
        "id, total, status, source, segment, payment_method, note, created_at, profiles(display_name), branches(name), transaction_items(product_name, qty)"
      )
      .eq("status", "confirmed")
      .order("created_at", { ascending: false })
      .limit(6);
    if (!isGlobal && branchId) {
      recentQuery = recentQuery.eq("branch_id", branchId);
    }

    let pendingCountQuery = sb
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_review");
    if (!isGlobal && branchId) {
      pendingCountQuery = pendingCountQuery.eq("branch_id", branchId);
    }

    let pendingListQuery = sb
      .from("transactions")
      .select(
        "id, branch_id, total, status, source, payment_method, note, customer_ref, created_at, source_id, branches(name), source_wallet:deposit_sources(id, name)"
      )
      .eq("status", "pending_review")
      .order("created_at", { ascending: false })
      .limit(5);
    if (!isGlobal && branchId) {
      pendingListQuery = pendingListQuery.eq("branch_id", branchId);
    }

    const [
      seriesRes,
      segRes,
      todaySegRes,
      lbRes,
      walletRes,
      lowStockRes,
      shiftsRes,
      recentRes,
      pendingCountRes,
      pendingListRes,
      treasuryRes,
      overviewRes,
    ] = await Promise.all([
      sb.rpc("revenue_series", { p_from: from.toISOString(), p_to: to.toISOString(), ...branchArg }),
      sb.rpc("segment_summary", { p_from: from.toISOString(), p_to: to.toISOString(), ...branchArg }),
      sb.rpc("segment_summary", { p_from: todayFrom.toISOString(), p_to: todayTo.toISOString(), ...branchArg }),
      sb.rpc("shift_leaderboard", { p_from: from.toISOString(), p_to: to.toISOString(), ...branchArg }),
      walletQuery,
      lowStockQuery,
      shiftsQuery,
      recentQuery,
      pendingCountQuery,
      pendingListQuery,
      !isGlobal && branchId
        ? sb.rpc("treasury_overview", { p_branch_id: branchId })
        : Promise.resolve({ data: null, error: null }),
      isGlobal
        ? sb.rpc("branch_overview", { p_from: from.toISOString(), p_to: to.toISOString() })
        : Promise.resolve({ data: null, error: null }),
    ]);

    setSeries((seriesRes.data as RevenueRow[]) ?? []);
    setSegments((segRes.data as SegRow[]) ?? []);
    setTodaySegments((todaySegRes.data as SegRow[]) ?? []);
    setLeaderboard((lbRes.data as LeaderboardRow[]) ?? []);
    setDepositWallets((walletRes.data as unknown as WalletRow[]) ?? []);
    setLowStockItems((lowStockRes.data as unknown as LowStockProduct[]) ?? []);
    setRecent((recentRes.data as unknown as RecentTx[]) ?? []);
    setPendingCount(pendingCountRes.count ?? 0);
    setPendingTxs((pendingListRes.data as unknown as PendingTx[]) ?? []);

    if (treasuryRes?.data) {
      const cashTotal = (treasuryRes.data as Array<{ kind: string; balance: number }>)
        .filter((p) => p.kind === "laci" || p.kind === "brankas")
        .reduce((s, p) => s + Number(p.balance), 0);
      setPhysicalCashTotal(cashTotal);
    } else {
      setPhysicalCashTotal(null);
    }

    setOverview((overviewRes?.data as BranchOverviewRow[]) ?? []);

    const active = (shiftsRes.data as unknown as ActiveShift[]) ?? [];
    const withPhotos = await Promise.all(
      active.map(async (s) => {
        if (!s.attendance_photo_path) return { ...s, photoUrl: null };
        const { data } = await sb.storage.from("attendance").createSignedUrl(s.attendance_photo_path, 3600);
        return { ...s, photoUrl: data?.signedUrl ?? null };
      })
    );
    setActiveShifts(withPhotos);
  }, [ready, isGlobal, branchId, days, periodMode, monthAnchor]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    const sb = supabase();
    const channel = sb
      .channel("dashboard_realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "shifts" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "deposit_sources" }, load)
      .subscribe();
    return () => {
      sb.removeChannel(channel);
    };
  }, [load]);

  // Inline ActionDrawer handlers for Pending Webhooks
  async function openPendingDrawer(tx: PendingTx) {
    setDrawerTx(tx);
    setDrawerError("");
    setAssignProductId("");
    setAssignOptionId("");
    setAssignQty("1");
    setIsDepositMode(false);
    setDepositSourceId(tx.source_wallet?.id ?? tx.source_id ?? "");
    setDepositAmount(String(tx.total));
    setDepositNote("");

    const targetBranch = tx.branch_id ?? branchId;
    if (targetBranch) {
      const sb = supabase();
      const [prodsRes, srcsRes] = await Promise.all([
        sb
          .from("products")
          .select("id, name, price, pricing_mode, product_options(id, label, price)")
          .eq("branch_id", targetBranch)
          .eq("is_active", true)
          .order("name"),
        sb
          .from("deposit_sources")
          .select("id, name")
          .eq("branch_id", targetBranch)
          .eq("is_active", true)
          .order("name"),
      ]);
      setDrawerProducts((prodsRes.data as unknown as ProductAssignOption[]) ?? []);
      setDrawerSources((srcsRes.data as Array<{ id: string; name: string }>) ?? []);
    }
  }

  const selectedAssignProduct = drawerProducts.find((p) => p.id === assignProductId);
  const assignIsPreset = selectedAssignProduct?.pricing_mode === "preset";

  async function handleAssignPending() {
    if (!drawerTx || !assignProductId) return;
    if (assignIsPreset && !assignOptionId) {
      setDrawerError("Please select a denomination option first");
      return;
    }
    setDrawerSaving(true);
    setDrawerError("");
    const { error: rpcErr } = await supabase().rpc("assign_pending_transaction", {
      p_tx_id: drawerTx.id,
      p_product_id: assignProductId,
      p_qty: Number(assignQty) || 1,
      ...(assignIsPreset ? { p_option_id: assignOptionId } : {}),
    });
    setDrawerSaving(false);
    if (rpcErr) {
      setDrawerError(rpcErr.message);
      return;
    }
    setDrawerTx(null);
    load();
  }

  async function handleDepositPending() {
    if (!drawerTx || !depositSourceId) {
      setDrawerError("Please select a deposit wallet first");
      return;
    }
    const amt = Number(depositAmount);
    if (!amt || amt <= 0) {
      setDrawerError("Invalid deposit amount");
      return;
    }
    setDrawerSaving(true);
    setDrawerError("");
    const { error: rpcErr } = await supabase().rpc("resolve_pending_as_deposit", {
      p_tx_id: drawerTx.id,
      p_source_id: depositSourceId,
      p_amount: amt,
      p_note: depositNote || undefined,
    });
    setDrawerSaving(false);
    if (rpcErr) {
      setDrawerError(rpcErr.message);
      return;
    }
    setDrawerTx(null);
    load();
  }

  async function handleVoidPending() {
    if (!drawerTx) return;
    if (!confirm(`Void this pending item (${formatIDR(Number(drawerTx.total))})?`)) return;
    setDrawerSaving(true);
    const { error: rpcErr } = await supabase().rpc("void_transaction", { p_tx_id: drawerTx.id });
    setDrawerSaving(false);
    if (rpcErr) {
      setDrawerError(rpcErr.message);
      return;
    }
    setDrawerTx(null);
    load();
  }

  // Calculations
  const now = new Date();
  const nowIsCurrentMonth =
    monthAnchor.getFullYear() === now.getFullYear() &&
    monthAnchor.getMonth() === now.getMonth();
  const [from] = getPeriodRange(periodMode, days, monthAnchor);
  const periodDays = getPeriodDays(periodMode, days, monthAnchor, from);
  const periodLabel =
    periodMode === "month"
      ? `${MONTHS_EN[monthAnchor.getMonth()]} ${monthAnchor.getFullYear()}`
      : days === 1
      ? "Today"
      : `Last ${days} days`;

  const totalRevenue = series ? series.reduce((s, r) => s + Number(r.revenue), 0) : 0;
  const totalProfit = series ? series.reduce((s, r) => s + Number(r.net_profit), 0) : 0;
  const totalTx = series ? series.reduce((s, r) => s + Number(r.tx_count), 0) : 0;
  const activeSeriesDays = series ? Math.max(1, series.filter((r) => Number(r.revenue) > 0 || Number(r.net_profit) > 0).length) : periodDays;

  const warungRow = segments.find((s) => s.segment === "warung");
  const konterRow = segments.find((s) => s.segment === "konter");
  const warungRev = Number(warungRow?.revenue ?? 0);
  const warungProfit = Number(warungRow?.net_profit ?? 0);
  const konterRev = Number(konterRow?.revenue ?? 0);
  const konterProfit = Number(konterRow?.net_profit ?? 0);
  const konterTx = Number(konterRow?.tx_count ?? 0);

  // Today's exact numbers (especially for Today's Konter Net Profit!)
  const todayKonterRow = todaySegments.find((s) => s.segment === "konter");
  const todayKonterProfit = Number(todayKonterRow?.net_profit ?? 0);
  const todayKonterRev = Number(todayKonterRow?.revenue ?? 0);
  const todayKonterTx = Number(todayKonterRow?.tx_count ?? 0);

  // Daily averages
  const konterDailyAvgProfit = konterProfit / activeSeriesDays;
  const warungDailyAvgRev = warungRev / activeSeriesDays;
  const konterMarginPct = konterRev > 0 ? ((konterProfit / konterRev) * 100).toFixed(1) : "0.0";

  // Segment mix percentages (Revenue vs Net Profit)
  const segRevTotal = warungRev + konterRev || 1;
  const warungRevPct = warungRev + konterRev > 0 ? Math.round((warungRev / segRevTotal) * 100) : 0;
  const konterRevPct = warungRev + konterRev > 0 ? 100 - warungRevPct : 0;

  const segProfitTotal = Math.max(0, warungProfit) + Math.max(0, konterProfit) || 1;
  const warungProfitPct =
    warungProfit + konterProfit > 0 ? Math.round((Math.max(0, warungProfit) / segProfitTotal) * 100) : 0;
  const konterProfitPct = warungProfit + konterProfit > 0 ? 100 - warungProfitPct : 0;

  // Aggregate wallets nicely for display
  const displayedWallets = useMemo(() => {
    if (!isGlobal) return depositWallets;
    // In All Branches mode, group wallets by lowercase name across branches or show individual tagged ones
    const byName = new Map<string, { id: string; name: string; balance: number; branchLabel: string }>();
    for (const w of depositWallets) {
      const key = w.name.trim().toLowerCase();
      const existing = byName.get(key);
      if (existing) {
        existing.balance += Number(w.balance);
        existing.branchLabel = "All branches combined";
      } else {
        byName.set(key, {
          id: w.id,
          name: w.name,
          balance: Number(w.balance),
          branchLabel: w.branches?.name ?? "Branch wallet",
        });
      }
    }
    return [...byName.values()].sort((a, b) => b.balance - a.balance);
  }, [isGlobal, depositWallets]);

  const lowWallets = useMemo(
    () => depositWallets.filter((w) => Number(w.balance) < LOW_WALLET),
    [depositWallets]
  );

  const totalDigitalLiquidity = useMemo(
    () => depositWallets.reduce((s, w) => s + Number(w.balance), 0),
    [depositWallets]
  );

  const currentBranchName = branches.find((b) => b.id === branchId)?.name ?? "Branch";

  function prevMonth() {
    setMonthAnchor((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
    setPeriodMode("month");
  }
  function nextMonth() {
    if (nowIsCurrentMonth) return;
    setMonthAnchor((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
    setPeriodMode("month");
  }

  if (!series) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const alertTotal = pendingCount + lowWallets.length + lowStockItems.length;

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* ── Top Bar: Title + Branch Context + Period Controls ── */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
              {isGlobal ? "All Branches Overview" : `${currentBranchName} Overview`}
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
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  activeShifts.length > 0 ? "bg-warung animate-pulse" : "bg-stone-300"
                }`}
              />
              {activeShifts.length > 0
                ? isGlobal
                  ? `${activeShifts.length} active shifts across network`
                  : `${activeShifts.map((s) => s.profiles?.display_name ?? "Cashier").join(", ")} on duty`
                : "No active cashier shift"}
            </span>
            <span>•</span>
            <span className="font-semibold text-ink">{periodLabel}</span>
          </p>
        </div>

        {/* Period Controls: Today | 7D | 14D | 30D + Month Stepper */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center bg-surface-subtle p-1 rounded-full border border-border-hairline">
            {PERIODS.map((p) => (
              <button
                key={p.days}
                type="button"
                onClick={() => {
                  const curMonth = new Date();
                  setMonthAnchor(new Date(curMonth.getFullYear(), curMonth.getMonth(), 1));
                  setDays(p.days);
                  setPeriodMode("rolling");
                }}
                className={`px-3 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                  periodMode === "rolling" && days === p.days
                    ? "bg-ink text-white shadow-sm"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1 bg-surface-subtle p-1 rounded-full border border-border-hairline">
            <button
              type="button"
              onClick={prevMonth}
              className="p-1 rounded-full text-ink-muted hover:text-ink hover:bg-black/[0.04] cursor-pointer"
              title="Previous Month"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode("month")}
              className={`px-2.5 py-1 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                periodMode === "month"
                  ? "bg-ink text-white shadow-sm"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              {MONTHS_EN[monthAnchor.getMonth()].slice(0, 3)} {monthAnchor.getFullYear()}
            </button>
            <button
              type="button"
              onClick={nextMonth}
              disabled={nowIsCurrentMonth}
              className="p-1 rounded-full text-ink-muted hover:text-ink hover:bg-black/[0.04] disabled:opacity-30 cursor-pointer"
              title="Next Month"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>

      {/* ── Quick Branch Filter Pills (All Branches Mode Only — quick jump into any store) ── */}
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

      {/* ── Top 4-Card KPI Strip ── */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-surface-subtle border border-border-hairline flex items-center justify-center shrink-0 text-ink">
            <Wallet className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between">
              <span>Total Revenue</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-neutral-soft text-ink-muted">
                {totalTx} tx
              </span>
            </div>
            <div className="text-lg font-extrabold idr-num text-ink mt-0.5">
              {formatIDR(totalRevenue)}
            </div>
          </div>
        </div>

        <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-warung-soft flex items-center justify-center shrink-0 text-warung">
            <TrendingUp className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between">
              <span>Total Net Profit</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink">
                {totalRevenue > 0 ? `${((totalProfit / totalRevenue) * 100).toFixed(1)}%` : "0%"} margin
              </span>
            </div>
            <div className="text-lg font-extrabold idr-num text-warung mt-0.5">
              {formatIDR(totalProfit)}
            </div>
          </div>
        </div>

        <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-warung-soft flex items-center justify-center shrink-0 text-warung">
            <ShoppingBag className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between">
              <span>Warung Retail</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink">
                {warungRevPct}% rev
              </span>
            </div>
            <div className="text-lg font-extrabold idr-num text-ink mt-0.5">
              {formatIDR(warungRev)}
            </div>
          </div>
        </div>

        <div className="bento-frosted px-4 py-3.5 flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-konter-soft flex items-center justify-center shrink-0 text-konter">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-ink-muted flex items-center justify-between">
              <span>Konter Digital</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-konter-soft text-konter-ink">
                Net {formatShortIDR(konterProfit)}
              </span>
            </div>
            <div className="text-lg font-extrabold idr-num text-ink mt-0.5">
              {formatIDR(konterRev)}
            </div>
          </div>
        </div>
      </section>

      {/* ── Main 12-Column Asymmetric Bento Grid (7 cols / 5 cols) ── */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left 7 cols: Revenue Trend Chart + Underneath 2 Operational Cards */}
        <div className="xl:col-span-7 min-w-0 max-w-full flex flex-col gap-5 overflow-hidden">
          {/* Revenue & Net Profit Trend Card */}
          <BentoCard variant="frosted" padding="md" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold tracking-tight text-ink">
                  Revenue &amp; Net Profit Trend
                </h2>
                <div className="flex items-center gap-3 mt-1 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="w-2.5 h-2.5 rounded-full bg-warung" />
                    Total Revenue
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <span className="w-2.5 h-2.5 rounded-full bg-konter" />
                    Net Profit
                  </span>
                </div>
              </div>

              <span className="px-2.5 py-1 rounded-full bg-surface-subtle text-ink font-mono text-xs font-bold">
                {series.length} days
              </span>
            </div>

            <div className="h-60 w-full min-w-0 max-w-full overflow-hidden">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart
                  data={series}
                  margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="warungGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={RAPPORT_CHART_COLORS.warung} stopOpacity={0.24} />
                      <stop offset="95%" stopColor={RAPPORT_CHART_COLORS.warung} stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="profitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={RAPPORT_CHART_COLORS.konter} stopOpacity={0.16} />
                      <stop offset="95%" stopColor={RAPPORT_CHART_COLORS.konter} stopOpacity={0.0} />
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
                    fill="url(#warungGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="net_profit"
                    name="Net Profit"
                    stroke={RAPPORT_CHART_COLORS.konter}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    fillOpacity={1}
                    fill="url(#profitGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </BentoCard>

          {/* Underneath 2 Equal Bento Cards: Daily Konter Profit Pulse + Dual Segment Mix */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            {/* Card A: Daily Net Konter Profit + Warung Daily Avg (Replaces Daily Shift Target) */}
            <BentoCard variant="frosted" padding="sm" className="flex flex-col justify-between gap-3 border-l-4 border-l-konter">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-konter">
                    Daily Konter Net Profit
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    Today’s net margin &amp; daily pace
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-konter-soft text-konter-ink font-mono text-[10px] font-bold">
                  {konterMarginPct}% margin
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="p-2.5 rounded-2xl bg-canvas border border-black/[0.05]">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Today Net
                  </div>
                  <div className="text-base font-extrabold idr-num text-konter mt-0.5">
                    {formatIDR(todayKonterProfit)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5 font-mono">
                    {todayKonterTx} tx · {formatShortIDR(todayKonterRev)}
                  </div>
                </div>

                <div className="p-2.5 rounded-2xl bg-canvas border border-black/[0.05]">
                  <div className="text-[10px] font-bold uppercase text-ink-muted">
                    Avg / Day ({activeSeriesDays}d)
                  </div>
                  <div className="text-base font-extrabold idr-num text-ink mt-0.5">
                    {formatIDR(Math.round(konterDailyAvgProfit))}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5 font-mono">
                    {konterTx > 0
                      ? `${formatIDR(Math.round(konterProfit / konterTx))}/tx`
                      : "0 tx"}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-black/[0.05] flex items-center justify-between text-[11px]">
                <span className="text-ink-muted font-medium">
                  Warung Avg/day:{" "}
                  <strong className="text-warung idr-num">
                    {formatShortIDR(Math.round(warungDailyAvgRev))}
                  </strong>
                </span>
                <Link
                  href="/daily-profit"
                  className="inline-flex items-center gap-1 font-bold text-konter hover:underline"
                >
                  <span>Date detail</span>
                  <ArrowUpRight className="w-3 h-3" />
                </Link>
              </div>
            </BentoCard>

            {/* Card B: Dual Segment Mix (Revenue vs Net Profit) */}
            <BentoCard variant="frosted" padding="sm" className="flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-ink">
                    Segment Mix
                  </div>
                  <div className="text-[11px] text-ink-muted">
                    Revenue vs. Net Profit share
                  </div>
                </div>
                <span className="text-[11px] font-bold text-ink idr-num">
                  {warungRevPct}% / {konterRevPct}%
                </span>
              </div>

              <div className="space-y-2.5 my-auto">
                <div>
                  <div className="flex items-center justify-between text-[10px] font-bold text-ink-muted mb-1">
                    <span>REVENUE SHARE</span>
                    <span className="font-mono text-ink">
                      W {warungRevPct}% · K {konterRevPct}%
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-[#EFECE4] overflow-hidden flex">
                    <div
                      style={{ width: `${warungRevPct}%` }}
                      className="bg-warung h-full transition-all duration-300"
                    />
                    <div
                      style={{ width: `${konterRevPct}%` }}
                      className="bg-konter h-full transition-all duration-300"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[10px] font-bold text-ink-muted mb-1">
                    <span>NET PROFIT SHARE</span>
                    <span className="font-mono text-ink">
                      W {warungProfitPct}% · K {konterProfitPct}%
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-[#EFECE4] overflow-hidden flex">
                    <div
                      style={{ width: `${warungProfitPct}%` }}
                      className="bg-warung h-full transition-all duration-300"
                    />
                    <div
                      style={{ width: `${konterProfitPct}%` }}
                      className="bg-konter h-full transition-all duration-300"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-black/[0.05] flex items-center justify-between text-[11px] font-semibold">
                <span className="text-warung flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-warung" />
                  Warung ({formatShortIDR(warungProfit)} net)
                </span>
                <span className="text-konter flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-konter" />
                  Konter ({formatShortIDR(konterProfit)} net)
                </span>
              </div>
            </BentoCard>
          </div>
        </div>

        {/* Right 5 cols: Charcoal Digital Wallets & Live Cash Snapshot */}
        <div className="xl:col-span-5 bg-ink text-white rounded-bento p-6 shadow-dock flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold text-white tracking-tight">
                {isGlobal ? "Network Liquidity & Wallets" : `${currentBranchName} Liquidity`}
              </h2>
              <p className="text-xs text-white/60 mt-0.5">
                {isGlobal
                  ? "Combined active deposit balances across stores"
                  : "Live active wallets & cash drawer registers"}
              </p>
            </div>
            <Link
              href="/keuangan"
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
              title="Open Finance & Treasury"
            >
              <ArrowUpRight className="w-4 h-4" />
            </Link>
          </div>

          {displayedWallets.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 my-auto">
              {displayedWallets.slice(0, 4).map((w, idx) => {
                const tones = ["warung", "konter", "charcoal", "mustard"] as const;
                const tone = tones[idx % 4];
                const bgClass =
                  tone === "warung"
                    ? "bg-warung text-white"
                    : tone === "konter"
                    ? "bg-konter text-white"
                    : tone === "mustard"
                    ? "bg-target text-ink"
                    : "bg-[#232327] text-white border border-white/10";
                const subClass = tone === "mustard" ? "text-ink/75" : "text-white/75";
                const isLow = w.balance < LOW_WALLET;

                return (
                  <div
                    key={w.id}
                    className={`${bgClass} rounded-tile p-4 flex flex-col justify-between min-h-[120px] shadow-sm transition-transform hover:-translate-y-0.5`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{w.name}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          isLow ? "bg-konter text-white ring-1 ring-white/40" : "bg-black/15"
                        }`}
                      >
                        {isLow ? "Low" : "Synced"}
                      </span>
                    </div>
                    <div className="mt-4">
                      <div className="text-lg font-extrabold idr-num">
                        {formatIDR(Number(w.balance))}
                      </div>
                      <div className={`text-[11px] ${subClass} mt-0.5 truncate`}>
                        {"branchLabel" in w
                          ? w.branchLabel
                          : w.branches?.name ?? "Active Pocket"}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="my-auto py-8 px-4 rounded-tile bg-white/5 border border-white/10 text-center space-y-2">
              <p className="text-xs text-white/70">
                No active digital wallets configured for this branch yet.
              </p>
              <Link
                href="/inventory"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-target text-ink text-xs font-bold"
              >
                Setup Wallets &rarr;
              </Link>
            </div>
          )}

          {/* Liquidity Footer: Digital + Physical Cash */}
          <div className="mt-5 pt-4 border-t border-white/10 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-white/70 font-medium">Total Digital Liquidity</span>
              <span className="font-extrabold idr-num text-target text-sm">
                {formatIDR(totalDigitalLiquidity)}
              </span>
            </div>
            {physicalCashTotal !== null && (
              <div className="flex items-center justify-between">
                <span className="text-white/70 font-medium flex items-center gap-1.5">
                  <Banknote className="w-3.5 h-3.5 text-emerald-400" />
                  Physical Cash (Laci + Brankas)
                </span>
                <span className="font-bold idr-num text-white">
                  {formatIDR(physicalCashTotal)}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ── Row 2: 3-Column Operations & Live Floor Bento Row ── */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Card 1: Needs Attention (Pending Webhooks + Low Wallet + Low Stock) */}
        <BentoCard variant="frosted" padding="md" className="flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink tracking-tight flex items-center gap-1.5">
                <AlertTriangle
                  size={15}
                  className={alertTotal > 0 ? "text-konter" : "text-warung"}
                />
                <span>Needs Attention</span>
              </h2>
              <StatusPill
                status={alertTotal > 0 ? "pending_review" : "healthy"}
                label={alertTotal > 0 ? `${alertTotal} items` : "All clear"}
              />
            </div>

            {/* Pending Webhooks inline list */}
            {pendingTxs.length > 0 && (
              <div className="space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                  Pending Webhooks ({pendingCount})
                </div>
                {pendingTxs.slice(0, 3).map((tx) => (
                  <div
                    key={tx.id}
                    className="p-2.5 rounded-2xl bg-canvas border border-black/[0.05] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-ink truncate">
                        {tx.note ?? "Incoming Payment"}
                      </div>
                      <div className="text-[10px] text-ink-muted idr-num truncate">
                        {isGlobal && tx.branches?.name ? `${tx.branches.name} · ` : ""}
                        {PAYMENT_METHOD_LABELS[tx.payment_method] ?? tx.source} ·{" "}
                        {formatIDR(Number(tx.total))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openPendingDrawer(tx)}
                      className="px-2.5 py-1 rounded-full bg-warung text-white text-[10px] font-bold hover:bg-[#356653] transition-colors shrink-0 cursor-pointer"
                    >
                      Review
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Low Wallet Alerts */}
            {lowWallets.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-konter">
                  Low Wallet Balance (&lt; 50k)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {lowWallets.slice(0, 4).map((w) => (
                    <Link
                      key={w.id}
                      href="/inventory"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-konter-soft text-konter-ink text-[11px] font-bold hover:opacity-90"
                    >
                      <span>{w.name}</span>
                      <span className="font-mono">{formatShortIDR(Number(w.balance))}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {/* Low Physical Stock Alerts */}
            {lowStockItems.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-ink-muted flex items-center gap-1">
                  <Package size={11} />
                  <span>Low Stock (&le; {LOW_STOCK})</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {lowStockItems.slice(0, 4).map((p) => (
                    <Link
                      key={p.id}
                      href="/inventory"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-target-soft text-target-ink text-[11px] font-bold hover:opacity-90"
                    >
                      <span className="truncate max-w-[110px]">{p.name}</span>
                      <span className="font-mono">({p.stock_qty})</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}

            {alertTotal === 0 && (
              <div className="py-6 text-center text-xs text-ink-muted">
                No pending webhooks, low wallets, or low-stock warnings right now.
              </div>
            )}
          </div>

          <Link
            href="/transactions"
            className="mt-4 text-xs font-bold text-ink hover:text-warung text-left inline-flex items-center gap-1 transition-colors"
          >
            Open transaction journal <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </BentoCard>

        {/* Card 2: Active Shifts (Always visible in both All Branches & Single Branch) */}
        <BentoCard variant="frosted" padding="md" className="flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-bold text-ink tracking-tight">
                Active Shifts (Live Floor)
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-warung">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    activeShifts.length > 0 ? "bg-warung animate-pulse" : "bg-stone-300"
                  }`}
                />
                {activeShifts.length > 0 ? `${activeShifts.length} live` : "Idle"}
              </span>
            </div>

            <div className="space-y-3">
              {activeShifts.length === 0 ? (
                <div className="py-8 text-center text-xs text-ink-muted">
                  No cashier shifts currently open
                  {isGlobal ? " across branches." : ` in ${currentBranchName}.`}
                </div>
              ) : (
                activeShifts.slice(0, 4).map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center gap-3 p-2.5 rounded-2xl bg-canvas border border-black/[0.04]"
                  >
                    {s.photoUrl ? (
                      <button
                        type="button"
                        onClick={() => setPhotoView(s.photoUrl!)}
                        className="cursor-pointer shrink-0"
                        title="View attendance selfie"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={s.photoUrl}
                          alt="Attendance"
                          className="w-9 h-9 rounded-full object-cover ring-2 ring-warung/40"
                        />
                      </button>
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-surface-subtle text-ink text-xs font-bold flex items-center justify-center shrink-0">
                        {s.profiles?.display_name ? s.profiles.display_name[0] : "S"}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-ink truncate">
                        {s.profiles?.display_name ?? "Cashier"}
                      </div>
                      <div className="text-[11px] text-ink-muted truncate font-mono">
                        {isGlobal && s.branches?.name ? `${s.branches.name} · ` : ""}
                        Open {formatShortIDR(Number(s.opening_cash))}
                      </div>
                    </div>
                    <ElapsedBadge startedAt={s.started_at} />
                  </div>
                ))
              )}
            </div>
          </div>

          <Link
            href="/staff"
            className="mt-4 text-xs font-bold text-ink hover:text-warung text-left inline-flex items-center gap-1 transition-colors"
          >
            View daily shift history <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </BentoCard>

        {/* Card 3: Tabbed Recent Activity / Staff Leaderboard */}
        <BentoCard variant="frosted" padding="md" className="flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-1.5">
                {activityTab === "leaderboard" ? (
                  <Trophy size={15} className="text-target" />
                ) : (
                  <span className="w-2 h-2 rounded-full bg-warung" />
                )}
                <h2 className="text-sm font-bold text-ink tracking-tight">
                  {activityTab === "leaderboard" ? "Shift Leaderboard" : "Recent Sales"}
                </h2>
              </div>

              <div className="inline-flex bg-surface-subtle p-0.5 rounded-full border border-border-hairline">
                <button
                  type="button"
                  onClick={() => setActivityTabOverride("feed")}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold transition-colors cursor-pointer ${
                    activityTab === "feed" ? "bg-ink text-white" : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Live Feed
                </button>
                <button
                  type="button"
                  onClick={() => setActivityTabOverride("leaderboard")}
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold transition-colors cursor-pointer ${
                    activityTab === "leaderboard"
                      ? "bg-ink text-white"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  Top Staff
                </button>
              </div>
            </div>

            {activityTab === "leaderboard" ? (
              <div className="space-y-3">
                {leaderboard.length === 0 ? (
                  <div className="py-8 text-center text-xs text-ink-muted">
                    No shift ranking entries for {periodLabel}.
                  </div>
                ) : (
                  leaderboard.slice(0, 4).map((s, idx) => (
                    <div key={s.staff_id} className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full ${
                            idx === 0
                              ? "bg-ink text-target"
                              : idx === 1
                              ? "bg-neutral-soft text-ink"
                              : "bg-surface-subtle text-ink"
                          } text-xs font-bold flex items-center justify-center shrink-0`}
                        >
                          {s.display_name ? s.display_name.slice(0, 2).toUpperCase() : idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-ink truncate">
                            {s.display_name}
                          </div>
                          <div className="text-[11px] text-ink-muted">
                            {s.shift_count} shifts · {s.total_tx} tx
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-extrabold idr-num text-ink">
                          {formatShortIDR(Number(s.total_sales))}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {recent.length === 0 ? (
                  <div className="py-8 text-center text-xs text-ink-muted">
                    No confirmed transactions yet.
                  </div>
                ) : (
                  recent.slice(0, 4).map((tx) => (
                    <div key={tx.id} className="flex items-start gap-2.5">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          tx.segment === "konter" ? "bg-konter" : "bg-warung"
                        }`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-ink truncate">
                          {tx.transaction_items.length > 0
                            ? tx.transaction_items
                                .map((i) => `${i.product_name} ×${i.qty}`)
                                .join(", ")
                            : tx.note ?? "Transaction"}
                        </div>
                        <div className="text-[11px] text-ink-muted flex items-center justify-between mt-0.5">
                          <span className="truncate">
                            {new Date(tx.created_at).toLocaleTimeString("en-US", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                            {isGlobal && tx.branches?.name ? ` · ${tx.branches.name}` : ""}
                          </span>
                          <span className="font-extrabold idr-num text-ink shrink-0 ml-2">
                            {formatIDR(Number(tx.total))}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          <span className="mt-4 text-[11px] text-ink-muted font-medium">
            Scope: <strong className="text-ink">{periodLabel}</strong>
          </span>
        </BentoCard>
      </section>

      {/* ── All Branches Comparison Table (Click any row to open Branch Detail) ── */}
      {isGlobal && overview.length > 0 && (
        <BentoCard variant="frosted" padding="md" className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-bold tracking-tight text-ink">
                Store Performance Comparison — All Branches
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Click any branch row to drill into that branch’s detailed Overview
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-surface-subtle text-ink text-[11px] font-bold">
              {overview.length} active branches
            </span>
          </div>

          <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] text-[10px] uppercase tracking-widest text-ink-muted font-bold">
                  <th className="py-2.5 text-left">Branch</th>
                  <th className="py-2.5 text-right">Warung Revenue</th>
                  <th className="py-2.5 text-right">Konter Revenue</th>
                  <th className="py-2.5 text-right">Total Net Profit</th>
                  <th className="py-2.5 text-right">Wallet Liquidity</th>
                  <th className="py-2.5 text-center">Shifts</th>
                  <th className="py-2.5 text-right">Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {overview.map((b) => (
                  <tr
                    key={b.branch_id}
                    onClick={() => {
                      setBranchId(b.branch_id);
                      setViewAllBranches(false);
                    }}
                    className="hover:bg-surface-subtle/80 transition-colors cursor-pointer group"
                  >
                    <td className="py-3">
                      <div className="font-bold text-xs text-ink group-hover:text-warung flex items-center gap-1.5">
                        <span>{b.branch_name}</span>
                        <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </div>
                      <div className="text-[10px] text-ink-muted font-mono">{b.branch_code}</div>
                    </td>
                    <td className="py-3 text-right font-extrabold idr-num text-warung">
                      {formatIDR(Number(b.warung_revenue))}
                    </td>
                    <td className="py-3 text-right font-extrabold idr-num text-konter">
                      {formatIDR(Number(b.konter_revenue))}
                    </td>
                    <td className="py-3 text-right font-extrabold idr-num text-ink">
                      {formatIDR(Number(b.net_profit))}
                    </td>
                    <td className="py-3 text-right font-mono idr-num text-ink-muted">
                      {formatIDR(Number(b.wallet_balance))}
                    </td>
                    <td className="py-3 text-center">
                      {Number(b.active_shift_count) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-warung-soft text-warung-ink text-[10px] font-bold">
                          {b.active_shift_count} live
                        </span>
                      ) : (
                        <span className="text-ink-muted text-xs">—</span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {Number(b.pending_count) > 0 ? (
                        <StatusPill status="pending_review" label={`${b.pending_count}`} />
                      ) : (
                        <span className="text-ink-muted text-xs">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </BentoCard>
      )}

      {/* ── Inline ActionDrawer for Pending Webhook Review ── */}
      <ActionDrawer
        isOpen={drawerTx !== null}
        onClose={() => setDrawerTx(null)}
        title="Review Pending Payment"
        subtitle={
          drawerTx
            ? `${drawerTx.branches?.name ?? currentBranchName} · ${formatIDR(Number(drawerTx.total))}`
            : ""
        }
      >
        {drawerTx && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-white border border-border-hairline space-y-1">
              <div className="text-xs font-bold text-ink">
                {drawerTx.note ?? "Incoming Webhook Notification"}
              </div>
              <div className="text-[11px] text-ink-muted font-mono">
                {PAYMENT_METHOD_LABELS[drawerTx.payment_method] ?? drawerTx.source} ·{" "}
                {new Date(drawerTx.created_at).toLocaleString("en-US")}
              </div>
              <div className="text-lg font-extrabold idr-num text-konter pt-1">
                {formatIDR(Number(drawerTx.total))}
              </div>
            </div>

            {/* Toggle Assign vs Deposit */}
            <div className="grid grid-cols-2 gap-1.5 bg-surface-subtle p-1 rounded-full border border-border-hairline">
              <button
                type="button"
                onClick={() => setIsDepositMode(false)}
                className={`py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                  !isDepositMode ? "bg-ink text-white" : "text-ink-muted"
                }`}
              >
                Assign Product
              </button>
              <button
                type="button"
                onClick={() => setIsDepositMode(true)}
                className={`py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                  isDepositMode ? "bg-ink text-white" : "text-ink-muted"
                }`}
              >
                Record as Deposit
              </button>
            </div>

            {!isDepositMode ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Select Product
                  </label>
                  <select
                    value={assignProductId}
                    onChange={(e) => {
                      setAssignProductId(e.target.value);
                      setAssignOptionId("");
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-semibold text-ink"
                  >
                    <option value="">— Choose Product —</option>
                    {drawerProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.pricing_mode === "preset" ? "options" : formatIDR(Number(p.price))})
                      </option>
                    ))}
                  </select>
                </div>

                {assignIsPreset && selectedAssignProduct && (
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                      Option / Denomination
                    </label>
                    <select
                      value={assignOptionId}
                      onChange={(e) => setAssignOptionId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-semibold text-ink"
                    >
                      <option value="">— Select Option —</option>
                      {selectedAssignProduct.product_options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label} — {formatIDR(Number(o.price))}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Quantity
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={assignQty}
                    onChange={(e) => setAssignQty(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-mono font-bold text-ink"
                  />
                </div>

                {drawerError && <p className="text-xs text-konter font-semibold">{drawerError}</p>}

                <button
                  type="button"
                  onClick={handleAssignPending}
                  disabled={drawerSaving || !assignProductId}
                  className="w-full py-2.5 rounded-full bg-warung text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{drawerSaving ? "Assigning..." : "Confirm & Assign"}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Target Wallet
                  </label>
                  <select
                    value={depositSourceId}
                    onChange={(e) => setDepositSourceId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-semibold text-ink"
                  >
                    <option value="">— Choose Wallet —</option>
                    {drawerSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Amount (IDR)
                  </label>
                  <input
                    type="number"
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-mono font-bold text-ink"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-ink-muted mb-1">
                    Note (optional)
                  </label>
                  <input
                    type="text"
                    value={depositNote}
                    onChange={(e) => setDepositNote(e.target.value)}
                    placeholder="Manual top-up note..."
                    className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs text-ink"
                  />
                </div>

                {drawerError && <p className="text-xs text-konter font-semibold">{drawerError}</p>}

                <button
                  type="button"
                  onClick={handleDepositPending}
                  disabled={drawerSaving || !depositSourceId}
                  className="w-full py-2.5 rounded-full bg-ink text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <CheckCircle2 className="w-4 h-4 text-target" />
                  <span>{drawerSaving ? "Saving..." : "Resolve as Deposit"}</span>
                </button>
              </div>
            )}

            <div className="pt-3 border-t border-border-hairline">
              <button
                type="button"
                onClick={handleVoidPending}
                disabled={drawerSaving}
                className="w-full py-2 rounded-full bg-konter-soft text-konter-ink text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-konter hover:text-white transition-colors cursor-pointer"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Void Transaction</span>
              </button>
            </div>
          </div>
        )}
      </ActionDrawer>

      {/* Lightbox for attendance photo verification */}
      <Lightbox url={photoView} onClose={() => setPhotoView(null)} />
    </div>
  );
}
