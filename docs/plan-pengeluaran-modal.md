# Implementation Plan — Pengeluaran Shift, Redesign Laporan & Tracking Modal Konter

> Dokumen handoff untuk dikerjakan model **Sonnet**. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi UI WAJIB, larangan, infra) sebelum mulai.
> Operasi DB/Edge Function lewat **Supabase MCP**; tiap ubah skema → terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`, lalu `generate_typescript_types` → update `packages/shared`.

## 0. Ringkasan & Keputusan Desain (hasil tanya-jawab dengan user)

Tiga pekerjaan, bisa dirilis berurutan:

- **Bagian A — Pengeluaran saat tutup shift.** Operator mengisi **4 angka** saat tutup shift: saldo akhir warung, saldo akhir konter (cash), **pengeluaran warung**, **pengeluaran konter**. Tujuan: pembukuan otomatis terisi, mengakomodasi belanja rutin voucher fisik.
- **Bagian B — Redesign halaman Laporan.** Pisahkan tabel **Konter** dan **Warung**, tampilkan pengeluaran, buat enak dilihat.
- **Bagian C — Halaman Tracking Modal Konter.** Cek apakah modal konter masih utuh dan laba benar-benar ada, dari saldo dompet + voucher fisik + kas konter, dibanding modal awal + laba + gerakan modal.

### Keputusan kunci (jangan diubah tanpa tanya user)

1. **Pengeluaran diambil dari laci kas masing-masing segmen** (laci warung untuk belanja warung, laci konter untuk belanja konter). Karena uang fisik keluar dari laci, **`expected_cash` HARUS dikurangi pengeluaran** agar variance tetap jujur (kalau tidak, variance akan selalu "KURANG"). Pengeluaran **tidak** mengubah omset/revenue — hanya memengaruhi rekonsiliasi kas & laporan.
   - `expected_cash        = opening_cash        + cash_sales_konter − expense_konter`
   - `expected_cash_warung = opening_cash_warung + cash_sales_warung − expense_warung`
   - `cash_variance        = closing_cash        − expected_cash` (idem warung)
2. **Voucher fisik sudah dijual sebagai transaksi konter ber-modal** (`unit_cost` per transaksi). Maka **pengeluaran konter (belanja restok voucher) adalah arus kas / cash-flow, BUKAN dikurangkan dari laba** — kalau dikurangkan jadi dobel hitung (modal sudah masuk di tiap transaksi). Di laporan, pengeluaran tampil sebagai baris **terpisah** ("Belanja / Kas Keluar"), bukan mengurangi "Bersih Konter". Hal sama untuk warung (margin% sudah laba bersih barang).
3. **Tracking modal mencatat `prive` (ambil laba) & `injeksi` (tambah modal).** Supaya selisih sisa = benar-benar kebocoran / belum tercatat, bukan akibat owner ambil uang.

---

## Bagian A — Pengeluaran saat tutup shift

### A1. DB — migration `016_shift_expenses.sql`

> ⚠️ Definisi `close_shift` & `start_shift` yang **terdeploy** sudah punya varian warung (split konter/warung), TAPI salinan di `supabase/migrations/002_functions_triggers.sql` masih versi lama (single cash). **Ambil dulu definisi `close_shift` yang aktif** via MCP (`execute_sql` query ke `pg_get_functiondef`, atau lihat lewat `list`/dashboard) sebelum menulis ulang, supaya logika split cash sales-nya tidak hilang.

```sql
-- 016_shift_expenses.sql
alter table public.shifts
  add column if not exists expense_konter numeric(14,2) not null default 0,
  add column if not exists expense_warung numeric(14,2) not null default 0;

-- Hapus overload lama supaya tidak ambigu (signature berubah → kalau tidak di-drop,
-- pemanggilan dengan 3 arg jadi ambiguous & types ter-generate sebagai union).
drop function if exists public.close_shift(uuid, numeric);
drop function if exists public.close_shift(uuid, numeric, numeric);

create or replace function public.close_shift(
  p_shift_id            uuid,
  p_closing_cash        numeric,
  p_closing_cash_warung numeric default 0,
  p_expense_konter      numeric default 0,
  p_expense_warung      numeric default 0
)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  v_shift              shifts%rowtype;
  v_cash_sales_konter  numeric;
  v_cash_sales_warung  numeric;
begin
  select * into v_shift from shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift tidak ditemukan'; end if;
  if v_shift.staff_id <> auth.uid() and not public.is_admin() then
    raise exception 'Bukan shift Anda';
  end if;
  if v_shift.status = 'closed' then raise exception 'Shift sudah ditutup'; end if;

  -- penjualan tunai dipisah per segmen (sesuaikan dengan logika versi terdeploy)
  select
    coalesce(sum(total) filter (where segment = 'konter'), 0),
    coalesce(sum(total) filter (where segment = 'warung'), 0)
  into v_cash_sales_konter, v_cash_sales_warung
  from transactions
  where shift_id = p_shift_id and status = 'confirmed' and payment_method = 'cash';

  update shifts set
    status                = 'closed',
    ended_at              = now(),
    closing_cash          = p_closing_cash,
    closing_cash_warung   = p_closing_cash_warung,
    expense_konter        = coalesce(p_expense_konter, 0),
    expense_warung        = coalesce(p_expense_warung, 0),
    expected_cash         = opening_cash        + v_cash_sales_konter - coalesce(p_expense_konter, 0),
    expected_cash_warung  = opening_cash_warung + v_cash_sales_warung - coalesce(p_expense_warung, 0),
    cash_variance         = p_closing_cash        - (opening_cash        + v_cash_sales_konter - coalesce(p_expense_konter, 0)),
    cash_variance_warung  = p_closing_cash_warung - (opening_cash_warung + v_cash_sales_warung - coalesce(p_expense_warung, 0))
  where id = p_shift_id
  returning * into v_shift;

  return v_shift;
end;
$$;

grant execute on function public.close_shift(uuid, numeric, numeric, numeric, numeric) to authenticated;
```

> Verifikasi nama kolom & filter segmen di versi terdeploy (mis. apakah konter cash sales benar di-filter `segment='konter'`). Jangan ubah perilaku selain menambah pengurangan expense.

Setelah migration: `generate_typescript_types` → update `packages/shared/src/database.types.ts`. **Cek overload `close_shift`** — pastikan ter-generate **satu** definisi dengan semua param opsional (lihat catatan CLAUDE.md soal collapse overload). Kalau muncul union, gabungkan manual.

### A2. Mobile — `apps/mobile/src/app/end-shift.tsx`

Sekarang ada 4 input (bukan 2). Baca Expo SDK 54 docs bila perlu. Pertahankan UX numpad (NO keyboard sistem).

- Ganti `type Field = "konter" | "warung"` → tambah `"expKonter" | "expWarung"`.
- State baru: `expKonterClose`, `expWarungClose` (string), + `expKonterNum`, `expWarungNum`.
- `appendDigit`/`deleteDigit`: `switch (active)` ke setter yang sesuai (refactor map kecil supaya tidak if-berantai).
- Layout form: dua grup, masing-masing 2 `Box`:
  - **SALDO AKHIR** → Konter (digital) · Warung (kelontong)
  - **PENGELUARAN / BELANJA** → Konter · Warung (beri hint kecil: "mis. beli voucher fisik")
  - Beri label seksi uppercase tracking lebar (konvensi). Tetap satu numpad di bawah, field aktif ditandai border accent.
- `handleClose`: kirim `p_expense_konter: expKonterNum, p_expense_warung: expWarungNum` ke `close_shift`.
- Ringkasan setelah tutup (`closed`): tambahkan baris **"Pengeluaran"** di tiap `SegmentCard` (di antara "Penjualan tunai" dan "Kas seharusnya") supaya operator paham kenapa kas seharusnya berkurang. Tambah prop `expense` ke `SegmentCard`, render `SummaryRow label="Pengeluaran" value={-expense}` (atau format khusus).
- Pengeluaran boleh 0 (default) — jangan paksa diisi.

### A3. Laporan — `report_monthly` RPC (lanjut ke Bagian B)

`report_monthly` harus mengembalikan pengeluaran per hari. Pengeluaran ada di tabel **`shifts`**, bukan `transactions`, jadi agregasi terpisah lalu join ke `days`.

```sql
-- di dalam report_monthly, tambah CTE:
shift_agg as (
  select
    (s.started_at at time zone 'Asia/Jakarta')::date as day,
    coalesce(sum(s.expense_warung), 0) as warung_expense,
    coalesce(sum(s.expense_konter), 0) as konter_expense
  from shifts s
  where s.started_at >= v_from and s.started_at < v_to
    and (v_bid is null or s.branch_id = v_bid)
  group by 1
)
-- returns table tambah: warung_expense numeric, konter_expense numeric
-- select ... left join shift_agg se on se.day = d.day
--   coalesce(se.warung_expense, 0), coalesce(se.konter_expense, 0)
```

Pakai `started_at::date` (Asia/Jakarta) sebagai hari shift, konsisten dgn transaksi yang `created_at`-nya dekat waktu shift. Update `returns table(...)` + `grant`. Simpan migration `017_report_monthly_expense.sql` (atau gabung ke 016 bila belum di-deploy). Regenerate types.

---

## Bagian B — Redesign Halaman Laporan (`apps/web/src/app/(admin)/reports/page.tsx`)

Masalah sekarang: satu tabel gabungan warung+konter campur, padat, bikin pusing. Target: **dua tabel terpisah** + ringkasan jelas + pengeluaran. apps/web = **Next.js 16** (baca `node_modules/next/dist/docs/` bila perlu). Patuhi konvensi UI WAJIB: dark cool-black, **sudut lancip (radius 0–2px)**, angka `tabular-nums`, label uppercase tracking lebar.

### B1. Tipe & data
- `apps/web/src/lib/report-xlsx.ts` → `DayRow`: tambah `warung_expense: number; konter_expense: number;`.
- Halaman: `report_monthly` sudah balikin field baru (A3). Hitung total: `totalWarungExpense`, `totalKonterExpense`.

### B2. Struktur halaman baru (saran layout)
1. **Kontrol bar** (bulan/tahun, margin, export) — pertahankan.
2. **KPI strip** — rapikan jadi 2 kelompok warna (warung vs konter) atau beri sekat. Tambah KPI:
   - Warung: Omset, Laba (margin%), **Belanja Warung**.
   - Konter: Omset, Bersih, **Belanja Konter**.
   - Gabungan: **Total Laba** (= laba warung + bersih konter), **Total Belanja**, **Estimasi Setoran** (= total omset − total belanja; beri tooltip "perkiraan kas yang disetor").
3. **Dua kartu tabel terpisah**, masing-masing dengan grup mingguan M1–M4 (pakai `weekOf` yang sudah ada):
   - **KARTU WARUNG** (aksen netral/amber): kolom `TGL · OMSET · TX · BELANJA`. Subtotal mingguan: SUM omset, **LABA {margin}%**, SUM belanja. Footer bulan: total omset, laba warung, total belanja.
   - **KARTU KONTER** (aksen emerald): kolom `TGL · OMSET · BERSIH · TX · BELANJA`. Subtotal mingguan: SUM omset, SUM bersih, SUM belanja. Footer: total omset, total bersih, total belanja.
   - Baris hari tanpa data tetap di-`opacity` rendah (pola lama). Belanja yang 0 tampil `—`.
4. **Rekap Kas** (collapsible) — pertahankan, tapi pre-fill `setoran`/dsb. **boleh** dibantu nilai dari Estimasi Setoran (opsional, jangan overwrite input user).

> Fokus keterbacaan: beri header kartu jelas ("WARUNG — KELONTONG", "KONTER — DIGITAL"), garis pemisah tegas, jarak antar grup minggu cukup. Hindari kolom mepet. Boleh sticky header tabel. Jangan pakai sudut rounded.

### B3. Export XLS (`report-xlsx.ts`)
- Sheet **RAPI**: tambah kolom `WARUNG BELANJA` dan `KONTER BELANJA`, plus baris total belanja & "ESTIMASI SETORAN". Sesuaikan `!cols` dan format angka (`NUM_FMT`) untuk kolom baru.
- Sheet **FORMAT-LAMA**: tambahkan baris belanja di blok ringkasan/rekap kas (jangan rombak total layout yang sudah dipakai user). Minimal: baris "BELANJA WARUNG" & "BELANJA KONTER" di area rekap.
- Hati-hati indeks kolom/baris saat menambah field (lihat loop format angka di `report-xlsx.ts`).

---

## Bagian C — Halaman Tracking Modal Konter (`/modal`)

### C1. Konsep (jelaskan juga ke user di UI)

Aset konter berpindah bentuk tapi nilainya kekal: **saldo dompet + stok voucher fisik (modal) + kas konter**. Tiap penjualan konter: dompet turun sebesar modal, kas naik sebesar harga jual → aset naik = laba. Jadi idealnya:

```
Aset konter sekarang  ==  Modal awal  +  Σ laba konter  +  Σ injeksi  −  Σ prive
```

Selisih dari persamaan itu = **uang yang bocor / tercampur / belum tercatat**.

- **Aset sekarang** = `Σ deposit_sources.balance` (otomatis) + **nilai stok voucher fisik** (input manual v1) + **kas konter** (input manual v1, mis. dari `closing_cash` shift terakhir; 0 kalau sudah disetor).
- **Modal awal (baseline)** = snapshot nilai modal pada tanggal mulai tracking (dicatat sekali, bisa di-set ulang).
- **Σ laba konter** = jumlah `(unit_price − unit_cost) × qty` transaksi konter `confirmed` sejak tanggal baseline.
- **Σ injeksi / Σ prive** = dari tabel `capital_movements`.

> Kalau kas konter disetor harian ke owner, catat setoran itu sebagai **prive** (atau biarkan kas_konter=0 dan anggap setoran=prive). Konsisten salah satu. Jelaskan di UI.

### C2. DB — migration `018_konter_capital.sql`

```sql
create type public.capital_kind as enum ('baseline','injeksi','prive','adjust');

create table public.capital_movements (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references public.branches (id),
  kind        public.capital_kind not null,
  amount      numeric(14,2) not null,          -- selalu positif; makna arah dari kind
  note        text,
  occurred_at timestamptz not null default now(),
  created_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now()
);
create index capital_movements_branch_idx on public.capital_movements (branch_id, occurred_at desc);

alter table public.capital_movements enable row level security;
-- SELECT: super-admin atau cabang sendiri (atau owner — lihat is_owner pola RPC)
create policy capital_sel on public.capital_movements for select
  using (public.is_super_admin() or branch_id = public.current_branch());
-- INSERT/DELETE: admin cabang sendiri / super-admin
create policy capital_ins on public.capital_movements for insert
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
create policy capital_del on public.capital_movements for delete
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
```

> Ikuti pola RLS persis seperti tabel lain (cek `003_rls_storage.sql` + migration RLS terbaru — nama helper `is_admin()`, `is_super_admin()`, `current_branch()` sudah ada).

**RPC overview** (`security definer`, guard `is_admin() or is_owner()`, terima `p_branch_id` opsional seperti RPC lain):

```sql
create or replace function public.konter_capital_overview(p_branch_id uuid default null)
returns table (
  modal_awal       numeric,
  modal_awal_date  timestamptz,
  aset_dompet      numeric,
  laba_konter      numeric,   -- sejak modal_awal_date
  total_injeksi    numeric,
  total_prive      numeric
)
language plpgsql stable security definer set search_path = public
as $$
declare v_bid uuid; v_base_at timestamptz; v_base_amt numeric;
begin
  if not (public.is_admin() or public.is_owner()) then raise exception 'Akses ditolak'; end if;
  v_bid := p_branch_id;
  if v_bid is null and not (public.is_super_admin() or public.is_owner()) then
    v_bid := public.current_branch();
  end if;

  select cm.amount, cm.occurred_at into v_base_amt, v_base_at
  from capital_movements cm
  where cm.kind = 'baseline' and (v_bid is null or cm.branch_id = v_bid)
  order by cm.occurred_at desc limit 1;

  return query
  select
    coalesce(v_base_amt, 0),
    v_base_at,
    coalesce((select sum(d.balance) from deposit_sources d
              where d.is_active and (v_bid is null or d.branch_id = v_bid)), 0),
    coalesce((select sum((ti.unit_price - ti.unit_cost) * ti.qty)
              from transaction_items ti
              join transactions t on t.id = ti.transaction_id
              where t.status = 'confirmed' and t.segment = 'konter'
                and (v_base_at is null or t.created_at >= v_base_at)
                and (v_bid is null or t.branch_id = v_bid)), 0),
    coalesce((select sum(cm.amount) from capital_movements cm
              where cm.kind = 'injeksi' and (v_bid is null or cm.branch_id = v_bid)
                and (v_base_at is null or cm.occurred_at >= v_base_at)), 0),
    coalesce((select sum(cm.amount) from capital_movements cm
              where cm.kind = 'prive' and (v_bid is null or cm.branch_id = v_bid)
                and (v_base_at is null or cm.occurred_at >= v_base_at)), 0);
end;
$$;
grant execute on function public.konter_capital_overview(uuid) to authenticated;
```

> Cek nama kolom `transaction_items` (`unit_price`, `unit_cost`, `qty`) sesuai skema — pola sama dipakai di `report_monthly` (`010_reports.sql`), aman dicontek. Verifikasi `deposit_sources` punya `branch_id` (ya, per CLAUDE.md).

Simpan salinan SQL, regenerate types, update `packages/shared`.

### C3. UI — `apps/web/src/app/(admin)/modal/page.tsx`

Client component, pola sama `reconciliation/page.tsx`: `useBranch()`, gate `if (!branchId) return;`, `.eq("branch_id", branchId)` + `branchId` di deps. Konvensi UI WAJIB. Susunan:

1. **Header** + tombol Refresh.
2. **Kartu Modal Awal**: tampil `modal_awal` + tanggal. Tombol **"Set / Perbarui Modal Awal"** → form (nominal + catatan) → insert `capital_movements(kind='baseline')`. Beri peringatan kecil: set ulang = baseline baru (laba dihitung ulang dari tanggal itu).
3. **Kartu Aset Konter Sekarang**:
   - Daftar dompet + saldo (dari `deposit_sources`, atau `aset_dompet` dari RPC). 
   - Input **Nilai Stok Voucher Fisik** (manual, `tabular-nums`).
   - Input **Kas Konter** (manual; hint: dari laci/closing shift, 0 kalau sudah disetor).
   - **Total Aset** = aset_dompet + voucher + kas.
4. **Kartu Rekonsiliasi** (paling penting):
   - `Modal seharusnya = modal_awal + laba_konter + total_injeksi − total_prive`.
   - `Selisih = Total Aset − Modal seharusnya`.
   - Banner hijau jika |selisih| kecil (≈0), merah jika ≠0 — pola warna seperti `SegmentCard`/reconciliation. Teks penjelas:
     - `> 0` → "Aset lebih besar dari seharusnya — ada pemasukan/laba belum tercatat."
     - `< 0` → "Aset lebih kecil — modal kemungkinan bocor / terpakai / tercampur, atau ada setoran belum dicatat sebagai prive."
   - Tampilkan rincian komponen (modal awal, laba, injeksi, prive, total aset) sebagai baris-baris biar transparan.
5. **Riwayat Gerakan Modal**: tabel `capital_movements` (tanggal, jenis badge, nominal, catatan) + tombol **"+ Tambah Modal (injeksi)"** dan **"− Ambil Laba (prive)"** → form insert. Boleh hapus baris (RLS delete admin).

> v1: nilai voucher & kas konter **manual** (tidak simpan ke DB) — cukup untuk cek harian. Auto-hitung nilai stok voucher dari `products` (mis. `Σ stock_qty × cost` untuk produk voucher fisik) = peningkatan opsional fase lanjut; butuh penanda produk konter (kolom/kategori) yang belum ada — **jangan** kerjakan tanpa diskusi.

### C4. Navigasi
Tambah item ke `NAV` di `apps/web/src/app/(admin)/layout.tsx`:
```ts
{ href: "/modal", label: "Modal Konter", icon: Wallet }, // import Wallet dari lucide-react
```
Letakkan dekat "Rekonsiliasi"/"Laporan". Pastikan tampil di sidebar desktop **dan** bottom-nav mobile (keduanya map dari `nav`).

---

## D. Catatan Teknis (jangan kena jebakan)

- **apps/web = Next.js 16** (breaking changes) — baca `node_modules/next/dist/docs/` sebelum tulis kode Next. **apps/mobile = Expo SDK 54** — baca docs versinya.
- **JANGAN jalankan/preview app mobile sendiri** — user test di HP-nya. Untuk web boleh `npm run web`.
- **JANGAN edit file non-ASCII via PowerShell `Set-Content`/`Get-Content`** (mojibake) — pakai tool Edit/Write.
- Operasi DB/Edge Function lewat **Supabase MCP**; tiap ubah skema → MCP **dan** salinan SQL di `supabase/migrations/`.
- Setelah tiap migration: `generate_typescript_types` → update `packages/shared/src/database.types.ts`. **Cek overload RPC** (`close_shift`) — collapse ke satu definisi param opsional bila ter-generate union (jebakan lama, lihat CLAUDE.md).
- `transactions.segment` NOT NULL; jangan insert transaksi mentah — sudah tidak relevan di sini (kita tidak buat transaksi), tapi ingat saat menyentuh data.
- Typecheck sebelum selesai: `cd apps/web && npx tsc --noEmit` dan `cd apps/mobile && npx tsc --noEmit`.
- Drop overload `close_shift` lama sebelum recreate (signature berubah) supaya pemanggilan tidak ambigu.

## E. Checklist Eksekusi

**Bagian A — Pengeluaran shift**
- [ ] Migration `016`: kolom `expense_konter`/`expense_warung` + `close_shift` 5-arg (drop overload lama, expected_cash dikurangi expense). Verifikasi vs definisi terdeploy.
- [ ] `generate_typescript_types` → update `packages/shared`; cek overload `close_shift` collapse.
- [ ] Mobile `end-shift.tsx`: 4 input (saldo akhir ×2 + pengeluaran ×2), kirim ke RPC, tampil "Pengeluaran" di ringkasan SegmentCard. `npx tsc --noEmit`.

**Bagian A3 + B — Laporan**
- [ ] Migration `017`: `report_monthly` balikin `warung_expense`/`konter_expense` (agregasi dari `shifts`).
- [ ] `report-xlsx.ts`: `DayRow` + kolom belanja di sheet RAPI & FORMAT-LAMA.
- [ ] Redesign `reports/page.tsx`: KPI dikelompokkan, **dua tabel terpisah** Warung & Konter, baris belanja, Estimasi Setoran. Konvensi UI WAJIB (lancip, tabular, uppercase).
- [ ] `npx tsc --noEmit` web bersih; cek tampilan via `npm run web`.

**Bagian C — Modal konter**
- [ ] Migration `018`: `capital_movements` + RLS + RPC `konter_capital_overview`.
- [ ] `generate_typescript_types` → update `packages/shared`.
- [ ] Halaman `/modal`: aset (dompet auto + voucher/kas manual), rekonsiliasi + banner selisih, riwayat + injeksi/prive, set baseline.
- [ ] Item nav "Modal Konter" di `(admin)/layout.tsx`.
- [ ] `npx tsc --noEmit` web bersih; uji satu siklus: set baseline → input aset → lihat selisih.

## F. Di Luar Scope (jangan dikerjakan tanpa diskusi)
- Auto-hitung nilai stok voucher fisik dari `products` (butuh penanda produk konter — belum ada).
- Akses owner ke `/modal` (v1 admin saja; tambah belakangan kalau diminta).
- Mengurangkan pengeluaran dari **laba** (sudah diputuskan: pengeluaran = cash-flow, bukan pengurang laba — modal sudah per-transaksi).
- Perubahan alur `start_shift` (saldo awal tetap 2 angka seperti sekarang).
