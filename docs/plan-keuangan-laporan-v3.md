> ⛔ **SUPERSEDED oleh `docs/plan-keuangan-treasury-v4.md`.** Ide "dompet kas persisten" di v3 sudah dibuang dan diganti model treasury multi-kantong. Jangan kerjakan v3 — pakai v4.

# Implementation Plan v3 — Keuangan jadi Hub + Aset Konter Otomatis + Dompet Kas Persisten

> Dokumen handoff untuk **Sonnet**. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi UI WAJIB: dark cool-black, **sudut lancip 0–2px**, `tabular-nums`,
> label uppercase tracking lebar, pakai `useBranch()` + gate `if (!branchId) return;` + `branchId` di deps).
> Lanjutan dari `docs/plan-keuangan-laporan-v2.md` (sudah selesai: `/keuangan` 2 kartu, Laporan 5-kolom buku kas).
> **Operasi DB lewat Supabase MCP** (`apply_migration`, `execute_sql`, `generate_typescript_types`) **dan** simpan salinan SQL di `supabase/migrations/`.

---

## 0. Latar belakang & keputusan terkunci (hasil tanya-jawab user — JANGAN diubah tanpa tanya)

**Akar masalah yang ditemukan:** aset konter di `/keuangan` pakai **input manual (localStorage)** untuk "Stok Voucher" & "Tunai Laci", padahal datanya sudah ada:
- Kartu **Warung** sudah ambil kas otomatis dari shift (`closing_cash_warung`), tapi kartu **Konter tidak** — query `load()` di `keuangan/page.tsx` hanya ambil `*_warung`, padahal shift juga simpan kas konter (`opening_cash`/`closing_cash`).
- Voucher = produk `category = 'voucher'` (free-text, sudah ada di data) — bisa dihitung `Σ(stock_qty × cost)`. Belum diisi = otomatis 0 (bersih).

**3 keputusan user:**
1. **Aset konter otomatis penuh.** Hapus input manual + localStorage. Tunai laci konter & saldo warung ← **dompet kas persisten** (lihat #3). Stok voucher ← `Σ(stock_qty × cost)` produk kategori `voucher` (pakai **modal/cost**, bukan harga jual).
2. **Konsolidasi halaman.** `/keuangan` jadi **hub bertab**: **Saldo Live** + **Cek Dompet** (gabung halaman Rekonsiliasi) + **Laporan Bulanan** (gabung halaman Laporan). Hapus menu `Rekonsiliasi` & `Laporan` dari nav. Bagian "kelola dompet" di `/inventory` **ditautkan** ke Keuangan (cross-link, bukan dipindah penuh).
3. **Dompet kas persisten.** Tambah entitas **kas warung** & **kas konter** per cabang dengan **saldo berjalan + carry-over** (opening shift berikutnya = closing shift sebelumnya, auto-prefill di mobile). Butuh migration + sentuh flow shift mobile.

> ⚠️ Karena #3 dipilih, **dompet kas jadi satu-satunya sumber "tunai/saldo kas"** di Keuangan (bukan baca mentah baris shift). Shift tetap menulis `opening_cash`/`closing_cash` seperti sekarang (supaya `report_monthly` TIDAK perlu diubah), tapi juga meng-update saldo dompet kas.

---

## BAGIAN A — DB: dompet kas persisten + aset otomatis (migration `022_cash_accounts.sql`)

### A1. Tabel `cash_accounts` (saldo kas berjalan, 1 baris per cabang per segmen)
```sql
create table public.cash_accounts (
  id         uuid primary key default gen_random_uuid(),
  branch_id  uuid not null references public.branches (id) on delete cascade,
  segment    text not null check (segment in ('warung','konter')),
  balance    numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  unique (branch_id, segment)
);
alter table public.cash_accounts enable row level security;
create policy cash_acc_sel on public.cash_accounts for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());
-- tulis hanya lewat RPC security definer (lihat A3/A4); tidak perlu policy insert/update untuk klien.
```

### A2. Tabel `cash_mutations` (jejak tiap perubahan — mirror `deposit_mutations`)
```sql
create table public.cash_mutations (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.cash_accounts (id) on delete cascade,
  branch_id     uuid not null references public.branches (id) on delete cascade,
  segment       text not null,
  type          text not null,        -- 'shift_open' | 'shift_close' | 'adjustment'
  amount        numeric(14,2) not null,   -- delta bertanda (+/-)
  balance_after numeric(14,2) not null,
  shift_id      uuid references public.shifts (id) on delete set null,
  note          text,
  created_by    uuid references public.profiles (id),
  created_at    timestamptz not null default now()
);
create index cash_mut_acc_idx on public.cash_mutations (account_id, created_at desc);
alter table public.cash_mutations enable row level security;
create policy cash_mut_sel on public.cash_mutations for select
  using (public.is_super_admin() or public.is_owner() or branch_id = public.current_branch());
```

### A3. Seed + auto-buat baris saat cabang baru
```sql
-- backfill cabang yang sudah ada
insert into public.cash_accounts (branch_id, segment)
select b.id, s.seg from public.branches b
cross join (values ('warung'),('konter')) as s(seg)
on conflict (branch_id, segment) do nothing;

-- trigger: cabang baru → 2 baris kas
create or replace function public.seed_cash_accounts() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.cash_accounts (branch_id, segment)
  values (new.id, 'warung'), (new.id, 'konter')
  on conflict (branch_id, segment) do nothing;
  return new;
end; $$;
create trigger trg_seed_cash_accounts after insert on public.branches
  for each row execute function public.seed_cash_accounts();
```

### A4. Helper internal: set saldo kas + catat mutasi
Buat fungsi internal yang dipakai start/close shift & adjust:
```sql
create or replace function public._set_cash_balance(
  p_branch_id uuid, p_segment text, p_new_balance numeric,
  p_type text, p_shift_id uuid default null, p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_acc cash_accounts%rowtype; v_delta numeric;
begin
  select * into v_acc from public.cash_accounts
    where branch_id = p_branch_id and segment = p_segment for update;
  if not found then
    insert into public.cash_accounts (branch_id, segment, balance)
      values (p_branch_id, p_segment, p_new_balance) returning * into v_acc;
    v_delta := p_new_balance;
  else
    v_delta := p_new_balance - v_acc.balance;
    update public.cash_accounts set balance = p_new_balance, updated_at = now()
      where id = v_acc.id;
  end if;
  insert into public.cash_mutations (account_id, branch_id, segment, type, amount, balance_after, shift_id, note, created_by)
    values (v_acc.id, p_branch_id, p_segment, p_type, v_delta, p_new_balance, p_shift_id, p_note, auth.uid());
end; $$;
```

### A5. Integrasi `start_shift` & `close_shift`
**Tujuan:** kas berjalan = hasil hitung fisik terakhir (opening saat buka, closing saat tutup). Carry-over = mobile mem-_prefill_ opening dari `cash_accounts.balance`.

- **`start_shift`** (cari definisi sekarang via `execute_sql` / migration lama — kemungkinan di `002` atau `006`/`016`): setelah insert shift, panggil:
  ```sql
  perform public._set_cash_balance(v_shift.branch_id, 'konter', p_opening_cash,        'shift_open', v_shift.id);
  perform public._set_cash_balance(v_shift.branch_id, 'warung', p_opening_cash_warung, 'shift_open', v_shift.id);
  ```
  (Signature & param TIDAK berubah; ambil `branch_id` dari row shift yang baru dibuat / `current_branch()`.)
- **`close_shift`** (di `016_shift_expenses.sql`): setelah `update shifts ... returning * into v_shift`, tambahkan:
  ```sql
  perform public._set_cash_balance(v_shift.branch_id, 'konter', p_closing_cash,        'shift_close', v_shift.id);
  perform public._set_cash_balance(v_shift.branch_id, 'warung', p_closing_cash_warung, 'shift_close', v_shift.id);
  ```
  > `report_monthly` TIDAK diubah (tetap baca `shifts.opening_cash`/`closing_cash`). Dompet kas hanya cermin persisten + carry-over.

### A6. RPC `adjust_cash` (koreksi manual saldo kas dari web)
Mirror `adjust_deposit`. Dipakai di tab "Cek Dompet" / "Saldo Live" untuk koreksi miscount tanpa input manual permanen.
```sql
create or replace function public.adjust_cash(
  p_branch_id uuid, p_segment text, p_amount numeric,
  p_mode text default 'set', p_note text default null   -- 'set' = saldo jadi p_amount; 'delta' = tambah/kurang
) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_bid uuid; v_cur numeric; v_new numeric;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  v_bid := coalesce(p_branch_id, public.current_branch());
  if not (public.is_super_admin() or v_bid = public.current_branch()) then
    raise exception 'Bukan cabang Anda';
  end if;
  select balance into v_cur from public.cash_accounts where branch_id = v_bid and segment = p_segment;
  v_new := case when p_mode = 'delta' then coalesce(v_cur,0) + p_amount else p_amount end;
  perform public._set_cash_balance(v_bid, p_segment, v_new, 'adjustment', null, p_note);
  return v_new;
end; $$;
grant execute on function public.adjust_cash(uuid, text, numeric, text, text) to authenticated;
```

### A7. Perluas `konter_capital_overview` → tambah `aset_voucher` & `aset_tunai`
Tambahkan 2 kolom di `returns table` (di akhir, supaya tipe lama tidak kacau) dan 2 subquery:
```sql
-- aset_voucher: Σ(stock_qty × cost) produk kategori 'voucher'
coalesce((
  select sum(coalesce(p.stock_qty,0) * p.cost) from products p
  where p.is_active and lower(coalesce(p.category,'')) = 'voucher'
    and (v_bid is null or p.branch_id = v_bid)
), 0),
-- aset_tunai: saldo dompet kas konter
coalesce((
  select sum(c.balance) from cash_accounts c
  where c.segment = 'konter' and (v_bid is null or c.branch_id = v_bid)
), 0)
```
> Update tipe di `packages/shared/src/database.types.ts` lewat `generate_typescript_types`. **Cek overload** `konter_capital_overview` — kalau muncul 2 definisi, collapse jadi satu (lihat aturan di CLAUDE.md).

### A8. (opsional di RPC, boleh juga query langsung) saldo kas warung
Keuangan butuh saldo kas **warung** live juga. Boleh `supabase().from("cash_accounts").select("segment,balance").eq("branch_id", branchId)` langsung (RLS sudah izinkan select). **Tidak perlu RPC khusus.**

**Simpan SQL** ke `supabase/migrations/022_cash_accounts.sql` (gabungan A1–A7) sebagai salinan referensi.

---

## BAGIAN B — Mobile: carry-over kas (user yang test di HP — JANGAN preview sendiri)

File: `apps/mobile/src/app/opening-cash.tsx`, `apps/mobile/src/app/end-shift.tsx`.

### B1. `opening-cash.tsx` — prefill opening dari saldo kas terakhir
- Saat mount, fetch `cash_accounts` cabang staff (lewat `current_branch()` di RLS — cukup `supabase.from("cash_accounts").select("segment,balance")`), set `konter`/`warung` awal = `String(balance)` (kalau > 0).
- Ubah subtitle jadi mis. *"Saldo bawaan dari shift terakhir. Sesuaikan dengan hitungan fisik laci."*
- Sisanya tetap (NumPad, `start_shift`). Staff boleh ubah angka → itu jadi opening + tercatat sebagai mutasi `shift_open` (selisih dgn saldo lama = recount variance, tersimpan otomatis).

### B2. `end-shift.tsx` — tidak wajib berubah
Sudah panggil `close_shift` dgn closing count; RPC yang update kas. Boleh tambah baris kecil "kas tercatat → carry ke shift berikutnya" di kartu hasil (opsional, kosmetik). **Jangan ubah** logika variance.

> Tipe `cash_accounts` ikut ter-generate di `@pos-kita/shared` (dipakai web & mobile). Pastikan `generate_typescript_types` dijalankan sebelum tulis kode TS yang menyentuh tabel ini.

---

## BAGIAN C — Web: `/keuangan` jadi hub bertab

File utama: `apps/web/src/app/(admin)/keuangan/page.tsx`. Boleh pecah ke sub-komponen/file di folder `keuangan/`.

### C0. Shell tab
Tambah state `tab: "live" | "cek" | "laporan"` (default `"live"`). Bar tab gaya lancip (border bawah emerald untuk aktif, mirip pola nav sidebar). Header "Keuangan" + tombol Refresh tetap di atas. Mobile: tab scroll horizontal.

### C1. Tab **Saldo Live** (rombak kartu konter — INI inti perbaikan)
Pertahankan struktur 2 kartu (Warung kiri / Konter kanan), TAPI:

**Kartu Warung:**
- Saldo headline = `cash_accounts(warung).balance` (ganti dari `lastShift.closing_cash_warung`). Label "Kas Warung (live)".
- 3 metrik bulan ini (Laba / Sudah Ditarik / Bisa Ditarik) **tetap** seperti sekarang.
- Form tarik setoran warung + log **tetap**.

**Kartu Konter — HAPUS input manual voucher & tunai. Semua otomatis:**
- Saldo headline = `aset_dompet + aset_voucher + aset_tunai` (semua dari `konter_capital_overview`).
- Rincian (read-only, `AssetRow`, semua badge `(otomatis)`):
  - **Saldo Dompet** = `aset_dompet`
  - **Stok Voucher** = `aset_voucher` (kalau 0, tampilkan "Rp 0" + hint kecil "atur stok di Inventory")
  - **Tunai Laci** = `aset_tunai` (dompet kas konter)
- **HAPUS** state `voucher`/`tunai`, `loadLS`/`lsKey`, kedua `<Input>` manual, dan kedua `useEffect` localStorage.
- 3 metrik tarik konter + log + rekonsiliasi modal + injeksi + riwayat modal **tetap**.
- Catatan: `saldoKonterLive` sekarang sepenuhnya dari overview → `selisihModal`/`selisihRekon` jadi akurat tanpa input manual.

**Tombol koreksi kas (kecil):** di tiap kartu, link/tombol "Koreksi kas" → form mini panggil `adjust_cash(branchId, segment, nominal, 'set', note)` lalu `load()`. (Pengganti satu-satunya input manual lama, tapi event-based + tercatat di `cash_mutations`.)

### C2. Tab **Cek Dompet** (gabung halaman Rekonsiliasi)
Pindahkan isi `reconciliation/page.tsx` ke sini sebagai komponen. Cek aktual-vs-POS untuk `deposit_sources` (digital) **dan** tambahkan baris untuk **dompet kas** warung/konter (saldo POS = `cash_accounts.balance`, input aktual, selisih). Tombol "Terapkan ke kas" pada baris kas → `adjust_cash(..., 'set', ...)` biar selisih bisa langsung dibetulkan (nilai tambah vs Rekonsiliasi lama yang cuma hitung di kepala).

### C3. Tab **Laporan Bulanan** (gabung halaman Laporan)
Pindahkan isi `reports/page.tsx` apa adanya ke komponen tab (buku kas 5-kolom, KPI, export XLS, margin, rekap kas). Fungsionalitas **tidak berubah** — hanya pindah lokasi. Pertahankan `report-xlsx.ts`.

> Boleh refactor: jadikan `reports/page.tsx` & `reconciliation/page.tsx` meng-export komponen yang di-_render_ Keuangan, lalu hapus route folder-nya (lihat C4). Pilih cara paling sedikit duplikasi; yang penting typecheck bersih & tidak ada dead route.

### C4. Hapus route lama + bersihkan nav
- Hapus folder `apps/web/src/app/(admin)/reconciliation/` & `apps/web/src/app/(admin)/reports/` (atau ubah jadi redirect ke `/keuangan?tab=...` kalau mau aman dari bookmark — **default: hapus**, konfirmasi kalau ragu).
- `apps/web/src/app/(admin)/layout.tsx`: hapus item nav `Rekonsiliasi` (`Scale`) & `Laporan` (`FileBarChart`) dari `NAV`. Sisakan `Keuangan` (`Wallet`). Grep pastikan tak ada `Link`/`router.push` ke `/reports` atau `/reconciliation` yang tertinggal.

### C5. Inventory ditautkan
`apps/web/src/app/(admin)/inventory/page.tsx`: di Card "Saldo Deposit (produk digital)", tambah link kecil "Lihat ringkasan & cek saldo → Keuangan" (`<Link href="/keuangan">`). **Tidak** memindahkan fungsi top-up (tetap di Inventory). Tujuan: user tahu dua tempat ini terhubung.

---

## BAGIAN D — UI/UX polish (keputusan user #1 awal: "perbaiki UI/UX")

Terapkan sambil mengerjakan C (jangan jadi ronde terpisah):
1. **Kurangi kepadatan kartu konter** — sekarang menumpuk saldo+rincian+3metrik+form+log+rekonsiliasi+injeksi+riwayat dalam 1 kolom sempit. Dengan tab + aset otomatis (rincian jadi 3 baris read-only), kartu jadi lebih lega. Pertimbangkan **collapsible** untuk blok "Rekonsiliasi Modal Konter" + "Riwayat Modal" (default tertutup) — pakai pola `<button>` + `ChevronDown/Up` yang sudah ada di reports.
2. **Hierarki angka:** headline saldo besar (sudah `text-2xl`), metrik sekunder lebih kecil — pertahankan tabular-nums. Pastikan kontras label `[9px]`/`[10px]` tetap kebaca (≥ `text-zinc-500`).
3. **Konsistensi warna segmen:** warung = amber, konter = emerald (sudah ada) — pakai juga di bar tab & badge.
4. **Empty states** ramah: voucher 0 → "Belum ada stok voucher · atur di Inventory"; kas 0 → "Belum ada shift tercatat".
5. **Mobile:** hub + tab harus enak di HP (kartu menumpuk, tab bisa di-scroll). Test via preview web (`npm run web`).

---

## E. Checklist eksekusi

**A — DB (migration 022 + RPC)**
- [ ] `cash_accounts` + `cash_mutations` + RLS + seed + trigger.
- [ ] `_set_cash_balance` helper; `adjust_cash` RPC (grant authenticated).
- [ ] `start_shift` & `close_shift` panggil `_set_cash_balance` (signature tetap).
- [ ] `konter_capital_overview` + `aset_voucher` + `aset_tunai` (kolom di akhir).
- [ ] `generate_typescript_types` → update `packages/shared/src/database.types.ts`; collapse overload bila ada.
- [ ] Salinan SQL di `supabase/migrations/022_cash_accounts.sql`.

**B — Mobile**
- [ ] `opening-cash.tsx`: prefill opening dari `cash_accounts`; subtitle diperbarui.
- [ ] `cd apps/mobile && npx tsc --noEmit` bersih. (JANGAN jalankan Expo — user test di HP.)

**C — Web**
- [ ] `/keuangan` hub 3 tab (Saldo Live / Cek Dompet / Laporan Bulanan).
- [ ] Kartu konter: hapus input manual + localStorage; aset 100% dari RPC.
- [ ] Tombol "Koreksi kas" → `adjust_cash`.
- [ ] Rekonsiliasi & Laporan dipindah jadi tab; route lama dihapus; nav dibersihkan; Inventory ditautkan.
- [ ] `cd apps/web && npx tsc --noEmit` bersih + cek tampilan via preview (desktop & mobile width).

## F. Jebakan / catatan
- **apps/web = Next.js 16** (breaking changes) — baca `node_modules/next/dist/docs/` bila perlu (App Router, searchParams, dll).
- **JANGAN preview app mobile** — user test di HP. Web boleh pakai preview tools.
- **JANGAN edit file non-ASCII via PowerShell Set-Content/Get-Content** (mojibake) — pakai Edit/Write.
- `formatIDR` dari `@pos-kita/shared`. `useBranch()` + gate `if (!branchId) return;` + `branchId` di deps; super-admin sertakan `branch_id` saat tulis.
- `konter_capital_overview` & `report_monthly` `security definer` dgn guard `is_admin() or is_owner()` — pertahankan saat edit.
- Voucher dihitung pakai **cost** (modal), match `lower(category)='voucher'`. Kalau user punya kategori voucher dgn nama beda, sesuaikan (atau ganti ke `like '%voucher%'` — konfirmasi bila ragu).
- **Carry-over ≠ buang recount.** Opening tetap bisa diubah staff; selisih opening vs saldo lama tersimpan sebagai mutasi `shift_open` (jejak audit).
- Kalau di tengah jalan butuh ubah `report_monthly` atau signature `start_shift`/`close_shift`, **berhenti & konfirmasi** dulu — desain ini sengaja menghindarinya.
```
