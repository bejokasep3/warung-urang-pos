// Parser mutasi GoPay — PDF "E-statement" → daftar baris transaksi.
//
// Format GoPay (terverifikasi dari sample): tiap transaksi tersebar di
// beberapa baris teks —
//   `30/06/2026` / `20:01` /
//   `Ditransfer ke Sidik Mulyana 0520...CCWl` / `6cFTx3ID` /
//   `GoPay Saldo -Rp60.000`
// Tanda nominal = arah saldo: `-Rp` keluar, `Rp` masuk.
//
// JEBAKAN yang harus ditangani (terbukti pada PDF contoh):
//   1) Baris lanjutan ID transaksi bisa MENGANDUNG "Rp" (mis. `Rp6Ttj6ID`).
//      Regex nominal naif salah baca top-up Rp399.000 jadi Rp6 → WAJIB
//      anchor ke akhir baris agar hanya cocok ke baris metode+nominal asli.
//   2) Header halaman (`E-statement Halaman X…`, `Tanggal Transaksi…`)
//      menyusup tiap pergantian halaman → WAJIB difilter sebelum parsing.
//   3) Baris Coins (`GoPay Coins 20`) = poin loyalti, bukan uang → dilewati
//      otomatis karena tak ada nominal "Rp".

import type { DanaKind, ParsedLine } from "./dana-parser";

export type { ParsedLine } from "./dana-parser";

const DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;
// Nominal HANYA cocok di akhir baris (jebakan #1): `GoPay Saldo -Rp60.000`,
// `-Rp31.185`, dst. Bukan di tengah baris lanjutan ID seperti `Rp6Ttj6ID`.
const AMOUNT_RE = /(-?)\s*Rp\s?(\d{1,3}(?:\.\d{3})*)\s*$/;
// ID transaksi yang menempel di akhir baris keterangan (diawali deret angka panjang).
const TRAILING_ID_RE = /\s+\d{8,}[A-Za-z0-9]*\s*$/;

function isHeaderLine(line: string): boolean {
  return line.startsWith("E-statement") || line.startsWith("Tanggal Transaksi");
}

export function classifyGopay(text: string): DanaKind {
  const t = text.toLowerCase();
  if (/diterima dari|ditransfer ke|transfer/.test(t)) return "transfer";
  if (/top\s?up/.test(t)) return "topup";
  if (/refund|pengembalian/.test(t)) return "refund";
  // GoTagihan / tagihan: tebak sub-jenis dari kata kunci bila ada.
  if (/listrik|pln|token/.test(t)) return "token";
  if (/pulsa|paket data|telkomsel|indosat|axis|smartfren|\bxl\b|\btri\b|by\.?u/.test(t))
    return "pulsa";
  if (/qris|merchant/.test(t)) return "qris";
  // GoTagihan polos (tanpa detail) & sisanya → lainnya; user bisa edit.
  return "lainnya";
}

function toIso(dateLine: string, timeLine: string): string | null {
  const dm = DATE_RE.exec(dateLine);
  if (!dm) return null;
  const [, day, mon, year] = dm;
  const tm = TIME_RE.exec(timeLine);
  const hhmm = tm ? `${tm[1]}:${tm[2]}` : "00:00";
  return `${year}-${mon}-${day}T${hhmm}:00+07:00`;
}

function parseAmount(s: string): number | null {
  const m = AMOUNT_RE.exec(s);
  if (!m) return null;
  const n = Number(m[2].replace(/\./g, ""));
  if (!Number.isFinite(n) || n === 0) return null;
  return m[1] === "-" ? -n : n;
}

// Inti parser: deretan baris teks → daftar transaksi.
export function parseGopayLines(lines: string[]): ParsedLine[] {
  const clean = lines
    .map((l) => l.trim())
    .filter((l) => l && !isHeaderLine(l));
  const records: ParsedLine[] = [];

  for (let i = 0; i < clean.length; i++) {
    if (!DATE_RE.test(clean[i])) continue;
    const dateLine = clean[i];
    let j = i + 1;
    let timeLine = "";
    if (j < clean.length && TIME_RE.test(clean[j])) { timeLine = clean[j]; j++; }

    // Kumpulkan blok baris sampai tanggal berikutnya.
    const block: string[] = [];
    while (j < clean.length && !DATE_RE.test(clean[j])) { block.push(clean[j]); j++; }
    i = j - 1; // lanjut dari tanggal berikutnya pada iterasi luar

    // Nominal = baris pertama yang cocok regex anchor-akhir. Tak ada → blok
    // Coins/non-uang → lewati.
    let amount: number | null = null;
    let amountLine = "";
    for (const b of block) {
      const a = parseAmount(b);
      if (a !== null) { amount = a; amountLine = b; break; }
    }
    if (amount === null) continue;

    // Keterangan = baris pertama blok dengan ID di-strip.
    const descLine = block[0] ?? "";
    const desc = descLine.replace(TRAILING_ID_RE, "").replace(/\s+/g, " ").trim();

    records.push({
      occurred_at: toIso(dateLine, timeLine),
      amount,
      description: desc,
      kind: classifyGopay(desc),
      raw: `${dateLine} ${timeLine} ${desc} ${amountLine}`.replace(/\s+/g, " ").trim(),
    });
  }

  return records;
}

// Ekstrak teks PDF (pdfjs) → baris → parseGopayLines.
export async function parseGopayPdf(buffer: ArrayBuffer): Promise<ParsedLine[]> {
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
  return parseGopayLines(lines);
}
