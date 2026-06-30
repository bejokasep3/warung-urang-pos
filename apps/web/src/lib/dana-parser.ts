// Parser mutasi DANA — PDF "Riwayat Aktivitas" → daftar baris transaksi.
//
// Format DANA (terverifikasi dari sample): tiap transaksi = 3 baris teks
//   `24 Jun 2026` / `12:23` / `Sendmoney Saldo DANA -Rp20.000`
// Tanda nominal = arah saldo: `-Rp` keluar, `Rp` masuk.
//
// JEBAKAN: DANA menulis tiap transaksi sebagai DUA baris berurutan dengan
// (tanggal, jam, nominal) identik — baris kategori (`Telco`) + baris metode
// (`Telco Voucher`). Wajib di-dedup agar nominal tidak terhitung 2×.

export type DanaKind =
  | "transfer" | "pulsa" | "token" | "qris" | "topup" | "refund" | "lainnya";

export type ParsedLine = {
  occurred_at: string | null; // ISO +07:00
  amount: number;             // signed: + masuk, − keluar
  description: string;        // teks jenis yang sudah dibersihkan
  kind: DanaKind;
  raw: string;                // baris asli (audit)
};

// Singkatan bulan Indonesia + Inggris → angka.
const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", mei: "05", may: "05",
  jun: "06", jul: "07", agu: "08", agt: "08", aug: "08", sep: "09",
  okt: "10", oct: "10", nov: "11", des: "12", dec: "12",
};

const DATE_RE = /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const AMOUNT_RE = /(-?)\s*Rp\s?([\d.]+)/;

export function classifyDana(text: string): DanaKind {
  const t = text.toLowerCase();
  if (/telco/.test(t)) return "pulsa";
  if (/electricity/.test(t)) return "token";
  if (/merchant/.test(t)) return "qris";
  if (/refund/.test(t)) return "refund";
  if (/topup|withdraw/.test(t)) return "topup";
  if (/sendmoney|receivemoney/.test(t)) return "transfer";
  return "lainnya";
}

function toIso(dateLine: string, timeLine: string): string | null {
  const dm = DATE_RE.exec(dateLine);
  if (!dm) return null;
  const mon = MONTHS[dm[2].toLowerCase()];
  if (!mon) return null;
  const day = dm[1].padStart(2, "0");
  const tm = TIME_RE.exec(timeLine);
  const hhmm = tm ? `${tm[1]}:${tm[2]}` : "00:00";
  return `${dm[3]}-${mon}-${day}T${hhmm}:00+07:00`;
}

function parseAmount(s: string): number | null {
  const m = AMOUNT_RE.exec(s);
  if (!m) return null;
  const n = Number(m[2].replace(/\./g, ""));
  if (!Number.isFinite(n) || n === 0) return null;
  return m[1] === "-" ? -n : n;
}

// Inti parser: deretan baris teks → daftar transaksi (sudah di-dedup).
export function parseDanaLines(lines: string[]): ParsedLine[] {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const records: ParsedLine[] = [];

  for (let i = 0; i < clean.length; i++) {
    if (!DATE_RE.test(clean[i])) continue;
    const dateLine = clean[i];
    let j = i + 1;
    let timeLine = "";
    if (j < clean.length && TIME_RE.test(clean[j])) { timeLine = clean[j]; j++; }

    // Cari baris bernominal pertama sebelum tanggal berikutnya.
    let bodyLine = "";
    let amount: number | null = null;
    while (j < clean.length && !DATE_RE.test(clean[j])) {
      const a = parseAmount(clean[j]);
      if (a !== null) { bodyLine = clean[j]; amount = a; break; }
      j++;
    }
    if (amount === null) continue;

    const desc = bodyLine
      .replace(AMOUNT_RE, "")
      .replace(/saldo dana/i, "")
      .replace(/\s+/g, " ")
      .trim();

    records.push({
      occurred_at: toIso(dateLine, timeLine),
      amount,
      description: desc,
      kind: classifyDana(bodyLine),
      raw: `${dateLine} ${timeLine} ${bodyLine}`.trim(),
    });
  }

  return dedupe(records);
}

// Gabungkan pasangan berurutan dengan (tanggal+jam, nominal) sama → satu baris.
// Pertahankan deskripsi yang lebih informatif (lebih panjang).
function dedupe(records: ParsedLine[]): ParsedLine[] {
  const out: ParsedLine[] = [];
  for (const r of records) {
    const prev = out[out.length - 1];
    if (prev && prev.occurred_at === r.occurred_at && prev.amount === r.amount) {
      if (r.description.length > prev.description.length) {
        prev.description = r.description;
        prev.kind = classifyDana(r.description);
      }
      prev.raw = `${prev.raw} | ${r.raw}`;
      continue;
    }
    out.push({ ...r });
  }
  return out;
}

// Ekstrak teks PDF (pdfjs) → baris → parseDanaLines.
export async function parseDanaPdf(buffer: ArrayBuffer): Promise<ParsedLine[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();

  const loadingTask = pdfjs.getDocument({ data: buffer });
  const doc = await loadingTask.promise;
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    let current = "";
    for (const item of content.items) {
      if (!("str" in item)) continue;
      current += item.str;
      if (item.hasEOL) { lines.push(current); current = ""; }
    }
    if (current) lines.push(current);
  }
  await loadingTask.destroy();
  return parseDanaLines(lines);
}
