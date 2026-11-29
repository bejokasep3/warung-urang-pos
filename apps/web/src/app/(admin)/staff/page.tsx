"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Plus, Pencil, Trophy, ChevronLeft, ChevronRight,
  Users, Clock, DollarSign, Calendar, ShieldCheck, UserCheck, AlertCircle
} from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase, FUNCTIONS_URL } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { ShiftDetailModal, type ShiftDetails } from "@/components/shift-detail";
import {
  BentoCard, StatusPill, Button, Input, Select, Field, Modal, Spinner, EmptyState,
  tableClass, thClass, tdClass,
} from "@/components/ui";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];
type Shift = Database["public"]["Tables"]["shifts"]["Row"];
type LeaderRow = {
  staff_id: string;
  display_name: string;
  shift_count: number;
  total_sales: number;
  total_tx: number;
  total_minutes: number;
};

const RANK_PERIODS = [
  { label: "7 Days", days: 7 },
  { label: "30 Days", days: 30 },
  { label: "90 Days", days: 90 },
];

const emptyForm = {
  user_id: null as string | null,
  username: "",
  display_name: "",
  pin: "",
  role: "staff" as "staff" | "admin" | "owner",
  is_active: true,
};

function todayStr(): string {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().split("T")[0];
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + delta);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

async function callAdminStaff(body: Record<string, unknown>) {
  const { data: sessionData } = await supabase().auth.getSession();
  const token = sessionData.session?.access_token;
  const res = await fetch(`${FUNCTIONS_URL}/admin-staff`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? "Failed to process");
  return json;
}

export default function StaffPage() {
  const pathname = usePathname();
  const { branchId } = useBranch();
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderRow[] | null>(null);
  const [rankDays, setRankDays] = useState(30);

  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Riwayat Shift Harian
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [dailyShifts, setDailyShifts] = useState<(Shift & { photoUrl?: string | null })[] | null>(null);

  // Modal detail shift
  const [selectedShift, setSelectedShift] = useState<{ shift: Shift; photoUrl: string | null } | null>(null);
  const [detailsCache, setDetailsCache] = useState<Record<string, ShiftDetails>>({});
  const [detailLoading, setDetailLoading] = useState(false);

  // Edit shift
  const [editShift, setEditShift] = useState<Shift | null>(null);
  const [editOpening, setEditOpening] = useState("");
  const [editOpeningWarung, setEditOpeningWarung] = useState("");
  const [editClosing, setEditClosing] = useState("");
  const [editClosingWarung, setEditClosingWarung] = useState("");
  const [editExpense, setEditExpense] = useState("");
  const [editExpenseWarung, setEditExpenseWarung] = useState("");
  const [editShiftError, setEditShiftError] = useState("");

  const isToday = selectedDate === todayStr();

  // ── Loaders ───────────────────────────────────────────────────────────────

  const load = useCallback(async () => {
    if (!branchId) return;
    const { data } = await supabase()
      .from("profiles")
      .select("*")
      .eq("branch_id", branchId)
      .order("role")
      .order("username");
    setProfiles(data ?? []);
  }, [branchId]);

  const loadLeaderboard = useCallback(async () => {
    if (!branchId) return;
    const from = new Date();
    from.setDate(from.getDate() - rankDays);
    const { data } = await supabase().rpc("shift_leaderboard", {
      p_from: from.toISOString(),
      p_to: new Date(Date.now() + 86_400_000).toISOString(),
      p_branch_id: branchId,
    });
    setLeaderboard((data as LeaderRow[]) ?? []);
  }, [rankDays, branchId]);

  const loadDailyShifts = useCallback(async () => {
    if (!branchId || !selectedDate) return;
    setDailyShifts(null);
    const sb = supabase();
    const startOfDay = new Date(`${selectedDate}T00:00:00`);
    const endOfDay = new Date(`${selectedDate}T23:59:59.999`);
    const { data, error: err } = await sb
      .from("shifts")
      .select("*")
      .eq("branch_id", branchId)
      .gte("started_at", startOfDay.toISOString())
      .lte("started_at", endOfDay.toISOString())
      .order("started_at", { ascending: false });
    if (err) { setDailyShifts([]); return; }
    const withPhotos = await Promise.all(
      (data ?? []).map(async (s) => {
        if (!s.attendance_photo_path) return { ...s, photoUrl: null };
        const { data: signed } = await sb.storage
          .from("attendance")
          .createSignedUrl(s.attendance_photo_path, 3600);
        return { ...s, photoUrl: signed?.signedUrl ?? null };
      })
    );
    setDailyShifts(withPhotos);
  }, [branchId, selectedDate]);

  async function loadShiftDetails(shift: Shift) {
    if (detailsCache[shift.id]) return;
    setDetailLoading(true);
    const sb = supabase();
    const [txsRes, mutsRes, walletRes] = await Promise.all([
      sb.from("transactions")
        .select("id, total, payment_method, status, segment, note, customer_ref, created_at, source_id, deposit_sources(name), transaction_items(product_name, qty, unit_price, unit_cost)")
        .eq("shift_id", shift.id)
        .order("created_at", { ascending: false }),
      sb.from("deposit_mutations")
        .select("id, amount, type, note, created_at, deposit_sources!inner(name, branch_id)")
        .eq("deposit_sources.branch_id", shift.branch_id ?? branchId ?? "")
        .gte("created_at", shift.started_at)
        .lte("created_at", shift.ended_at ?? new Date().toISOString())
        .order("created_at", { ascending: false }),
      sb.from("shift_wallet_counts")
        .select("id, expected_balance, counted_balance, variance, deposit_sources(name)")
        .eq("shift_id", shift.id),
    ]);
    setDetailsCache((prev) => ({
      ...prev,
      [shift.id]: {
        transactions: (txsRes.data ?? []) as any[],
        mutations: (mutsRes.data ?? []) as any[],
        walletCounts: (walletRes.data ?? []) as any[],
      },
    }));
    setDetailLoading(false);
  }

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadLeaderboard(); }, [loadLeaderboard]);
  useEffect(() => { loadDailyShifts(); }, [loadDailyShifts]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  function openCreate() {
    setForm(emptyForm);
    setError("");
    setModalOpen(true);
  }

  function openEdit(p: Profile) {
    setForm({
      user_id: p.id,
      username: p.username,
      display_name: p.display_name,
      pin: "",
      role: p.role,
      is_active: p.is_active,
    });
    setError("");
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (form.user_id) {
        await callAdminStaff({
          action: "update",
          user_id: form.user_id,
          display_name: form.display_name,
          role: form.role,
          is_active: form.is_active,
          ...(form.pin ? { pin: form.pin } : {}),
        });
      } else {
        await callAdminStaff({
          action: "create",
          username: form.username,
          display_name: form.display_name,
          pin: form.pin,
          role: form.role,
          branch_id: branchId,
        });
      }
      setModalOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  async function handleOpenShiftDetail(s: Shift & { photoUrl?: string | null }) {
    const entry = { shift: s, photoUrl: s.photoUrl ?? null };
    setSelectedShift(entry);
    loadShiftDetails(s);
  }

  function handleStartEditShift(s: Shift) {
    setSelectedShift(null);
    setEditShift(s);
    setEditOpening(String(s.opening_cash));
    setEditOpeningWarung(String(s.opening_cash_warung));
    setEditClosing(String(s.closing_cash ?? 0));
    setEditClosingWarung(String(s.closing_cash_warung ?? 0));
    setEditExpense(String(s.expense_konter ?? 0));
    setEditExpenseWarung(String(s.expense_warung ?? 0));
    setEditShiftError("");
  }

  async function handleSaveShift(e: FormEvent) {
    e.preventDefault();
    if (!editShift) return;
    setSaving(true);
    setEditShiftError("");
    const { data: updated, error: dbError } = await supabase().rpc("admin_update_shift", {
      p_shift_id: editShift.id,
      p_opening_cash: Number(editOpening),
      p_opening_cash_warung: Number(editOpeningWarung),
      p_closing_cash: Number(editClosing),
      p_closing_cash_warung: Number(editClosingWarung),
      p_expense_konter: Number(editExpense),
      p_expense_warung: Number(editExpenseWarung),
    });
    setSaving(false);
    if (dbError) { setEditShiftError(dbError.message); return; }
    const updatedShift = updated as Shift;
    setDailyShifts((prev) =>
      prev ? prev.map((s) => s.id === editShift.id ? { ...s, ...updatedShift } : s) : null
    );
    setDetailsCache((prev) => {
      const copy = { ...prev };
      delete copy[editShift.id];
      return copy;
    });
    setEditShift(null);
  }

  if (!profiles) return <div className="p-8 flex justify-center"><Spinner /></div>;

  const staffMap = Object.fromEntries(profiles.map((p) => [p.id, p.display_name]));
  const activeStaffCount = profiles.filter((p) => p.is_active).length;
  const shiftsTodayCount = dailyShifts?.length ?? 0;
  const activeShiftsNow = dailyShifts?.filter((s) => s.status === "active").length ?? 0;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* ── Top Header with Sub-tabs ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-stone-200/60 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-stone-900 font-display">
            Team & Branches
          </h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Manage staff login credentials, monitor shift performance, and configure branch locations
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 p-1 bg-stone-200/60 rounded-xl">
            <Link
              href="/staff"
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                pathname === "/staff"
                  ? "bg-white text-stone-900 shadow-xs"
                  : "text-stone-600 hover:text-stone-900"
              }`}
            >
              Staff & Shifts
            </Link>
            <Link
              href="/branches"
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                pathname === "/branches"
                  ? "bg-white text-stone-900 shadow-xs"
                  : "text-stone-600 hover:text-stone-900"
              }`}
            >
              Store Branches
            </Link>
          </div>

          <Button
            onClick={openCreate}
            className="bg-stone-900 hover:bg-stone-800 text-white shadow-sm flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl"
          >
            <Plus size={15} />
            <span>Add Account</span>
          </Button>
        </div>
      </div>

      {/* ── Summary KPI Strip ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Total Staff</p>
            <div className="h-7 w-7 rounded-lg bg-stone-100 flex items-center justify-center text-stone-600">
              <Users size={15} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-mono text-stone-900">{profiles.length}</p>
          <div className="mt-1 flex items-center gap-2">
            <StatusPill status={activeStaffCount > 0 ? "active" : "inactive"} label={`${activeStaffCount} active accounts`} />
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Shifts Logged</p>
            <div className="h-7 w-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600">
              <Clock size={15} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-mono text-stone-900">{shiftsTodayCount}</p>
          <div className="mt-1 flex items-center gap-2">
            <StatusPill status={activeShiftsNow > 0 ? "active" : "inactive"} label={`${activeShiftsNow} currently open`} />
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Performance Period</p>
            <div className="h-7 w-7 rounded-lg bg-amber-50 flex items-center justify-center text-amber-600">
              <Trophy size={15} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-mono text-stone-900">{rankDays} Days</p>
          <p className="mt-1 text-xs text-stone-500">Leaderboard active ranking scope</p>
        </div>
      </div>

      {/* ── Main Content Bento Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Col: Staff Accounts (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <BentoCard
            variant="frosted"
            title="Cashier & Admin Accounts"
            subtitle={`${profiles.length} registered profiles in current branch`}
            headerAction={
              <button
                onClick={openCreate}
                className="text-xs font-semibold text-stone-700 hover:text-stone-900 flex items-center gap-1 transition-colors"
              >
                <Plus size={14} /> New
              </button>
            }
          >
            <div className="divide-y divide-stone-100 -mx-4 -mb-4">
              {profiles.length === 0 ? (
                <div className="p-6">
                  <EmptyState message="No staff accounts found for this branch" />
                </div>
              ) : (
                profiles.map((p) => (
                  <div
                    key={p.id}
                    className="p-3.5 px-4 flex items-center justify-between gap-3 hover:bg-stone-50/70 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-9 w-9 shrink-0 rounded-xl bg-stone-100 border border-stone-200/60 flex items-center justify-center font-bold text-xs text-stone-700 uppercase">
                        {p.display_name.slice(0, 2)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-sm text-stone-900 truncate">{p.display_name}</p>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded-md tracking-wider ${
                              p.role === "admin"
                                ? "bg-blue-100 text-blue-700"
                                : p.role === "owner"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-stone-100 text-stone-700"
                            }`}
                          >
                            {p.role}
                          </span>
                        </div>
                        <p className="text-xs font-mono text-stone-400 mt-0.5 truncate">@{p.username}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <StatusPill status={p.is_active ? "active" : "inactive"} label={p.is_active ? "Active" : "Off"} />
                      <button
                        onClick={() => openEdit(p)}
                        className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-100 rounded-lg transition-colors"
                        title="Edit profile & PIN"
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </BentoCard>

          {/* Shift Leaderboard */}
          <BentoCard
            variant="frosted"
            title="Shift Performance Ranking"
            subtitle={`Ranked by total sales over the last ${rankDays} days`}
            headerAction={
              <div className="flex items-center gap-1 p-0.5 bg-stone-200/60 rounded-lg">
                {RANK_PERIODS.map((p) => (
                  <button
                    key={p.days}
                    onClick={() => setRankDays(p.days)}
                    className={`px-2 py-0.5 text-[10px] font-semibold rounded-md transition-all ${
                      rankDays === p.days
                        ? "bg-white text-stone-900 shadow-xs"
                        : "text-stone-500 hover:text-stone-800"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            }
          >
            {!leaderboard ? (
              <div className="p-6 flex justify-center"><Spinner /></div>
            ) : leaderboard.length === 0 ? (
              <EmptyState message="No shifts in this period" />
            ) : (
              <div className="overflow-x-auto -mx-4 -mb-4">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-stone-200/60 bg-stone-50/50 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      <th className="py-2.5 px-3 pl-4">#</th>
                      <th className="py-2.5 px-3">Staff</th>
                      <th className="py-2.5 px-3 text-right">Sales</th>
                      <th className="py-2.5 px-3 text-center">Tx</th>
                      <th className="py-2.5 px-3 pr-4 text-right">Hours</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-xs">
                    {leaderboard.map((row, i) => (
                      <tr key={row.staff_id} className="hover:bg-stone-50/60 transition-colors">
                        <td className="py-2.5 px-3 pl-4">
                          {i === 0 ? (
                            <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-700">
                              <Trophy size={11} />
                            </span>
                          ) : (
                            <span className="text-stone-400 font-mono font-semibold pl-1.5">{i + 1}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-stone-800">
                          {row.display_name}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-stone-900">
                          {formatIDR(Number(row.total_sales))}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-stone-500">
                          {row.total_tx}
                        </td>
                        <td className="py-2.5 px-3 pr-4 text-right font-mono text-stone-500">
                          {formatMinutes(Number(row.total_minutes))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </BentoCard>
        </div>

        {/* Right Col: Daily Shift History (7 cols) */}
        <div className="lg:col-span-7">
          <BentoCard
            variant="frosted"
            title="Daily Shift Journal"
            subtitle="Detailed cashier log, attendance photo proofs, and cash variance check"
            headerAction={
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setSelectedDate((d) => addDays(d, -1))}
                  className="rounded-lg border border-stone-200/80 p-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition-colors shadow-2xs"
                  aria-label="Previous day"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  onClick={() => dateInputRef.current?.showPicker?.()}
                  className="rounded-lg border border-stone-200/80 px-2.5 py-1 text-xs font-semibold text-stone-800 bg-white/70 hover:bg-stone-100 transition-colors flex items-center gap-1.5 shadow-2xs"
                >
                  <Calendar size={13} className="text-stone-400" />
                  <span>
                    {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", {
                      weekday: "short", day: "2-digit", month: "short", year: "numeric",
                    })}
                  </span>
                </button>
                <input
                  ref={dateInputRef}
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="sr-only"
                />
                <button
                  onClick={() => setSelectedDate((d) => addDays(d, 1))}
                  disabled={isToday}
                  className="rounded-lg border border-stone-200/80 p-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900 transition-colors disabled:cursor-not-allowed disabled:opacity-30 shadow-2xs"
                  aria-label="Next day"
                >
                  <ChevronRight size={14} />
                </button>
                {!isToday && (
                  <button
                    onClick={() => setSelectedDate(todayStr())}
                    className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-emerald-700 hover:bg-emerald-100 transition-colors shadow-2xs"
                  >
                    Today
                  </button>
                )}
              </div>
            }
          >
            {!dailyShifts ? (
              <div className="p-8 flex justify-center"><Spinner /></div>
            ) : dailyShifts.length === 0 ? (
              <div className="py-8">
                <EmptyState message="No shifts recorded for this date" />
              </div>
            ) : (
              <div className="space-y-4">
                {/* Daily Expense Overview if any */}
                {(() => {
                  const totalExpenseKonter = dailyShifts.reduce((sum, s) => sum + Number(s.expense_konter ?? 0), 0);
                  const totalExpenseWarung = dailyShifts.reduce((sum, s) => sum + Number(s.expense_warung ?? 0), 0);
                  const totalExpense = totalExpenseKonter + totalExpenseWarung;
                  if (totalExpense === 0) return null;
                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border border-stone-200/60 bg-stone-50/70 p-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-konter">Expense Konter</p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-stone-900">{formatIDR(totalExpenseKonter)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-warung">Expense Warung</p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-stone-900">{formatIDR(totalExpenseWarung)}</p>
                      </div>
                      <div className="sm:border-l sm:border-stone-200 sm:pl-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Total Shift Expenses</p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-stone-900">{formatIDR(totalExpense)}</p>
                      </div>
                    </div>
                  );
                })()}

                {/* Shift cards */}
                <div className="space-y-3">
                  {dailyShifts.map((s) => {
                    const staffName = staffMap[s.staff_id] ?? s.staff_id;
                    const isActive = s.status === "active";
                    return (
                      <div
                        key={s.id}
                        onClick={() => handleOpenShiftDetail(s)}
                        className="group relative cursor-pointer rounded-xl border border-stone-200/80 bg-white/80 p-3.5 transition-all hover:border-stone-400 hover:shadow-xs"
                      >
                        <div className="flex items-start gap-3.5">
                          {/* Foto Absen */}
                          {s.photoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={s.photoUrl}
                              alt="Attendance"
                              className="h-14 w-14 shrink-0 rounded-xl border border-stone-200 object-cover shadow-2xs group-hover:scale-105 transition-transform"
                            />
                          ) : (
                            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-stone-200/80 bg-stone-100 text-xs font-bold text-stone-400">
                              {staffName.slice(0, 2).toUpperCase()}
                            </div>
                          )}

                          {/* Info shift */}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <p className="font-bold text-sm text-stone-900 group-hover:text-blue-600 transition-colors">
                                  {staffName}
                                </p>
                                <StatusPill
                                  status={isActive ? "active" : "inactive"}
                                  label={isActive ? "Active Now" : "Closed"}
                                />
                              </div>
                              <span className="text-[11px] text-stone-400 group-hover:text-stone-700 transition-colors flex items-center gap-0.5 font-medium">
                                View details &rarr;
                              </span>
                            </div>

                            <div className="mt-1 flex items-center gap-2 text-xs text-stone-500 font-mono">
                              <Clock size={12} className="text-stone-400" />
                              <span>
                                {new Date(s.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                                {" — "}
                                {s.ended_at
                                  ? new Date(s.ended_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
                                  : "open"}
                              </span>
                            </div>

                            {/* Cash reconciliation badges */}
                            {s.status === "closed" && (
                              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs border-t border-stone-100 pt-2 font-mono">
                                <CashSummary
                                  label="Konter Cash"
                                  variance={s.cash_variance === null ? null : Number(s.cash_variance)}
                                  strict
                                />
                                <CashSummary
                                  label="Warung Cash"
                                  variance={s.cash_variance_warung === null ? null : Number(s.cash_variance_warung)}
                                />
                              </div>
                            )}

                            {(Number(s.expense_konter ?? 0) > 0 || Number(s.expense_warung ?? 0) > 0) && (
                              <div className="mt-2 flex items-center gap-2 text-[11px] text-stone-600 bg-amber-50/60 border border-amber-200/50 rounded-lg px-2.5 py-1">
                                <span className="font-semibold text-amber-700">Expenses:</span>
                                {Number(s.expense_konter ?? 0) > 0 && (
                                  <span>Konter {formatIDR(Number(s.expense_konter))}</span>
                                )}
                                {Number(s.expense_konter ?? 0) > 0 && Number(s.expense_warung ?? 0) > 0 && <span>·</span>}
                                {Number(s.expense_warung ?? 0) > 0 && (
                                  <span>Warung {formatIDR(Number(s.expense_warung))}</span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </BentoCard>
        </div>
      </div>

      {/* ── Modal: Tambah / Edit Akun ── */}
      <Modal
        open={modalOpen}
        title={form.user_id ? `Edit Account: @${form.username}` : "Create Staff Account"}
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {!form.user_id && (
            <Field label="Username (Login identifier)">
              <Input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                placeholder="lowercase / digits / underscore"
                required
              />
            </Field>
          )}

          <Field label="Display Name (Cashier name shown on receipts)">
            <Input
              value={form.display_name}
              onChange={(e) => setForm({ ...form, display_name: e.target.value })}
              placeholder="e.g. Budi Santoso"
              required
            />
          </Field>

          <Field label={form.user_id ? "New PIN (leave empty to retain current PIN)" : "PIN (6 digits for POS app login)"}>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={form.pin}
              onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, "") })}
              placeholder="••••••"
              required={!form.user_id}
            />
          </Field>

          <Field label="System Role">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "staff" | "admin" })}>
              <option value="staff">Staff (Cashier mobile / tablet app)</option>
              <option value="admin">Admin (Full web dashboard management)</option>
            </Select>
          </Field>

          {form.user_id && (
            <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="rounded border-stone-300 text-stone-900 focus:ring-stone-800"
              />
              <span>Account active (allowed to log into systems)</span>
            </label>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200/60">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="bg-stone-900 hover:bg-stone-800 text-white font-semibold"
            >
              {saving ? "Saving..." : "Save Account"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── Modal: Edit Data Shift ── */}
      <Modal open={editShift !== null} title="Edit Shift Cash Counts" onClose={() => setEditShift(null)}>
        <form onSubmit={handleSaveShift} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Opening Cash Konter">
              <Input type="number" value={editOpening} onChange={(e) => setEditOpening(e.target.value)} required />
            </Field>
            <Field label="Opening Cash Warung">
              <Input type="number" value={editOpeningWarung} onChange={(e) => setEditOpeningWarung(e.target.value)} required />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Closing Cash Konter">
              <Input type="number" value={editClosing} onChange={(e) => setEditClosing(e.target.value)} required />
            </Field>
            <Field label="Closing Cash Warung">
              <Input type="number" value={editClosingWarung} onChange={(e) => setEditClosingWarung(e.target.value)} required />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Expenses Konter">
              <Input type="number" value={editExpense} onChange={(e) => setEditExpense(e.target.value)} required />
            </Field>
            <Field label="Expenses Warung">
              <Input type="number" value={editExpenseWarung} onChange={(e) => setEditExpenseWarung(e.target.value)} required />
            </Field>
          </div>

          {editShiftError && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700">
              {editShiftError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200/60">
            <Button type="button" variant="secondary" onClick={() => setEditShift(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="bg-stone-900 hover:bg-stone-800 text-white font-semibold"
            >
              {saving ? "Saving..." : "Save Shift"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ── Modal: Detail Shift ── */}
      {selectedShift && (
        <ShiftDetailModal
          shift={selectedShift.shift}
          staffName={staffMap[selectedShift.shift.staff_id] ?? selectedShift.shift.staff_id}
          photoUrl={selectedShift.photoUrl}
          details={detailsCache[selectedShift.shift.id] ?? null}
          loading={detailLoading}
          onClose={() => setSelectedShift(null)}
          onEdit={() => handleStartEditShift(selectedShift.shift)}
        />
      )}
    </div>
  );
}

function CashSummary({ label, variance, strict = false }: {
  label: string; variance: number | null; strict?: boolean;
}) {
  if (variance === null) return <span className="text-stone-400">{label}: —</span>;
  const isExact = variance === 0;
  const color = strict
    ? (isExact ? "text-emerald-700 font-bold" : "text-rose-700 font-bold")
    : (isExact ? "text-emerald-700 font-bold" : variance > 0 ? "text-amber-700 font-bold" : "text-rose-700 font-bold");
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-stone-500">{label}:</span>{" "}
      <span className={color}>
        {isExact ? "✓ Match (Exact)" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
      </span>
    </span>
  );
}
