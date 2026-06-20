# Implementation Plan — Buku Kas Bulanan, Setoran Terpadu & Uang Transit

> Dokumen handoff untuk dikerjakan model **Sonnet**. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi UI WAJIB, larangan, infra) sebelum mulai.
> Operasi DB/Edge Function lewat **Supabase MCP**; tiap ubah skema → terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`, lalu `generate_typescript_types` → update `packages/shared/src/database.types.ts`.
> Lanjutan dari `docs/plan-pengeluaran-modal.md` (sudah selesai: pengeluaran shift, redesign laporan, /modal konter).

## 0. Konteks & maksud user

User = **manajer beberapa cabang + tangan kanan owner**. Inti kerjanya: kontrol toko & **mengamankan aset** (tidak ada CCTV → sistem jadi "mata"-nya). Halaman **Laporan** sebetulnya dimaksudkan sebagai **buku kas bulanan**:

```
Saldo Awal  +  Pemasukan (omset)  −  Pengeluaran (belanja + setoran)  =  Saldo Akhir
```

Saldo akhir di laporan **harus cocok** dengan uang nyata. Untuk itu, **setoran** (uang yang manajer ambil berkala untuk diamankan, lalu disetor ke owner akhir bulan) harus tercatat sebagai pengeluaran di laporan.

### Keputusan user (hasil tanya-jawab — JANGAN diubah tanpa tanya)

1. **Setoran terpadu warung + konter.** Satu pencatatan setoran yang menandai sumber segmen (warung/konter), per-tanggal, otomatis muncul sebagai baris **Pengeluaran (Setoran)** di Laporan. Halaman Modal diperluas agar tidak konter-only.
2. **Laporan = buku kas penuh dengan carry-over.** Tambah baris **Saldo Awal** & **Saldo Akhir**; saldo akhir bulan → saldo awal bulan berikutnya.
3. **Lacak "uang transit"** = uang yang sudah diambil manajer dari toko tapi belum disetor ke owner (total diambil − total disetor = yang masih di tangan manajer).

---

## 1. TEMUAN PENTING (akar masalah — baca dulu)

**Omset warung di laporan sekarang SALAH sumbernya.**

- Flow operator (sudah ada): buka shift → input **saldo awal kas warung** (`opening_cash_warung`, [opening-cash.tsx](../apps/mobile/src/app/opening-cash.tsx)). Tutup shift → input **saldo akhir kas warung** (`closing_cash_warung`) + **belanja warung** (`expense_warung`), [end-shift.tsx](../apps/mobile/src/app/end-shift.tsx).
- Tapi `report_monthly` ([017_report_monthly_expense.sql](../supabase/migrations/017_report_monthly_expense.sql)) mengambil `warung_omset` dari tabel `transactions` (segment `warung`) — yang hanya terisi kalau barang fisik di-ring-up di POS. **User TIDAK pakai POS untuk warung** (terlalu banyak barang eceran). Jadi `warung_omset` di laporan praktis kosong/keliru.

**Yang benar — omset warung direkonstruksi dari kas (uang fisik, saling-kunci):**

```
omset_warung (per shift) = (closing_cash_warung − opening_cash_warung) + expense_warung + setoran_warung
```

Karena: kas akhir = kas awal + omset − belanja − setoran ⟹ omset = (akhir − awal) + belanja + setoran. Ini membuat buku kas warung **otomatis konsisten by construction** — tak perlu input omset terpisah.

> **Konter beda**: omsetnya ada porsi non-tunai (e-wallet), jadi omset/laba konter **tetap** dari `transactions` (otomatis, seperti sekarang). Buku kas konter hanya merekonsiliasi **sisi kas laci**; integritas dompet tetap di `/modal`.

> ⚠️ **Verifikasi dulu via MCP** sebelum mengganti sumber omset warung: cek apakah ada cabang yang benar-benar punya `transactions` segment=`warung` (`select branch_id, count(*), sum(total) from transactions where segment='warung' and status='confirmed' group by 1`). Kalau ADA data warung asli dari POS di suatu cabang, diskusikan dulu — jangan diam-diam membuang. Default rencana: warung omset = kas-derived.

---

## 2. Model Data

### 2.1 Tabel baru `setoran` — migration `019_setoran.sql`

Penarikan kas oleh manajer untuk diamankan. Sumber kebenaran untuk **(a)** baris setoran di laporan dan **(b)** pelacakan uang transit.

```sql
-- segment enum: cek apakah sudah ada type segmen dipakai di transactions.
-- transactions.segment kemungkinan plain text/check ('warung'|'konter'); konsisten saja pakai text + check.

create table public.setoran (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches (id),
  segment       text not null check (segment in ('warung','konter')),
  amount        numeric(14,2) not null check (amount > 0),
  note          text,
  occurred_at   timestamptz not null default now(),   -- TANGGAL ambil (jatuh ke hari laporan)
  status        text not null default 'held'          -- 'held' (di tangan manajer) | 'deposited' (sudah ke owner)
                  check (status in ('held','deposited')),
  deposited_at  timestamptz,
  deposit_note  text,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now()
);
create index setoran_branch_idx on public.setoran (branch_id, occurred_at desc);
create index setoran_status_idx on public.setoran (status) where status = 'held';

alter table public.setoran enable row level security;
-- Ikuti pola RLS persis tabel lain (lihat capital_movements di 018, helper is_admin/is_super_admin/current_branch).
create policy setoran_sel on public.setoran for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());
create policy setoran_ins on public.setoran for insert
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
create policy setoran_upd on public.setoran for update
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
create policy setoran_del on public.setoran for delete
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
```

> Owner read-only: tambahkan `is_owner()` ke SELECT (sudah di atas), JANGAN ke insert/update/delete (owner tak boleh tulis — lihat CLAUDE.md).

### 2.2 Setoran konter = prive (hindari dobel konsep)

Di `/modal` sudah ada "Ambil Laba (prive)" = `capital_movements(kind='prive')`. Secara makna, **prive konter = setoran konter**. Supaya tidak ada dua tempat mencatat hal sama:

**Rencana:** jadikan tabel `setoran` sumber tunggal untuk uang-keluar manajer. `konter_capital_overview.total_prive` dibaca dari `setoran` (segment=`konter`), bukan lagi dari `capital_movements`.

- Migrasi data lama: pindahkan `capital_movements where kind='prive'` → `setoran(segment='konter', status='deposited', occurred_at=cm.occurred_at, amount, note, created_by)`. **Cek dulu berapa baris** (`select count(*) from capital_movements where kind='prive'`); kalau 0, lewati migrasi.
- Update `konter_capital_overview` (migration baru, mis. `020_konter_capital_setoran.sql`): ganti subquery `total_prive` agar `sum(amount) from setoran where segment='konter'` (filter `occurred_at >= v_base_at` & branch sama, persis pola lama). Sisanya (`injeksi`, `baseline`, `adjust`) tetap di `capital_movements`.
- `/modal` UI: tombol **"Ambil Laba (prive)"** sekarang menulis ke `setoran(segment='konter')` (bukan `capital_movements`). Riwayat prive di /modal dibaca dari `setoran` segment konter. (injeksi & baseline tetap dari capital_movements.)

> Ini perubahan yang menyentuh kode `/modal` yang sudah jalan — kerjakan hati-hati, jangan rusak rekonsiliasi modal konter. Kalau ragu soal migrasi destruktif, **tanya user dulu**; alternatif aman: `total_prive` = jumlah `capital_movements.prive` LAMA + `setoran` konter BARU (union) tanpa migrasi. Default: migrasi + sumber tunggal.

---

## 3. Bagian A — `report_monthly` jadi buku kas

Migration `021_report_monthly_bukukas.sql` (drop & recreate; lihat catatan overload).

### A1. Field baru yang dikembalikan per hari
Tambahkan ke `returns table(...)`:
- `warung_setoran numeric`, `konter_setoran numeric` — dari tabel `setoran` per `occurred_at::date` (Asia/Jakarta) per segmen.
- `warung_opening numeric`, `warung_closing numeric` — dari `shifts` (`opening_cash_warung`, `closing_cash_warung`) per hari shift.
- `konter_opening numeric`, `konter_closing numeric` — `opening_cash`, `closing_cash`.
- Pertahankan `warung_expense`, `konter_expense`, `konter_omset`, `konter_profit`, `konter_tx`.

### A2. Ganti sumber `warung_omset` → kas-derived
Per hari:
```
warung_omset = sum_per_shift( (closing_cash_warung − opening_cash_warung) + expense_warung )
             + warung_setoran(hari itu)
```
> Setoran ditambahkan karena ia uang keluar dari laci yang bukan belanja. `warung_tx` jadi tak relevan untuk omset kas — boleh tetap dikembalikan (0/null) atau dihapus dari UI warung. Konfirmasi di tabel: kalau ada >1 shift/hari, jumlahkan antar shift.

### A3. CTE setoran
```sql
setoran_agg as (
  select (s.occurred_at at time zone 'Asia/Jakarta')::date as day, s.segment,
         coalesce(sum(s.amount),0) as total
  from setoran s
  where s.occurred_at >= v_from and s.occurred_at < v_to
    and (v_bid is null or s.branch_id = v_bid)
  group by 1,2
)
-- left join dua kali: setoran_agg sw on (day, segment='warung'), sk on (day, segment='konter')
```
Pakai pola `shift_exp`/`tx_agg` yang sudah ada di 017 sebagai contekan (timezone, guard `is_admin() or is_owner()`, `v_bid` resolution). Drop signature lama dulu, `grant execute ... to authenticated`. Regenerate types; cek tidak ada overload union.

---

## 4. Bagian B — Redesign Laporan jadi Buku Kas (`apps/web/src/app/(admin)/reports/page.tsx`)

apps/web = **Next.js 16** (baca `node_modules/next/dist/docs/` bila perlu). Konvensi UI WAJIB: dark cool-black, **sudut lancip (0–2px)**, `tabular-nums`, label uppercase tracking lebar. Pertahankan pola `useBranch()` + gate `if (!branchId) return;`.

### B1. Tipe (`apps/web/src/lib/report-xlsx.ts`)
`DayRow`: tambah `warung_setoran`, `konter_setoran`, `warung_opening`, `warung_closing`, `konter_opening`, `konter_closing`.

### B2. Saldo Awal & Akhir bulan (carry-over)
- **Saldo Awal bulan** = `opening_cash_warung`/`opening_cash` dari **shift pertama** bulan itu (cari hari pertama yang punya shift). Tampilkan juga **saldo akhir bulan sebelumnya** sebagai pembanding (panggil `report_monthly` bulan lalu sekali untuk ambil closing terakhir, ATAU buat RPC kecil `cashbook_opening(p_year,p_month,p_branch_id)` — pilih yang paling simpel; default: derive di klien dari shift pertama/terakhir).
- **Saldo Akhir bulan** = `closing_cash_*` dari **shift terakhir** bulan itu.
- **Cek konsistensi carry-over**: kalau `saldo awal bulan ini ≠ saldo akhir bulan lalu` → badge kecil kuning "⚠ tidak nyambung" (artinya ada kas masuk/keluar di luar jam shift). Jangan blokir, hanya informasi.

### B3. Struktur tampilan (per segmen)
Dua kartu (Warung & Konter) seperti sekarang, tapi tiap kartu kini berbentuk **buku kas**:

**KARTU WARUNG — KELONTONG** (akun kas murni):
```
SALDO AWAL ............... Rp xxx   (kas awal bulan)
+ Omset ................. Rp xxx
− Belanja ............... Rp xxx
− Setoran ............... Rp xxx   ← baris baru, dari tabel setoran
= SALDO AKHIR ........... Rp xxx   (harus = kas akhir bulan)
[badge cocok/selisih vs closing_cash_warung shift terakhir]
```
Tabel harian M1–M4 (pakai `weekOf`/`WEEK_RANGES` yang ada): kolom `TGL · OMSET · BELANJA · SETORAN`. Subtotal mingguan + footer bulan. Laba warung = omset × margin% tetap ditampilkan (analitik, terpisah dari arus kas).

**KARTU KONTER — DIGITAL**:
- Bagian analitik (seperti sekarang): `OMSET · BERSIH · BELANJA` dari transaksi.
- Tambah baris **Setoran** (dari `setoran` segment konter) di ringkasan pengeluaran.
- Bagian kas laci (opsional, kecil): Saldo Awal/Akhir konter + badge. Catatan UI: "Integritas dompet & voucher → lihat halaman Modal Konter."

### B4. Strip Gabungan / Ringkasan Buku Kas
KPI gabungan: **Total Laba**, **Total Belanja**, **Total Setoran**, **Uang Transit** (lihat Bagian D — setoran `status='held'`). Ganti/lengkapi "Est. Setoran" lama dengan angka setoran riil.

### B5. Export XLS (`report-xlsx.ts`)
- Sheet **RAPI**: tambah kolom `SETORAN` (warung & konter) + baris Saldo Awal/Akhir + total setoran. Sesuaikan `!cols`, `NUM_FMT`, indeks kolom/baris (hati-hati loop format angka).
- Sheet **FORMAT-LAMA**: pre-fill baris `setoran` di blok Rekap Kas dari nilai riil (jangan overwrite kalau user sudah isi manual).

---

## 5. Bagian C — UI Input Setoran (perluas `/modal` jadi warung + konter)

`apps/web/src/app/(admin)/modal/page.tsx`. Sekarang konter-only. Opsi:
- **(Rekomendasi)** Tetap di `/modal` tapi tambah **pemilih segmen** pada form setoran, atau
- Halaman terpisah `/setoran`. Default: tetap `/modal`, ganti sub-judul jadi mencakup warung juga, ATAU tambah section "Setoran" lintas-segmen di atas section modal konter.

Form **"Ambil / Setor Kas"**:
- Pilih **Segmen** (Warung / Konter).
- **Nominal** (numpad-style sudah dipakai di proyek; di web pakai input numerik biasa konsisten dgn page lain).
- **Tanggal** (`occurred_at`, default hari ini) — penting agar jatuh ke hari laporan yang benar.
- **Catatan** opsional.
- Simpan → insert `setoran(branch_id, segment, amount, occurred_at, note, status='held')`.
- Konter → ini juga yang dulu "Ambil Laba (prive)"; satukan tombolnya (lihat 2.2).

Riwayat setoran: tabel (tanggal, segmen badge, nominal, status held/deposited, catatan) + hapus (RLS delete admin).

---

## 6. Bagian D — Uang Transit (uang di tangan manajer)

### D1. RPC ringkasan
`setoran_transit_overview(p_branch_id uuid default null)` — `security definer`, guard `is_admin() or is_owner()`, pola `v_bid` seperti RPC lain. Kembalikan:
```
held_total      numeric,  -- sum(amount) where status='held' (branch terfilter)
held_count      bigint,
last_deposit_at timestamptz
```
Untuk super-admin/owner (`p_branch_id` null): agregat semua cabang. Simpan SQL, regenerate types.

### D2. RPC setor ke owner
`deposit_setoran(p_ids uuid[], p_note text default null)` — tandai baris `status='deposited', deposited_at=now(), deposit_note=p_note`. Guard admin + branch. (Alternatif lebih simpel kalau cukup: update biasa via RLS UPDATE dari klien tanpa RPC — boleh, RLS update sudah ada di 2.1.)

### D3. UI
- Kartu **"Uang Transit"** di `/modal` (atau `/setoran`): total `held`, jumlah item, tombol **"Setor ke Owner"** → pilih item held → tandai deposited (catat tanggal/nota). Setelah deposited, keluar dari hitungan transit tapi tetap muncul di laporan bulan terjadinya.
- **Owner dashboard** (`/owner`) & **admin global view**: tampilkan total uang transit per cabang (read-only) — owner perlu tahu berapa uang yang "di jalan" sebelum disetor. Pakai `setoran_transit_overview` dengan `p_branch_id` null untuk rollup.

---

## 7. Navigasi & sentuhan akhir
- Kalau bikin halaman `/setoran` terpisah → tambah item `NAV` di `apps/web/src/app/(admin)/layout.tsx` (desktop sidebar + bottom-nav mobile). Kalau digabung ke `/modal`, cukup ganti label nav jadi "Modal & Setoran".
- Typecheck wajib: `cd apps/web && npx tsc --noEmit`. (Mobile tak berubah di plan ini — kecuali Bagian F.)

---

## 8. Fase lanjut / opsional (JANGAN dikerjakan tanpa diskusi)

Ide yang muncul saat diskusi, dicatat agar tak hilang:
- **Alarm kas menumpuk**: badge di dashboard/owner kalau `closing_cash`/`closing_cash_warung` shift terakhir > ambang per cabang (alasan keamanan, karena tanpa CCTV). Butuh kolom ambang di `branches`.
- **Riwayat rekonsiliasi tersimpan**: `apps/web/.../reconciliation/page.tsx` sekarang hasil cek **tidak disimpan** (state in-memory, hilang saat refresh). Untuk audit trail tanpa CCTV, simpan tiap cek (siapa, kapan, selisih) ke tabel `recon_checks`. Ini jejak kontrol paling penting buat manajer.

---

## 9. Bagian F (opsional) — Setoran dari shift di mobile

Kalau user mau operator bisa langsung catat setoran saat tutup shift (uang diserahkan ke manajer di akhir shift): tambah 2 input setoran (konter/warung) di [end-shift.tsx](../apps/mobile/src/app/end-shift.tsx) → insert `setoran`. **Hati-hati double-count**: kalau setoran dicatat saat tutup shift, `closing_cash_*` yang diinput harus SUDAH dikurangi setoran (uang fisik sudah keluar) — atau sebaliknya. Tegaskan satu konvensi dan jelaskan di UI. **Default: JANGAN kerjakan**; setoran dicatat manajer di web (`/modal`). Tanya user dulu.

---

## 10. Catatan teknis (jebakan)
- **apps/web = Next.js 16** (breaking changes) — baca `node_modules/next/dist/docs/`. **apps/mobile = Expo SDK 54** — baca docs versinya.
- **JANGAN jalankan/preview app mobile sendiri** — user test di HP-nya. Web boleh `npm run web`.
- **JANGAN edit file non-ASCII via PowerShell `Set-Content`/`Get-Content`** (mojibake) — pakai Edit/Write.
- Operasi DB lewat **Supabase MCP**; tiap migration → MCP **dan** salinan SQL di `supabase/migrations/`. Setelah tiap migration: `generate_typescript_types` → update `packages/shared`. **Cek overload RPC** — collapse ke satu definisi param opsional bila ter-generate union (jebakan lama, lihat CLAUDE.md).
- Sebelum recreate `report_monthly`: `drop function if exists` signature lama.
- Verifikasi definisi `report_monthly`, `close_shift`, `start_shift` yang **terdeploy** via MCP (`pg_get_functiondef`) sebelum menulis ulang — salinan di `supabase/migrations/` bisa tertinggal dari yang aktif.
- `transactions.segment` NOT NULL. `setoran.occurred_at` default now() tapi UI wajib kirim tanggal yang dipilih.
- Owner read-only: RPC `security definer` + guard; jangan beri RLS write untuk owner.

---

## 11. Checklist eksekusi

**Verifikasi awal (sebelum koding)**
- [ ] MCP: cek ada/tidaknya `transactions` segment=`warung` per cabang (konfirmasi keputusan ganti sumber omset warung).
- [ ] MCP: `select count(*) from capital_movements where kind='prive'` (perlu migrasi ke `setoran` atau tidak).
- [ ] MCP: ambil definisi terdeploy `report_monthly`, `close_shift`, `start_shift`.

**A — DB**
- [ ] `019_setoran.sql`: tabel `setoran` + index + RLS (SELECT termasuk owner; write admin saja). 
- [ ] `020_*`: `konter_capital_overview.total_prive` baca dari `setoran` segmen konter; migrasi data prive lama (kalau ada); `/modal` tulis prive→setoran.
- [ ] `021_report_monthly_bukukas.sql`: `report_monthly` balikin setoran + opening/closing + omset warung kas-derived. Drop signature lama.
- [ ] `setoran_transit_overview` (+ `deposit_setoran` bila perlu).
- [ ] `generate_typescript_types` → update `packages/shared`; cek tak ada overload union.

**B — Laporan (web)**
- [ ] `report-xlsx.ts`: `DayRow` field baru + kolom/baris setoran & saldo awal/akhir di kedua sheet.
- [ ] `reports/page.tsx`: format buku kas (Saldo Awal → Omset − Belanja − Setoran = Saldo Akhir) + carry-over badge + KPI Total Setoran & Uang Transit.
- [ ] `npx tsc --noEmit` web bersih; cek tampilan via `npm run web`.

**C — Input setoran (web)**
- [ ] `/modal` (atau `/setoran` baru): form Ambil/Setor Kas (segmen, nominal, tanggal, catatan) + riwayat. Satukan dgn prive konter.
- [ ] Nav diperbarui.

**D — Uang transit**
- [ ] Kartu Uang Transit + aksi "Setor ke Owner" (held → deposited).
- [ ] Tampil di owner dashboard & admin global (rollup semua cabang).
- [ ] `npx tsc --noEmit` web bersih.

**Uji satu siklus**: buka/tutup shift warung (omset = selisih kas) → catat setoran warung & konter → laporan menampilkan setoran sebagai pengeluaran, saldo akhir cocok → "Setor ke Owner" → uang transit berkurang.
</content>
</invoke>
