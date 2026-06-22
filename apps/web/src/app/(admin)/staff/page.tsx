"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Trophy, CalendarClock } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase, FUNCTIONS_URL } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState, Lightbox,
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
type ShiftDetails = {
  transactions: any[];
  mutations: any[];
};

const RANK_PERIODS = [
  { label: "7 hari", days: 7 },
  { label: "30 hari", days: 30 },
  { label: "90 hari", days: 90 },
];

const emptyForm = {
  user_id: null as string | null,
  username: "",
  display_name: "",
  pin: "",
  role: "staff" as "staff" | "admin" | "owner",
  is_active: true,
};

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
  if (!res.ok) throw new Error(json.error ?? "Gagal memproses");
  return json;
}

function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h > 0 ? `${h}j ${m}m` : `${m}m`;
}

export default function StaffPage() {
  const { branchId } = useBranch();
  const [profiles, setProfiles] = useState<Profile[] | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderRow[] | null>(null);
  const [rankDays, setRankDays] = useState(30);
  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState<Profile | null>(null);
  const [shifts, setShifts] = useState<(Shift & { photoUrl?: string | null })[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [photoView, setPhotoView] = useState<string | null>(null);

  // Expandable shifts history
  const [expandedShiftId, setExpandedShiftId] = useState<string | null>(null);
  const [shiftDetails, setShiftDetails] = useState<Record<string, ShiftDetails>>({});
  const [detailsLoading, setDetailsLoading] = useState<string | null>(null);

  // Daily Shifts history under Ranking Shift
  const [selectedDate, setSelectedDate] = useState(() => {
    const d = new Date();
    const offset = d.getTimezoneOffset();
    const localDate = new Date(d.getTime() - offset * 60 * 1000);
    return localDate.toISOString().split("T")[0];
  });
  const [dailyShifts, setDailyShifts] = useState<(Shift & { photoUrl?: string | null })[] | null>(null);

  // Edit Shift
  const [editShift, setEditShift] = useState<Shift | null>(null);
  const [editOpening, setEditOpening] = useState("");
  const [editOpeningWarung, setEditOpeningWarung] = useState("");
  const [editClosing, setEditClosing] = useState("");
  const [editClosingWarung, setEditClosingWarung] = useState("");
  const [editExpense, setEditExpense] = useState("");
  const [editExpenseWarung, setEditExpenseWarung] = useState("");
  const [editShiftError, setEditShiftError] = useState("");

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
    const { data, error } = await sb
      .from("shifts")
      .select("*")
      .eq("branch_id", branchId)
      .gte("started_at", startOfDay.toISOString())
      .lte("started_at", endOfDay.toISOString())
      .order("started_at", { ascending: false });
    if (error) {
      console.error(error);
      setDailyShifts([]);
      return;
    }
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

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

  useEffect(() => {
    loadDailyShifts();
  }, [loadDailyShifts]);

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
      setError(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  async function openHistory(p: Profile) {
    setHistoryFor(p);
    setShifts(null);
    const sb = supabase();
    const { data } = await sb
      .from("shifts")
      .select("*")
      .eq("staff_id", p.id)
      .order("started_at", { ascending: false })
      .limit(30);
    const withPhotos = await Promise.all(
      (data ?? []).map(async (s) => {
        if (!s.attendance_photo_path) return { ...s, photoUrl: null };
        const { data: signed } = await sb.storage
          .from("attendance")
          .createSignedUrl(s.attendance_photo_path, 3600);
        return { ...s, photoUrl: signed?.signedUrl ?? null };
      }),
    );
    setShifts(withPhotos);
  }

  async function toggleShiftExpand(s: Shift) {
    if (expandedShiftId === s.id) {
      setExpandedShiftId(null);
      return;
    }
    setExpandedShiftId(s.id);
    if (shiftDetails[s.id]) return; // Already loaded

    setDetailsLoading(s.id);
    const sb = supabase();
    const [txsRes, mutsRes] = await Promise.all([
      sb.from("transactions")
        .select("id, total, payment_method, status, note, customer_ref, created_at, source_id, deposit_sources(name), transaction_items(product_name, qty, unit_price, unit_cost)")
        .eq("shift_id", s.id)
        .order("created_at", { ascending: false }),
      sb.from("deposit_mutations")
        .select("id, amount, type, note, created_at, deposit_sources!inner(name, branch_id)")
        .eq("deposit_sources.branch_id", s.branch_id ?? branchId ?? "")
        .gte("created_at", s.started_at)
        .lte("created_at", s.ended_at ?? new Date().toISOString())
        .order("created_at", { ascending: false })
    ]);
    setShiftDetails((prev) => ({
      ...prev,
      [s.id]: {
        transactions: (txsRes.data ?? []) as any[],
        mutations: (mutsRes.data ?? []) as any[],
      }
    }));
    setDetailsLoading(null);
  }

  function handleStartEditShift(s: Shift, e: React.MouseEvent) {
    e.stopPropagation(); // Avoid triggering accordion toggle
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
    if (dbError) {
      setEditShiftError(dbError.message);
      return;
    }
    setShifts((prev) =>
      prev ? prev.map((s) => (s.id === editShift.id ? { ...s, ...(updated as Shift), photoUrl: s.photoUrl } : s)) : null
    );
    setDailyShifts((prev) =>
      prev ? prev.map((s) => (s.id === editShift.id ? { ...s, ...(updated as Shift), photoUrl: s.photoUrl } : s)) : null
    );
    setEditShift(null);
  }

  if (!profiles) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Manajemen Staff</h1>
        <Button onClick={openCreate}><Plus size={15} /> Tambah akun</Button>
      </div>

      <Card title="Akun" className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Username</th>
              <th className={thClass}>Nama</th>
              <th className={thClass}>Role</th>
              <th className={thClass}>Status</th>
              <th className={thClass}></th>
            </tr>
          </thead>
          <tbody>
            {profiles.map((p) => (
              <tr key={p.id} className="hover:bg-zinc-800/40">
                <td className={`${tdClass} font-mono`}>{p.username}</td>
                <td className={`${tdClass} font-medium`}>{p.display_name}</td>
                <td className={tdClass}>
                  <Badge color={p.role === "admin" ? "blue" : "gray"}>{p.role}</Badge>
                </td>
                <td className={tdClass}>
                  <Badge color={p.is_active ? "green" : "red"}>{p.is_active ? "Aktif" : "Nonaktif"}</Badge>
                </td>
                <td className={`${tdClass} whitespace-nowrap`}>
                  <Button variant="ghost" className="text-xs" onClick={() => openHistory(p)}>
                    <CalendarClock size={13} /> Shift
                  </Button>
                  <Button variant="ghost" onClick={() => openEdit(p)} aria-label="Edit">
                    <Pencil size={14} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card
        title="Ranking Shift"
        action={
          <div className="flex gap-1">
            {RANK_PERIODS.map((p) => (
              <button
                key={p.days}
                onClick={() => setRankDays(p.days)}
                className={`rounded-none px-2 py-1 text-xs font-medium transition-colors ${
                  rankDays === p.days ? "bg-emerald-600 text-white" : "text-zinc-400 hover:bg-zinc-800"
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
          <EmptyState message="Belum ada shift pada periode ini" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>#</th>
                <th className={thClass}>Staff</th>
                <th className={thClass}>Penjualan</th>
                <th className={thClass}>Transaksi</th>
                <th className={thClass}>Shift</th>
                <th className={thClass}>Total Jam</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.map((row, i) => (
                <tr key={row.staff_id} className="hover:bg-zinc-800/40">
                  <td className={tdClass}>
                    {i === 0 ? <Trophy size={15} className="text-amber-500" /> : i + 1}
                  </td>
                  <td className={`${tdClass} font-medium`}>{row.display_name}</td>
                  <td className={`${tdClass} font-semibold`}>{formatIDR(Number(row.total_sales))}</td>
                  <td className={tdClass}>{row.total_tx}</td>
                  <td className={tdClass}>{row.shift_count}</td>
                  <td className={tdClass}>{formatMinutes(Number(row.total_minutes))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Card
        title="Riwayat Shift Harian"
        action={
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-40 py-1 text-xs"
          />
        }
      >
        {!dailyShifts ? (
          <Spinner />
        ) : dailyShifts.length === 0 ? (
          <EmptyState message="Tidak ada aktivitas shift pada tanggal ini" />
        ) : (
          <div className="space-y-3">
            {dailyShifts.map((s) => {
              const isExpanded = expandedShiftId === s.id;
              const staffName = profiles?.find(p => p.id === s.staff_id)?.display_name ?? s.staff_id;
              return (
                <div
                  key={s.id}
                  className="flex flex-col rounded-none border border-zinc-800 p-3 hover:border-zinc-700 cursor-pointer"
                  onClick={() => toggleShiftExpand(s)}
                >
                  <div className="flex items-start gap-3">
                    {s.photoUrl ? (
                      <button onClick={(e) => { e.stopPropagation(); setPhotoView(s.photoUrl!); }} title="Lihat foto absen">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.photoUrl} alt="Absen" className="h-12 w-12 cursor-zoom-in object-cover" />
                      </button>
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-none bg-zinc-800 text-[10px] text-zinc-500">
                        No foto
                      </div>
                    )}
                    <div className="flex-1 text-sm">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <p className="font-semibold text-emerald-400">
                            {staffName}
                          </p>
                          {s.status === "closed" && (
                            <Button
                              variant="ghost"
                              className="text-[10px] text-emerald-500 hover:bg-emerald-500/10 px-1 py-0.5 h-auto rounded-none"
                              onClick={(e) => handleStartEditShift(s, e)}
                            >
                              Edit Shift
                            </Button>
                          )}
                        </div>
                        <Badge color={s.status === "active" ? "green" : "gray"}>
                          {s.status === "active" ? "Aktif" : "Selesai"}
                        </Badge>
                      </div>
                      <p className="text-xs text-zinc-500">
                        {new Date(s.started_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                        {" — "}
                        {s.ended_at
                          ? new Date(s.ended_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
                          : "sekarang"}
                      </p>
                      {s.status === "closed" && (
                        <div className="mt-1 space-y-0.5 text-xs text-zinc-400">
                          <CashLine
                            label="Konter"
                            opening={Number(s.opening_cash)}
                            closing={Number(s.closing_cash ?? 0)}
                            variance={s.cash_variance === null ? null : Number(s.cash_variance)}
                          />
                          <CashLine
                            label="Warung"
                            opening={Number(s.opening_cash_warung)}
                            closing={Number(s.closing_cash_warung ?? 0)}
                            variance={s.cash_variance_warung === null ? null : Number(s.cash_variance_warung)}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 border-t border-zinc-800 pt-3 space-y-3">
                      {detailsLoading === s.id ? (
                        <Spinner />
                      ) : shiftDetails[s.id] ? (
                        <>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">KONTER CASH SALES</p>
                              <p className="font-bold text-sm">
                                {formatIDR(
                                  shiftDetails[s.id].transactions
                                    .filter((t) => t.status === "confirmed" && t.payment_method === "cash" && t.segment === "konter")
                                    .reduce((sum, t) => sum + Number(t.total), 0)
                                )}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">WARUNG CASH SALES</p>
                              <p className="font-bold text-sm">
                                {formatIDR(
                                  shiftDetails[s.id].transactions
                                    .filter((t) => t.status === "confirmed" && t.payment_method === "cash" && t.segment === "warung")
                                    .reduce((sum, t) => sum + Number(t.total), 0)
                                )}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">TOTAL PENGELUARAN (KONTER/WARUNG)</p>
                              <p className="font-bold text-sm">
                                {formatIDR(Number(s.expense_konter) + Number(s.expense_warung))}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">EXPECTED CASH IN HAND</p>
                              <p className="font-bold text-sm">
                                {formatIDR(Number(s.expected_cash ?? 0) + Number(s.expected_cash_warung ?? 0))}
                              </p>
                            </div>
                          </div>

                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Daftar Transaksi ({shiftDetails[s.id].transactions.length})</p>
                            {shiftDetails[s.id].transactions.length === 0 ? (
                              <p className="text-xs text-zinc-600 italic">Tidak ada transaksi</p>
                            ) : (
                              <div className="max-h-40 overflow-y-auto border border-zinc-800 text-[11px] divide-y divide-zinc-800">
                                {shiftDetails[s.id].transactions.map((t) => (
                                  <div key={t.id} className="flex justify-between p-1.5 hover:bg-zinc-800/20" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex-1">
                                      <p className="font-medium text-zinc-300">
                                        {t.transaction_items.map((i: any) => `${i.product_name} x${i.qty}`).join(", ") || t.note}
                                      </p>
                                      <p className="text-[10px] text-zinc-500">
                                        {new Date(t.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                                        {` · ${t.payment_method}`}
                                        {t.customer_ref ? ` · Ref: ${t.customer_ref}` : ""}
                                        {t.deposit_sources?.name ? ` · Source: ${t.deposit_sources.name}` : ""}
                                      </p>
                                    </div>
                                    <div className="text-right ml-2 shrink-0">
                                      <p className={`font-semibold ${t.status === "voided" ? "line-through text-zinc-600" : "text-zinc-300"}`}>
                                        {formatIDR(Number(t.total))}
                                      </p>
                                      <span className={`text-[9px] uppercase font-bold ${
                                        t.status === "confirmed" ? "text-emerald-500" : t.status === "voided" ? "text-red-500" : "text-amber-500"
                                      }`}>
                                        {t.status}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Mutasi Saldo Dompet ({shiftDetails[s.id].mutations.length})</p>
                            {shiftDetails[s.id].mutations.length === 0 ? (
                              <p className="text-xs text-zinc-600 italic">Tidak ada mutasi saldo</p>
                            ) : (
                              <div className="max-h-40 overflow-y-auto border border-zinc-800 text-[11px] divide-y divide-zinc-800">
                                {shiftDetails[s.id].mutations.map((m) => (
                                  <div key={m.id} className="flex justify-between p-1.5 hover:bg-zinc-800/20" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex-1">
                                      <p className="font-medium text-zinc-300">
                                        {m.deposit_sources?.name}
                                      </p>
                                      <p className="text-[10px] text-zinc-500">
                                        {new Date(m.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                                        {m.note ? ` · ${m.note}` : ""}
                                      </p>
                                    </div>
                                    <span className={`font-semibold shrink-0 ml-2 ${Number(m.amount) < 0 ? "text-red-400" : "text-emerald-400"}`}>
                                      {Number(m.amount) > 0 ? "+" : ""}{formatIDR(Number(m.amount))}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <Modal open={modalOpen} title={form.user_id ? `Edit: ${form.username}` : "Akun Baru"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3">
          {!form.user_id && (
            <Field label="Username (untuk login)">
              <Input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
                placeholder="huruf kecil / angka / underscore"
                required
              />
            </Field>
          )}
          <Field label="Nama tampilan">
            <Input value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} required />
          </Field>
          <Field label={form.user_id ? "PIN baru (kosongkan jika tidak diganti)" : "PIN (6 digit)"}>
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
              <option value="staff">Staff (aplikasi kasir)</option>
              <option value="admin">Admin (panel ini)</option>
            </Select>
          </Field>
          {form.user_id && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              />
              Akun aktif (bisa login)
            </label>
          )}
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Batal</Button>
            <Button type="submit" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={historyFor !== null}
        title={`Riwayat Shift: ${historyFor?.display_name ?? ""}`}
        onClose={() => { setHistoryFor(null); setExpandedShiftId(null); }}
      >
        {!shifts ? (
          <Spinner />
        ) : shifts.length === 0 ? (
          <EmptyState message="Belum pernah shift" />
        ) : (
          <div className="space-y-3">
            {shifts.map((s) => {
              const isExpanded = expandedShiftId === s.id;
              return (
                <div
                  key={s.id}
                  className="flex flex-col rounded-none border border-zinc-800 p-3 hover:border-zinc-700 cursor-pointer"
                  onClick={() => toggleShiftExpand(s)}
                >
                  <div className="flex items-start gap-3">
                    {s.photoUrl ? (
                      <button onClick={(e) => { e.stopPropagation(); setPhotoView(s.photoUrl!); }} title="Lihat foto absen">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.photoUrl} alt="Absen" className="h-12 w-12 cursor-zoom-in object-cover" />
                      </button>
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-none bg-zinc-800 text-[10px] text-zinc-500">
                        No foto
                      </div>
                    )}
                    <div className="flex-1 text-sm">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <p className="font-medium">
                            {new Date(s.started_at).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
                          </p>
                          {s.status === "closed" && (
                            <Button
                              variant="ghost"
                              className="text-[10px] text-emerald-500 hover:bg-emerald-500/10 px-1 py-0.5 h-auto rounded-none"
                              onClick={(e) => handleStartEditShift(s, e)}
                            >
                              Edit Shift
                            </Button>
                          )}
                        </div>
                        <Badge color={s.status === "active" ? "green" : "gray"}>
                          {s.status === "active" ? "Aktif" : "Selesai"}
                        </Badge>
                      </div>
                      <p className="text-xs text-zinc-500">
                        {new Date(s.started_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                        {" — "}
                        {s.ended_at
                          ? new Date(s.ended_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
                          : "sekarang"}
                      </p>
                      {s.status === "closed" && (
                        <div className="mt-1 space-y-0.5 text-xs text-zinc-400">
                          <CashLine
                            label="Konter"
                            opening={Number(s.opening_cash)}
                            closing={Number(s.closing_cash ?? 0)}
                            variance={s.cash_variance === null ? null : Number(s.cash_variance)}
                          />
                          <CashLine
                            label="Warung"
                            opening={Number(s.opening_cash_warung)}
                            closing={Number(s.closing_cash_warung ?? 0)}
                            variance={s.cash_variance_warung === null ? null : Number(s.cash_variance_warung)}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 border-t border-zinc-800 pt-3 space-y-3">
                      {detailsLoading === s.id ? (
                        <Spinner />
                      ) : shiftDetails[s.id] ? (
                        <>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">KONTER CASH SALES</p>
                              <p className="font-bold text-sm">
                                {formatIDR(
                                  shiftDetails[s.id].transactions
                                    .filter((t) => t.status === "confirmed" && t.payment_method === "cash" && t.segment === "konter")
                                    .reduce((sum, t) => sum + Number(t.total), 0)
                                )}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">WARUNG CASH SALES</p>
                              <p className="font-bold text-sm">
                                {formatIDR(
                                  shiftDetails[s.id].transactions
                                    .filter((t) => t.status === "confirmed" && t.payment_method === "cash" && t.segment === "warung")
                                    .reduce((sum, t) => sum + Number(t.total), 0)
                                )}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">TOTAL PENGELUARAN (KONTER/WARUNG)</p>
                              <p className="font-bold text-sm">
                                {formatIDR(Number(s.expense_konter) + Number(s.expense_warung))}
                              </p>
                            </div>
                            <div className="bg-zinc-800/40 p-2">
                              <p className="text-zinc-500 font-semibold">EXPECTED CASH IN HAND</p>
                              <p className="font-bold text-sm">
                                {formatIDR(Number(s.expected_cash ?? 0) + Number(s.expected_cash_warung ?? 0))}
                              </p>
                            </div>
                          </div>

                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Daftar Transaksi ({shiftDetails[s.id].transactions.length})</p>
                            {shiftDetails[s.id].transactions.length === 0 ? (
                              <p className="text-xs text-zinc-600 italic">Tidak ada transaksi</p>
                            ) : (
                              <div className="max-h-40 overflow-y-auto border border-zinc-800 text-[11px] divide-y divide-zinc-800">
                                {shiftDetails[s.id].transactions.map((t) => (
                                  <div key={t.id} className="flex justify-between p-1.5 hover:bg-zinc-800/20" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex-1">
                                      <p className="font-medium text-zinc-300">
                                        {t.transaction_items.map((i: any) => `${i.product_name} x${i.qty}`).join(", ") || t.note}
                                      </p>
                                      <p className="text-[10px] text-zinc-500">
                                        {new Date(t.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                                        {` · ${t.payment_method}`}
                                        {t.customer_ref ? ` · Ref: ${t.customer_ref}` : ""}
                                        {t.deposit_sources?.name ? ` · Source: ${t.deposit_sources.name}` : ""}
                                      </p>
                                    </div>
                                    <div className="text-right ml-2 shrink-0">
                                      <p className={`font-semibold ${t.status === "voided" ? "line-through text-zinc-600" : "text-zinc-300"}`}>
                                        {formatIDR(Number(t.total))}
                                      </p>
                                      <span className={`text-[9px] uppercase font-bold ${
                                        t.status === "confirmed" ? "text-emerald-500" : t.status === "voided" ? "text-red-500" : "text-amber-500"
                                      }`}>
                                        {t.status}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-500 mb-1">Mutasi Saldo Dompet ({shiftDetails[s.id].mutations.length})</p>
                            {shiftDetails[s.id].mutations.length === 0 ? (
                              <p className="text-xs text-zinc-600 italic">Tidak ada mutasi saldo</p>
                            ) : (
                              <div className="max-h-40 overflow-y-auto border border-zinc-800 text-[11px] divide-y divide-zinc-800">
                                {shiftDetails[s.id].mutations.map((m) => (
                                  <div key={m.id} className="flex justify-between p-1.5 hover:bg-zinc-800/20" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex-1">
                                      <p className="font-medium text-zinc-300">
                                        {m.deposit_sources?.name}
                                      </p>
                                      <p className="text-[10px] text-zinc-500">
                                        {new Date(m.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                                        {m.note ? ` · ${m.note}` : ""}
                                      </p>
                                    </div>
                                    <span className={`font-semibold shrink-0 ml-2 ${Number(m.amount) < 0 ? "text-red-400" : "text-emerald-400"}`}>
                                      {Number(m.amount) > 0 ? "+" : ""}{formatIDR(Number(m.amount))}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      <Modal
        open={editShift !== null}
        title="Edit Data Shift"
        onClose={() => setEditShift(null)}
      >
        <form onSubmit={handleSaveShift} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Saldo Awal Konter">
              <Input
                type="number"
                value={editOpening}
                onChange={(e) => setEditOpening(e.target.value)}
                required
              />
            </Field>
            <Field label="Saldo Awal Warung">
              <Input
                type="number"
                value={editOpeningWarung}
                onChange={(e) => setEditOpeningWarung(e.target.value)}
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Saldo Akhir Konter">
              <Input
                type="number"
                value={editClosing}
                onChange={(e) => setEditClosing(e.target.value)}
                required
              />
            </Field>
            <Field label="Saldo Akhir Warung">
              <Input
                type="number"
                value={editClosingWarung}
                onChange={(e) => setEditClosingWarung(e.target.value)}
                required
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Belanja/Pengeluaran Konter">
              <Input
                type="number"
                value={editExpense}
                onChange={(e) => setEditExpense(e.target.value)}
                required
              />
            </Field>
            <Field label="Belanja/Pengeluaran Warung">
              <Input
                type="number"
                value={editExpenseWarung}
                onChange={(e) => setEditExpenseWarung(e.target.value)}
                required
              />
            </Field>
          </div>
          {editShiftError && <p className="text-sm text-red-400">{editShiftError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setEditShift(null)}>Batal</Button>
            <Button type="submit" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
          </div>
        </form>
      </Modal>

      <Lightbox url={photoView} onClose={() => setPhotoView(null)} />
    </div>
  );
}

function CashLine({ label, opening, closing, variance }: {
  label: string; opening: number; closing: number; variance: number | null;
}) {
  return (
    <p>
      <span className="text-zinc-500">{label}:</span>{" "}
      {formatIDR(opening)} → {formatIDR(closing)}
      {variance !== null && variance !== 0 && (
        <span className={variance < 0 ? "text-red-400" : "text-emerald-400"}>
          {" "}(selisih {variance > 0 ? "+" : ""}{formatIDR(variance)})
        </span>
      )}
    </p>
  );
}
