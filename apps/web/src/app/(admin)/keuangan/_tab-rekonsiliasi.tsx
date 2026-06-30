"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { FileDown, Save, Upload, FileText, Trash2, EyeOff, Eye, ArrowRightToLine, Plus } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Button, Input, Spinner, EmptyState } from "@/components/ui";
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
  profit: number | null; // computed from transaction_items
  items: TxItem[];
};

// Baris kerja (editable). Status cocok dihitung turunan, tidak disimpan di sini.
type Line = {
  key: string;
  occurred_at: string | null; // ISO +07:00
  amount: number;             // signed: + masuk, − keluar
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

// ── Helpers ─────────────────────────────────────────────────────────────────

const newKey = () =>
  (globalThis.crypto?.randomUUID?.() ?? `k${Math.random().toString(36).slice(2)}`);

// Tanggal kalender di zona Asia/Jakarta → "YYYY-MM-DD".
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

// Buang pemisah ribuan, simpan tanda minus → rupiah bulat.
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

// Tempel teks / CSV: tiap baris `tanggal ; nominal ; keterangan` → Line.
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

// Cocokkan baris statement ⇄ mutasi POS: nominal sama persis + hari sama (Jakarta), greedy.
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

// Normalisasi hasil query deposit_mutations (dengan join opsional ke transaction_items).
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

// ── Komponen utama ──────────────────────────────────────────────────────────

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

  // Dompet aktif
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

  // Hanya muat ulang mutasi POS (dipakai setelah koreksi, tanpa menimpa edit baris).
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

  // Muat mutasi POS + statement tersimpan (jika ada).
  const load = useCallback(async () => {
    if (!branchId || !sourceId) return;
    setLoading(true); setError(""); setSavedAt(null);
    const sb = supabase();
    const [mutRes, stmtRes] = await Promise.all([
      sb.from("deposit_mutations")
        .select("id, amount, type, note, created_at, transaction_id, transactions(transaction_items(product_name, qty, unit_price, unit_cost))")
        .eq("source_id", sourceId)
        .gte("created_at", periodRange.from)
        .lt("created_at", periodRange.to)
        .order("created_at", { ascending: true }),
      sb.from("wallet_statements")
        .select("id, opening_balance, closing_balance, note, wallet_statement_lines(occurred_at, amount, description, match_status, kind, raw, is_edited)")
        .eq("source_id", sourceId)
        .eq("period_year", year)
        .eq("period_month", month)
        .maybeSingle(),
    ]);
    setLoading(false);
    setMuts(parseMuts(mutRes.data ?? []));

    const stmt = stmtRes.data as {
      opening_balance: number | null; closing_balance: number | null; note: string | null;
      wallet_statement_lines: {
        occurred_at: string | null; amount: number; description: string | null;
        match_status: string; kind: string | null; raw: string | null; is_edited: boolean | null;
      }[];
    } | null;
    if (stmt) {
      setOpening(stmt.opening_balance != null ? String(Number(stmt.opening_balance)) : "");
      setClosing(stmt.closing_balance != null ? String(Number(stmt.closing_balance)) : "");
      setNote(stmt.note ?? "");
      setLines((stmt.wallet_statement_lines ?? []).map((l) => ({
        key: newKey(),
        occurred_at: l.occurred_at,
        amount: Number(l.amount),
        description: l.description ?? "",
        kind: (l.kind as DanaKind) ?? classifyDana(l.description ?? ""),
        raw: l.raw,
        ignored: l.match_status === "ignored",
        is_edited: !!l.is_edited,
      })));
    } else {
      setOpening(""); setClosing(""); setNote(""); setLines([]); setRaw("");
    }
  }, [branchId, sourceId, year, month, periodRange]);

  useEffect(() => { load(); }, [load]);

  // Import PDF mutasi (DANA / GoPay) — parser dipilih lewat argumen.
  async function handlePdf(file: File, parse: (buf: ArrayBuffer) => Promise<ParsedLine[]>) {
    setError(""); setParsing(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parse(buf);
      if (parsed.length === 0) { setError("No transactions found in this PDF."); return; }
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
      // Pertahankan baris yang sudah ditandai abaikan; ganti sisanya dengan hasil parse.
      setLines((prev) => [...prev.filter((l) => l.ignored), ...newLines]);
    } catch (e) {
      setError("Failed to read PDF: " + (e as Error).message);
    } finally {
      setParsing(false);
    }
  }

  // Import CSV/Excel → teks → textarea.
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

  // ── Edit baris ──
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

  // FASE 2 — koreksi ke POS (mutasi dompet backdated).
  async function handleApplyCorrection(line: ComputedLine) {
    if (!branchId || !sourceId || !line.occurred_at) return;
    setApplyingKey(line.key); setError("");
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
    await reloadMuts(); // mutasi baru muncul → baris auto-cocok
  }

  async function handleSave() {
    if (!branchId || !sourceId) return;
    setSaving(true); setError("");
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

  // ── Derived ──
  const srcName = useMemo(() => sources.find((s) => s.id === sourceId)?.name ?? "Wallet", [sources, sourceId]);
  const { computed, posOnly } = useMemo(() => matchPerDay(lines, muts), [lines, muts]);

  // Kelompokkan per hari (statement lines + mutasi hanya-POS).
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
      [],
      [`Net variance (${srcName} − POS)`, netDiff],
      [`Unmatched rows (${srcName} only)`, unmatchedCount],
      ["POS-only mutations", posOnly.length],
      [],
      [`Laba bersih (${matchedWithProfit} transaksi matched)`, totalProfit],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Summary");

    const lineRows = [["Date", "Time", "Type", "Description", "Amount", "Status", "Produk", "Modal", "Laba"]];
    for (const l of computed) {
      const produk = l.items.map((i) => `${i.product_name}${i.qty !== 1 ? ` ×${i.qty}` : ""}`).join(", ");
      const modal = l.items.reduce((s, i) => s + i.unit_cost * i.qty, 0);
      lineRows.push([
        l.occurred_at ? jktDay(l.occurred_at) : "", fmtTime(l.occurred_at),
        l.kind, l.description, String(l.amount), l.match_status,
        produk || "", l.items.length > 0 ? String(modal) : "", l.profit != null ? String(l.profit) : "",
      ]);
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lineRows), `Transaksi ${srcName}`.slice(0, 31));

    XLSX.writeFile(wb, `rekonsiliasi-${src?.name ?? "dompet"}-${year}-${String(month).padStart(2, "0")}.xlsx`);
  }

  if (!ready) return <Spinner />;
  if (!branchId) return <EmptyState message="Please select a branch first." />;

  const hasData = computed.length > 0 || posOnly.length > 0;

  return (
    <div className="space-y-4">
      {/* Kontrol */}
      <div className="flex flex-wrap items-center gap-2 border border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-500">Reconciliation</span>
        <select
          value={sourceId} onChange={(e) => setSourceId(e.target.value)}
          className="border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
        >
          {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select
          value={month} onChange={(e) => setMonth(Number(e.target.value))}
          className="border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
        >
          {MONTHS.map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
        </select>
        <Input type="number" value={year} min={2020} max={2099} onChange={(e) => setYear(Number(e.target.value))} className="w-20 py-1.5 text-xs" />
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" onClick={handleExport} disabled={!hasData} className="py-1.5 text-xs">
            <FileDown size={13} /> Export XLS
          </Button>
          <Button onClick={handleSave} disabled={saving || computed.length === 0} className="py-1.5 text-xs">
            <Save size={13} /> {saving ? "Saving…" : savedAt ? "Saved" : "Save"}
          </Button>
        </div>
      </div>

      {error && <p className="border border-red-800 bg-red-950/30 px-3 py-2 text-xs text-red-400">{error}</p>}
      {loading && <div className="py-6"><Spinner /></div>}

      {/* Import */}
      <div className="border border-zinc-800 bg-zinc-900 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">Import Mutations</p>
          <div className="flex gap-2">
            <label className="flex cursor-pointer items-center gap-1 border border-emerald-800 bg-emerald-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-emerald-300 hover:bg-emerald-950/40">
              <FileText size={11} /> {parsing ? "Reading…" : "PDF DANA"}
              <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, parseDanaPdf); e.target.value = ""; }} />
            </label>
            <label className="flex cursor-pointer items-center gap-1 border border-sky-800 bg-sky-950/20 px-2 py-1 text-[10px] uppercase tracking-wider text-sky-300 hover:bg-sky-950/40">
              <FileText size={11} /> {parsing ? "Reading…" : "PDF GoPay"}
              <input type="file" accept="application/pdf,.pdf" className="hidden" disabled={parsing}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handlePdf(f, parseGopayPdf); e.target.value = ""; }} />
            </label>
            <label className="flex cursor-pointer items-center gap-1 border border-zinc-700 px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-300 hover:bg-zinc-800">
              <Upload size={11} /> CSV / Excel
              <input type="file" accept=".csv,.xlsx,.xls" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleSheet(f); e.target.value = ""; }} />
            </label>
          </div>
        </div>
        <p className="text-[10px] text-zinc-600">
          Upload a <span className="text-zinc-400">DANA Activity History PDF</span> or <span className="text-zinc-400">GoPay E-statement</span> — transactions are parsed automatically and can be edited.
          Or paste manually: <span className="text-zinc-400">date ; amount ; description</span>, <span className="text-red-400">negative</span> amount = money out.
        </p>
        <textarea
          value={raw} onChange={(e) => setRaw(e.target.value)} rows={3}
          placeholder={"2026-06-01 ; -51400 ; Token PLN\n2026-06-01 ; 100000 ; Terima transfer"}
          className="w-full border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-[11px] text-zinc-100 focus:border-emerald-500 focus:outline-none"
        />
        <div className="flex flex-wrap items-end gap-2">
          <LabeledInput label="Opening Balance (optional)" value={opening} onChange={setOpening} />
          <LabeledInput label="Closing Balance (optional)" value={closing} onChange={setClosing} />
          <div className="flex-1 min-w-40">
            <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-zinc-600">Note</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="optional" className="py-1.5 text-xs" />
          </div>
          <Button variant="secondary" onClick={handleParsePaste} disabled={!raw.trim()} className="py-1.5 text-xs">
            <Plus size={13} /> Add from Text
          </Button>
        </div>
      </div>

      {/* Ringkasan */}
      {hasData && (
        <div className="grid grid-cols-2 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-5">
          <Kpi label={`Net ${srcName}`} value={formatIDR(stmtNet)} />
          <Kpi label="Net POS" value={formatIDR(posNet)} />
          <Kpi label="Net variance" value={`${netDiff > 0 ? "+" : ""}${formatIDR(netDiff)}`} danger={netDiff !== 0} accent={netDiff === 0} />
          <Kpi label="Unmatched" value={`${unmatchedCount} ${srcName} · ${posOnly.length} POS`} danger={unmatchedCount + posOnly.length > 0} accent={unmatchedCount + posOnly.length === 0} />
          <Kpi
            label={`Laba bersih (${matchedWithProfit} tx)`}
            value={matchedWithProfit > 0 ? formatIDR(totalProfit) : "—"}
            accent={matchedWithProfit > 0 && totalProfit > 0}
          />
        </div>
      )}

      {/* Laporan per hari */}
      {hasData && (
        <div className="space-y-3">
          {days.map((d) => {
            const dIn = d.lines.filter((l) => !l.ignored && l.amount > 0).reduce((s, l) => s + l.amount, 0);
            const dOut = d.lines.filter((l) => !l.ignored && l.amount < 0).reduce((s, l) => s + l.amount, 0);
            const dStmtNet = dIn + dOut;
            const dPosNet = d.lines.filter((l) => l.match_status === "matched")
              .reduce((s, l) => s + l.amount, 0)
              + d.posOnly.reduce((s, m) => s + m.amount, 0);
            const dDiff = dStmtNet - dPosNet;
            return (
              <div key={d.day} className="border border-zinc-800 bg-zinc-900">
                {/* Header hari */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/40 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                      {d.day === "tanpa-tanggal" ? "No date" : fmtDayLabel(d.day)}
                    </span>
                    <span className="text-[10px] text-zinc-600">{d.lines.length} rows</span>
                  </div>
                  <div className="flex items-center gap-3 text-[10px]">
                    <span className="text-zinc-500">{srcName}: <span className="font-mono tabular-nums text-zinc-300">{formatIDR(dStmtNet)}</span></span>
                    <span className="text-zinc-500">POS: <span className="font-mono tabular-nums text-zinc-300">{formatIDR(dPosNet)}</span></span>
                    <span className={`border px-1.5 py-0.5 font-mono font-bold tabular-nums ${dDiff === 0 ? "border-emerald-800 text-emerald-400" : "border-red-900 text-red-400"}`}>
                      {dDiff === 0 ? "MATCH" : `${dDiff > 0 ? "+" : ""}${formatIDR(dDiff)}`}
                    </span>
                    {d.day !== "tanpa-tanggal" && (
                      <button onClick={() => addLineForDay(d.day)} title="Add row manually"
                        className="flex items-center gap-0.5 border border-zinc-700 px-1.5 py-0.5 uppercase tracking-wider text-zinc-400 hover:bg-zinc-800">
                        <Plus size={10} /> row
                      </button>
                    )}
                  </div>
                </div>

                {/* Baris statement */}
                <div className="divide-y divide-zinc-800/50">
                  {d.lines.map((l) => (
                    <LineRow
                      key={l.key} line={l}
                      onPatch={(p) => patchLine(l.key, p)}
                      onRemove={() => removeLine(l.key)}
                      onToggleIgnore={() => toggleIgnore(l.key)}
                      onApply={() => handleApplyCorrection(l)}
                      applying={applyingKey === l.key}
                    />
                  ))}
                  {/* Mutasi hanya di POS hari ini */}
                  {d.posOnly.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 bg-amber-950/10 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-xs text-amber-200/80">{m.note || m.type}</p>
                        <p className="text-[10px] text-amber-700/80">POS only · {fmtTime(m.created_at)} · check for possible double-entries</p>
                      </div>
                      <span className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${m.amount < 0 ? "text-red-400" : "text-emerald-400"}`}>
                        {m.amount > 0 ? "+" : ""}{formatIDR(m.amount)}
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
        <EmptyState message="No data yet. Upload a DANA/GoPay PDF or paste mutations to get started." />
      )}
    </div>
  );
}

// ── Sub-komponen ────────────────────────────────────────────────────────────

function LineRow({ line, onPatch, onRemove, onToggleIgnore, onApply, applying }: {
  line: ComputedLine;
  onPatch: (p: Partial<Line>) => void;
  onRemove: () => void;
  onToggleIgnore: () => void;
  onApply: () => void;
  applying: boolean;
}) {
  const status = line.match_status;
  const tone =
    status === "matched" ? "border-l-emerald-700" :
    status === "ignored" ? "border-l-zinc-700" : "border-l-red-700";
  return (
    <div className={`border-l-2 ${tone} ${line.ignored ? "opacity-50" : ""}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        <span className="w-10 shrink-0 font-mono text-[10px] text-zinc-600">{fmtTime(line.occurred_at)}</span>
        <select
          value={line.kind}
          onChange={(e) => onPatch({ kind: e.target.value as DanaKind })}
          className="shrink-0 border border-zinc-800 bg-zinc-950 px-1 py-1 text-[11px] text-zinc-300 focus:border-emerald-500 focus:outline-none"
        >
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <input
          value={line.description}
          onChange={(e) => onPatch({ description: e.target.value })}
          placeholder="description"
          className="min-w-0 flex-1 border border-transparent bg-transparent px-1 py-1 text-xs text-zinc-300 focus:border-zinc-700 focus:bg-zinc-950 focus:outline-none"
        />
        <input
          value={String(line.amount)}
          inputMode="numeric"
          onChange={(e) => { const n = parseNum(e.target.value); onPatch({ amount: isNaN(n) ? 0 : n }); }}
          className={`w-28 shrink-0 border border-zinc-800 bg-zinc-950 px-1 py-1 text-right font-mono text-xs tabular-nums focus:border-emerald-500 focus:outline-none ${line.amount < 0 ? "text-red-400" : "text-emerald-400"}`}
        />
        <div className="flex shrink-0 items-center gap-1">
          {status === "unmatched" && !line.ignored && line.occurred_at && (
            <button onClick={onApply} disabled={applying} title="Apply to POS (backdated balance correction)"
              className="flex items-center gap-0.5 border border-emerald-800 bg-emerald-950/30 px-1.5 py-1 text-[10px] uppercase tracking-wider text-emerald-300 hover:bg-emerald-950/60 disabled:opacity-40">
              <ArrowRightToLine size={11} /> {applying ? "…" : "Apply"}
            </button>
          )}
          {status === "matched" && (
            <span className="px-1 text-[10px] uppercase tracking-wider text-emerald-600">matched</span>
          )}
          <button onClick={onToggleIgnore} title={line.ignored ? "Enable" : "Ignore"}
            className="border border-zinc-800 p-1 text-zinc-500 hover:text-zinc-200">
            {line.ignored ? <Eye size={12} /> : <EyeOff size={12} />}
          </button>
          <button onClick={onRemove} title="Remove row"
            className="border border-zinc-800 p-1 text-zinc-500 hover:text-red-400">
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      {/* Detail produk + laba — hanya tampil jika matched dan ada data */}
      {status === "matched" && line.items.length > 0 && (
        <div className="mx-3 mb-1.5 border border-zinc-800/60 bg-zinc-950/60 px-2 py-1.5">
          {line.items.map((item, i) => {
            const itemProfit = (item.unit_price - item.unit_cost) * item.qty;
            return (
              <div key={i} className="flex items-center justify-between gap-2 text-[10px]">
                <span className="truncate text-zinc-400">{item.product_name}{item.qty !== 1 ? ` ×${item.qty}` : ""}</span>
                <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums">
                  <span className="text-zinc-600">modal {formatIDR(item.unit_cost * item.qty)}</span>
                  <span className="text-zinc-500">jual {formatIDR(item.unit_price * item.qty)}</span>
                  <span className={itemProfit >= 0 ? "text-emerald-400" : "text-red-400"}>
                    laba {itemProfit >= 0 ? "+" : ""}{formatIDR(itemProfit)}
                  </span>
                </div>
              </div>
            );
          })}
          {line.profit != null && line.items.length > 1 && (
            <div className="mt-1 flex justify-end border-t border-zinc-800 pt-1">
              <span className="font-mono text-[10px] font-bold tabular-nums text-emerald-300">
                Total laba: {line.profit >= 0 ? "+" : ""}{formatIDR(line.profit)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LabeledInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="min-w-32">
      <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-zinc-600">{label}</label>
      <Input type="text" inputMode="numeric" placeholder="0" value={value} onChange={(e) => onChange(e.target.value)}
        className="py-1.5 text-right text-xs font-mono tabular-nums" />
    </div>
  );
}

function Kpi({ label, value, accent, danger }: { label: string; value: string; accent?: boolean; danger?: boolean }) {
  return (
    <div className="bg-zinc-900 p-3">
      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{label}</p>
      <p className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${danger ? "text-red-400" : accent ? "text-emerald-400" : "text-zinc-100"}`}>{value}</p>
    </div>
  );
}
