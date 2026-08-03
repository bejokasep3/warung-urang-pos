"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ArrowDownCircle, CheckCheck, PlusCircle, Settings2, ArrowRightLeft, Smartphone, Landmark } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Button, Card, Input, Spinner } from "@/components/ui";
import { TabCek } from "./_tab-cek";
import { TabLaporan } from "./_tab-laporan";
import { TabRekonsiliasi } from "./_tab-rekonsiliasi";
import { TabAnalisisLaba } from "./_tab-analisis-laba";

// ── Types ─────────────────────────────────────────────────────────────────────

type Pocket = {
  segment: string;
  kind: string;
  label: string;
  balance: number;
  updated_at: string;
};

type CapitalMovement = {
  id: string;
  kind: "baseline" | "injeksi" | "adjust";
  amount: number;
  note: string | null;
  occurred_at: string;
};

type SetoranRow = {
  id: string;
  segment: "warung" | "konter";
  amount: number;
  note: string | null;
  occurred_at: string;
  status: "held" | "deposited";
};

type Overview = {
  modal_awal: number;
  modal_awal_date: string | null;
  aset_dompet: number;
  laba_konter: number;
  total_injeksi: number;
  total_prive: number;
  aset_voucher: number;
  aset_tunai: number;
};

type DepositSource = { id: string; name: string; balance: number };
type ReportDay = { warung_omset: number; konter_profit: number };
type Tab = "live" | "cek" | "laporan" | "rekonsiliasi" | "analisis";
type FormMode =
  | null
  | "setoran-warung"
  | "setoran-konter"
  | "injeksi"
  | "baseline"
  | "adjust-kas"
  | "isi-emoney"
  | "transfer-kas"
  | "adjust-qris"
  | "opening-brankas";

// ── Helpers ───────────────────────────────────────────────────────────────────

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}

// ── Main ──────────────────────────────────────────────────────────────────────

export default function KeuanganPage() {
  const { branchId, ready } = useBranch();
  const [tab, setTab] = useState<Tab>("live");

  // Saldo Live state
  const [pockets, setPockets] = useState<Pocket[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [movements, setMovements] = useState<CapitalMovement[]>([]);
  const [setoranList, setSetoranList] = useState<SetoranRow[]>([]);
  const [reportBulan, setReportBulan] = useState<ReportDay[]>([]);
  const [marginPct, setMarginPct] = useState(13);
  const [depositSources, setDepositSources] = useState<DepositSource[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Form state
  const [formMode, setFormMode] = useState<FormMode>(null);
  const [formAmount, setFormAmount] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formDate, setFormDate] = useState(todayLocal());
  const [formSegment, setFormSegment] = useState<"warung" | "konter">("konter");
  const [formKind, setFormKind] = useState<"laci" | "brankas">("brankas");
  const [formSign, setFormSign] = useState<"+" | "-">("+");
  const [formSourceId, setFormSourceId] = useState("");
  const [formSaving, setFormSaving] = useState(false);
  const [markingDeposited, setMarkingDeposited] = useState(false);

  const load = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    setError("");
    const now = new Date();
    const [ovRes, pockRes, movRes, setRes, reportRes, branchRes, srcRes] = await Promise.all([
      supabase().rpc("konter_capital_overview", { p_branch_id: branchId }),
      supabase().rpc("treasury_overview", { p_branch_id: branchId }),
      supabase().from("capital_movements").select("id,kind,amount,note,occurred_at")
        .eq("branch_id", branchId).in("kind", ["baseline", "injeksi", "adjust"])
        .order("occurred_at", { ascending: false }).limit(20),
      supabase().from("setoran").select("id,segment,amount,note,occurred_at,status")
        .eq("branch_id", branchId).order("occurred_at", { ascending: false }).limit(50),
      supabase().rpc("report_monthly", {
        p_year: now.getFullYear(), p_month: now.getMonth() + 1, p_branch_id: branchId,
      }),
      supabase().from("branches").select("warung_margin_pct").eq("id", branchId).single(),
      supabase().from("deposit_sources").select("id,name,balance")
        .eq("branch_id", branchId).eq("is_active", true).order("name"),
    ]);
    setLoading(false);
    if (ovRes.error) { setError(ovRes.error.message); return; }
    const ov = ovRes.data?.[0];
    if (ov) setOverview(ov as Overview);
    setPockets((pockRes.data ?? []) as Pocket[]);
    setMovements((movRes.data ?? []) as CapitalMovement[]);
    setSetoranList((setRes.data ?? []) as SetoranRow[]);
    if (!reportRes.error) setReportBulan((reportRes.data ?? []) as ReportDay[]);
    if (branchRes.data?.warung_margin_pct != null) setMarginPct(Number(branchRes.data.warung_margin_pct));
    setDepositSources((srcRes.data ?? []) as DepositSource[]);
  }, [branchId]);

  useEffect(() => { if (ready && branchId) load(); }, [ready, branchId, load]);

  function resetForm() {
    setFormMode(null); setFormAmount(""); setFormNote(""); setFormDate(todayLocal());
    setFormSegment("konter"); setFormKind("brankas"); setFormSign("+"); setFormSourceId("");
  }

  async function handleAddSetoran(segment: "warung" | "konter") {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) { setError("Amount must be greater than 0"); return; }
    setFormSaving(true); setError("");
    const { data: { user } } = await supabase().auth.getUser();
    const occurredAt = new Date(formDate + "T00:00:00+07:00").toISOString();
    const { error: e } = await supabase().from("setoran").insert({
      branch_id: branchId, segment, amount, note: formNote || null,
      occurred_at: occurredAt, created_by: user?.id,
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleAddMovement(kind: "baseline" | "injeksi") {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) { setError("Amount must be greater than 0"); return; }
    setFormSaving(true); setError("");
    const { data: { user } } = await supabase().auth.getUser();
    const { error: e } = await supabase().from("capital_movements").insert({
      branch_id: branchId, kind, amount, note: formNote || null, created_by: user?.id,
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleMarkDeposited() {
    if (!branchId) return;
    setMarkingDeposited(true);
    const { error: e } = await supabase().from("setoran")
      .update({ status: "deposited", deposited_at: new Date().toISOString() })
      .eq("branch_id", branchId).eq("status", "held");
    setMarkingDeposited(false);
    if (e) { setError(e.message); return; }
    load();
  }

  async function handleAdjustKas() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) { setError("Amount must be greater than 0"); return; }
    const delta = formSign === "-" ? -raw : raw;
    setFormSaving(true); setError("");
    const { error: e } = await supabase().rpc("adjust_cash", {
      p_branch: branchId, p_segment: formSegment, p_kind: formKind,
      p_amount: delta, p_mode: "add", p_note: formNote || "Manual adjustment",
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleSetOpeningBrankas() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) { setError("Amount must be greater than 0"); return; }
    setFormSaving(true); setError("");
    const { error: e } = await supabase().rpc("set_opening_brankas", {
      p_branch: branchId, p_segment: formSegment,
      p_amount: raw, p_note: formNote || "Opening vault balance",
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleIsiEmoney() {
    if (!formSourceId) { setError("Please select a wallet first"); return; }
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) { setError("Amount must be greater than 0"); return; }
    setFormSaving(true); setError("");
    const { error: e } = await supabase().rpc("fund_emoney", {
      p_source_id: formSourceId, p_amount: amount, p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleTransfer() {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) { setError("Amount must be greater than 0"); return; }
    const fromSeg = formSegment;
    const toSeg = fromSeg === "warung" ? "konter" : "warung";
    setFormSaving(true); setError("");
    const { error: e } = await supabase().rpc("record_transfer", {
      p_branch: branchId, p_from: fromSeg, p_to: toSeg,
      p_amount: amount, p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  async function handleAdjustQris() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) { setError("Amount must be greater than 0"); return; }
    const delta = formSign === "-" ? -raw : raw;
    setFormSaving(true); setError("");
    const { error: e } = await supabase().rpc("adjust_qris", {
      p_branch: branchId, p_type: formSegment, p_amount: delta, p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) { setError(e.message); return; }
    resetForm(); load();
  }

  if (!ready || (!overview && loading)) return <Spinner />;
  if (!branchId) return <p className="text-sm text-gray-500">Please select a branch first.</p>;

  // ── Derived ───────────────────────────────────────────────────────────────────

  const saldoWarungLive = pockets
    .filter(p => p.segment === "warung")
    .reduce((s, p) => s + p.balance, 0);
  const saldoKonterLive = (overview?.aset_dompet ?? 0) + (overview?.aset_voucher ?? 0) + (overview?.aset_tunai ?? 0);

  const now = new Date();
  const isCurrentMonth = (iso: string) => {
    const d = new Date(iso);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  };
  const labaWarungBulan = reportBulan.reduce((s, r) => s + r.warung_omset, 0) * (marginPct / 100);
  const labaKonterBulan = reportBulan.reduce((s, r) => s + r.konter_profit, 0);
  const setoranWarungBulan = setoranList
    .filter(s => s.segment === "warung" && isCurrentMonth(s.occurred_at))
    .reduce((s, r) => s + r.amount, 0);
  const setoranKonterBulan = setoranList
    .filter(s => s.segment === "konter" && isCurrentMonth(s.occurred_at))
    .reduce((s, r) => s + r.amount, 0);
  const availableWarung = labaWarungBulan - setoranWarungBulan;
  const availableKonter = labaKonterBulan - setoranKonterBulan;

  const hasBaseline = (overview?.modal_awal ?? 0) > 0;
  const labaKonterData = overview?.laba_konter ?? 0;
  const modalSeharusnya = (overview?.modal_awal ?? 0) + labaKonterData
    + (overview?.total_injeksi ?? 0) - (overview?.total_prive ?? 0);
  const selisihModal = saldoKonterLive - (overview?.modal_awal ?? 0);
  const selisihRekon = saldoKonterLive - modalSeharusnya;

  const heldSetoran = setoranList.filter(s => s.status === "held");
  const totalHeld = heldSetoran.reduce((s, r) => s + r.amount, 0);
  const warungPockets = pockets.filter(p => p.segment === "warung");
  const konterPockets = pockets.filter(p => p.segment === "konter");
  const warungSetoran = setoranList.filter(s => s.segment === "warung");
  const konterSetoran = setoranList.filter(s => s.segment === "konter");
  const formOpen = formMode !== null;

  return (
    <div className="space-y-4">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Finance</h1>
          <p className="text-xs text-gray-500">Vault cash, wallets, withdrawals, reports</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "live" && heldSetoran.length > 0 && (
            <Button variant="secondary" onClick={handleMarkDeposited} disabled={markingDeposited} className="py-1.5 text-xs text-blue-600">
              <CheckCheck size={13} />
              {markingDeposited ? "Processing..." : `Submit to Owner (${heldSetoran.length} · ${formatIDR(totalHeld)})`}
            </Button>
          )}
          {tab === "live" && (
            <Button variant="secondary" onClick={load} disabled={loading} className="py-1.5 text-xs">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
          )}
        </div>
      </div>

      {/* Tab bar */}
      <div className="flex border-b border-gray-200">
        {(["live", "cek", "laporan", "rekonsiliasi", "analisis"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-xs font-semibold uppercase tracking-widest transition-colors ${
              tab === t
                ? "border-b-2 border-blue-500 text-blue-600"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            {t === "live" ? "Live Balance"
              : t === "cek" ? "Check Wallet"
              : t === "laporan" ? "Monthly Report"
              : t === "rekonsiliasi" ? "Reconciliation"
              : "Profit Analysis"}
          </button>
        ))}
      </div>

      {error && tab === "live" && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">{error}</p>
      )}

      {/* ── TAB: SALDO LIVE ── */}
      {tab === "live" && (
        <div className="space-y-3">

          {/* Brankas overview */}
          {pockets.length > 0 && (
            <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <div className="border-b border-gray-200 px-4 py-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-700">Vault</h2>
              </div>
              <div className="grid gap-px bg-gray-100 sm:grid-cols-2">
                <PocketGroup label="Warung" pockets={warungPockets} accent="amber" />
                <PocketGroup label="Konter" pockets={konterPockets} accent="blue" />
              </div>
            </div>
          )}

          {/* Treasury action buttons */}
          <div className="flex flex-wrap gap-1.5">
            <span className="self-center text-[10px] uppercase tracking-widest text-gray-400">Adjustments:</span>
            <Button variant="secondary" onClick={() => { resetForm(); setFormMode("adjust-kas"); }} disabled={formOpen} className="py-1.5 text-[10px] uppercase tracking-wider"><Settings2 size={11} />Cash</Button>
            <Button variant="secondary" onClick={() => { resetForm(); setFormMode("isi-emoney"); }} disabled={formOpen || depositSources.length === 0} className="py-1.5 text-[10px] uppercase tracking-wider"><Smartphone size={11} />Fund E-Money</Button>
            <Button variant="secondary" onClick={() => { resetForm(); setFormMode("transfer-kas"); }} disabled={formOpen} className="py-1.5 text-[10px] uppercase tracking-wider"><ArrowRightLeft size={11} />Transfer Vault</Button>
            <Button variant="secondary" onClick={() => { resetForm(); setFormMode("adjust-qris"); }} disabled={formOpen} className="py-1.5 text-[10px] uppercase tracking-wider"><Settings2 size={11} />QRIS</Button>
            <Button variant="secondary" onClick={() => { resetForm(); setFormMode("opening-brankas"); }} disabled={formOpen} className="py-1.5 text-[10px] uppercase tracking-wider text-amber-600 border-amber-300/70"><Landmark size={11} />Opening Vault Balance</Button>
          </div>

          {/* Treasury forms */}
          {formMode === "adjust-kas" && (
            <TreasuryForm title="Cash Balance Adjustment" onCancel={resetForm} onSave={handleAdjustKas} saving={formSaving}>
              <SelectField label="Segment" value={formSegment} onChange={(v) => setFormSegment(v as "warung" | "konter")} options={[["warung", "Warung"], ["konter", "Konter"]]} />
              <SelectField label="Location" value={formKind} onChange={(v) => setFormKind(v as "laci" | "brankas")} options={[["laci", "Drawer"], ["brankas", "Vault"]]} />
              <SignField sign={formSign} onSign={setFormSign} />
              <AmountField value={formAmount} onChange={setFormAmount} />
              <NoteField value={formNote} onChange={setFormNote} />
            </TreasuryForm>
          )}
          {formMode === "isi-emoney" && (
            <TreasuryForm title="Fund E-Money (from Konter Vault)" onCancel={resetForm} onSave={handleIsiEmoney} saving={formSaving}>
              <div className="flex-1 min-w-28">
                <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Wallet</label>
                <select
                  value={formSourceId} onChange={(e) => setFormSourceId(e.target.value)}
                  className="w-full border border-gray-300 bg-gray-50 px-2 py-1.5 text-xs text-gray-900 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">— select wallet —</option>
                  {depositSources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <AmountField value={formAmount} onChange={setFormAmount} />
              <NoteField value={formNote} onChange={setFormNote} />
            </TreasuryForm>
          )}
          {formMode === "transfer-kas" && (
            <TreasuryForm title="Transfer Between Vaults" onCancel={resetForm} onSave={handleTransfer} saving={formSaving}>
              <SelectField label="From" value={formSegment} onChange={(v) => setFormSegment(v as "warung" | "konter")} options={[["konter", "Konter → Warung"], ["warung", "Warung → Konter"]]} />
              <AmountField value={formAmount} onChange={setFormAmount} />
              <NoteField value={formNote} onChange={setFormNote} />
            </TreasuryForm>
          )}
          {formMode === "adjust-qris" && (
            <TreasuryForm title="QRIS Adjustment" onCancel={resetForm} onSave={handleAdjustQris} saving={formSaving}>
              <SelectField label="Segment" value={formSegment} onChange={(v) => setFormSegment(v as "warung" | "konter")} options={[["warung", "Warung"], ["konter", "Konter"]]} />
              <SignField sign={formSign} onSign={setFormSign} />
              <AmountField value={formAmount} onChange={setFormAmount} />
              <NoteField value={formNote} onChange={setFormNote} />
            </TreasuryForm>
          )}
          {formMode === "opening-brankas" && (
            <TreasuryForm title="Set Opening Vault Balance" onCancel={resetForm} onSave={handleSetOpeningBrankas} saving={formSaving}>
              <SelectField label="Segment" value={formSegment} onChange={(v) => setFormSegment(v as "warung" | "konter")} options={[["warung", "Warung"], ["konter", "Konter"]]} />
              <div className="w-full">
                <p className="text-[10px] text-amber-600">
                  Used once during setup. Current {formSegment} vault:{" "}
                  <span className="font-mono font-semibold">
                    {formatIDR((formSegment === "warung" ? warungPockets : konterPockets).find(p => p.kind === "brankas")?.balance ?? 0)}
                  </span>
                  {" "}→ will be SET to the amount below.
                </p>
              </div>
              <AmountField value={formAmount} onChange={setFormAmount} />
              <NoteField value={formNote} onChange={setFormNote} />
            </TreasuryForm>
          )}

          {/* ── 2 Kartu penarikan ── */}
          <div className="grid gap-3 lg:grid-cols-2">

            {/* KARTU WARUNG */}
            <div className="overflow-hidden rounded-lg border border-amber-200/60 bg-white">
              <div className="border-b border-amber-300/50 bg-amber-50 px-4 py-3">
                <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700">Warung — Grocery</p>
                <p className="text-[10px] text-gray-400">Vault + drawer + QRIS (Warung)</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-bold tabular-nums text-amber-900">
                    {formatIDR(saldoWarungLive)}
                  </span>
                  <span className="text-[10px] text-gray-400">live balance</span>
                </div>
                <div className="mt-2 space-y-1">
                  <AssetRow label="Vault Balance" value={warungPockets.find(p => p.kind === "brankas")?.balance ?? 0} />
                  <AssetRow label="Drawer Balance" value={warungPockets.find(p => p.kind === "laci")?.balance ?? 0} />
                  <AssetRow label="QRIS Balance" value={warungPockets.find(p => p.kind === "qris")?.balance ?? 0} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-px border-b border-gray-200 bg-gray-100">
                <MetrikCard label="This Month's Profit" value={formatIDR(labaWarungBulan)} sub={`margin ${marginPct}%`} />
                <MetrikCard label="Withdrawn" value={formatIDR(setoranWarungBulan)} sub="this month" warn />
                <MetrikCard label="Available" value={formatIDR(availableWarung)} sub={availableWarung < 0 ? "over-draw!" : "remaining"} accent={availableWarung >= 0} danger={availableWarung < 0} />
              </div>
              <div className="border-b border-gray-200 px-3 py-2">
                {formMode === "setoran-warung" ? (
                  <SetoranForm label="Record Warung Withdrawal" amount={formAmount} note={formNote} date={formDate}
                    onAmount={setFormAmount} onNote={setFormNote} onDate={setFormDate}
                    onSave={() => handleAddSetoran("warung")} onCancel={resetForm} saving={formSaving} />
                ) : (
                  <Button onClick={() => { resetForm(); setFormMode("setoran-warung"); }} disabled={formOpen} className="py-1.5 text-xs">
                    <ArrowDownCircle size={13} /> Withdraw — Warung
                  </Button>
                )}
              </div>
              <SetoranLog list={warungSetoran} emptyLabel="No withdrawals for Warung yet." />
            </div>

            {/* KARTU KONTER */}
            <div className="overflow-hidden rounded-lg border border-blue-200/60 bg-white">
              <div className="border-b border-blue-200/50 bg-blue-50 px-4 py-3">
                <p className="text-[10px] font-bold uppercase tracking-widest text-blue-700">Konter — Digital</p>
                <p className="text-[10px] text-gray-400">E-money + voucher + Konter drawer cash</p>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-bold tabular-nums text-blue-900">{formatIDR(saldoKonterLive)}</span>
                  <span className="text-[10px] text-gray-400">total balance</span>
                </div>
                <div className="mt-2 space-y-1">
                  <AssetRow label="Wallet Balance (total)" value={overview?.aset_dompet ?? 0} />
                  <AssetRow label="Voucher Stock" value={overview?.aset_voucher ?? 0} />
                  <AssetRow label="Drawer Cash" value={overview?.aset_tunai ?? 0} />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-px border-b border-gray-200 bg-gray-100">
                <MetrikCard label="This Month's Profit" value={formatIDR(labaKonterBulan)} sub="from sales data" />
                <MetrikCard label="Withdrawn" value={formatIDR(setoranKonterBulan)} sub="this month" warn />
                <MetrikCard label="Available" value={formatIDR(availableKonter)} sub={availableKonter < 0 ? "over-draw!" : "remaining"} accent={availableKonter >= 0} danger={availableKonter < 0} />
              </div>
              <div className="border-b border-gray-200 px-3 py-2">
                {formMode === "setoran-konter" ? (
                  <SetoranForm label="Record Konter Withdrawal" amount={formAmount} note={formNote} date={formDate}
                    onAmount={setFormAmount} onNote={setFormNote} onDate={setFormDate}
                    onSave={() => handleAddSetoran("konter")} onCancel={resetForm} saving={formSaving} />
                ) : (
                  <Button onClick={() => { resetForm(); setFormMode("setoran-konter"); }} disabled={formOpen} className="py-1.5 text-xs">
                    <ArrowDownCircle size={13} /> Withdraw — Konter
                  </Button>
                )}
              </div>
              <SetoranLog list={konterSetoran} emptyLabel="No withdrawals for Konter yet." />

              {/* Rekonsiliasi modal */}
              <div className="border-t border-gray-200 bg-gray-100/60 px-3 py-3 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Konter Capital Reconciliation</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <p className="text-[10px] uppercase tracking-widest text-gray-400">Surplus (vs capital)</p>
                    <p className={`tabular-nums text-sm font-bold ${selisihModal >= 0 ? "text-blue-700" : "text-red-600"}`}>
                      {selisihModal >= 0 ? "+" : ""}{formatIDR(selisihModal)}
                    </p>
                    <p className="text-[10px] text-gray-400">Konter balance − opening capital</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-widest text-gray-400">Profit from Sales</p>
                    <p className="tabular-nums text-sm font-bold text-blue-700">{formatIDR(labaKonterData)}</p>
                    <p className="text-[10px] text-gray-400">From recorded transactions</p>
                  </div>
                </div>
                <div className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${selisihRekon === 0 ? "border-green-200 bg-green-50" : "border-red-200 bg-red-50"}`}>
                  <span className="text-[10px] uppercase tracking-wider text-gray-500">Asset vs expected capital gap</span>
                  <span className={`tabular-nums text-xs font-bold ${selisihRekon === 0 ? "text-green-600" : "text-red-600"}`}>
                    {selisihRekon >= 0 ? "+" : ""}{formatIDR(selisihRekon)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] text-gray-400">Opening Capital</p>
                    <p className="tabular-nums text-xs text-gray-700">
                      {hasBaseline
                        ? <>{formatIDR(overview!.modal_awal)}{overview?.modal_awal_date && <span className="ml-1 text-[10px] text-gray-400">since {fmtDate(overview.modal_awal_date)}</span>}</>
                        : <span className="text-amber-600">Not set</span>
                      }
                    </p>
                  </div>
                  <Button variant="secondary" onClick={() => { resetForm(); setFormMode("baseline"); }} disabled={formOpen} className="py-1 text-[10px]">
                    {hasBaseline ? "Update" : "Set Opening Capital"}
                  </Button>
                </div>
                {formMode === "baseline" && (
                  <SimpleForm label="Set Opening Capital" amount={formAmount} note={formNote}
                    onAmount={setFormAmount} onNote={setFormNote}
                    onSave={() => handleAddMovement("baseline")} onCancel={resetForm} saving={formSaving}
                    warn="A new baseline resets profit calculation from this date." />
                )}
                <div className="flex items-center justify-between">
                  <p className="text-[10px] text-gray-400">Total Injected: +{formatIDR(overview?.total_injeksi ?? 0)}</p>
                  <Button variant="secondary" onClick={() => { resetForm(); setFormMode("injeksi"); }} disabled={formOpen} className="py-1 text-[10px] text-blue-600">
                    <PlusCircle size={10} /> Add Capital
                  </Button>
                </div>
                {formMode === "injeksi" && (
                  <SimpleForm label="Add Capital (Injection)" amount={formAmount} note={formNote}
                    onAmount={setFormAmount} onNote={setFormNote}
                    onSave={() => handleAddMovement("injeksi")} onCancel={resetForm} saving={formSaving} />
                )}
                {movements.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <p className="text-[10px] uppercase tracking-widest text-gray-400">Capital History</p>
                    {movements.map(m => (
                      <div key={m.id} className="flex items-center justify-between text-[10px]">
                        <div className="flex items-center gap-1.5">
                          <span className={`border px-1 py-0.5 text-[9px] font-bold uppercase ${m.kind === "injeksi" ? "border-blue-200 text-blue-600" : "border-gray-300 text-gray-500"}`}>
                            {m.kind === "injeksi" ? "injection" : m.kind === "baseline" ? "opening capital" : "adjust"}
                          </span>
                          <span className="text-gray-400">{fmtDate(m.occurred_at)}</span>
                          {m.note && <span className="text-gray-400">{m.note}</span>}
                        </div>
                        <span className={`tabular-nums font-semibold ${m.kind === "injeksi" ? "text-blue-600" : "text-gray-700"}`}>
                          {m.kind === "injeksi" ? "+" : ""}{formatIDR(m.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Panduan */}
          <Card title="How to Read">
            <div className="space-y-1.5 text-xs text-gray-500">
              <p><span className="text-gray-700">Live Balance — Warung</span> — total of all Warung pockets (vault + drawer + QRIS), auto-updated on shift open/close &amp; manual corrections.</p>
              <p><span className="text-gray-700">Total Balance — Konter</span> — digital wallets + voucher stock + drawer cash, all from shift &amp; transaction data.</p>
              <p><span className="text-gray-700">Vault Overview</span> — vault cash is auto-updated on shift open/close &amp; owner submissions. Manual corrections via the buttons above.</p>
              <p><span className="text-gray-700">Submit to Owner</span> — appears when there are pending withdrawals. Click to mark all as submitted.</p>
            </div>
          </Card>
        </div>
      )}

      {/* ── TAB: CEK DOMPET ── */}
      {tab === "cek" && <TabCek />}

      {/* ── TAB: LAPORAN BULANAN ── */}
      {tab === "laporan" && (
        <TabLaporan
          marginPct={marginPct}
          onMarginChange={setMarginPct}
          onMarginSaved={load}
        />
      )}

      {/* ── TAB: REKONSILIASI ── */}
      {tab === "rekonsiliasi" && <TabRekonsiliasi />}

      {/* ── TAB: ANALISIS LABA ── */}
      {tab === "analisis" && <TabAnalisisLaba />}
    </div>
  );
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function PocketGroup({ label, pockets, accent }: { label: string; pockets: Pocket[]; accent: "amber" | "blue" }) {
  const total = pockets.reduce((s, p) => s + p.balance, 0);
  const borderColor = accent === "amber" ? "border-l-amber-700" : "border-l-blue-700";
  const labelColor = accent === "amber" ? "text-amber-700" : "text-blue-700";
  return (
    <div className={`border-l-2 bg-white px-3 py-2.5 ${borderColor}`}>
      <p className={`mb-1.5 text-[10px] font-bold uppercase tracking-widest ${labelColor}`}>{label}</p>
      <div className="space-y-1">
        {pockets.map(p => (
          <div key={`${p.segment}-${p.kind}-${p.label}`} className="flex items-center justify-between">
            <span className="text-[10px] text-gray-500">{p.label}</span>
            <span className={`tabular-nums text-xs font-semibold ${p.balance < 0 ? "text-red-600" : "text-gray-800"}`}>{formatIDR(p.balance)}</span>
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex items-center justify-between border-t border-gray-200 pt-1.5">
        <span className="text-[10px] uppercase tracking-wider text-gray-400">Total</span>
        <span className={`tabular-nums text-sm font-bold ${accent === "amber" ? "text-amber-700" : "text-blue-800"}`}>{formatIDR(total)}</span>
      </div>
    </div>
  );
}


function TreasuryForm({ title, children, onCancel, onSave, saving }: {
  title: string; children: React.ReactNode; onCancel: () => void; onSave: () => void; saving: boolean;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-gray-300 bg-white p-3">
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-600">{title}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={saving} className="py-1.5 text-xs">{saving ? "Saving..." : "Save"}</Button>
        <Button variant="secondary" onClick={onCancel} className="py-1.5 text-xs">Cancel</Button>
      </div>
    </div>
  );
}

function SelectField({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: [string, string][];
}) {
  return (
    <div>
      <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">{label}</label>
      <select
        value={value} onChange={e => onChange(e.target.value)}
        className="border border-gray-300 bg-gray-50 px-2 py-1.5 text-xs text-gray-900 focus:border-blue-500 focus:outline-none"
      >
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}

function SignField({ sign, onSign }: { sign: "+" | "-"; onSign: (v: "+" | "-") => void }) {
  return (
    <div>
      <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Operation</label>
      <div className="flex">
        {(["+", "-"] as const).map(s => (
          <button
            key={s} onClick={() => onSign(s)}
            className={`w-9 border py-1.5 text-sm font-bold transition-colors ${sign === s ? (s === "+" ? "border-blue-600 bg-blue-100 text-blue-700" : "border-red-700 bg-red-50 text-red-700") : "border-gray-300 bg-gray-50 text-gray-500 hover:text-gray-800"}`}
          >
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}

function AmountField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex-1 min-w-28">
      <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Amount</label>
      <Input type="text" inputMode="numeric" placeholder="0" value={value} onChange={e => onChange(e.target.value)}
        className="py-1.5 text-right text-xs font-mono tabular-nums" />
    </div>
  );
}

function NoteField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex-[2] min-w-36">
      <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Note</label>
      <Input type="text" placeholder="optional" value={value} onChange={e => onChange(e.target.value)} className="py-1.5 text-xs" />
    </div>
  );
}

function MetrikCard({ label, value, sub, warn, accent, danger }: {
  label: string; value: string; sub?: string; warn?: boolean; accent?: boolean; danger?: boolean;
}) {
  const valColor = danger ? "text-red-600" : accent ? "text-blue-700" : warn ? "text-amber-600" : "text-gray-900";
  return (
    <div className="bg-white p-2.5">
      <p className="text-[10px] uppercase tracking-widest text-gray-400">{label}</p>
      <p className={`mt-0.5 font-mono tabular-nums text-sm font-bold ${valColor}`}>{value}</p>
      {sub && <p className={`text-[10px] ${danger ? "text-red-500" : "text-gray-400"}`}>{sub}</p>}
    </div>
  );
}

function AssetRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[10px] text-gray-500">{label}</span>
      <span className="tabular-nums text-xs font-semibold text-gray-900">{formatIDR(value)}</span>
    </div>
  );
}

function SetoranLog({ list, emptyLabel }: { list: SetoranRow[]; emptyLabel: string }) {
  if (list.length === 0) return <p className="px-3 py-3 text-center text-[10px] text-gray-400">{emptyLabel}</p>;
  return (
    <div className="max-h-52 divide-y divide-gray-200/50 overflow-y-auto">
      {list.map(s => (
        <div key={s.id} className="flex items-center justify-between px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${s.status === "held" ? "border-amber-300 text-amber-600" : "border-gray-300 text-gray-400"}`}>
              {s.status === "held" ? "transit" : "deposited"}
            </span>
            <span className="text-[10px] text-gray-500">
              {new Date(s.occurred_at).toLocaleDateString("en-US", { day: "numeric", month: "short" })}
            </span>
            {s.note && <span className="text-[10px] text-gray-400">{s.note}</span>}
          </div>
          <span className="tabular-nums text-sm font-semibold text-amber-700">{formatIDR(s.amount)}</span>
        </div>
      ))}
    </div>
  );
}

function SetoranForm({ label, amount, note, date, onAmount, onNote, onDate, onSave, onCancel, saving }: {
  label: string; amount: string; note: string; date: string;
  onAmount: (v: string) => void; onNote: (v: string) => void; onDate: (v: string) => void;
  onSave: () => void; onCancel: () => void; saving: boolean;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{label}</p>
      <div className="flex flex-wrap gap-2">
        <div>
          <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Date</label>
          <Input type="date" value={date} onChange={e => onDate(e.target.value)} className="py-1.5 text-xs" />
        </div>
        <div className="flex-1 min-w-28">
          <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Amount</label>
          <Input type="text" inputMode="numeric" placeholder="0" value={amount} onChange={e => onAmount(e.target.value)}
            className="py-1.5 text-right text-xs font-mono tabular-nums" />
        </div>
        <div className="flex-[2] min-w-36">
          <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Note</label>
          <Input type="text" placeholder="optional" value={note} onChange={e => onNote(e.target.value)} className="py-1.5 text-xs" />
        </div>
      </div>
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={saving} className="py-1.5 text-xs">{saving ? "Saving..." : "Save"}</Button>
        <Button variant="secondary" onClick={onCancel} className="py-1.5 text-xs">Cancel</Button>
      </div>
    </div>
  );
}

function SimpleForm({ label, amount, note, onAmount, onNote, onSave, onCancel, saving, warn }: {
  label: string; amount: string; note: string;
  onAmount: (v: string) => void; onNote: (v: string) => void;
  onSave: () => void; onCancel: () => void; saving: boolean; warn?: string;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{label}</p>
      {warn && <p className="text-[10px] text-amber-600">{warn}</p>}
      <div className="flex flex-wrap gap-2">
        <div className="flex-1 min-w-28">
          <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Amount</label>
          <Input type="text" inputMode="numeric" placeholder="0" value={amount} onChange={e => onAmount(e.target.value)}
            className="py-1.5 text-right text-xs font-mono tabular-nums" />
        </div>
        <div className="flex-[2] min-w-36">
          <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-gray-400">Note</label>
          <Input type="text" placeholder="optional" value={note} onChange={e => onNote(e.target.value)} className="py-1.5 text-xs" />
        </div>
      </div>
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={saving} className="py-1.5 text-xs">{saving ? "Saving..." : "Save"}</Button>
        <Button variant="secondary" onClick={onCancel} className="py-1.5 text-xs">Cancel</Button>
      </div>
    </div>
  );
}
