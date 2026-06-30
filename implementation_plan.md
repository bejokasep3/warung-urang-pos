# Rencana Implementasi — Impor Mutasi GoPay (Rekonsiliasi Dompet)

**Tanggal:** 2026-07-01
**Status:** ✅ SELESAI (relabel ke nama sumber + GoTagihan tebak-otomatis, sesuai keputusan user)

Scope: tambah format impor **PDF E-statement GoPay** ke tab Rekonsiliasi (`apps/web/src/app/(admin)/keuangan/_tab-rekonsiliasi.tsx`), sejajar dengan impor PDF DANA yang sudah ada. **Tanpa perubahan database** — penyimpanan rekonsiliasi (`wallet_statements` / `wallet_statement_lines`) sudah netral-sumber (menyimpan `kind`, `raw`, `amount`).

## Temuan dari sample (terverifikasi)
Format GoPay = E-statement multi-halaman. Tiap transaksi tersebar di beberapa baris teks:
```
30/06/2026                                    ← tanggal DD/MM/YYYY
20:01                                         ← jam HH:MM
Ditransfer ke Sidik Mulyana 0520...CCWl       ← keterangan + awal ID transaksi
6cFTx3ID                                       ← lanjutan ID (sering berakhir "ID")
GoPay Saldo -Rp60.000                          ← metode + nominal
```
- **Tanda nominal = arah**: `-Rp` keluar, `Rp` masuk (sama seperti DANA).
- Jenis transaksi: `Ditransfer ke` / `Diterima dari` (transfer), `GoPay top up` (top-up saldo), `GoTagihan` (bayar tagihan).
- Baris **Coins** (`Coins dari A+ Rewards … GoPay Coins 20`) = poin loyalti, **bukan uang** → dilewati.

**2 jebakan yang sudah saya buktikan lewat prototip pada PDF contoh:**
1. **Baris lanjutan ID bisa mengandung "Rp"** (mis. ID `Rp6Ttj6ID`). Regex nominal naif `(-?)Rp([\d.]+)` salah baca top-up Rp399.000 jadi Rp6. → **wajib regex nominal ber-anchor akhir baris** `(-?)\s*Rp\s?(\d{1,3}(?:\.\d{3})*)\s*$` agar hanya cocok ke baris metode+nominal asli.
2. **Header halaman menyusup** (`E-statement Halaman X…`, `Tanggal Transaksi ID transaksi…`) di tiap pergantian halaman → **wajib difilter** sebelum parsing.

Validasi prototip pada PDF contoh (Juni 2026, 274 transaksi): total **masuk = Rp10.259.000 PERSIS** sama dengan header GoPay "Total pemasukan"; keluar selisih Rp20 (= 20 GoPay Coins yang dipakai, bukan rupiah). Parser dianggap akurat.

## 1. Parser baru `apps/web/src/lib/gopay-parser.ts`
Mirror `dana-parser.ts`. **Reuse tipe `ParsedLine` & `DanaKind`** dari `dana-parser.ts` agar tipe `Line` di tab rekonsiliasi tidak berubah.
- `parseGopayLines(lines: string[])`: filter header → cari blok antar-tanggal → ambil nominal (regex anchor-akhir) → keterangan = baris pertama blok dengan ID di-strip (`\s+\d{8,}[A-Za-z0-9]*$`) → lewati blok tanpa nominal Rp (Coins).
- `classifyGopay(text)`: `Ditransfer ke|Diterima dari` → `transfer`; `top up` → `topup`; `GoTagihan` → `lainnya` (user bisa ubah ke pulsa/token/PLN); selain itu `lainnya`.
- `parseGopayPdf(buffer)`: ekstraksi teks pdfjs identik dengan `parseDanaPdf` (loader, worker, `hasEOL`).

## 2. Tab Rekonsiliasi — tombol impor "PDF GoPay"
- Generalkan `handlePdf` menjadi `handlePdf(file, parser)` (terima fungsi parser), atau handler kedua `handleGopayPdf`. Tambah satu `<label>`+input file "PDF GoPay" di samping "PDF DANA" (ikon `FileText`, warna biru agar beda dari DANA hijau).
- Sisa alur tak berubah: hasil parse → `Line[]` → cocok per hari (nominal sama + hari sama) → simpan via `save_wallet_reconciliation` (sudah ada).

## 3. Relabel "DANA" → netral (agar benar untuk GoPay)
Tab kini menulis "DANA" di beberapa tempat padahal sumber dipilih lewat dropdown (DANA/GoPay/SeaBank). Saya ganti ke nama sumber terpilih / istilah netral:
- KPI "Mutasi bersih DANA" → "Mutasi bersih **{nama sumber}**" (atau "Statement").
- Header kolom "DANA (statement)" → nama sumber; teks bantuan & sheet export "Transaksi DANA" → "Transaksi {sumber}".
- Tidak mengubah logika apa pun, murni label.

## Tidak ada perubahan DB
`wallet_statement_lines.kind` bertipe teks bebas; `classifyGopay` memetakan ke nilai `DanaKind` yang sudah dipakai. Tak ada migration, tak perlu `generate_typescript_types`.

## Butuh konfirmasi
1. **Relabel "DANA" → nama sumber / "Statement"** (bagian 3) — saya kerjakan, atau biarkan label "DANA" apa adanya dan cukup tambah tombol GoPay saja?
2. **`GoTagihan` dipetakan ke `lainnya`** (default). Atau mau saya coba pisahkan (mis. tagihan listrik → token)? Default `lainnya` lebih aman; user tinggal edit per baris.

## Urutan kerja
1. Buat `apps/web/src/lib/gopay-parser.ts`.
2. Edit `_tab-rekonsiliasi.tsx`: tombol "PDF GoPay" + (opsional) relabel.
3. `cd apps/web && npx tsc --noEmit`, lalu verifikasi via preview (impor PDF contoh, cek total cocok header).
