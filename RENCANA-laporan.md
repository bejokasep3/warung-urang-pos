# RENCANA — Fitur Laporan (Report) Panel Admin + Export XLS

> Implementasi dikerjakan oleh Sonnet. Dokumen ini sudah final secara keputusan desain
> (hasil tanya-jawab dengan user). Ikuti konvensi UI/UX di `CLAUDE.md` (dark cool-black,
> sudut LANCIP radius 0–2px, angka tabular, label uppercase tracking lebar, IDR).

## Keputusan user (WAJIB dipatuhi)

1. **Rincian**: warung = **omset per hari** (dikelompokkan per minggu M1–M4), lalu laba =
   omset × margin%. Konter = **laba bersih langsung** (dari `unit_price - unit_cost`,
   margin sudah baku dari produk). Jadi laporan **memisahkan dua kolom dunia**:
   warung tampil OMSET (+ laba dari %), konter tampil BERSIH.
2. **Margin warung**: persen **per cabang**, disimpan di Settings (default 13%), dipakai
   otomatis saat buat report, **boleh di-override** saat generate tanpa mengubah setting.
3. **Export**: satu file `.xlsx` **multi-sheet** — sheet `RAPI` (tabel bersih) + sheet
   `FORMAT-LAMA` (meniru layout LAP WARUNG: blok mingguan M1–M4, baris GROSS%, Setoran,
   TOTAL, rekap kas bpk/kary/pnj/sisa).

Aturan minggu (ikut sheet lama): **M1 = tgl 1–7, M2 = 8–14, M3 = 15–21, M4 = 22–akhir bulan.**
Timezone agregasi: **Asia/Jakarta** (sama seperti RPC lain). Status transaksi: **confirmed** saja.

---

## Fase 0 — Dependency

- Tambah **SheetJS** ke `apps/web`: `npm i xlsx` (jalankan di root karena web ada di workspaces;
  atau `npm i -w web xlsx`). SheetJS dipilih: ringan, full client-side, cukup untuk layout +
  number format. (Styling warna/border terbatas di versi community — fidelitas warna sheet lama
  TIDAK wajib, yang penting struktur. Jika nanti user minta warna persis, baru pertimbangkan
  `exceljs`.)
- Tidak ada server route untuk export — generate workbook di browser lalu `XLSX.writeFile`.

---

## Fase 1 — Database (via Supabase MCP + simpan salinan SQL)

Buat migration **`010_reports.sql`** (apply via MCP `apply_migration`, lalu simpan salinan di
`supabase/migrations/`). Isi:

### 1a. Margin per cabang
```sql
alter table public.branches
  add column if not exists warung_margin_pct numeric(5,2) not null default 13;
```
RLS: jangan longgarkan UPDATE branches. Update margin lewat RPC ber-`security definer` (1c)
supaya admin biasa (yang tak punya akses tabel branches) tetap bisa set margin cabangnya.

### 1b. RPC data laporan bulanan
`report_monthly(p_year int, p_month int, p_branch_id uuid default null)` —
`security definer`, guard `if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'`.
Default `p_branch_id` = `current_branch()` bila NULL **dan bukan super-admin**; super-admin/owner
boleh NULL (semua cabang digabung) atau pilih cabang. Return per **hari** dalam bulan tsb:

```
returns table (
  day            date,      -- tanggal lokal Asia/Jakarta
  warung_omset   numeric,   -- sum(total) where segment='warung'
  warung_tx      bigint,
  konter_omset   numeric,   -- sum(total) where segment='konter'
  konter_profit  numeric,   -- sum((unit_price-unit_cost)*qty) segmen konter
  konter_tx      bigint
)
```
Catatan: laba warung TIDAK dihitung di RPC (dihitung di klien/export pakai margin% yang
bisa di-override). RPC hanya kembalikan omset. Pola join profit lihat `revenue_series`
(left join agregat `transaction_items`). Filter `created_at` pakai batas bulan dalam
Asia/Jakarta lalu konversi ke `timestamptz`. `group by 1 order by 1`. Hari tanpa transaksi
boleh tidak muncul (klien isi 0 untuk tanggal kosong) — atau pakai `generate_series` supaya
1..akhir bulan lengkap (lebih rapi untuk export, **disarankan generate_series**).

`grant execute ... to authenticated;`

### 1c. RPC set margin
`set_warung_margin(p_branch_id uuid, p_pct numeric)` — `security definer`, guard
`is_admin()`. Admin biasa hanya boleh set cabangnya sendiri:
`if not public.is_super_admin() and p_branch_id <> public.current_branch() then raise exception 'Akses ditolak'`.
`update branches set warung_margin_pct = greatest(0, least(100, p_pct)) where id = p_branch_id;`
`grant execute ... to authenticated;`

### 1d. (Opsional, fase lanjut) Rekap tahunan untuk tabel cross-tab "bulan × minggu"
Sheet lama punya tabel kanan yang membandingkan beberapa bulan. Untuk v1 cukup laporan
**satu bulan**. Tunda `report_yearly_summary` ke fase berikut bila user minta.

### 1e. Regenerasi tipe
Jalankan MCP `generate_typescript_types` → timpa `packages/shared/src/database.types.ts`
(supaya `warung_margin_pct`, RPC baru, & tipe Functions ter-update). Verifikasi `npx tsc --noEmit`.

---

## Fase 2 — Halaman Laporan (`apps/web/src/app/(admin)/reports/page.tsx`)

Route baru `/reports`. Tambah nav di `(admin)/layout.tsx` `NAV[]`:
`{ href: "/reports", label: "Laporan", icon: FileBarChart }` (import dari lucide-react;
muncul di sidebar desktop & bottom-nav mobile). Letakkan setelah "Rekonsiliasi".

Pola halaman admin (WAJIB): `const { branchId, branches, isSuper } = useBranch();`
gate `if (!branchId) return;` sebelum query, `branchId` di dependency array. Super-admin
sudah punya BranchSwitcher di layout — jadi `p_branch_id` = `branchId`.

### Kontrol (header)
- **Picker bulan**: `<input type="month">` atau dropdown Bulan + Tahun (default bulan berjalan).
  Pakai numpad/dropdown custom bila perlu — tapi ini panel admin (boleh keyboard sistem,
  aturan numpad khusus untuk mobile kasir).
- **Margin% warung**: `Input` number, di-prefill dari `branches.warung_margin_pct` cabang aktif.
  Tombol kecil "Simpan default" → panggil RPC `set_warung_margin` + `reloadBranches()`.
  Mengubah angka tanpa simpan = override sementara untuk perhitungan & export.
- Tombol **"Export XLS"** (primary).

### Tampilan tabel (mirror sheet, tapi lebih bersih)
Render dari hasil `report_monthly`. Kelompokkan baris harian ke 4 minggu (M1–M4 sesuai aturan).
Dua kolom dunia dipisah jelas:

| TGL | WARUNG (omset) | KONTER (bersih) |
|---|---|---|

Setiap akhir blok minggu tampilkan baris **SUM** (Σ omset warung, Σ bersih konter).
Di bawah subtotal warung tampilkan **GROSS = SUM_warung × margin%** (laba warung) — ini
makna "GROSS(13%)" di sheet. Footer bulan: **SUM total**, **GROSS total (laba warung)**,
**AVG** (rata-rata harian, basis hari aktif — samakan dgn semangat `RENCANA-owner-rata-rata.md`
bila ada; default: rata-rata atas hari yang ada transaksinya).

Ringkasan atas (kartu KPI, gaya `Card` + Recharts opsional):
- Omset warung, Laba warung (= omset×%), Omset konter, **Laba bersih konter**,
  **Total laba** (laba warung + laba konter), jumlah transaksi.
- Boleh tambah AreaChart omset harian (reuse pola dashboard) — opsional, nice-to-have.

Komponen pakai `Card`, `Button`, `Input`, `Field`, `tableClass/thClass/tdClass`, `Spinner`,
`EmptyState` dari `@/components/ui`. Angka pakai `formatIDR` dari `@pos-kita/shared`, kelas
`tabular-nums`, label `uppercase tracking-wider`.

---

## Fase 3 — Export XLS (`apps/web/src/lib/report-xlsx.ts`)

Fungsi murni `buildReportWorkbook({ branchName, branchCode, year, month, marginPct, rows, recon })`
mengembalikan/menyimpan workbook. Trigger dari tombol di Reports page. Nama file:
`LAP-<branchCode>-<MMM-YY>.xlsx` (mis. `LAP-utama-JUN-26.xlsx`).

### Sheet 1 — `RAPI`
Header info (cabang, periode, margin%). Tabel kolom:
`TGL | WARUNG (omset) | KONTER (bersih) | TOTAL` — satu baris per tanggal 1..akhir bulan,
plus baris SUM/GROSS/AVG di bawah. Set number format `#,##0` untuk kolom angka.
Tambah baris ringkasan: Laba warung, Laba konter, Total laba.

### Sheet 2 — `FORMAT-LAMA`
Susun via `XLSX.utils.aoa_to_sheet` meniru struktur LAP WARUNG:
- Blok per minggu **M1–M4**: kolom `TGL` + `RVN` (revenue/omset) untuk warung, baris tanggal,
  baris `SUM` per blok, `GROSS` (= SUM×margin%), `AVG`.
- Tabel ringkasan kanan: baris M1–M4 (omset mingguan), `SUM`, `GROSS(<pct>%)`, `Setoran`, `TOTAL`.
- Blok rekap kas (input manual user, lihat Fase 4): `bpk`, `kary`, `pnj`, `sisa`,
  `SETBPK`, dst — isi dari objek `recon` (default kosong/0 bila user belum isi).
Kolom konter di FORMAT-LAMA: tampilkan **bersih** (sesuai keputusan user — konter langsung
bersihnya), terpisah dari blok warung.

> Catatan teknis SheetJS: gunakan `XLSX.utils.book_new()`, `book_append_sheet`,
> `sheet_add_aoa`/`aoa_to_sheet`, set `ws['!cols']` lebar kolom, `cell.z` number format,
> lalu `XLSX.writeFile(wb, filename)`. Jangan andalkan styling warna (community build).

---

## Fase 4 — Rekap kas manual (bpk/kary/pnj/sisa/Setoran)

Di sheet lama ini diisi tangan tiap bulan. Untuk v1 **JANGAN over-engineer**:
- Sediakan section input opsional di Reports page (`Setoran`, `bpk`, `kary`, `pnj`, `sisa`,
  catatan pinjaman, dll) — nilai hanya dipakai untuk mengisi sheet `FORMAT-LAMA` saat export.
- **Tidak perlu** simpan ke DB di v1 (state lokal komponen). Kalau user mau persist per
  bulan, fase lanjut: tabel `report_notes(branch_id, year, month, payload jsonb)`.

---

## Fase 5 — Settings margin (akses admin biasa)

Karena `/branches` hanya muncul untuk super-admin, edit margin untuk **admin cabang biasa**
ditaruh di **Reports page** (Fase 2, lewat RPC `set_warung_margin`). Tambahan opsional:
super-admin bisa juga edit `warung_margin_pct` di form edit cabang pada
`(admin)/branches/page.tsx` (tambah `Field` "Margin Warung %" ke `emptyForm` & payload update).

---

## Verifikasi (sebelum selesai)

1. `cd apps/web && npx tsc --noEmit` bersih.
2. `cd apps/web && npm run build` sukses (Next.js 16 — baca `node_modules/next/dist/docs/`
   bila ada error App Router/Turbopack).
3. Manual lewat dev server: buka `/reports`, ganti bulan, ubah margin (override + simpan default),
   data harian & subtotal mingguan benar, KPI laba konsisten (laba warung = omset×%,
   laba konter = profit item).
4. Export → buka file: dua sheet ada (`RAPI`, `FORMAT-LAMA`), angka & subtotal cocok dengan UI,
   format angka ribuan benar. **Tegaskan ke user: export = salinan baca; data sumber di DB
   tidak berubah** (sesuai kekhawatiran user soal double-data/error).
5. Cek RLS: login sebagai admin cabang biasa → hanya lihat cabangnya; super-admin/owner bisa
   pilih/gabung. RPC menolak non-admin (`Akses ditolak`).
6. Jangan jalankan app mobile (user yang test). Jangan edit file non-ASCII via PowerShell
   Set-Content (pakai Edit/Write).

## Urutan kerja disarankan untuk Sonnet
0 → 1 (migration + types) → 2 (page + nav) → 3 (export lib) → 4 (recon inputs) →
5 (settings super-admin) → Verifikasi.
