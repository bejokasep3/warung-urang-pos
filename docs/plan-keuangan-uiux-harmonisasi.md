# Plan: Harmonisasi UI/UX Keuangan (Saldo Live + Laporan Bulanan)

**Status:** rencana, belum dikerjakan
**Eksekutor:** Sonnet
**Konteks:** User merasa tab **Saldo Live** & **Laporan Bulanan** di `/keuangan` "terasa seperti aplikasi yang berbeda" dibanding page admin lain (Dashboard, Produk, Transaksi, dll).

---

## 1. Diagnosis — kenapa terasa beda

Semua bukti dari kode. Page referensi = Dashboard/Produk/Transaksi/Staff/Inventory/Branches/Webhook (semua konsisten). Keuangan = outlier.

| Aspek | Page lain (baseline) | Keuangan (sekarang) |
|---|---|---|
| Header `h1` | `text-lg font-bold` (tidak uppercase) | `text-sm font-bold uppercase tracking-widest` |
| Container/section | `<Card>` dari `components/ui.tsx` (border zinc-800, header `px-4 py-3`, body `p-4`) | Bikin div sendiri, tanpa `Card` |
| KPI / stat | `StatCard` — label `text-[10px]`, value `font-mono text-xl font-bold` | `MetrikCard`/`LKpi` bikin sendiri — label `text-[9px]`, value `text-sm` |
| Skala font teks | `text-xs` / `text-sm`, label `text-[10px]` | pervasive `text-[9px]` (banyak sekali) |
| Vertical rhythm | `space-y-4`, `gap-3`/`gap-4`, padding `p-4` | `space-y-3`, `gap-px`, padding `py-1.5`/`p-2.5` |
| Form field | `Field` + `Input`/`Select` dari ui | `AmountField`/`NoteField`/`SelectField` bikin sendiri, `text-[9px]` label |
| Tombol | `Button` (variant primary/secondary/ghost) | campuran `Button` + `TreasuryBtn` bikin sendiri |
| Toggle/segment | `border bg-zinc-900 p-0.5`, aktif `bg-emerald-600 text-white` | tab bar `border-b-2 border-emerald-500` (beda gaya) |

**Akar masalah:** keuangan dibangun dengan skala tipografi & spacing sendiri yang lebih kecil/rapat, dan tidak memakai komponen bersama. Jadi "chrome"-nya (header, kartu KPI, section, form) kelihatan asing.

---

## 2. Prinsip scope (PENTING — jangan over-koreksi)

> **Harmonisasi "chrome", PERTAHANKAN densitas tabel data.**

- **Yang diseragamkan:** header page, kartu KPI/stat, pembungkus section, form, tombol, skala font label, spacing antar-blok. Ini yang bikin kesan "app beda".
- **Yang DIPERTAHANKAN:** tabel harian buku kas di Laporan Bulanan (`_tab-laporan.tsx`) memang padat secara sengaja karena menampung 28–31 baris/hari + grouping mingguan. Jangan dipaksa `p-4`/`text-sm` ala dashboard — itu malah merusak keterbacaan data finansial. Cukup naikkan font terkecil `text-[9px] → text-[10px]` di header tabel & rapikan, jangan longgarkan baris.
- Tema "cool black, sudut LANCIP" (radius 0–2px), angka `tabular-nums`/`font-mono`, label uppercase tracking lebar tetap dipertahankan (itu house style, lihat CLAUDE.md). Catatan: uppercase pada **label kecil** itu house style; uppercase pada **`h1` page** justru yang menyimpang — `h1` harus ikut baseline `text-lg font-bold` non-uppercase.

---

## 3. Baseline yang dijadikan acuan (dari `components/ui.tsx` + dashboard)

- `Card`: `border border-zinc-800 bg-zinc-900`, header `px-4 py-3` (`text-xs font-semibold uppercase tracking-wider text-zinc-300`), body `p-4`.
- `StatCard` (dari `dashboard/page.tsx:622`): `border p-4`, label `text-[10px] font-semibold uppercase tracking-widest text-zinc-500`, value `font-mono text-xl font-bold tabular-nums`, sub `text-xs text-zinc-500`, varian `highlight`.
- `Button`, `Input`, `Select`, `Field`, `Badge`, `EmptyState`, `Spinner` — sudah ada, pakai ini.
- Segmented control (period toggle dashboard `:222`): `flex border border-zinc-800 bg-zinc-900 p-0.5`, item aktif `bg-emerald-600 text-white`, non-aktif `text-zinc-400 hover:bg-zinc-800`.

---

## 4. Tugas — Langkah 0: angkat `StatCard` ke komponen bersama

`StatCard` sekarang lokal di `dashboard/page.tsx`. Supaya keuangan bisa pakai pola yang sama persis:

1. Pindahkan `StatCard` ke `apps/web/src/components/ui.tsx` dan `export` (terima opsional `accent` warna untuk segmen warung=amber / konter=emerald — tambahkan prop ringan, jangan bikin komponen baru).
2. Update `dashboard/page.tsx` untuk `import { StatCard }` dari `@/components/ui` (hapus definisi lokalnya).
3. Pastikan `npx tsc --noEmit` di `apps/web` lolos.

---

## 5. Tugas — Tab SALDO LIVE (`keuangan/page.tsx`)

1. **Header page** (`:291`): ubah `h1` jadi `text-lg font-bold` (non-uppercase), seragam dengan page lain. Sub-teks `text-[10px] text-zinc-600` → `text-xs text-zinc-500`. Ubah `space-y-3` root jadi `space-y-4`.
2. **Tab bar** (`:312`): boleh dipertahankan gaya underline, tapi naikkan dari `text-xs` saja — pastikan konsisten. (Opsional: ganti ke segmented-control style dashboard. Default: **pertahankan underline**, hanya rapikan.) — keputusan minor, tidak wajib.
3. **Brankas overview / `PocketGroup`** (`:563`): bungkus dengan `Card title="Brankas"` agar sejajar dengan section lain. Naikkan label `text-[9px] → text-[10px]`, value tetap `tabular-nums`.
4. **`MetrikCard`** (`:665`): selaraskan ke pola `StatCard` — label `text-[10px]`, value naik dari `text-sm` ke minimal `text-base`/`text-lg` `font-mono`. Pertahankan grid 3-kolom dalam kartu warung/konter.
5. **Kartu Warung & Konter** (`:399`, `:430`): pertahankan struktur (header segmen + grid metrik + form setoran + log). Naikkan font terkecil `text-[9px] → text-[10px]`, padding header `px-4 py-3` (sudah), jaga radius lancip. Saldo besar (`text-2xl`) — pertahankan, itu fokus utama, sudah enak.
6. **Tombol treasury `TreasuryBtn`** (`:586`): ganti pakai `Button variant="secondary"` + `className` kecil, ATAU pertahankan tapi samakan tinggi/padding dengan `Button`. Rekomendasi: pakai `Button variant="secondary"` size kecil supaya konsisten.
7. **Form treasury** (`TreasuryForm`, `AmountField`, `NoteField`, `SelectField`, `SignField`): pakai `Field` + `Input`/`Select` bersama di mana memungkinkan. `SignField` (toggle +/−) boleh tetap custom (tidak ada di ui). Label form `text-[9px] → text-[10px]`.
8. **Panduan "Cara Baca"** (`:540`): bungkus `Card` atau biarkan, naikkan `text-[10px]` → `text-xs` untuk badan teks.

## 6. Tugas — Tab LAPORAN BULANAN (`_tab-laporan.tsx`)

1. **Kontrol bar** (`:194`): konsisten dengan toolbar page lain. Pakai `Select`/`Input`/`Button` bersama (sebagian sudah). Label `text-[10px]` ok. Pertahankan tapi rapikan.
2. **KPI strip** (`:238`): saat ini pakai `LKpi` bikin sendiri (label `text-[9px]`, value `text-sm`). **Ganti ke `StatCard`** (atau pola yang sama) dengan accent warna warung=amber / konter=emerald / gabungan=netral. Ini perubahan paling berdampak — KPI yang kelihatan "beda app".
3. **Kartu tabel Warung & Konter** (`:270`, `:361`): **PERTAHANKAN densitas tabel** (lihat prinsip §2). Yang diubah hanya: header kartu samakan dgn pola `Card` (`px-4 py-3`), font header tabel `text-[10px]` (sudah), jangan longgarkan baris. Bungkus kartu dengan border ala `Card` (sudah `border border-zinc-800 bg-zinc-900` — sudah cocok, cukup pastikan konsisten).
4. **Total Laba strip** (`:439`): sudah enak, pertahankan. Pastikan `text-xl font-bold tabular-nums` konsisten.
5. **Rekap Kas (collapse)** (`:447`): form input pakai `Field`/`Input` bersama; label `text-[9px] → text-[10px]`.
6. **Komponen helper lokal** (`LKpi`, `LTh`, `LTd`, `BKRow`, `Em`): `LKpi` di-deprecate jika sudah pindah ke `StatCard`. `LTh`/`LTd`/`Em`/`BKRow` (khusus tabel padat) **dipertahankan** — itu memang untuk densitas tabel.

---

## 7. Out of scope

- Tidak mengubah logika data / RPC / perhitungan (margin, rekonsiliasi, running balance) — murni presentasi.
- Tidak mengubah tab **Cek Dompet** (`_tab-cek.tsx`) kecuali ada `text-[9px]` mencolok yang sama — boleh sekalian dirapikan jika trivial, tapi bukan fokus.
- Tidak menyentuh `report-xlsx.ts` (export tetap).
- Tidak mengubah skema DB / migration.

---

## 8. Verifikasi (wajib sebelum selesai)

1. `cd apps/web && npx tsc --noEmit` lolos.
2. `cd apps/web && npm run build` lolos.
3. Bandingkan visual ketiga tab `/keuangan` dengan `/dashboard` & `/products` — header, KPI, spacing harus terasa "satu keluarga".
4. Cek tab Laporan Bulanan: tabel harian **tidak** jadi terlalu renggang / pecah layout di lebar HP (responsive `overflow-x-auto` tetap jalan).
5. Tidak ada regresi fungsi: form setoran/injeksi/adjust masih submit, export XLS masih jalan, pilihan bulan/tahun/margin masih jalan.

---

## 9. Urutan kerja yang disarankan

1. Langkah §4 (angkat `StatCard`) → typecheck.
2. Tab Saldo Live §5 → typecheck.
3. Tab Laporan Bulanan §6 → typecheck.
4. `npm run build` + verifikasi visual §8.
