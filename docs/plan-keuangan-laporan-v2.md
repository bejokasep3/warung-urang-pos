# Implementation Plan v2 — Laporan jadi Buku Kas Murni + Halaman Keuangan (live)

> Dokumen handoff untuk **Sonnet**. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi UI WAJIB: dark cool-black, **sudut lancip 0–2px**, `tabular-nums`, label uppercase tracking lebar, pakai `useBranch()` + gate `if (!branchId) return;`).
> Lanjutan dari `docs/plan-buku-kas-setoran.md` (sudah selesai: tabel `setoran`, `report_monthly` kas-derived, `/modal`, uang transit).

## 0. Ringkasan & keputusan terkunci

User menyempurnakan 2 halaman: **Laporan** (dirampingkan jadi buku kas murni) dan **Modal → Keuangan** (konsep baru: pusat lihat saldo live + tarik setoran berbasis laba).

**Keputusan user (hasil tanya-jawab — JANGAN diubah tanpa tanya):**
1. **Buku kas konter = profit-based.** Pemasukan = **laba bersih** konter, Pengeluaran = belanja + setoran. Saldo = akumulasi nilai konter berjalan.
2. **"Available untuk ditarik" = per bulan (reset tiap bulan).** `available = laba bulan ini − sudah ditarik bulan ini`. 3 metrik (available / sudah ditarik / laba bulan ini) konsisten secara bulanan.

> ⚠️ **TIDAK ADA migration di ronde ini.** Semua angka sudah dikembalikan `report_monthly` (per hari: warung_omset, warung_expense, warung_setoran, konter_profit, konter_expense, konter_setoran, warung_opening/closing, konter_opening/closing) dan `konter_capital_overview` (modal_awal, aset_dompet, laba_konter, total_injeksi, total_prive). Reuse. Kalau di tengah jalan ternyata butuh RPC baru, **berhenti & konfirmasi dulu**.

---

## BAGIAN A — Laporan jadi buku kas murni

File: `apps/web/src/app/(admin)/reports/page.tsx` (+ export `apps/web/src/lib/report-xlsx.ts`).

### A1. Format tabel harian → 5 kolom (warung & konter sama)
Ganti kolom tabel sekarang menjadi **persis**:

```
TGL · SALDO AWAL · PEMASUKAN · PENGELUARAN · SALDO AKHIR
```

Kolom **SETORAN dihapus** dari tampilan — dilebur ke PENGELUARAN. Pertahankan grouping mingguan M1–M4 (`weekOf`/`WEEK_RANGES` sudah ada), subtotal mingguan, dan footer total bulan, semua dalam 5 kolom yang sama.

**Warung (cash-based, rekonsiliasi ke uang fisik):**
- `pemasukan = warung_omset` (sudah kas-derived dari `report_monthly`).
- `pengeluaran = warung_expense + warung_setoran`.
- `saldoAwal[hari]` = running: `saldoAkhir[hari−1]`. **Seed** hari pertama = `warung_opening` dari hari pertama yang punya shift (cari `rows.find(r => r.warung_opening != null)?.warung_opening ?? 0`).
- `saldoAkhir[hari] = saldoAwal[hari] + pemasukan − pengeluaran`.
- Secara aljabar `saldoAkhir == closing_cash_warung` per hari (karena `warung_omset = (closing−opening+expense)+setoran`), jadi running ini otomatis nyambung ke kas fisik.

**Konter (profit-based — keputusan #1):**
- `pemasukan = konter_profit` (laba bersih).
- `pengeluaran = konter_expense + konter_setoran`.
- `saldoAwal[hari]` = running, **seed bulan = 0** (ledger laba bulanan; reset tiap bulan, sejalan dgn withdrawal bulanan). Header tabel beri label jelas mis. "NILAI KONTER (akumulasi laba bulan ini)".
- `saldoAkhir[hari] = saldoAwal[hari] + pemasukan − pengeluaran`.

> Implementasi running: iterasi `rows` urut tanggal, simpan akumulator `accW`/`accK`. Untuk subtotal mingguan, saldo awal minggu = saldo akhir hari terakhir minggu sebelumnya; saldo akhir minggu = akumulator di hari terakhir minggu itu.

### A2. Hapus baris "Laba" per minggu (keputusan user #2 lama)
Hapus baris `Laba {margin}%` yang sekarang muncul di tiap blok mingguan tabel warung. **Total laba bulanan tetap** ditampilkan (strip "Total Laba" di bawah + KPI). Jadi laba hanya muncul di ringkasan, bukan per minggu.

### A3. Kotak ringkasan buku kas — buat juga untuk KONTER (poin user #3)
Sekarang hanya warung yang punya kotak "Saldo Akhir Laporan". Tambah kotak serupa untuk konter.

**Kotak WARUNG (sudah ada, pertahankan):**
```
SALDO AWAL .......... Rp xxx
+ Omset ............. Rp xxx
− Belanja ........... Rp xxx
− Setoran ........... Rp xxx
= SALDO AKHIR ....... Rp xxx
[badge COCOK / SELISIH vs closing_cash_warung shift terakhir]
```

**Kotak KONTER (baru, profit-based):**
```
SALDO AWAL .......... Rp 0          (ledger laba, reset bulanan)
+ Laba Bersih ....... Rp xxx        (Σ konter_profit)
− Belanja ........... Rp xxx        (Σ konter_expense)
− Setoran ........... Rp xxx        (Σ konter_setoran)
= SALDO AKHIR ....... Rp xxx        (= nilai bersih konter terkumpul bulan ini)
```
Konter **tanpa badge rekonsiliasi fisik** (kas konter ada di dompet — integritasnya di halaman Keuangan). Beri catatan kecil: "Integritas saldo dompet & voucher → halaman Keuangan."

### A4. KPI atas
Pertahankan grup KPI Warung / Konter / Gabungan. Sesuaikan agar tidak lagi menonjolkan kolom setoran sebagai kolom tabel (boleh tetap ada di KPI Gabungan: Total Setoran & Uang Transit seperti sekarang).

### A5. Export XLS (`report-xlsx.ts`)
Selaraskan sheet **RAPI** & **FORMAT-LAMA** dengan format 5 kolom (TGL/SALDO AWAL/PEMASUKAN/PENGELUARAN/SALDO AKHIR) untuk warung & konter, plus baris ringkasan. Hapus kolom setoran terpisah (lebur ke pengeluaran), tapi boleh sisakan baris ringkasan "Total Setoran (riil)" di bawah. Hati-hati indeks `!cols`, `NUM_FMT`, dan loop format angka (lihat pola lama). **Ini detail; kalau waktu sempit, prioritaskan tampilan page dulu, export menyusul** — tapi jangan biarkan tipe `DayRow` & pemakaian export tidak sinkron (typecheck harus bersih).

---

## BAGIAN B — `/modal` → `/keuangan` (konsep baru)

File: rename folder `apps/web/src/app/(admin)/modal/` → `apps/web/src/app/(admin)/keuangan/`. Update link & label nav di `apps/web/src/app/(admin)/layout.tsx` (desktop sidebar + bottom-nav mobile) jadi **"Keuangan"**. Cek tidak ada link lain ke `/modal` (grep).

### B0. Layout — 2 kartu kiri/kanan
Wadah utama: `grid gap-3 lg:grid-cols-2` → **Warung kiri, Konter kanan** (di mobile menumpuk otomatis). Tujuan: global langsung kelihatan. Header halaman "Keuangan" + tombol Refresh.

### B1. KARTU WARUNG
**Headline besar: SALDO WARUNG (live)** = kas fisik warung terkini.
- Sumber: shift **terakhir** cabang ini → `coalesce(closing_cash_warung, opening_cash_warung)`.
  `supabase().from("shifts").select("opening_cash_warung, closing_cash_warung, status, started_at").eq("branch_id", branchId).order("started_at", {ascending:false}).limit(1)`.
- Tombol **[Tarik]** → form (Nominal, Tanggal default hari ini, Catatan) → insert `setoran(segment='warung', status='held', occurred_at, amount, note, created_by)`. (Form & insert sudah ada di /modal sekarang — reuse, segmen dikunci 'warung'.)

**Detail margin bulan ini (live) — 3 metrik:**
- **Laba bulan ini** = `Σ warung_omset(bulan berjalan) × marginPct/100`. (Ambil `marginPct` dari `branches.warung_margin_pct`.)
- **Sudah ditarik** = `Σ setoran.amount` where `segment='warung'` & `occurred_at` di bulan berjalan.
- **Available untuk ditarik** = `Laba bulan ini − Sudah ditarik` (tampilkan; jika minus tandai merah "over-draw").

**Log penarikan**: daftar `setoran` segment warung (tanggal, nominal, catatan, status held/deposited). Urut terbaru.

### B2. KARTU KONTER
**Headline besar: SALDO KONTER (live)** = `aset_dompet (auto) + voucher (manual) + tunai laci (manual)`.
- `aset_dompet` dari `konter_capital_overview.aset_dompet` (Σ `deposit_sources.balance`, otomatis).
- **Voucher** & **Tunai laci**: input manual. **Persist via localStorage** per cabang (key mis. `keuangan_konter_${branchId}`) supaya headline tidak nol tiap buka halaman. (Asumsi default — kalau user mau disimpan ke DB, itu butuh tabel/kolom baru → tanya dulu.)
- Detail di bawah headline: rincikan **Saldo Dompet**, **Voucher**, **Tunai** masing-masing.

**Modal awal (baseline) — pertahankan** (input + tombol set/perbarui seperti sekarang, tulis ke `capital_movements kind='baseline'`).

**Dua keterangan laba konter:**
- **Selisih vs Modal Awal (uang lebih)** = `Saldo Konter − modal_awal`. (Laba berbasis uang nyata.)
- **Laba (data penjualan)** = `konter_capital_overview.laba_konter` (sejak baseline, dari transaksi).
- Selisih antara kedua angka ini = indikasi kebocoran/uang belum tercatat. (Rekonsiliasi modal konter detail yang sudah ada boleh dipertahankan di bawah, atau diringkas — jangan dihapus fungsinya.)

**Detail tarik bulan ini (live) — 3 metrik, sama pola warung:**
- **Laba bulan ini** = `Σ konter_profit(bulan berjalan)` (dari `report_monthly` bulan ini).
- **Sudah ditarik** = `Σ setoran.amount` where `segment='konter'` & bulan berjalan.
- **Available untuk ditarik** = `Laba bulan ini − Sudah ditarik`.
- Tombol **[Tarik]** → insert `setoran(segment='konter', ...)` (= mekanisme "ambil laba/prive" lama; sudah disatukan ke tabel setoran).

**Log penarikan konter**: daftar `setoran` segment konter.

### B3. Uang transit / "Setor ke Owner" (existing — pertahankan)
Mekanisme `status='held' → 'deposited'` + tombol "Setor ke Owner" sudah ada di /modal sekarang. **Jangan dibuang** — pindahkan jadi bagian kecil (mis. strip di atas/bawah dua kartu, atau di dalam tiap log penarikan tampilkan badge transit/disetor + aksi). Total transit = `Σ setoran held`. Boleh reuse `setoran_transit_overview`.

### B4. Sumber data halaman Keuangan (semua reuse, tanpa RPC baru)
Panggil paralel saat load:
- `report_monthly(tahunIni, bulanIni, branchId)` → akumulasi `warung_omset` (×margin = laba warung bulan), `konter_profit` (laba konter bulan). (Boleh juga hitung "sudah ditarik" dari sini via `warung_setoran`/`konter_setoran`, tapi lebih presisi dari daftar `setoran` langsung.)
- `konter_capital_overview(branchId)` → `modal_awal`, `aset_dompet`, `laba_konter`, `total_injeksi`, `total_prive`.
- `setoran` list (segment warung+konter) → log penarikan, "sudah ditarik" bulan ini, transit.
- `shifts` terakhir → saldo warung live.
- `branches.warung_margin_pct` (where id=branchId) → margin.

---

## C. Checklist eksekusi

**A — Laporan**
- [ ] `reports/page.tsx`: tabel 5 kolom (TGL/SALDO AWAL/PEMASUKAN/PENGELUARAN/SALDO AKHIR) untuk warung **dan** konter; running balance (warung seed = opening fisik, konter seed = 0).
- [ ] Hapus baris "Laba %" per minggu (total laba tetap di strip/KPI).
- [ ] Kotak ringkasan buku kas KONTER (profit-based) ditambahkan; warung tetap dgn badge fisik.
- [ ] `report-xlsx.ts` + tipe `DayRow` diselaraskan ke 5 kolom; `npx tsc --noEmit` bersih.

**B — Keuangan**
- [ ] Rename route `/modal` → `/keuangan`; update nav (`layout.tsx`) + grep tidak ada link `/modal` tersisa.
- [ ] Layout 2 kartu kiri/kanan (`lg:grid-cols-2`), Warung kiri / Konter kanan.
- [ ] Kartu Warung: saldo live + Tarik + 3 metrik (available/sudah ditarik/laba bulan ini) + log penarikan.
- [ ] Kartu Konter: saldo live (dompet+voucher+tunai, voucher/tunai persist localStorage) + detail + modal awal + 2 laba (selisih modal & data penjualan) + 3 metrik tarik + log.
- [ ] Uang transit / "Setor ke Owner" dipertahankan.
- [ ] `npx tsc --noEmit` web bersih; cek tampilan via `npm run web` (preview tools), responsif (mobile menumpuk).

## D. Catatan teknis (jebakan)
- **apps/web = Next.js 16** (breaking changes) — baca `node_modules/next/dist/docs/` bila perlu.
- **JANGAN jalankan/preview app mobile** — user test di HP. Web boleh.
- **JANGAN edit file non-ASCII via PowerShell Set-Content/Get-Content** (mojibake) — pakai Edit/Write.
- Tidak ada migration di ronde ini; kalau merasa butuh, **berhenti & tanya** (kemungkinan besar angkanya sudah ada).
- `formatIDR` dari `@pos-kita/shared`. Margin diambil dari `branches.warung_margin_pct` (numeric — `Number(...)`).
- Hitung "bulan berjalan" pakai tanggal lokal device; konsisten dgn timezone laporan (Asia/Jakarta) — cukup `new Date()` getFullYear/getMonth+1 untuk pilih periode `report_monthly`.
- Available bisa negatif (over-draw) — tampilkan apa adanya + warna merah, jangan di-floor diam-diam (info penting buat user).
