"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { FileSpreadsheet, Save, Upload, FileText, Trash2, EyeOff, Eye, ArrowRightToLine, Plus, Calendar, CheckCircle2, AlertCircle } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { BentoCard, StatusPill, Spinner, EmptyState, Button } from "@/components/ui";
import { parseDanaPdf, classifyDana, type DanaKind, type ParsedLine } from "@/lib/dana-parser";
import { parseGopayPdf } from "@/lib/gopay-parser";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const KINDS: { value: DanaKind; label: string }[] = [
  { value: "transfer", label: "Transfer" },
  { value: "pulsa", label: "Pulsa" },
  { value: "token", label: "Token PLN" },
  { value: "qris", label: "QRIS" },
  { value: "topup", label: "Top-up Saldo" },
  { value: "refund", label: "Refund" },
  { value: "lainnya", label: "Other" },
];

type DepositSource = { id: string; name: string; balance: number };

type TxItem = {
  product_name: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
};

type PosMutation = {
  id: string;
  amount: number;
  type: string;
  note: string | null;
  created_at: string;
  transaction_id: string | null;
  profit: number | null;
  items: TxItem[];
};

type Line = {
  key: string;
  occurred_at: string | null;
  amount: number;
  description: string;
  kind: DanaKind;
  raw: string | null;
  ignored: boolean;
  is_edited: boolean;
};

type ComputedLine = Line & {
  match_status: "matched" | "unmatched" | "ignored";
  matched_mutation_id: string | null;
  profit: number | null;
  items: TxItem[];
};

const newKey = () =>
  (globalThis.crypto?.randomUUID?.() ?? `k${Math.random().toString(36).slice(2)}`);

function jktDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

function fmtDayLabel(day: string): string {
  return new Date(`${day}T00:00:00+07:00`).toLocaleDateString("en-US", {
    weekday: "short", day: "2-digit", month: "short",
  });
}

function fmtTime(iso: string | null): string {
  if (!iso) return "--:--";
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta",
  });
}

function parseNum(s: string): number {
  const neg = /^\s*[(-]/.test(s) || /\)\s*$/.test(s);
  const digits = s.replace(/[^\d]/g, "");
  if (!digits) return NaN;
  const n = Number(digits);
  return neg ? -n : n;
}

function parseDateLoose(s: string): string | null {
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}T00:00:00+07:00`;
  const dmy = s.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);
  if (dmy) {
    const d = dmy[1].padStart(2, "0");
    const m = dmy[2].padStart(2, "0");
    const y = dmy[3] ? (dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]) : String(new Date().getFullYear());
    return `${y}-${m}-${d}T00:00:00+07:00`;
  }
  return null;
}

function parsePastedLines(text: string): Line[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\t|;|,/).map((p) => p.trim()).filter(Boolean);
      let dateStr = "";
      let amountStr = "";
      let desc = "";
      for (const p of parts) {
        const isNumeric = /^[(\-\s]*[\d.\s]+\)?$/.test(p) && /\d/.test(p);
        if (!dateStr && parseDateLoose(p) && !isNumeric) { dateStr = p; continue; }
        if (!amountStr && isNumeric) { amountStr = p; continue; }
        desc = desc ? `${desc} ${p}` : p;
      }
      if (!amountStr && parts.length === 1) amountStr = parts[0];
      const amount = parseNum(amountStr);
      return {
        key: newKey(),
        occurred_at: dateStr ? parseDateLoose(dateStr) : null,
        amount,
        description: desc,
        kind: classifyDana(desc),
        raw: line,
        ignored: false,
        is_edited: false,
      };
    })
    .filter((l) => !isNaN(l.amount) && l.amount !== 0);
}

function matchPerDay(lines: Line[], muts: PosMutation[]): {
  computed: ComputedLine[];
  posOnly: PosMutation[];
} {
  const pool = muts.map((m) => ({ ...m, taken: false }));
  const computed = lines.map<ComputedLine>((l) => {
    if (l.ignored) return { ...l, match_status: "ignored", matched_mutation_id: null, profit: null, items: [] };
    const day = l.occurred_at ? jktDay(l.occurred_at) : null;
    const hit = pool.find(
      (m) => !m.taken && Number(m.amount) === l.amount &&
        (day ? jktDay(m.created_at) === day : true),
    );
    if (hit) {
      hit.taken = true;
      return { ...l, match_status: "matched", matched_mutation_id: hit.id, profit: hit.profit, items: hit.items };
    }
    return { ...l, match_status: "unmatched", matched_mutation_id: null, profit: null, items: [] };
  });
  const posOnly = pool.filter((m) => !m.taken);
  return { computed, posOnly };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseMuts(rows: any[]): PosMutation[] {
  return rows.map((m) => {
    const items: TxItem[] = (m.transactions?.transaction_items ?? []).map((i: TxItem) => ({
      product_name: i.product_name,
      qty: Number(i.qty),
      unit_price: Number(i.unit_price),
      unit_cost: Number(i.unit_cost),
    }));
    const profit = items.length > 0
      ? items.reduce((s, i) => s + (i.unit_price - i.unit_cost) * i.qty, 0)
      : null;
    return {
      id: m.id,
      amount: Number(m.amount),
      type: m.type,
      note: m.note,
      created_at: m.created_at,
      transaction_id: m.transaction_id ?? null,
      profit,
      items,
    };
  });
}

export function TabRekonsiliasi() {
  const { branchId, ready } = useBranch();
  const now = new Date();
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [opening, setOpening] = useState("");
  const [closing, setClosing] = useState("");
  const [note, setNote] = useState("");
  const [raw, setRaw] = useState("");

  const [lines, setLines] = useState<Line[]>([]);
  const [muts, setMuts] = useState<PosMutation[]>([]);
  const [loading, setLoading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);

  useEffect(() => {
    if (!ready || !branchId) return;
    supabase()
      .from("deposit_sources")
      .select("id, name, balance")
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .order("name")
      .then(({ data }) => {
        const list = (data ?? []) as DepositSource[];
        setSources(list);
        if (list.length > 0 && !sourceId) setSourceId(list[0].id);
      });
  }, [ready, branchId, sourceId]);

  const periodRange = useMemo(() => {
    const from = new Date(year, month - 1, 1).toISOString();
    const to = new Date(year, month, 1).toISOString();
    return { from, to };
  }, [year, month]);

  const reloadMuts = useCallback(async () => {
    if (!sourceId) return;
    const { data } = await supabase()
      .from("deposit_mutations")
      .select("id, amount, type, note, created_at, transaction_id, transactions(transaction_items(product_name, qty, unit_price, unit_cost))")
      .eq("source_id", sourceId)
      .gte("created_at", periodRange.from)
      .lt("created_at", periodRange.to)
      .order("created_at", { ascending: true });
    setMuts(parseMuts(data ?? []));
  }, [sourceId, periodRange]);

  useEffect(() => {
    if (sourceId) {
      setLoading(true);
      reloadMuts().finally(() => setLoading(false));
    }
  }, [sourceId, reloadMuts]);

  async function handlePdf(file: File, parse: (buf: ArrayBuffer) => Promise<ParsedLine[]>) {
    setError("");
    setParsing(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parse(buf);
      if (parsed.length === 0) {
        setError("No transactions found in this PDF.");
        return;
      }
      const newLines: Line[] = parsed.map((p) => ({
        key: newKey(),
        occurred_at: p.occurred_at,
        amount: p.amount,
        description: p.description,
        kind: p.kind,
        raw: p.raw,
        ignored: false,
        is_edited: false,
      }));
      setLines((prev) => [...prev.filter((l) => l.ignored), ...newLines]);
    } catch (e) {
      setError("Failed to parse PDF statement: " + (e as Error).message);
    } finally {
      setParsing(false);
    }
  }

  function handleSheet(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const data = new Uint8Array(e.target?.result as ArrayBuffer);
      const wb = XLSX.read(data, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1 });
      const text = rows
        .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")).join("\t") : ""))
        .join("\n");
      setRaw((prev) => (prev ? `${prev}\n${text}` : text));
    };
    reader.readAsArrayBuffer(file);
  }

  function handleParsePaste() {
    const parsed = parsePastedLines(raw);
    setLines((prev) => [...prev.filter((l) => l.ignored), ...parsed]);
    setRaw("");
  }

  function patchLine(key: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch, is_edited: true } : l)));
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  function toggleIgnore(key: string) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ignored: !l.ignored } : l)));
  }

  function addLineForDay(day: string) {
    setLines((prev) => [
      { key: newKey(), occurred_at: `${day}T00:00:00+07:00`, amount: 0, description: "", kind: "lainnya", raw: null, ignored: false, is_edited: true },
      ...prev,
    ]);
  }

  async function handleApplyCorrection(line: ComputedLine) {
    if (!branchId || !sourceId || !line.occurred_at) return;
    setApplyingKey(line.key);
    setError("");
    const label = KINDS.find((k) => k.value === line.kind)?.label ?? line.kind;
    const { error: e } = await supabase().rpc("reconcile_apply_correction", {
      p_branch_id: branchId,
      p_source_id: sourceId,
      p_amount: line.amount,
      p_occurred_at: line.occurred_at,
      p_note: `Recon correction: ${label}${line.description ? ` — ${line.description}` : ""}`,
    });
    setApplyingKey(null);
    if (e) { setError(e.message); return; }
    await reloadMuts();
  }

  async function handleSave() {
    if (!branchId || !sourceId) return;
    setSaving(true);
    setError("");
    const payload = computed.map((l) => ({
      occurred_at: l.occurred_at,
      amount: l.amount,
      description: l.description,
      matched_mutation_id: l.matched_mutation_id,
      match_status: l.match_status,
      kind: l.kind,
      raw: l.raw,
      is_edited: l.is_edited,
    }));
    const { error: e } = await supabase().rpc("save_wallet_reconciliation", {
      p_branch_id: branchId,
      p_source_id: sourceId,
      p_year: year,
      p_month: month,
      p_opening: opening === "" ? null : parseNum(opening),
      p_closing: closing === "" ? null : parseNum(closing),
      p_note: note || null,
      p_lines: payload,
    } as never);
    setSaving(false);
    if (e) { setError(e.message); return; }
    setSavedAt(new Date());
  }

  const srcName = useMemo(() => sources.find((s) => s.id === sourceId)?.name ?? "Wallet", [sources, sourceId]);
  const { computed, posOnly } = useMemo(() => matchPerDay(lines, muts), [lines, muts]);

  const days = useMemo(() => {
    const map = new Map<string, { day: string; lines: ComputedLine[]; posOnly: PosMutation[] }>();
    const get = (day: string) => {
      let d = map.get(day);
      if (!d) { d = { day, lines: [], posOnly: [] }; map.set(day, d); }
      return d;
    };
    for (const l of computed) get(l.occurred_at ? jktDay(l.occurred_at) : "tanpa-tanggal").lines.push(l);
    for (const m of posOnly) get(jktDay(m.created_at)).posOnly.push(m);
    return [...map.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
  }, [computed, posOnly]);

  const stmtIn = computed.filter((l) => !l.ignored && l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const stmtOut = computed.filter((l) => !l.ignored && l.amount < 0).reduce((s, l) => s + l.amount, 0);
  const posIn = muts.filter((m) => m.amount > 0).reduce((s, m) => s + m.amount, 0);
  const posOut = muts.filter((m) => m.amount < 0).reduce((s, m) => s + m.amount, 0);
  const stmtNet = stmtIn + stmtOut;
  const posNet = posIn + posOut;
  const netDiff = stmtNet - posNet;
  const unmatchedCount = computed.filter((l) => l.match_status === "unmatched").length;
  const totalProfit = computed
    .filter((l) => l.match_status === "matched" && l.profit != null)
    .reduce((s, l) => s + (l.profit ?? 0), 0);
  const matchedWithProfit = computed.filter((l) => l.match_status === "matched" && l.profit != null).length;

  function handleExport() {
    const src = sources.find((s) => s.id === sourceId);
    const wb = XLSX.utils.book_new();
    const summary = [
      ["Wallet Reconciliation", `${src?.name ?? ""} — ${MONTHS[month - 1]} ${year}`],
      [],
      ["", `${srcName} (statement)`, "POS (app)"],
      ["Total in", stmtIn, posIn],
      ["Total out", stmtOut, posOut],
      ["Net mutations", stmtNet, posNet],
      ["Net variance", netDiff, ""],
      ["Unmatched statement rows", unmatchedCount, ""],
      ["Unmatched POS mutations", posOnly.length, ""],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Summary");

    const lineRows = [["Date", "Time", "Type", "Description", "Amount", "Status", "Product", "Cost", "Profit"]];
    for (const l of computed) {
      const produk = l.items.map((i) => `${i.product_name}${i.qty !== 1 ? ` ×${i.qty}` : ""}`).join(", ");
      const modal = l.items.reduce((s, i) => s + i.unit_cost * i.qty, 0);
      lineRows.push([
        l.occurred_at ? jktDay(l.occurred_at) : "", fmtTime(l.occurred_at),
        l.kind, l.description, String(l.amount), l.match_status,
        produk || "", l.items.length > 0 ? String(modal) : "", l.profit != null ? String(l.profit) : "",
      ]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lineRows), `Transactions ${srcName}`.slice(0, 31));

    XLSX.writeFile(wb, `rekonsiliasi-${src?.name ?? "dompet"}-${year}-${String(month).padStart(2, "0")}.xlsx`);
  }

  if (!ready) return <div className="p-8 flex justify-center"><Spinner /></div>;
  if (!branchId) return <EmptyState message="Please select a branch first." />;

  const hasData = computed.length > 0 || posOnly.length > 0;

  return (
    <div className="space-y-6">
      {/* ── Top Controls Bento Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 backdrop-blur-md shadow-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-bold uppercase tracking-wider text-stone-500">
            Reconciliation Target
          </span>
          <select
            value={sourceId}
            onChange={(e) => setSourceId(e.target.value)}
            className="rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-1.5 text-xs font-semibold text-stone-800 focus:border-stone-900 focus:bg-white focus:outline-none"
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            className="rounded-xl border border-stone-200 bg-stone-50/80 px-3 py-1.5 text-xs font-semibold text-stone-800 focus:border-stone-900 focus:bg-white focus:outline-none"
          >
            {MONTHS.map((m, i) => (
              <option key={i + 1} value={i + 1}>
                {m}
              </option>
            ))}
          </select>

          <input
            type="number"
            value={year}
            min={2020}
            max={2099}
            onChange={(e) => setYear(Number(e.target.value))}
            className="w-20 rounded-xl border border-stone-200 bg-stone-50/80 px-2 py-1.5 text-xs font-semibold font-mono text-stone-800 text-center focus:border-stone-900 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleExport}
            disabled={!hasData}
            className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 shadow-2xs transition-colors disabled:opacity-40"
          >
            <FileSpreadsheet size={13} className="text-emerald-600" />
            <span>Export XLS</span>
          </button>

          <button
            onClick={handleSave}
            disabled={saving || computed.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white px-4 py-1.5 text-xs font-bold shadow-2xs transition-all disabled:opacity-40"
          >
            <Save size={13} />
            <span>{saving ? "Saving…" : savedAt ? "Saved" : "Save Recon"}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {loading && (
        <div className="py-12 flex justify-center">
          <Spinner />
        </div>
      )}

      {/* ── Statement Import Card ── */}
      <BentoCard
        variant="frosted"
        title="Import Wallet Statement"
        subtitle="Upload statement PDF from DANA/GoPay app or paste tabular mutation lines"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-100">
            <p className="text-xs text-stone-500">
              Select an official statement exported from your digital wallet provider:
            </p>
            <div className="flex flex-wrap gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 shadow-2xs transition-all">
                <FileText size={13} className="text-blue-600" />
                <span>{parsing ? "Parsing…" : "PDF DANA"}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  disabled={parsing}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePdf(f, parseDanaPdf);
                    e.target.value = "";
                  }}
                />
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 shadow-2xs transition-all">
                <FileText size={13} className="text-emerald-600" />
                <span>{parsing ? "Parsing…" : "PDF GoPay"}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  disabled={parsing}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePdf(f, parseGopayPdf);
                    e.target.value = "";
                  }}
                />
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 shadow-2xs transition-all">
                <Upload size={13} className="text-stone-500" />
                <span>CSV / Excel</span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleSheet(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
              Manual Paste Input (date ; amount ; description)
            </label>
            <textarea
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              rows={2}
              placeholder={"2026-06-01 ; -51400 ; Token PLN\n2026-06-01 ; 100000 ; Terima transfer"}
              className="w-full rounded-xl border border-stone-200 bg-stone-50/70 p-2.5 font-mono text-xs text-stone-900 focus:border-stone-900 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-36">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Opening Balance
              </label>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-stone-800 focus:border-stone-900 focus:outline-none"
              />
            </div>

            <div className="min-w-36">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Closing Balance
              </label>
              <input
                type="text"
                inputMode="numeric"
                placeholder="0"
                value={closing}
                onChange={(e) => setClosing(e.target.value)}
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 font-mono text-xs font-semibold text-stone-800 focus:border-stone-900 focus:outline-none"
              />
            </div>

            <div className="flex-1 min-w-40">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-400">
                Session Note
              </label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional notes…"
                className="w-full rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-800 focus:border-stone-900 focus:outline-none"
              />
            </div>

            <button
              onClick={handleParsePaste}
              disabled={!raw.trim()}
              className="flex items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-100 hover:bg-stone-200 px-3.5 py-1.5 text-xs font-bold text-stone-800 transition-colors disabled:opacity-40"
            >
              <Plus size={13} />
              <span>Parse Lines</span>
            </button>
          </div>
        </div>
      </BentoCard>

      {/* ── Summary KPI Strip ── */}
      {hasData && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Net {srcName}</p>
            <p className="mt-1 font-mono text-sm font-bold text-stone-900">{formatIDR(stmtNet)}</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Net POS Record</p>
            <p className="mt-1 font-mono text-sm font-bold text-stone-900">{formatIDR(posNet)}</p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Net Variance</p>
            <p
              className={`mt-1 font-mono text-sm font-bold ${
                netDiff === 0 ? "text-emerald-700" : "text-rose-700"
              }`}
            >
              {netDiff > 0 ? "+" : ""}
              {formatIDR(netDiff)}
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Unmatched Lines</p>
            <p
              className={`mt-1 font-mono text-sm font-bold ${
                unmatchedCount + posOnly.length === 0 ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {unmatchedCount} stmt · {posOnly.length} POS
            </p>
          </div>

          <div className="rounded-2xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
              Matched Profit ({matchedWithProfit} tx)
            </p>
            <p className="mt-1 font-mono text-sm font-bold text-emerald-700">
              {matchedWithProfit > 0 ? formatIDR(totalProfit) : "—"}
            </p>
          </div>
        </div>
      )}

      {/* ── Daily Reconciliation Lines ── */}
      {hasData && (
        <div className="space-y-4">
          {days.map((d) => {
            const dIn = d.lines.filter((l) => !l.ignored && l.amount > 0).reduce((s, l) => s + l.amount, 0);
            const dOut = d.lines.filter((l) => !l.ignored && l.amount < 0).reduce((s, l) => s + l.amount, 0);
            const dStmtNet = dIn + dOut;
            const dPosNet =
              d.lines.filter((l) => l.match_status === "matched").reduce((s, l) => s + l.amount, 0) +
              d.posOnly.reduce((s, m) => s + m.amount, 0);
            const dDiff = dStmtNet - dPosNet;

            return (
              <div
                key={d.day}
                className="rounded-2xl border border-stone-200/80 bg-white/80 backdrop-blur-md shadow-xs overflow-hidden"
              >
                {/* Header per hari */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200/70 bg-stone-50/80 px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-stone-800">
                      {d.day === "tanpa-tanggal" ? "Undated Transactions" : fmtDayLabel(d.day)}
                    </span>
                    <span className="text-[10px] text-stone-400 font-mono">({d.lines.length} lines)</span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px]">
                    <span className="text-stone-500">
                      Stmt: <span className="font-mono font-semibold text-stone-800">{formatIDR(dStmtNet)}</span>
                    </span>
                    <span className="text-stone-500">
                      POS: <span className="font-mono font-semibold text-stone-800">{formatIDR(dPosNet)}</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-mono text-[10px] font-bold ${
                        dDiff === 0
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      {dDiff === 0 ? "MATCH" : `${dDiff > 0 ? "+" : ""}${formatIDR(dDiff)}`}
                    </span>
                    {d.day !== "tanpa-tanggal" && (
                      <button
                        onClick={() => addLineForDay(d.day)}
                        title="Add manual row"
                        className="flex items-center gap-0.5 rounded-lg border border-stone-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-stone-600 hover:bg-stone-50"
                      >
                        <Plus size={10} />
                        <span>Add</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Statement rows */}
                <div className="divide-y divide-stone-100">
                  {d.lines.map((l) => (
                    <LineRow
                      key={l.key}
                      line={l}
                      onPatch={(p) => patchLine(l.key, p)}
                      onRemove={() => removeLine(l.key)}
                      onToggleIgnore={() => toggleIgnore(l.key)}
                      onApply={() => handleApplyCorrection(l)}
                      applying={applyingKey === l.key}
                    />
                  ))}

                  {/* POS only mutations */}
                  {d.posOnly.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-3 bg-amber-50/70 border-l-4 border-l-amber-600 px-4 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-amber-900">{m.note || m.type}</p>
                        <p className="text-[10px] text-amber-700/80 font-mono">
                          POS recorded only · {fmtTime(m.created_at)} · Check for potential duplicate record
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-xs font-bold tabular-nums ${
                          m.amount < 0 ? "text-rose-700" : "text-stone-900"
                        }`}
                      >
                        {m.amount > 0 ? "+" : ""}
                        {formatIDR(m.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!hasData && !loading && (
        <div className="py-12 bg-white/70 rounded-2xl border border-stone-200/70 p-6 text-center">
          <EmptyState message="No reconciliation data loaded yet. Upload a DANA or GoPay statement PDF to begin." />
        </div>
      )}
    </div>
  );
}

function LineRow({
  line,
  onPatch,
  onRemove,
  onToggleIgnore,
  onApply,
  applying,
}: {
  line: ComputedLine;
  onPatch: (p: Partial<Line>) => void;
  onRemove: () => void;
  onToggleIgnore: () => void;
  onApply: () => void;
  applying: boolean;
}) {
  const status = line.match_status;
  const tone =
    status === "matched"
      ? "border-l-emerald-600"
      : status === "ignored"
      ? "border-l-stone-300"
      : "border-l-rose-600";

  return (
    <div className={`border-l-4 ${tone} ${line.ignored ? "opacity-50" : ""} hover:bg-stone-50/60 transition-colors`}>
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-2">
        <span className="w-10 shrink-0 font-mono text-[10px] text-stone-400">{fmtTime(line.occurred_at)}</span>

        <select
          value={line.kind}
          onChange={(e) => onPatch({ kind: e.target.value as DanaKind })}
          className="shrink-0 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-[11px] font-semibold text-stone-800 focus:outline-none"
        >
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>

        <input
          value={line.description}
          onChange={(e) => onPatch({ description: e.target.value })}
          placeholder="Transaction description"
          className="min-w-0 flex-1 border border-transparent bg-transparent px-2 py-1 text-xs text-stone-800 placeholder:text-stone-300 focus:border-stone-300 focus:bg-white focus:rounded-lg focus:outline-none"
        />

        <input
          value={String(line.amount)}
          inputMode="numeric"
          onChange={(e) => {
            const n = parseNum(e.target.value);
            onPatch({ amount: isNaN(n) ? 0 : n });
          }}
          className={`w-28 shrink-0 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-right font-mono text-xs font-bold tabular-nums focus:bg-white focus:outline-none ${
            line.amount < 0 ? "text-rose-700" : "text-stone-900"
          }`}
        />

        <div className="flex shrink-0 items-center gap-1.5">
          {status === "unmatched" && !line.ignored && line.occurred_at && (
            <button
              onClick={onApply}
              disabled={applying}
              title="Apply backdated adjustment to POS"
              className="flex items-center gap-1 rounded-lg border border-stone-300 bg-white px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-stone-800 hover:bg-stone-100 disabled:opacity-40"
            >
              <ArrowRightToLine size={11} />
              <span>{applying ? "…" : "Apply POS"}</span>
            </button>
          )}

          {status === "matched" && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase tracking-wider">
              Matched
            </span>
          )}

          <button
            onClick={onToggleIgnore}
            title={line.ignored ? "Enable" : "Ignore"}
            className="rounded-lg p-1 text-stone-400 hover:text-stone-800 hover:bg-stone-100 transition-colors"
          >
            {line.ignored ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          <button
            onClick={onRemove}
            title="Remove line"
            className="rounded-lg p-1 text-stone-400 hover:text-rose-700 hover:bg-stone-100 transition-colors"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {status === "matched" && line.items.length > 0 && (
        <div className="mx-4 mb-2 rounded-xl border border-stone-200/70 bg-stone-100/70 p-2.5 space-y-1">
          {line.items.map((item, i) => {
            const itemProfit = (item.unit_price - item.unit_cost) * item.qty;
            return (
              <div key={i} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-stone-700 font-medium">
                  {item.product_name}
                  {item.qty !== 1 ? ` ×${item.qty}` : ""}
                </span>
                <div className="flex shrink-0 items-center gap-3 font-mono text-[10px]">
                  <span className="text-stone-400">cost {formatIDR(item.unit_cost * item.qty)}</span>
                  <span className="text-stone-600">price {formatIDR(item.unit_price * item.qty)}</span>
                  <span className={`font-semibold ${itemProfit >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
                    profit {itemProfit >= 0 ? "+" : ""}
                    {formatIDR(itemProfit)}
                  </span>
                </div>
              </div>
            );
          })}
          {line.profit != null && line.items.length > 1 && (
            <div className="mt-1 flex justify-end border-t border-stone-200 pt-1">
              <span className="font-mono text-[11px] font-bold tabular-nums text-emerald-800">
                Total item profit: {line.profit >= 0 ? "+" : ""}
                {formatIDR(line.profit)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
