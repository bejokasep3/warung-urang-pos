"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { FileDown, Save, Wand2, Upload } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Button, Input, Spinner, EmptyState } from "@/components/ui";

const MONTHS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

type DepositSource = { id: string; name: string; balance: number };

type PosMutation = {
  id: string;
  amount: number;
  type: string;
  note: string | null;
  created_at: string;
  matched?: boolean;
};

type StmtLine = {
  occurred_at: string | null;
  amount: number;          // signed: + masuk, − keluar
  description: string;
  matched_mutation_id: string | null;
  match_status: "matched" | "unmatched" | "ignored";
};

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

// Parse teks tempel: tiap baris = `tanggal ; nominal ; keterangan` (tab / ; / koma).
// Nominal negatif (atau dalam kurung) = uang keluar.
function parseStatement(text: string): StmtLine[] {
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
      return {
        occurred_at: dateStr ? parseDateLoose(dateStr) : null,
        amount: parseNum(amountStr),
        description: desc,
        matched_mutation_id: null,
        match_status: "unmatched" as const,
      };
    })
    .filter((l) => !isNaN(l.amount) && l.amount !== 0);
}

// Cocokkan tiap baris statement ke 1 mutasi POS (amount sama persis, greedy).
function matchLines(lines: StmtLine[], muts: PosMutation[]): { lines: StmtLine[]; muts: PosMutation[] } {
  const pool = muts.map((m) => ({ ...m, matched: false }));
  const out = lines.map((l) => {
    const hit = pool.find((m) => !m.matched && Number(m.amount) === l.amount);
    if (hit) {
      hit.matched = true;
      return { ...l, matched_mutation_id: hit.id, match_status: "matched" as const };
    }
    return { ...l, matched_mutation_id: null, match_status: "unmatched" as const };
  });
  return { lines: out, muts: pool };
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

  const [lines, setLines] = useState<StmtLine[]>([]);
  const [muts, setMuts] = useState<PosMutation[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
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

  // Muat mutasi POS + statement tersimpan (jika ada).
  const load = useCallback(async () => {
    if (!branchId || !sourceId) return;
    setLoading(true); setError(""); setSavedAt(null);
    const sb = supabase();
    const [mutRes, stmtRes] = await Promise.all([
      sb.from("deposit_mutations")
        .select("id, amount, type, note, created_at")
        .eq("source_id", sourceId)
        .gte("created_at", periodRange.from)
        .lt("created_at", periodRange.to)
        .order("created_at", { ascending: true }),
      sb.from("wallet_statements")
        .select("id, opening_balance, closing_balance, note, wallet_statement_lines(occurred_at, amount, description, matched_mutation_id, match_status)")
        .eq("source_id", sourceId)
        .eq("period_year", year)
        .eq("period_month", month)
        .maybeSingle(),
    ]);
    setLoading(false);
    const posMuts = ((mutRes.data ?? []) as PosMutation[]).map((m) => ({ ...m, amount: Number(m.amount) }));
    setMuts(posMuts);

    const stmt = stmtRes.data as any;
    if (stmt) {
      setOpening(stmt.opening_balance != null ? String(Number(stmt.opening_balance)) : "");
      setClosing(stmt.closing_balance != null ? String(Number(stmt.closing_balance)) : "");
      setNote(stmt.note ?? "");
      const savedLines: StmtLine[] = (stmt.wallet_statement_lines ?? []).map((l: any) => ({
        occurred_at: l.occurred_at,
        amount: Number(l.amount),
        description: l.description ?? "",
        matched_mutation_id: l.matched_mutation_id,
        match_status: l.match_status,
      }));
      // re-match terhadap mutasi terbaru agar status akurat
      setLines(matchLines(savedLines, posMuts).lines);
    } else {
      setOpening(""); setClosing(""); setNote(""); setLines([]); setRaw("");
    }
  }, [branchId, sourceId, year, month, periodRange]);

  useEffect(() => { load(); }, [load]);

  function handleFile(file: File) {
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

  function handleMatch() {
    const parsed = parseStatement(raw);
    const merged = [...lines.filter((l) => l.match_status === "ignored"), ...parsed];
    setLines(matchLines(merged, muts).lines);
  }

  async function handleSave() {
    if (!branchId || !sourceId) return;
    setSaving(true); setError("");
    const { error: e } = await supabase().rpc("save_wallet_reconciliation", {
      p_branch_id: branchId,
      p_source_id: sourceId,
      p_year: year,
      p_month: month,
      p_opening: opening === "" ? null : parseNum(opening),
      p_closing: closing === "" ? null : parseNum(closing),
      p_note: note || null,
      p_lines: lines,
    } as never);
    setSaving(false);
    if (e) { setError(e.message); return; }
    setSavedAt(new Date());
  }

  // Derived
  const matchedIds = new Set(lines.filter((l) => l.match_status === "matched").map((l) => l.matched_mutation_id));
  const posOnly = muts.filter((m) => !matchedIds.has(m.id));
  const stmtOnly = lines.filter((l) => l.match_status === "unmatched");

  const stmtIn = lines.filter((l) => l.amount > 0).reduce((s, l) => s + l.amount, 0);
  const stmtOut = lines.filter((l) => l.amount < 0).reduce((s, l) => s + l.amount, 0);
  const posIn = muts.filter((m) => m.amount > 0).reduce((s, m) => s + m.amount, 0);
  const posOut = muts.filter((m) => m.amount < 0).reduce((s, m) => s + m.amount, 0);
  const stmtNet = stmtIn + stmtOut;
  const posNet = posIn + posOut;
  const netDiff = stmtNet - posNet; // selisih bersih: statement vs POS
  const stmtClosingCalc = opening !== "" ? parseNum(opening) + stmtNet : null;

  function handleExport() {
    const src = sources.find((s) => s.id === sourceId);
    const wb = XLSX.utils.book_new();
    const summary = [
      ["Rekonsiliasi Dompet", `${src?.name ?? ""} — ${MONTHS[month - 1]} ${year}`],
      [],
      ["", "STATEMENT", "POS"],
      ["Saldo awal", opening === "" ? "" : parseNum(opening), ""],
      ["Total masuk", stmtIn, posIn],
      ["Total keluar", stmtOut, posOut],
      ["Mutasi bersih", stmtNet, posNet],
      ["Saldo akhir (statement)", closing === "" ? stmtClosingCalc : parseNum(closing), ""],
      [],
      ["Selisih bersih (statement − POS)", netDiff],
      ["Baris hanya di statement", stmtOnly.length],
      ["Mutasi hanya di POS", posOnly.length],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), "Ringkasan");

    const lineRows = [["Tanggal", "Nominal", "Keterangan", "Status"]];
    for (const l of lines) lineRows.push([l.occurred_at ?? "", String(l.amount), l.description, l.match_status]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lineRows), "Statement");

    const posRows = [["Tanggal", "Nominal", "Tipe", "Catatan", "Status"]];
    for (const m of muts) posRows.push([m.created_at, String(m.amount), m.type, m.note ?? "", matchedIds.has(m.id) ? "cocok" : "hanya-POS"]);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(posRows), "Mutasi POS");

    XLSX.writeFile(wb, `rekonsiliasi-${src?.name ?? "dompet"}-${year}-${String(month).padStart(2, "0")}.xlsx`);
  }

  if (!ready) return <Spinner />;
  if (!branchId) return <EmptyState message="Pilih cabang terlebih dahulu." />;

  return (
    <div className="space-y-4">
      {/* Kontrol */}
      <div className="flex flex-wrap items-center gap-2 border border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="text-[10px] uppercase tracking-widest text-zinc-500">Rekonsiliasi</span>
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
          <Button variant="secondary" onClick={handleExport} disabled={lines.length === 0 && muts.length === 0} className="py-1.5 text-xs">
            <FileDown size={13} /> Export XLS
          </Button>
          <Button onClick={handleSave} disabled={saving || lines.length === 0} className="py-1.5 text-xs">
            <Save size={13} /> {saving ? "Menyimpan…" : savedAt ? "Tersimpan" : "Simpan"}
          </Button>
        </div>
      </div>

      {error && <p className="border border-red-800 bg-red-950/30 px-3 py-2 text-xs text-red-400">{error}</p>}
      {loading && <div className="py-6"><Spinner /></div>}

      {/* Import */}
      <div className="border border-zinc-800 bg-zinc-900 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-bold uppercase tracking-widest text-zinc-400">Tempel / Unggah Statement</p>
          <label className="flex cursor-pointer items-center gap-1 border border-zinc-700 px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-300 hover:bg-zinc-800">
            <Upload size={11} /> CSV / Excel
            <input type="file" accept=".csv,.xlsx,.xls" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }} />
          </label>
        </div>
        <p className="text-[10px] text-zinc-600">
          Satu baris per transaksi: <span className="text-zinc-400">tanggal ; nominal ; keterangan</span>.
          Nominal <span className="text-red-400">negatif</span> = uang keluar (mis. <span className="font-mono">-51400</span>).
          PDF: blok teks → salin → tempel di sini.
        </p>
        <textarea
          value={raw} onChange={(e) => setRaw(e.target.value)} rows={5}
          placeholder={"2026-06-01 ; 51400 ; Token PLN\n2026-06-01 ; -100000 ; Tarik tunai"}
          className="w-full border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono text-[11px] text-zinc-100 focus:border-emerald-500 focus:outline-none"
        />
        <div className="flex flex-wrap items-end gap-2">
          <LabeledInput label="Saldo Awal (statement)" value={opening} onChange={setOpening} />
          <LabeledInput label="Saldo Akhir (statement)" value={closing} onChange={setClosing} />
          <div className="flex-1 min-w-40">
            <label className="mb-0.5 block text-[10px] uppercase tracking-widest text-zinc-600">Catatan</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="opsional" className="py-1.5 text-xs" />
          </div>
          <Button onClick={handleMatch} disabled={!raw.trim()} className="py-1.5 text-xs"><Wand2 size={13} /> Cocokkan</Button>
        </div>
      </div>

      {/* Ringkasan */}
      {(lines.length > 0 || muts.length > 0) && (
        <div className="grid grid-cols-2 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-4">
          <Kpi label="Mutasi bersih statement" value={formatIDR(stmtNet)} />
          <Kpi label="Mutasi bersih POS" value={formatIDR(posNet)} />
          <Kpi label="Selisih bersih" value={`${netDiff > 0 ? "+" : ""}${formatIDR(netDiff)}`} danger={netDiff !== 0} accent={netDiff === 0} />
          <Kpi label="Belum cocok" value={`${stmtOnly.length} stmt · ${posOnly.length} POS`} danger={stmtOnly.length + posOnly.length > 0} accent={stmtOnly.length + posOnly.length === 0} />
        </div>
      )}

      {/* Tiga kolom */}
      {(lines.length > 0 || muts.length > 0) && (
        <div className="grid gap-3 lg:grid-cols-3">
          <ListCard title={`Hanya di statement (${stmtOnly.length})`} hint="POS belum mencatat — kemungkinan transaksi/omset terlewat" tone="red">
            {stmtOnly.map((l, i) => (
              <Row key={i} left={l.description || "—"} sub={l.occurred_at ? fmtD(l.occurred_at) : ""} amount={l.amount} />
            ))}
            {stmtOnly.length === 0 && <Empty />}
          </ListCard>

          <ListCard title={`Hanya di POS (${posOnly.length})`} hint="POS catat tapi tak ada di statement — kemungkinan salah baca / dobel" tone="amber">
            {posOnly.map((m) => (
              <Row key={m.id} left={m.note || m.type} sub={`${m.type} · ${fmtD(m.created_at)}`} amount={m.amount} />
            ))}
            {posOnly.length === 0 && <Empty />}
          </ListCard>

          <ListCard title={`Cocok (${lines.filter((l) => l.match_status === "matched").length})`} hint="Statement & POS sama" tone="emerald">
            {lines.filter((l) => l.match_status === "matched").map((l, i) => (
              <Row key={i} left={l.description || "—"} sub={l.occurred_at ? fmtD(l.occurred_at) : ""} amount={l.amount} ok />
            ))}
            {lines.filter((l) => l.match_status === "matched").length === 0 && <Empty />}
          </ListCard>
        </div>
      )}
    </div>
  );
}

function fmtD(iso: string) {
  return new Date(iso).toLocaleDateString("id-ID", { day: "2-digit", month: "short" });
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

function ListCard({ title, hint, tone, children }: { title: string; hint: string; tone: "red" | "amber" | "emerald"; children: React.ReactNode }) {
  const border = tone === "red" ? "border-red-900/40" : tone === "amber" ? "border-amber-900/40" : "border-emerald-900/40";
  const head = tone === "red" ? "text-red-400" : tone === "amber" ? "text-amber-400" : "text-emerald-400";
  return (
    <div className={`border ${border} bg-zinc-900`}>
      <div className="border-b border-zinc-800 px-3 py-2">
        <p className={`text-[10px] font-bold uppercase tracking-widest ${head}`}>{title}</p>
        <p className="text-[10px] text-zinc-600">{hint}</p>
      </div>
      <div className="max-h-80 divide-y divide-zinc-800/50 overflow-y-auto">{children}</div>
    </div>
  );
}

function Row({ left, sub, amount, ok }: { left: string; sub: string; amount: number; ok?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-xs text-zinc-300">{left}</p>
        {sub && <p className="text-[10px] text-zinc-600">{sub}</p>}
      </div>
      <span className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${ok ? "text-zinc-400" : amount < 0 ? "text-red-400" : "text-emerald-400"}`}>
        {amount > 0 ? "+" : ""}{formatIDR(amount)}
      </span>
    </div>
  );
}

function Empty() {
  return <p className="px-3 py-6 text-center text-[10px] text-zinc-600">— kosong —</p>;
}
