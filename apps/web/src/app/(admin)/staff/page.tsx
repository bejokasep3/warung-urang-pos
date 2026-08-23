"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Plus, Pencil, Trophy, ChevronLeft, ChevronRight } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase, FUNCTIONS_URL } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { ShiftDetailModal, type ShiftDetails } from "@/components/shift-detail";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState,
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
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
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
    setSelectedShift(null); // tutup detail modal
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
    // Update cache & daily list
    const updatedShift = updated as Shift;
    setDailyShifts((prev) =>
      prev ? prev.map((s) => s.id === editShift.id ? { ...s, ...updatedShift } : s) : null
    );
    setDetailsCache((prev) => {
      const copy = { ...prev };
      delete copy[editShift.id]; // invalidate cache so details reload fresh
      return copy;
    });
    setEditShift(null);
  }

  if (!profiles) return <Spinner />;

  const staffMap = Object.fromEntries(profiles.map((p) => [p.id, p.display_name]));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Staff Management</h1>
        <Button onClick={openCreate}><Plus size={15} /> Add account</Button>
      </div>

      {/* ── Tabel Akun ── */}
      <Card title="Accounts" className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Username</th>
              <th className={thClass}>Name</th>
              <th className={thClass}>Role</th>
              <th className={thClass}>Status</th>
              <th className={thClass}></th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className="hover:bg-gray-100/70">
                <td className={`${tdClass} font-mono`}>{p.username}</td>
                <td className={`${tdClass} font-medium`}>{p.display_name}</td>
                <td className={tdClass}>
                  <Badge color={p.role === "admin" ? "blue" : "gray"}>{p.role}</Badge>
                </td>
                <td className={tdClass}>
                  <Badge color={p.is_active ? "green" : "red"}>{p.is_active ? "Active" : "Inactive"}</Badge>
                </td>
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Button variant="ghost" onClick={() => openEdit(p)} aria-label="Edit">
                    <Pencil size={14} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {/* ── Ranking Shift ── */}
      <Card
        title="Ranking Shift"
        action={
          <div className="flex gap-1">
            {RANK_PERIODS.map((p) => (
              <button
                key={p.days}
                onClick={() => setRankDays(p.days)}
                className={`px-2 py-1 text-xs font-medium transition-colors ${
                  rankDays === p.days ? "bg-blue-600 text-white" : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        }
        className="overflow-x-auto"
      >
        {!leaderboard ? (
          <Spinner />
        ) : leaderboard.length === 0 ? (
          <EmptyState message="No shifts in this period" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>#</th>
                <th className={thClass}>Staff</th>
                <th className={thClass}>Sales</th>
                <th className={thClass}>Transactions</th>
                <th className={thClass}>Shifts</th>
                <th className={thClass}>Total Hours</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((row, i) => (
                <tr key={row.staff_id} className="hover:bg-gray-100/70">
                  <td className={tdClass}>
                    {i === 0 ? <Trophy size={15} className="text-amber-600" /> : i + 1}
                  </td>
                  <td className={`${tdClass} font-medium`}>{row.display_name}</td>
                  <td className={`${tdClass} font-mono font-semibold tabular-nums`}>{formatIDR(Number(row.total_sales))}</td>
                  <td className={tdClass}>{row.total_tx}</td>
                  <td className={tdClass}>{row.shift_count}</td>
                  <td className={tdClass}>{formatMinutes(Number(row.total_minutes))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* ── Riwayat Shift Harian ── */}
      <Card
        title="Daily Shift History"
        action={
          <div className="flex items-center gap-1">
            <button
              onClick={() => setSelectedDate((d) => addDays(d, -1))}
              className="rounded-lg border border-gray-300 p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-800 transition-colors"
              aria-label="Previous day"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={() => dateInputRef.current?.showPicker?.()}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 transition-colors"
            >
              {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("en-US", {
                weekday: "short", day: "2-digit", month: "short", year: "numeric",
              })}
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
              className="rounded-lg border border-gray-300 p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-800 transition-colors disabled:cursor-not-allowed disabled:opacity-30"
              aria-label="Next day"
            >
              <ChevronRight size={14} />
            </button>
            {!isToday && (
              <button
                onClick={() => setSelectedDate(todayStr())}
                className="rounded-lg border border-gray-300 px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-blue-600 hover:bg-blue-500/10 transition-colors"
              >
                Today
              </button>
            )}
          </div>
        }
      >
        {!dailyShifts ? (
          <Spinner />
        ) : dailyShifts.length === 0 ? (
          <EmptyState message="No shift activity on this date" />
        ) : (
          <div className="space-y-3">
            {(() => {
              const totalExpenseKonter = dailyShifts.reduce((sum, s) => sum + Number(s.expense_konter ?? 0), 0);
              const totalExpenseWarung = dailyShifts.reduce((sum, s) => sum + Number(s.expense_warung ?? 0), 0);
              const totalExpense = totalExpenseKonter + totalExpenseWarung;
              if (totalExpense === 0) return null;
              return (
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Expense Konter</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums text-amber-600">{formatIDR(totalExpenseKonter)}</p>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Expense Warung</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums text-amber-600">{formatIDR(totalExpenseWarung)}</p>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Total Expense</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums text-amber-600">{formatIDR(totalExpense)}</p>
                  </div>
                </div>
              );
            })()}
            {dailyShifts.map((s) => {
              const staffName = staffMap[s.staff_id] ?? s.staff_id;
              const isActive = s.status === "active";
              return (
                <button
                  key={s.id}
                  className="flex w-full items-start gap-3 rounded-lg border border-gray-200 p-3 text-left transition-colors hover:border-gray-400 hover:bg-gray-100/60"
                  onClick={() => handleOpenShiftDetail(s)}
                >
                  {/* Foto absen */}
                  {s.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.photoUrl} alt="Attendance" className="h-12 w-12 shrink-0 border border-gray-300 object-cover" />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center border border-gray-200 bg-gray-100 text-[10px] text-gray-400">
                      —
                    </div>
                  )}

                  {/* Info shift */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-blue-600 text-sm">{staffName}</p>
                      <Badge color={isActive ? "green" : "gray"}>
                        {isActive ? "Active" : "Ended"}
                      </Badge>
                    </div>
                    <p className="text-xs text-gray-500">
                      {new Date(s.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                      {" — "}
                      {s.ended_at
                        ? new Date(s.ended_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
                        : "now"}
                    </p>
                    {s.status === "closed" && (
                      <div className="mt-1 flex gap-3 text-[11px] text-gray-500">
                        <CashSummary
                          label="Konter"
                          variance={s.cash_variance === null ? null : Number(s.cash_variance)}
                          strict
                        />
                        <CashSummary
                          label="Warung"
                          variance={s.cash_variance_warung === null ? null : Number(s.cash_variance_warung)}
                        />
                      </div>
                    )}
                    {(Number(s.expense_konter ?? 0) > 0 || Number(s.expense_warung ?? 0) > 0) && (
                      <p className="mt-1 text-[11px] text-amber-600">
                        Expenses:{" "}
                        {Number(s.expense_konter ?? 0) > 0 && `Konter ${formatIDR(Number(s.expense_konter))}`}
                        {Number(s.expense_konter ?? 0) > 0 && Number(s.expense_warung ?? 0) > 0 && " · "}
                        {Number(s.expense_warung ?? 0) > 0 && `Warung ${formatIDR(Number(s.expense_warung))}`}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── Modal: Tambah / Edit Akun ── */}
      <Modal open={modalOpen} title={form.user_id ? `Edit: ${form.username}` : "New Account"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3">
          {!form.user_id && (
            <Field label="Username (for login)">
              <Input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                placeholder="lowercase / digits / underscore"
                required
              />
            </Field>
          )}
          <Field label="Display name">
            <Input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} required />
          </Field>
          <Field label={form.user_id ? "New PIN (leave empty to keep current)" : "PIN (6 digits)"}>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={form.pin}
              onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, "") })}
              required={!form.user_id}
            />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "staff" | "admin" })}>
              <option value="staff">Staff (cashier app)</option>
              <option value="admin">Admin (this panel)</option>
            </Select>
          </Field>
          {form.user_id && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
              Account active (can log in)
            </label>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
          </div>
        </form>
      </Modal>

      {/* ── Modal: Edit Data Shift ── */}
      <Modal open={editShift !== null} title="Edit Shift Data" onClose={() => setEditShift(null)}>
        <form onSubmit={handleSaveShift} className="space-y-3">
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
          {editShiftError && <p className="text-sm text-red-600">{editShiftError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditShift(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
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
  if (variance === null) return <span className="text-gray-400">{label}: —</span>;
  const isExact = variance === 0;
  const color = strict
    ? (isExact ? "text-green-600" : "text-red-600")
    : (isExact ? "text-green-600" : variance > 0 ? "text-amber-600" : "text-red-600");
  return (
    <span>
      <span className="text-gray-500">{label}:</span>{" "}
      <span className={color}>
        {isExact ? "✓" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
      </span>
    </span>
  );
}
