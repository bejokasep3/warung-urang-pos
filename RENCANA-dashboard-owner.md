# Rencana Implementasi — Dashboard Owner + Global View Admin

> Dokumen tugas untuk dieksekusi (mis. oleh model Sonnet). Ditulis se-eksplisit mungkin: ikuti
> urutan FASE. Jangan improvisasi skema/RLS di luar yang tertulis. Semua UI Bahasa Indonesia,
> tema dark "cool black" sudut LANCIP (radius 0–2px), angka monospace tabular, label uppercase.
> Patuhi `CLAUDE.md` (Next.js 16 — baca `node_modules/next/dist/docs/` bila ragu).

## 0. Ringkasan tujuan

Dua fitur:

1. **Dashboard Owner** — role baru `owner` (read-only, lintas cabang). Login owner langsung
   mendarat di `/owner`: satu halaman laporan global yang **langsung terpampang tanpa perlu
   klik** (pendapatan bulan ini, rata-rata omset, split warung/konter, performa per warung).
   Boleh klik kartu warung hanya untuk **drill-down detail** cabang itu.

2. **Global View di panel Admin** — super-admin (admin + `branch_id NULL`) saat ini hanya bisa
   pilih 1 cabang. Tambah mode **Global** di halaman Dashboard admin: agregat semua cabang +
   detail operasional (saldo dompet per cabang, shift aktif lintas cabang, leaderboard global,
   pending review per cabang).

### Keputusan arsitektur (WAJIB diikuti)

- Role `owner` **read-only** & global (`branch_id = NULL`). Owner **tidak** menyentuh tabel
  mentah; semua datanya lewat **RPC `security definer`**. → tidak perlu ubah RLS tabel sama sekali.
- 3 RPC laporan (`revenue_series`, `segment_summary`, `shift_leaderboard`) **diubah** dari
  `security invoker` → `security definer` + guard `is_admin() OR is_owner()`. Aman karena hanya
  dipakai web admin dashboard (mobile TIDAK memakainya — sudah diverifikasi).
- RPC baru `branch_overview(p_from, p_to)` = 1 query rollup per cabang. Dipakai oleh **kedua**
  dashboard (owner & admin-global). Hindari N+1.
- Admin Global View **tidak** mengubah arti `branchId` di `BranchProvider` (agar halaman lain —
  produk/inventory/staff/transaksi — tidak rusak). Mode Global cuma toggle lokal di halaman
  Dashboard, hanya muncul untuk super-admin.

---

## FASE 1 — Database (via Supabase MCP)

> Tiap langkah `apply_migration` = 1 migration terpisah (penting untuk enum). Setelah semua
> migration sukses, **simpan salinan SQL** di `supabase/migrations/` (lihat penamaan di tiap step),
> lalu jalankan `generate_typescript_types` dan timpa `packages/shared/src/database.types.ts`.

### 1.1 Tambah nilai enum `owner`  → migration `007_owner_role_enum.sql`

`ALTER TYPE ADD VALUE` TIDAK boleh dipakai di transaksi yang sama dengan pemakaiannya, jadi
ini **HARUS** migration sendiri, dijalankan duluan & terpisah:

```sql
alter type public.user_role add value if not exists 'owner';
```

### 1.2 Helper + RPC  → migration `008_owner_dashboard.sql` (apply SETELAH 007 sukses)

```sql
-- Helper: apakah user saat ini owner aktif
create or replace function public.is_owner()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'owner' and is_active
  );
$$;

-- Ubah 3 RPC laporan: invoker -> definer + guard (signature & body lain TIDAK berubah).
-- CATATAN: salin body PERSIS dari versi terpasang (lihat migration 002 untuk pola; versi
-- terpasang sudah punya param p_branch_id uuid default null dan filter branch). Yang berubah
-- HANYA: 'security invoker' -> 'security definer', dan tambah guard di awal (versi plpgsql)
-- atau bungkus (versi sql). Karena ketiganya language sql, ubah jadi plpgsql agar bisa guard:

create or replace function public.revenue_series(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null
)
returns table (day date, revenue numeric, net_profit numeric, tx_count bigint)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    select
      (t.created_at at time zone 'Asia/Jakarta')::date as day,
      coalesce(sum(t.total), 0),
      coalesce(sum(p.profit), 0),
      count(t.id)
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) p on p.transaction_id = t.id
    where t.status = 'confirmed'
      and t.created_at >= p_from and t.created_at < p_to
      and (p_branch_id is null or t.branch_id = p_branch_id)
    group by 1 order by 1;
end;
$$;

-- LAKUKAN HAL SAMA untuk segment_summary & shift_leaderboard:
--   * ambil body terpasang (jalankan dulu:  select pg_get_functiondef('public.segment_summary'::regproc);
--     dan untuk shift_leaderboard) agar persis,
--   * konversi ke plpgsql security definer,
--   * tambahkan guard `if not (is_admin() or is_owner()) then raise exception 'Akses ditolak'; end if;`
--   * pertahankan filter `(p_branch_id is null or branch_id = p_branch_id)`.

-- RPC baru: rollup 1 baris per cabang aktif (dipakai owner & admin-global).
create or replace function public.branch_overview(p_from timestamptz, p_to timestamptz)
returns table (
  branch_id uuid, branch_name text, branch_code text,
  revenue numeric, net_profit numeric, tx_count bigint,
  warung_revenue numeric, konter_revenue numeric,
  active_shift_count bigint, wallet_balance numeric, pending_count bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
  with tx as (
    select t.branch_id, t.segment, t.total, t.id, coalesce(pi.profit, 0) as profit
    from transactions t
    left join (
      select transaction_id, sum((unit_price - unit_cost) * qty) as profit
      from transaction_items group by transaction_id
    ) pi on pi.transaction_id = t.id
    where t.status = 'confirmed' and t.created_at >= p_from and t.created_at < p_to
  )
  select
    b.id, b.name, b.code,
    coalesce(sum(tx.total), 0),
    coalesce(sum(tx.profit), 0),
    count(tx.id),
    coalesce(sum(tx.total) filter (where tx.segment = 'warung'), 0),
    coalesce(sum(tx.total) filter (where tx.segment = 'konter'), 0),
    (select count(*) from shifts s where s.branch_id = b.id and s.status = 'active'),
    (select coalesce(sum(ds.balance), 0) from deposit_sources ds where ds.branch_id = b.id and ds.is_active),
    (select count(*) from transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review')
  from branches b
  left join tx on tx.branch_id = b.id
  where b.is_active
  group by b.id, b.name, b.code
  order by b.name;
end;
$$;

-- Grants (ikuti pola migration 004): cabut dari public, beri ke authenticated.
revoke all on function public.is_owner() from public;
revoke all on function public.branch_overview(timestamptz, timestamptz) from public;
grant execute on function public.is_owner() to authenticated;
grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
-- (revenue_series/segment_summary/shift_leaderboard grant ke authenticated harusnya sudah ada;
--  pastikan tetap ada setelah create or replace — kalau perlu re-grant.)
```

**Acceptance FASE 1:**
- `generate_typescript_types` → `packages/shared/src/database.types.ts` memuat `"owner"` di
  `user_role` dan fungsi `branch_overview` di `Functions`.
- Smoke test SQL (jalankan via `execute_sql`, impersonasi tidak perlu — cukup cek tidak error):
  `select * from branch_overview(now() - interval '30 days', now() + interval '1 day');`

### 1.3 Buat akun owner (ops, sekali saja)

Tidak bisa create auth user lewat SQL biasa. Cara: buat user via flow yang sudah ada (Edge
Function `admin-staff` atau UI Staff) memakai username mis. `owner`, lalu promote:

```sql
update public.profiles
set role = 'owner', branch_id = null, display_name = 'Owner'
where username = 'owner';
```

Catat kredensial di memory infra bila perlu. (Jangan hardcode PIN di repo.)

---

## FASE 2 — Auth & routing web (apps/web)

### 2.1 Login — izinkan owner & arahkan ke `/owner`
File: `apps/web/src/app/login/page.tsx`. Saat ini menolak semua non-admin. Ubah cek role:

```ts
// ganti blok cek role (sekarang: profile.role !== 'admin')
if (!profile || !profile.is_active || (profile.role !== "admin" && profile.role !== "owner")) {
  await sb.auth.signOut();
  setError("Akun ini bukan admin/owner. Gunakan aplikasi staff untuk kasir.");
  setLoading(false);
  return;
}
router.replace(profile.role === "owner" ? "/owner" : "/dashboard");
```

Juga ganti subjudul "Masuk sebagai admin" → "Masuk sebagai admin / owner".

### 2.2 Root redirect berbasis role
File: `apps/web/src/app/page.tsx` (sekarang hard redirect ke `/dashboard`). Ubah jadi Client
Component kecil yang cek role lalu redirect (`owner` → `/owner`, selain itu `/dashboard`).
Pola ambil user+profile sama seperti di `(admin)/layout.tsx`. Tampilkan `<Spinner/>` saat loading.

### 2.3 Owner tidak boleh masuk area admin
File: `apps/web/src/app/(admin)/layout.tsx` sudah menolak role !== 'admin' → owner otomatis
ditendang ke `/login`. **Cukup tambahkan**: jika `profile.role === 'owner'` redirect ke `/owner`
(bukan signOut), supaya UX mulus. Selain itu biarkan.

---

## FASE 3 — Halaman Dashboard Owner  (route group baru `(owner)`)

Buat folder `apps/web/src/app/(owner)/` berisi:

### 3.1 `(owner)/layout.tsx`
- Client component. Cek auth + profile; jika `role !== 'owner' || !is_active` → signOut +
  `/login`. (Pola sama `(admin)/layout.tsx`, TANPA `BranchProvider`, TANPA nav cabang.)
- Shell minimalis: header judul "DASHBOARD OWNER" + nama owner + tombol Keluar. Tidak ada
  sidebar/menu (owner cuma punya 1 halaman). Reuse style dari `(admin)/layout.tsx`.

### 3.2 `(owner)/owner/page.tsx` — laporan global (server data via RPC)
Semua angka pakai `formatIDR` dari `@pos-kita/shared`, komponen `Card/StatCard/Spinner` dari
`@/components/ui`. Tema sudut lancip. **Tidak perlu klik untuk lihat inti**; klik hanya drill-down.

Data yang di-load saat mount (paralel `Promise.all`, rentang **bulan berjalan**: `p_from` =
awal bulan ini 00:00, `p_to` = besok 00:00):
- `branch_overview(p_from, p_to)` → array per warung.
- `revenue_series(p_from30, p_to, null)` → chart global 30 hari (untuk tren).
- `segment_summary(p_from, p_to, null)` → split warung vs konter global.

Layout halaman (urut atas→bawah, langsung kebaca):

1. **Header**: "Laporan — <Bulan Tahun>" (mis. "Juni 2026").
2. **Baris KPI global (StatCard, grid 2/4 kolom)**:
   - Pendapatan bulan ini (sum revenue semua cabang).
   - Laba bersih bulan ini (sum net_profit).
   - Rata-rata omset / hari = pendapatan ÷ jumlah hari berjalan di bulan ini.
   - Total transaksi bulan ini.
3. **Chart pendapatan 30 hari** (reuse pola AreaChart dari dashboard admin: revenue + net_profit).
4. **Split Warung vs Konter** (2 kartu, dari `segment_summary`): revenue + bersih + jumlah tx.
5. **Performa per Warung** (grid kartu, 1 kartu per `branch_overview` row):
   - Nama + kode cabang, Pendapatan bulan ini (besar, mono), Bersih, badge shift aktif
     (mis. "2 SHIFT AKTIF"), mini split warung/konter, jumlah tx.
   - **Kartu bisa diklik** → set `selectedBranch` → render **panel drill-down** (lihat 3.3).
   - **Improvement (lakukan):** highlight cabang omset tertinggi (badge "TERATAS") dan beri
     warna aksen merah/amber bila `wallet_balance` rendah (mis. < 50.000) sebagai peringatan
     dini saldo dompet menipis.

### 3.3 Panel drill-down cabang (di halaman owner, muncul saat kartu diklik)
Saat `selectedBranch` aktif, tampilkan panel detail (boleh modal full-width atau section di
bawah grid). Load on-demand:
- `revenue_series(p_from30, p_to, branchId)` → chart cabang.
- `shift_leaderboard(p_from, p_to, branchId)` → tabel ranking staff (display_name, total_sales,
  total_tx, shift_count). Reuse format.
- Tampilkan juga `wallet_balance` & `active_shift_count` cabang itu dari row `branch_overview`.
- Tombol "Tutup" untuk kembali.

**Acceptance FASE 3:** Login akun owner → langsung `/owner`, semua KPI + chart + kartu warung
tampil tanpa interaksi. Klik kartu warung → drill-down cabang muncul. `npx tsc --noEmit` lolos.

---

## FASE 4 — Global View di Dashboard Admin

File utama: `apps/web/src/app/(admin)/dashboard/page.tsx`.

### 4.1 Toggle mode (hanya super-admin)
- Ambil `isSuper` dari `useBranch()`.
- State lokal `const [scope, setScope] = useState<"global" | "branch">(isSuper ? "global" : "branch")`.
  (Default **global** untuk super-admin sesuai permintaan "data global dulu". Admin cabang biasa
  selalu `"branch"` dan TIDAK melihat toggle.)
- Render toggle hanya bila `isSuper` (di sebelah selector periode): tombol [Global] [Per Cabang].
  Saat "Per Cabang", `BranchSwitcher` di sidebar tetap menentukan cabang seperti sekarang.

### 4.2 Mode "branch" = perilaku SEKARANG (jangan diubah)
Saat `scope === "branch"`: render persis dashboard yang ada (query pakai `branchId`). Tidak
ada regresi.

### 4.3 Mode "global" (baru)
Saat `scope === "global"`, JANGAN pakai `branchId` di query. Load:
- `branch_overview(p_from, p_to)` (rentang = periode terpilih: 7/14/30 hari, konsisten dgn `days`).
- `revenue_series(p_from, p_to, null)` → chart global.
- `segment_summary(p_from, p_to, null)` → split global.
- Shift aktif lintas cabang: query `shifts` (super-admin lolos RLS untuk semua cabang) —
  `.eq("status","active")` **tanpa** `.eq("branch_id", ...)`, join `profiles(display_name)` dan
  tampilkan nama cabang. (Boleh tambah join `branches(name)` lewat kolom `branch_id`.)
- `shift_leaderboard(p_from, p_to, null)` → leaderboard global.

Tata letak mode global:
1. KPI global (reuse StatCard): Pendapatan periode, Bersih, Rata-rata/hari, Total pending review
   (sum `pending_count`).
2. Chart pendapatan global.
3. **Tabel/grid Performa per Warung** (dari `branch_overview`) — kolom: cabang, pendapatan,
   bersih, tx, **saldo dompet**, **shift aktif**, pending. Highlight saldo dompet rendah & cabang
   teratas (detail admin lebih lengkap dari owner: tampilkan saldo dompet & pending eksplisit).
4. Split warung vs konter global.
5. Leaderboard global (display_name + cabang, total_sales, total_tx).
6. Shift aktif lintas cabang (reuse kartu shift yang ada + label cabang; foto absen opsional —
   boleh skip signed-url di global agar ringan, atau tetap muat bila jumlah shift sedikit).

**Improvement opsional (boleh ditambah bila ringkas):** indikator selisih kas (`cash_variance`)
agregat per cabang dari shift yang sudah `closed` di periode, sebagai sinyal kebocoran kas.

**Acceptance FASE 4:** Login super-admin → Dashboard default mode Global, tampil agregat + tabel
per warung (saldo dompet & shift aktif benar). Toggle ke "Per Cabang" → dashboard lama berfungsi
+ `BranchSwitcher` jalan. Admin cabang biasa: tidak ada toggle, dashboard cabangnya seperti biasa.
`npx tsc --noEmit` lolos.

---

## FASE 5 — Verifikasi & dokumentasi

1. `cd apps/web && npx tsc --noEmit` — harus bersih.
2. `cd apps/web && npm run build` — harus sukses (Next.js 16).
3. Cek manual via `npm run web`: alur login admin (global+branch) dan login owner.
4. Update `CLAUDE.md` bagian Auth/role: tambahkan role `owner` (read-only, global, hanya
   `/owner`). Update bagian RPC: `revenue_series/segment_summary/shift_leaderboard` kini
   `security definer` + guard; tambah `branch_overview`.
5. Pastikan salinan SQL `007_owner_role_enum.sql` & `008_owner_dashboard.sql` tersimpan di
   `supabase/migrations/`.

---

## Daftar file tersentuh (checklist)

**DB (MCP + salinan di `supabase/migrations/`):**
- [ ] `007_owner_role_enum.sql` — `alter type user_role add value 'owner'`
- [ ] `008_owner_dashboard.sql` — `is_owner()`, 3 RPC → definer+guard, `branch_overview`, grants
- [ ] `packages/shared/src/database.types.ts` — hasil regen (timpa)

**Web (`apps/web/src/`):**
- [ ] `app/login/page.tsx` — izinkan owner, redirect per role
- [ ] `app/page.tsx` — redirect root per role
- [ ] `app/(admin)/layout.tsx` — owner → `/owner`
- [ ] `app/(owner)/layout.tsx` — BARU
- [ ] `app/(owner)/owner/page.tsx` — BARU (dashboard owner + drill-down)
- [ ] `app/(admin)/dashboard/page.tsx` — toggle Global/Per-Cabang + mode global

**Docs:**
- [ ] `CLAUDE.md` — catatan role owner & perubahan RPC

## Catatan penting untuk eksekutor
- JANGAN ubah arti `branchId`/`BranchProvider` — halaman lain bergantung padanya.
- JANGAN sentuh apps/mobile (tidak terdampak; RPC yang diubah tak dipakai mobile).
- Komentar & teks UI Bahasa Indonesia. Hindari `Set-Content`/`Get-Content` untuk file non-ASCII
  (pakai tool Edit/Write) — lihat aturan di `CLAUDE.md`.
- Setiap perubahan skema: terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`.
