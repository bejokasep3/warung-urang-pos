"use client";

import { useCallback, useEffect, useState } from "react";
import {
  RefreshCw,
  ArrowDownCircle,
  CheckCheck,
  PlusCircle,
  Settings2,
  ArrowRightLeft,
  Smartphone,
  Landmark,
  Wallet,
  ReceiptText,
  DollarSign,
  TrendingUp,
  FileSpreadsheet,
  FileText,
  Check,
  X,
  Store,
  Clock,
  Shield,
  Layers,
} from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard,
  PillTabs,
  StatusPill,
  Spinner,
  formatShortIDR,
  type TabItem,
} from "@/components/ui";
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

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}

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
      supabase()
        .from("capital_movements")
        .select("id,kind,amount,note,occurred_at")
        .eq("branch_id", branchId)
        .in("kind", ["baseline", "injeksi", "adjust"])
        .order("occurred_at", { ascending: false })
        .limit(20),
      supabase()
        .from("setoran")
        .select("id,segment,amount,note,occurred_at,status")
        .eq("branch_id", branchId)
        .order("occurred_at", { ascending: false })
        .limit(50),
      supabase().rpc("report_monthly", {
        p_year: now.getFullYear(),
        p_month: now.getMonth() + 1,
        p_branch_id: branchId,
      }),
      supabase().from("branches").select("warung_margin_pct").eq("id", branchId).single(),
      supabase()
        .from("deposit_sources")
        .select("id,name,balance")
        .eq("branch_id", branchId)
        .eq("is_active", true)
        .order("name"),
    ]);
    setLoading(false);
    if (ovRes.error) {
      setError(ovRes.error.message);
      return;
    }
    const ov = ovRes.data?.[0];
    if (ov) setOverview(ov as Overview);
    setPockets((pockRes.data ?? []) as Pocket[]);
    setMovements((movRes.data ?? []) as CapitalMovement[]);
    setSetoranList((setRes.data ?? []) as SetoranRow[]);
    if (!reportRes.error) setReportBulan((reportRes.data ?? []) as ReportDay[]);
    if (branchRes.data?.warung_margin_pct != null)
      setMarginPct(Number(branchRes.data.warung_margin_pct));
    setDepositSources((srcRes.data ?? []) as DepositSource[]);
  }, [branchId]);

  useEffect(() => {
    if (ready && branchId) load();
  }, [ready, branchId, load]);

  function resetForm() {
    setFormMode(null);
    setFormAmount("");
    setFormNote("");
    setFormDate(todayLocal());
    setFormSegment("konter");
    setFormKind("brankas");
    setFormSign("+");
    setFormSourceId("");
  }

  async function handleAddSetoran(segment: "warung" | "konter") {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    setFormSaving(true);
    setError("");
    const {
      data: { user },
    } = await supabase().auth.getUser();
    const occurredAt = new Date(formDate + "T00:00:00+07:00").toISOString();
    const { error: e } = await supabase().from("setoran").insert({
      branch_id: branchId,
      segment,
      amount,
      note: formNote || null,
      occurred_at: occurredAt,
      created_by: user?.id,
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleAddMovement(kind: "baseline" | "injeksi") {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    setFormSaving(true);
    setError("");
    const {
      data: { user },
    } = await supabase().auth.getUser();
    const { error: e } = await supabase().from("capital_movements").insert({
      branch_id: branchId,
      kind,
      amount,
      note: formNote || null,
      created_by: user?.id,
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleMarkDeposited() {
    if (!branchId) return;
    setMarkingDeposited(true);
    const { error: e } = await supabase()
      .from("setoran")
      .update({ status: "deposited", deposited_at: new Date().toISOString() })
      .eq("branch_id", branchId)
      .eq("status", "held");
    setMarkingDeposited(false);
    if (e) {
      setError(e.message);
      return;
    }
    load();
  }

  async function handleAdjustKas() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    const delta = formSign === "-" ? -raw : raw;
    setFormSaving(true);
    setError("");
    const { error: e } = await supabase().rpc("adjust_cash", {
      p_branch: branchId,
      p_segment: formSegment,
      p_kind: formKind,
      p_amount: delta,
      p_mode: "add",
      p_note: formNote || "Manual adjustment",
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleSetOpeningBrankas() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    setFormSaving(true);
    setError("");
    const { error: e } = await supabase().rpc("set_opening_brankas", {
      p_branch: branchId,
      p_segment: formSegment,
      p_amount: raw,
      p_note: formNote || "Opening vault balance",
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleIsiEmoney() {
    if (!formSourceId) {
      setError("Please select a wallet first");
      return;
    }
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    setFormSaving(true);
    setError("");
    const { error: e } = await supabase().rpc("fund_emoney", {
      p_source_id: formSourceId,
      p_amount: amount,
      p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleTransfer() {
    if (!branchId) return;
    const amount = Number(formAmount.replace(/\D/g, ""));
    if (!amount || amount <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    const fromSeg = formSegment;
    const toSeg = fromSeg === "warung" ? "konter" : "warung";
    setFormSaving(true);
    setError("");
    const { error: e } = await supabase().rpc("record_transfer", {
      p_branch: branchId,
      p_from: fromSeg,
      p_to: toSeg,
      p_amount: amount,
      p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  async function handleAdjustQris() {
    if (!branchId) return;
    const raw = Number(formAmount.replace(/\D/g, ""));
    if (!raw || raw <= 0) {
      setError("Amount must be greater than 0");
      return;
    }
    const delta = formSign === "-" ? -raw : raw;
    setFormSaving(true);
    setError("");
    const { error: e } = await supabase().rpc("adjust_qris", {
      p_branch: branchId,
      p_type: formSegment,
      p_amount: delta,
      p_note: formNote || undefined,
    });
    setFormSaving(false);
    if (e) {
      setError(e.message);
      return;
    }
    resetForm();
    load();
  }

  if (!ready || (!overview && loading)) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!branchId) {
    return (
      <div className="p-8 text-center text-xs text-ink-muted">
        Please select a branch to view treasury and finance.
      </div>
    );
  }

  // ── Derived ───────────────────────────────────────────────────────────────────

  const saldoWarungLive = pockets
    .filter((p) => p.segment === "warung")
    .reduce((s, p) => s + p.balance, 0);

  const saldoKonterLive =
    (overview?.aset_dompet ?? 0) + (overview?.aset_voucher ?? 0) + (overview?.aset_tunai ?? 0);

  const now = new Date();
  const isCurrentMonth = (iso: string) => {
    const d = new Date(iso);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  };

  const labaWarungBulan =
    reportBulan.reduce((s, r) => s + r.warung_omset, 0) * (marginPct / 100);
  const labaKonterBulan = reportBulan.reduce((s, r) => s + r.konter_profit, 0);
  const setoranWarungBulan = setoranList
    .filter((s) => s.segment === "warung" && isCurrentMonth(s.occurred_at))
    .reduce((s, r) => s + r.amount, 0);
  const setoranKonterBulan = setoranList
    .filter((s) => s.segment === "konter" && isCurrentMonth(s.occurred_at))
    .reduce((s, r) => s + r.amount, 0);

  const availableWarung = labaWarungBulan - setoranWarungBulan;
  const availableKonter = labaKonterBulan - setoranKonterBulan;

  const hasBaseline = (overview?.modal_awal ?? 0) > 0;
  const labaKonterData = overview?.laba_konter ?? 0;
  const modalSeharusnya =
    (overview?.modal_awal ?? 0) +
    labaKonterData +
    (overview?.total_injeksi ?? 0) -
    (overview?.total_prive ?? 0);
  const selisihRekon = saldoKonterLive - modalSeharusnya;

  const heldSetoran = setoranList.filter((s) => s.status === "held");
  const totalHeld = heldSetoran.reduce((s, r) => s + r.amount, 0);

  const subTabs: TabItem[] = [
    { id: "live", label: "Live Balances & Cash Registers" },
    { id: "cek", label: "Reconciliation Check" },
    { id: "laporan", label: "Monthly Reports & XLSX" },
    { id: "rekonsiliasi", label: "DANA PDF Reconciliation" },
    { id: "analisis", label: "Profit & Margin Analysis" },
  ];

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Row: Title + In-Page Sub-Tabs */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
            Finance &amp; Treasury
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Dual cash register tracking, capital movements, deposit reconciliation, and monthly reporting
          </p>
        </div>

        <div className="flex items-center gap-2">
          <PillTabs
            tabs={subTabs}
            activeId={tab}
            onChange={(id) => setTab(id as Tab)}
            size="sm"
          />
        </div>
      </section>

      {error && (
        <div className="p-3.5 rounded-2xl bg-konter-soft text-konter-ink text-xs font-semibold flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="text-konter-ink font-bold">
            Dismiss
          </button>
        </div>
      )}

      {/* Tab: Saldo Live & Dual Cash Registers */}
      {tab === "live" && (
        <>
          {/* Row 1: Dual Cash Register Bento Cards (Warung vs Konter) */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* 1. Warung Cash Register Card */}
            <BentoCard variant="frosted" padding="md" className="space-y-4 border-l-4 border-l-warung">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-warung" />
                    <h2 className="text-base font-bold text-ink">
                      Warung Cash Register &amp; Pockets
                    </h2>
                  </div>
                  <p className="text-xs text-ink-muted mt-0.5">Physical grocery cash &amp; QRIS</p>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                    Saldo Live Warung
                  </div>
                  <div className="text-xl font-extrabold idr-num text-warung mt-0.5">
                    {formatIDR(saldoWarungLive)}
                  </div>
                </div>
              </div>

              {/* Pockets Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {pockets
                  .filter((p) => p.segment === "warung")
                  .map((p) => (
                    <div key={`${p.segment}-${p.kind}`} className="p-3 rounded-2xl bg-surface-subtle">
                      <div className="text-[10px] font-bold text-ink-muted uppercase truncate">
                        {p.label}
                      </div>
                      <div className="text-sm font-extrabold idr-num text-ink mt-1">
                        {formatIDR(p.balance)}
                      </div>
                    </div>
                  ))}
              </div>

              {/* Warung Available Setoran Stats */}
              <div className="p-3.5 rounded-2xl bg-canvas border border-border-hairline flex items-center justify-between text-xs">
                <div>
                  <span className="text-ink-muted block text-[11px]">Est. Laba Bulan Ini:</span>
                  <span className="font-bold text-ink">{formatIDR(labaWarungBulan)}</span>
                </div>
                <div className="text-right">
                  <span className="text-ink-muted block text-[11px]">Setoran Belum Disetor:</span>
                  <span className="font-extrabold idr-num text-warung">{formatIDR(availableWarung)}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 pt-1 border-t border-black/[0.05]">
                <button
                  type="button"
                  onClick={() => setFormMode("setoran-warung")}
                  className="px-3.5 py-1.5 rounded-full bg-warung hover:bg-[#356653] text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  + Setoran Warung
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormSegment("warung");
                    setFormMode("adjust-kas");
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-xs font-semibold transition-colors cursor-pointer"
                >
                  Penyesuaian Kas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormSegment("warung");
                    setFormMode("opening-brankas");
                  }}
                  className="px-3.5 py-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-xs font-semibold transition-colors cursor-pointer"
                >
                  Saldo Awal Brankas
                </button>
              </div>
            </BentoCard>

            {/* 2. Konter Cash Register Card */}
            <BentoCard variant="frosted" padding="md" className="space-y-4 border-l-4 border-l-konter">
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-konter" />
                    <h2 className="text-base font-bold text-ink">
                      Konter Capital &amp; Treasury
                    </h2>
                  </div>
                  <p className="text-xs text-ink-muted mt-0.5">Digital wallets, vouchers &amp; cash</p>
                </div>
                <div className="text-right">
                  <div className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                    Total Aset Konter
                  </div>
                  <div className="text-xl font-extrabold idr-num text-konter mt-0.5">
                    {formatIDR(saldoKonterLive)}
                  </div>
                </div>
              </div>

              {/* Asset breakdown */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-2xl bg-surface-subtle">
                  <div className="text-[10px] font-bold text-ink-muted uppercase">E-Money</div>
                  <div className="text-sm font-extrabold idr-num text-ink mt-1">
                    {formatIDR(overview?.aset_dompet ?? 0)}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-surface-subtle">
                  <div className="text-[10px] font-bold text-ink-muted uppercase">Voucher</div>
                  <div className="text-sm font-extrabold idr-num text-ink mt-1">
                    {formatIDR(overview?.aset_voucher ?? 0)}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-surface-subtle">
                  <div className="text-[10px] font-bold text-ink-muted uppercase">Kas Tunai</div>
                  <div className="text-sm font-extrabold idr-num text-ink mt-1">
                    {formatIDR(overview?.aset_tunai ?? 0)}
                  </div>
                </div>
              </div>

              {/* Capital & Variance Status */}
              <div className="p-3.5 rounded-2xl bg-canvas border border-border-hairline flex items-center justify-between text-xs">
                <div>
                  <span className="text-ink-muted block text-[11px]">Modal Awal Baseline:</span>
                  <span className="font-bold text-ink">{formatIDR(overview?.modal_awal ?? 0)}</span>
                </div>
                <div className="text-right">
                  <span className="text-ink-muted block text-[11px]">Selisih Rekonsiliasi:</span>
                  <span
                    className={`font-extrabold idr-num ${
                      selisihRekon >= 0 ? "text-warung" : "text-konter"
                    }`}
                  >
                    {formatIDR(selisihRekon)}
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 pt-1 border-t border-black/[0.05]">
                <button
                  type="button"
                  onClick={() => setFormMode("setoran-konter")}
                  className="px-3.5 py-1.5 rounded-full bg-konter hover:bg-[#b03e1e] text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  + Setoran Konter
                </button>
                <button
                  type="button"
                  onClick={() => setFormMode("isi-emoney")}
                  className="px-3.5 py-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-xs font-semibold transition-colors cursor-pointer"
                >
                  Tandai Isi E-Money
                </button>
                <button
                  type="button"
                  onClick={() => setFormMode("injeksi")}
                  className="px-3.5 py-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-xs font-semibold transition-colors cursor-pointer"
                >
                  + Injeksi Modal
                </button>
                {!hasBaseline && (
                  <button
                    type="button"
                    onClick={() => setFormMode("baseline")}
                    className="px-3.5 py-1.5 rounded-full bg-target hover:bg-[#d4ac3f] text-ink text-xs font-bold transition-colors cursor-pointer"
                  >
                    Set Modal Awal
                  </button>
                )}
              </div>
            </BentoCard>
          </section>

          {/* Row 2: Held Setoran Vault & Capital Movements */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Held Setoran in Vault */}
            <BentoCard variant="frosted" padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-ink tracking-tight">
                    Setoran in Physical Vault (Held)
                  </h2>
                  <p className="text-xs text-ink-muted">Cash kept in store vault awaiting bank deposit</p>
                </div>
                {heldSetoran.length > 0 && (
                  <button
                    type="button"
                    disabled={markingDeposited}
                    onClick={handleMarkDeposited}
                    className="px-3 py-1.5 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-target" />
                    <span>{markingDeposited ? "Depositing..." : "Mark All Deposited"}</span>
                  </button>
                )}
              </div>

              <div className="p-3.5 rounded-2xl bg-canvas border border-border-hairline flex items-center justify-between">
                <span className="text-xs font-semibold text-ink-muted">Total Held in Vault:</span>
                <span className="text-lg font-extrabold idr-num text-ink">{formatIDR(totalHeld)}</span>
              </div>

              <div className="divide-y divide-black/[0.05] max-h-60 overflow-y-auto">
                {setoranList.length === 0 ? (
                  <div className="py-6 text-center text-xs text-ink-muted">No setoran recorded yet.</div>
                ) : (
                  setoranList.slice(0, 8).map((s) => (
                    <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-bold text-ink">
                          {s.segment === "warung" ? "Setoran Warung" : "Setoran Konter"}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          {fmtDate(s.occurred_at)} {s.note && `· ${s.note}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold idr-num text-ink">{formatIDR(s.amount)}</span>
                        <StatusPill
                          status={s.status === "held" ? "pending_review" : "completed"}
                          label={s.status === "held" ? "In Vault" : "Deposited"}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </BentoCard>

            {/* Capital Movements */}
            <BentoCard variant="frosted" padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-ink tracking-tight">
                    Capital Injections &amp; Baseline Log
                  </h2>
                  <p className="text-xs text-ink-muted">Owner equity adjustments &amp; capital records</p>
                </div>
                <button
                  type="button"
                  onClick={() => setFormMode("injeksi")}
                  className="px-3 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-xs font-semibold transition-colors cursor-pointer"
                >
                  + Add
                </button>
              </div>

              <div className="divide-y divide-black/[0.05] max-h-72 overflow-y-auto">
                {movements.length === 0 ? (
                  <div className="py-8 text-center text-xs text-ink-muted">No capital movements logged.</div>
                ) : (
                  movements.map((m) => (
                    <div key={m.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-bold text-ink capitalize">{m.kind}</div>
                        <div className="text-[11px] text-ink-muted">
                          {fmtDate(m.occurred_at)} {m.note && `· ${m.note}`}
                        </div>
                      </div>
                      <span className="font-extrabold idr-num text-ink">{formatIDR(m.amount)}</span>
                    </div>
                  ))
                )}
              </div>
            </BentoCard>
          </section>
        </>
      )}

      {/* Tab: Cek Rekonsiliasi */}
      {tab === "cek" && (
        <BentoCard variant="frosted" padding="md">
          <TabCek />
        </BentoCard>
      )}

      {/* Tab: Laporan Bulanan & Excel Export */}
      {tab === "laporan" && (
        <BentoCard variant="frosted" padding="md">
          <TabLaporan
            marginPct={marginPct}
            onMarginChange={setMarginPct}
            onMarginSaved={load}
          />
        </BentoCard>
      )}

      {/* Tab: Rekonsiliasi DANA & Dompet */}
      {tab === "rekonsiliasi" && (
        <BentoCard variant="frosted" padding="md">
          <TabRekonsiliasi />
        </BentoCard>
      )}

      {/* Tab: Analisis Laba */}
      {tab === "analisis" && (
        <BentoCard variant="frosted" padding="md">
          <TabAnalisisLaba />
        </BentoCard>
      )}

      {/* Modal Forms for Treasury Actions */}
      {formMode && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold text-ink tracking-tight capitalize">
                  {formMode.replace(/-/g, " ")}
                </h2>
                <p className="text-xs text-ink-muted">Complete details to update treasury records</p>
              </div>
              <button
                type="button"
                onClick={resetForm}
                className="w-8 h-8 rounded-full bg-surface-subtle flex items-center justify-center text-ink hover:bg-[#EAE5DA]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && <div className="text-xs text-konter font-semibold">{error}</div>}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (formMode === "setoran-warung") handleAddSetoran("warung");
                else if (formMode === "setoran-konter") handleAddSetoran("konter");
                else if (formMode === "injeksi") handleAddMovement("injeksi");
                else if (formMode === "baseline") handleAddMovement("baseline");
                else if (formMode === "adjust-kas") handleAdjustKas();
                else if (formMode === "opening-brankas") handleSetOpeningBrankas();
                else if (formMode === "isi-emoney") handleIsiEmoney();
                else if (formMode === "transfer-kas") handleTransfer();
                else if (formMode === "adjust-qris") handleAdjustQris();
              }}
              className="space-y-3"
            >
              {formMode === "isi-emoney" && (
                <div>
                  <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                    Destination E-Money Wallet
                  </label>
                  <select
                    value={formSourceId}
                    onChange={(e) => setFormSourceId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-semibold text-ink focus:outline-none focus:border-ink"
                  >
                    <option value="">— Select wallet —</option>
                    {depositSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({formatIDR(s.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Amount (IDR)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={formAmount}
                  onChange={(e) => setFormAmount(e.target.value)}
                  placeholder="0"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-sm font-bold text-ink focus:outline-none focus:border-ink idr-num"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Note / Description
                </label>
                <input
                  type="text"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="e.g. Setoran hari Senin or Penyesuaian modal"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted hover:bg-surface-subtle"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {formSaving ? "Saving..." : "Save Record"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
