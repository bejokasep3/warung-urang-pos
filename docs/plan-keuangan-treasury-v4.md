# Implementation Plan v4 — Keuangan jadi Treasury Multi-Kantong + Buku Kas vs Laba + Hub Bertab

> **Dokumen handoff untuk Sonnet. Ini sumber kebenaran terbaru — menggantikan `plan-keuangan-laporan-v3.md` (v3 SUPERSEDED: idenya "dompet kas persisten" sudah diganti model treasury ini).**
> Wajib baca dulu `CLAUDE.md` (konvensi UI: dark cool-black, **sudut lancip 0–2px**, `tabular-nums`, label uppercase tracking lebar, `useBranch()` + gate `if (!branchId) return;` + `branchId` di deps).
> Operasi DB lewat **Supabase MCP** (`execute_sql` untuk lihat definisi RPC lama, `apply_migration`, `generate_typescript_types`) **dan** simpan salinan SQL di `supabase/migrations/`.
> **JANGAN ubah flow shift mobile** (user yang test di HP). Semua feeding kas terjadi di sisi RPC server — signature `start_shift`/`close_shift` TIDAK berubah, jadi mobile tidak perlu disentuh.

---

## 0. Konteks & keputusan terkunci (hasil diskusi panjang — JANGAN diubah tanpa tanya)

Bisnis = warung kelontong (fisik) + konter digital. Uang disimpan di **banyak kantong**. Masalah inti yang ditemukan:
1. **Aset konter di `/keuangan` pakai input manual** (voucher + tunai di localStorage) padahal datanya sudah ada. → harus otomatis.
2. **Laporan mencampur 2 jenis angka:** operator cuma input **tunai laci** tiap shift (arus kas), tapi laporan konter pakai **laba** (akrual, termasuk transaksi non-cash). Bentrok. → pisahkan **Buku Kas** vs **Laba**.
3. **3 kantong belum dimodelkan:** Brankas Warung, Brankas Konter, QRIS Warung. Sisanya sudah ada & otomatis.
4. Terlalu banyak menu → konsolidasi.

### Peta kantong (target model)
| Segment | Kantong | Sumber data | Status |
|---|---|---|---|
| Warung | **Laci Kasir** | shift open/close | ada (otomatis) |
| Warung | **Brankas Warung** | diturunkan dari shift (omset/belanja) + setoran | **BARU, auto** |
| Warung | **QRIS Warung** | input manual admin | **BARU, manual** |
| Konter | **E-money & Bank** (DANA/GoPay/SeaBank) | `deposit_sources` + webhook | ada (otomatis) |
| Konter | **Laci Kas Konter** | shift open/close | ada (otomatis) |
| Konter | **Brankas Konter** | shift + setoran + isi-e-money | **BARU, auto + 1 titik manual** |
| Konter | **Stok Voucher** (aset, bukan kas) | produk `category='voucher'` | ada (jadi otomatis) |

### Keputusan
- **D1.** Aset konter otomatis penuh; hapus input manual + localStorage. Voucher = `Σ(stock_qty × cost)` produk `lower(category)='voucher'`.
- **D2.** Pisahkan **Buku Kas** (arus tunai, bisa direkonsiliasi) dari **Laba** (P&L, ringkasan). Konter di laporan jadi cash-flow; laba jadi KPI terpisah, BUKAN baris ledger.
- **D3.** Model treasury penuh ("semua sekaligus") = tambah 3 kantong baru via **ledger akun + mutasi**.
- **D4.** Flow staff mobile TIDAK berubah. Brankas diturunkan dari angka yang operator sudah input (omset via selisih laci, belanja via expense) + setoran.
- **D5.** Konsolidasi: `/keuangan` jadi **hub bertab** — Saldo Live (peta treasury) · Cek Dompet (gabung Rekonsiliasi) · Laporan Bulanan (gabung Laporan). Hapus menu Rekonsiliasi & Laporan; Inventory ditautkan.
- **D6.** Transfer lintas-kantong didukung 2 cara: (a) admin input manual; (b) transaksi webhook di-reclass jadi topup/transfer (perluas mekanisme edit `pending_review` yang sudah ada).

### ⚠️ Asumsi flow fisik yang dipakai (FLAG ke user kalau ternyata beda — dia bilang mungkin perlu koreksi)
- **Belanja dibayar dari laci** → sudah tercermin di hitungan closing (konsisten dgn rumus `report_monthly`: `omset = closing − opening + expense`). Jadi belanja TIDAK jadi mutasi brankas terpisah.
- **Float laci tiap shift diambil dari brankas** saat buka, dan seluruh isi laci masuk brankas saat tutup. Efek bersih brankas per siklus shift = `closing − opening = omset − belanja`.
- **Setoran & isi e-money dibayar dari brankas** → mutasi keluar brankas eksplisit.

---

## FASE 1 — Fondasi ledger kas (DB) · migration `022_treasury.sql`

### 1.1 Tabel `cash_accounts` (1 baris per cabang per kantong kas)
```sql
create table public.cash_accounts (
  id         uuid primary key default gen_random_uuid(),
  branch_id  uuid not null references public.branches (id) on delete cascade,
  segment    text not null check (segment in ('warung','konter')),
  kind       text not null check (kind in ('laci','brankas','qris')),
  balance    numeric(14,2) not null default 0,
  is_active  boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (branch_id, segment, kind)
);
alter table public.cash_accounts enable row level security;
create policy cash_acc_sel on public.cash_accounts for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());
-- tulis HANYA via RPC security definer (di bawah). Tidak ada policy insert/update klien.
```
Kantong per cabang: `(warung,laci) (warung,brankas) (warung,qris) (konter,laci) (konter,brankas)`. **E-money tetap di `deposit_sources`** — JANGAN dipindah (dipakai `create_sale`, webhook, `products.deposit_source_id`, `konter_capital_overview`).

### 1.2 Tabel `cash_mutations` (jejak tiap gerakan; counter_account untuk transfer)
```sql
create table public.cash_mutations (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references public.cash_accounts (id) on delete cascade,
  branch_id       uuid not null references public.branches (id) on delete cascade,
  type            text not null,   -- 'shift_open'|'shift_close'|'setoran'|'isi_emoney'|'transfer'|'qris_in'|'qris_out'|'adjustment'
  amount          numeric(14,2) not null,         -- delta bertanda (+/-)
  balance_after   numeric(14,2) not null,
  counter_kind    text,            -- mis. transfer ke 'emoney:<deposit_source_id>' atau 'qris'
  ref_shift_id    uuid references public.shifts (id) on delete set null,
  note            text,
  created_by      uuid references public.profiles (id),
  created_at      timestamptz not null default now()
);
create index cash_mut_acc_idx on public.cash_mutations (account_id, created_at desc);
alter table public.cash_mutations enable row level security;
create policy cash_mut_sel on public.cash_mutations for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());
```

### 1.3 Seed + trigger cabang baru
```sql
insert into public.cash_accounts (branch_id, segment, kind)
select b.id, x.seg, x.knd from public.branches b
cross join (values ('warung','laci'),('warung','brankas'),('warung','qris'),
                   ('konter','laci'),('konter','brankas')) as x(seg,knd)
on conflict (branch_id, segment, kind) do nothing;

create or replace function public.seed_cash_accounts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.cash_accounts (branch_id, segment, kind) values
    (new.id,'warung','laci'),(new.id,'warung','brankas'),(new.id,'warung','qris'),
    (new.id,'konter','laci'),(new.id,'konter','brankas')
  on conflict do nothing;
  return new;
end; $$;
create trigger trg_seed_cash_accounts after insert on public.branches
  for each row execute function public.seed_cash_accounts();
```

### 1.4 Helper internal `_cash_move` (set/delta + catat mutasi)
```sql
create or replace function public._cash_move(
  p_branch uuid, p_segment text, p_kind text, p_delta numeric,
  p_type text, p_shift uuid default null, p_counter text default null, p_note text default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_acc cash_accounts%rowtype; v_new numeric;
begin
  select * into v_acc from public.cash_accounts
    where branch_id=p_branch and segment=p_segment and kind=p_kind for update;
  if not found then
    insert into public.cash_accounts(branch_id,segment,kind,balance)
      values (p_branch,p_segment,p_kind,0) returning * into v_acc;
  end if;
  v_new := v_acc.balance + p_delta;
  update public.cash_accounts set balance=v_new, updated_at=now() where id=v_acc.id;
  insert into public.cash_mutations(account_id,branch_id,type,amount,balance_after,counter_kind,ref_shift_id,note,created_by)
    values (v_acc.id,p_branch,p_type,p_delta,v_new,p_counter,p_shift,p_note,auth.uid());
  return v_new;
end; $$;
```

### 1.5 Feeding dari shift (ubah INTERNAL `start_shift` & `close_shift` — signature tetap)
Cari definisi terkini dulu (`execute_sql`: `select pg_get_functiondef(...)` atau lihat migration; `start_shift` terakhir punya param `p_opening_cash, p_opening_cash_warung, p_photo_path`; `close_shift` di `016`). Tambahkan di akhir body, sebelum `return`:

**`start_shift`** (ambil `v_branch := current_branch()` atau dari shift baru):
```sql
-- float laci diambil dari brankas
perform public._cash_move(v_branch,'konter','brankas', -p_opening_cash,        'shift_open', v_shift_id);
perform public._cash_move(v_branch,'konter','laci',    +p_opening_cash,        'shift_open', v_shift_id);
perform public._cash_move(v_branch,'warung','brankas', -p_opening_cash_warung, 'shift_open', v_shift_id);
perform public._cash_move(v_branch,'warung','laci',    +p_opening_cash_warung, 'shift_open', v_shift_id);
```
**`close_shift`** (setelah `update shifts ... returning * into v_shift`):
```sql
-- seluruh laci masuk brankas (laci -> 0). expense sudah tercermin di closing (dibayar dari laci).
perform public._cash_move(v_shift.branch_id,'konter','laci',    -v_shift.opening_cash,        'shift_close', v_shift.id);
perform public._cash_move(v_shift.branch_id,'konter','brankas', +v_shift.closing_cash,        'shift_close', v_shift.id);
perform public._cash_move(v_shift.branch_id,'warung','laci',    -v_shift.opening_cash_warung, 'shift_close', v_shift.id);
perform public._cash_move(v_shift.branch_id,'warung','brankas', +v_shift.closing_cash_warung, 'shift_close', v_shift.id);
```
> Catatan: laci di-set 0 saat close (mengasumsikan open menaikkan laci sebesar opening, close menurunkannya kembali). Brankas naik sebesar closing. Net brankas/siklus = `closing − opening`. `report_monthly` TIDAK diubah (tetap baca `shifts.opening_cash`/`closing_cash`). Pastikan `shifts.branch_id` tersedia — kalau belum, `select branch_id` dari profil staff/`current_branch()`.

### 1.6 Setoran → keluar brankas
`setoran` di-insert dari halaman Keuangan. Tambah trigger `after insert on setoran` (atau panggil `_cash_move` di RPC pembungkus) → `_cash_move(branch, segment, 'brankas', -amount, 'setoran')`. Hati-hati: kalau pakai trigger, pastikan idempoten & tidak dobel saat status berubah held→deposited (mutasi hanya saat insert, bukan update status).

### 1.7 RPC publik untuk gerakan manual
```sql
-- koreksi saldo kantong kas (mode 'set' = jadikan X, 'delta' = +/-)
create function public.adjust_cash(p_branch uuid, p_segment text, p_kind text, p_amount numeric, p_mode text default 'set', p_note text default null) returns numeric ...
-- isi e-money dari brankas konter: brankas konter -X, deposit_source +X (panggil adjust_deposit internal/insert deposit_mutation)
create function public.fund_emoney(p_source_id uuid, p_amount numeric, p_note text default null) returns void ...
-- transfer lintas-kantong umum: debit satu sisi, kredit sisi lain (kas↔kas, atau kas↔emoney, atau qris↔bank)
create function public.record_transfer(p_branch uuid, p_from text, p_to text, p_amount numeric, p_note text default null) returns void ...
--   p_from/p_to format: 'cash:warung:qris' | 'cash:konter:brankas' | 'emoney:<deposit_source_id>'
-- qris masuk/keluar manual:
create function public.adjust_qris(p_branch uuid, p_amount numeric, p_type text, p_note text default null) returns numeric ...  -- type 'qris_in'|'qris_out'
```
Semua **guard** `is_admin()` + cek cabang (`is_super_admin() or v_bid=current_branch()`), `grant execute ... to authenticated`. Pola ikut `adjust_deposit`.

### 1.8 RPC `treasury_overview(p_branch_id)` — sumber tab Saldo Live
Return per-kantong + total per segmen + total aset. Satu RPC, `security definer`, guard `is_admin() or is_owner()`, dukung `p_branch_id` null (global super-admin/owner). Kira-kira return rows `(segment, kind, label, balance)` plus e-money (sum `deposit_sources`) + voucher (`Σ stock_qty*cost` kategori voucher). Klien yang menjumlahkan, atau sediakan kolom agregat.

### 1.9 Perluas `konter_capital_overview` (untuk blok rekonsiliasi modal)
Tambah kolom `aset_voucher` (`Σ stock_qty*cost` kategori voucher) & `aset_tunai` (`Σ balance` cash_accounts konter laci+brankas) di **akhir** `returns table`. Update math `saldoKonterLive`. **Pertahankan** `aset_dompet`, `laba_konter`, dst.

### 1.10 Types
`generate_typescript_types` → update `packages/shared/src/database.types.ts`. **Cek overload** RPC yang berubah (`konter_capital_overview`, dll) — collapse jadi satu definisi param opsional (aturan CLAUDE.md). `cash_accounts`/`cash_mutations` ikut ter-generate.

**Simpan** semua SQL Fase 1 ke `supabase/migrations/022_treasury.sql`.

---

## FASE 2 — `/keuangan` jadi hub treasury bertab (web)

File: `apps/web/src/app/(admin)/keuangan/page.tsx` (boleh pecah ke sub-komponen di folder `keuangan/`).

### 2.1 Shell tab
State `tab: "live" | "cek" | "laporan"` (default `live`). Bar tab gaya lancip (border bawah emerald aktif). Header "Keuangan" + Refresh. Mobile: tab scroll horizontal.

### 2.2 Tab **Saldo Live** = peta treasury (INTI)
Ganti 2-kartu lama. Tampilkan **semua kantong** dari `treasury_overview`, dikelompokkan Warung / Konter, plus **Total Aset**.
- **Warung:** Laci · Brankas · QRIS → subtotal.
- **Konter:** E-money & Bank · Laci · Brankas · Stok Voucher → subtotal.
- **HAPUS** input manual voucher/tunai + localStorage (`loadLS`/`lsKey`/2 `<Input>`/2 `useEffect`). Semua read-only + badge `(otomatis)`.
- Pertahankan **3 metrik penarikan bulan ini** (Laba / Sudah Ditarik / Bisa Ditarik) per segmen + form Tarik Setoran + log penarikan (tetap insert `setoran`; trigger 1.6 yang potong brankas).
- Pertahankan blok **Rekonsiliasi Modal Konter** + injeksi + riwayat modal (boleh jadi collapsible default-tutup biar lega).
- Aksi: **Tarik setoran**, **Koreksi kas** (`adjust_cash`), **Isi e-money** (`fund_emoney`, dropdown sumber=Brankas Konter), **Transfer** (`record_transfer`), **QRIS in/out** (`adjust_qris`).

### 2.3 Tab **Cek Dompet** (gabung halaman Rekonsiliasi)
Pindahkan isi `reconciliation/page.tsx`. Cek aktual-vs-POS untuk `deposit_sources` **dan** tiap kantong kas (`cash_accounts`). Tombol "Terapkan" di baris kas → `adjust_cash(...,'set')` biar selisih bisa langsung dibetulkan (nilai tambah vs Rekonsiliasi lama yang cuma hitung di kepala).

### 2.4 Tab **Laporan Bulanan** (gabung halaman Laporan)
Pindahkan isi `reports/page.tsx` apa adanya untuk sekarang (buku kas 5-kolom, KPI, export XLS, margin). Penyesuaian kas-vs-laba ada di **Fase 3** — di fase ini cukup pindah lokasi, fungsi tetap. Pertahankan `report-xlsx.ts`.

### 2.5 Hapus route lama + nav + tautkan Inventory
- Hapus folder `(admin)/reconciliation/` & `(admin)/reports/` (default: hapus; kalau mau aman dari bookmark, redirect ke `/keuangan?tab=...` — konfirmasi kalau ragu).
- `(admin)/layout.tsx`: buang item nav `Rekonsiliasi` (`Scale`) & `Laporan` (`FileBarChart`). Grep pastikan tak ada `Link`/`push` ke `/reports` atau `/reconciliation` tersisa.
- `(admin)/inventory/page.tsx`: tambah `<Link href="/keuangan">` kecil "Lihat ringkasan & cek saldo → Keuangan". Fungsi top-up tetap di Inventory.

---

## FASE 3 — Laporan: pisahkan Buku Kas vs Laba (D2)

File: `reports/page.tsx` (kini tab di Keuangan) + `report-xlsx.ts`.
- **Warung** sudah cash-based → pertahankan buku kas 5 kolom (TGL/SALDO AWAL/PEMASUKAN/PENGELUARAN/SALDO AKHIR), rekonsiliasi ke kas fisik.
- **Konter** → ganti ledger dari profit-based jadi **cash-flow**: pemasukan/pengeluaran = arus tunai konter (agregasi `cash_mutations` konter per hari, atau RPC baru `cash_book_monthly(year,month,branch,segment)` membaca `cash_mutations`). Saldo akhir = saldo kas konter berjalan.
- **Laba** (warung omset×margin; konter `Σ(price−cost)·qty`) → tampilkan sebagai **KPI/strip ringkasan terpisah**, BUKAN baris ledger. Pertahankan strip "Total Laba" + Uang Transit.
- Export XLS selaraskan. Typecheck bersih; `DayRow` sinkron.
> Kalau butuh RPC baru `cash_book_monthly`, buat di migration `023`. Jangan ubah `report_monthly` yang dipakai warung & owner.

---

## FASE 4 — Transfer via webhook (D6)

Perluas mekanisme edit transaksi `pending_review`/`webhook` di `transactions/page.tsx` (RLS & RPC `014_resolve_pending_as_deposit` sudah ada untuk "jadikan topup deposit"). Tambah opsi: jadikan **transfer/topup e-money** dgn sumber dana terpilih (mis. dari QRIS/bank) → panggil `record_transfer`/`fund_emoney`, transaksi ditandai bukan-omset. Tujuan: notif transfer yang masuk webhook tidak salah terhitung sebagai laba.

---

## UI/UX (poin awal user #1 — kerjakan menyatu dgn Fase 2/3, bukan ronde terpisah)
- Kurangi kepadatan: dengan tab + aset otomatis (read-only) + collapsible utk blok rekonsiliasi/riwayat, kartu jadi lega.
- Peta treasury: kelompokkan warung (amber) / konter (emerald), angka `tabular-nums`, total aset menonjol. Badge per kantong: `(otomatis)` vs `(manual)`.
- Empty state ramah: voucher 0 → "Belum ada stok voucher · atur di Inventory"; QRIS 0 → "Belum ada catatan QRIS".
- Mobile: hub + tab enak di HP (kartu menumpuk, tab scroll). Test via preview web (`npm run web` + preview tools). **JANGAN preview mobile.**

---

## Checklist
**Fase 1 (DB)**
- [ ] `cash_accounts` + `cash_mutations` + RLS + seed + trigger cabang baru.
- [ ] `_cash_move`; feed `start_shift`/`close_shift` (signature TETAP); setoran→brankas; `adjust_cash`/`fund_emoney`/`record_transfer`/`adjust_qris`.
- [ ] `treasury_overview`; `konter_capital_overview` + `aset_voucher`/`aset_tunai`.
- [ ] `generate_typescript_types`; collapse overload; salinan `022_treasury.sql`.
**Fase 2 (Hub web)**
- [ ] 3 tab; peta treasury; hapus input manual+localStorage; aksi koreksi/isi-emoney/transfer/qris.
- [ ] Rekonsiliasi & Laporan jadi tab; hapus route+nav; Inventory ditautkan.
- [ ] `cd apps/web && npx tsc --noEmit` bersih + cek preview (desktop & mobile width).
**Fase 3 (Laporan)**
- [ ] Konter jadi cash-flow; laba jadi ringkasan terpisah; export selaras; typecheck bersih.
**Fase 4 (Webhook)**
- [ ] Edit transaksi webhook → transfer/topup e-money.

## Jebakan
- **apps/web = Next.js 16** (breaking) — baca `node_modules/next/dist/docs/` bila perlu.
- **Mobile TIDAK disentuh** (flow staff dikunci user). Semua feeding di RPC server.
- **JANGAN edit file non-ASCII via PowerShell Set-Content/Get-Content** (mojibake) — pakai Edit/Write.
- `formatIDR` dari `@pos-kita/shared`. `useBranch()` + gate + `branchId` di deps; super-admin sertakan `branch_id`.
- RPC `security definer` jaga guard `is_admin()/is_owner()`; `p_branch_id` null = global (super-admin/owner).
- Asumsi flow fisik (belanja-dari-laci, float-dari-brankas) di §0 — **kalau user koreksi, sesuaikan HANYA blok feeding §1.5/1.6**, sisanya tetap.
- E-money **tetap** di `deposit_sources` — jangan migrasikan ke `cash_accounts` (risiko ke `create_sale`/webhook/`products`).
- Setoran→brankas: jaga jangan dobel saat status held→deposited (mutasi hanya saat insert).
- Kerjakan **berurutan fase**; kalau butuh ubah `report_monthly`/signature shift/`deposit_sources`, **berhenti & konfirmasi**.
