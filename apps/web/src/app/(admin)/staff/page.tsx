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

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadLeaderboard();
  }, [loadLeaderboard]);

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
        onClose={() => setHistoryFor(null)}
      >
        {!shifts ? (
          <Spinner />
        ) : shifts.length === 0 ? (
          <EmptyState message="Belum pernah shift" />
        ) : (
          <div className="space-y-3">
            {shifts.map((s) => {
              return (
                <div key={s.id} className="flex items-start gap-3 rounded-none border border-zinc-800 p-3">
                  {s.photoUrl ? (
                    <button onClick={() => setPhotoView(s.photoUrl!)} title="Lihat foto absen">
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
                      <p className="font-medium">
                        {new Date(s.started_at).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" })}
                      </p>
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
              );
            })}
          </div>
        )}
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
