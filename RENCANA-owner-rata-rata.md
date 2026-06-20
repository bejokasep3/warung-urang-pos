# Rencana Implementasi — Penyesuaian Dashboard Owner (fokus rata-rata)

> Dokumen tugas untuk dieksekusi (mis. oleh model Sonnet). Ikuti urutan FASE. Jangan improvisasi
> di luar yang tertulis. Semua UI Bahasa Indonesia, tema dark "cool black" sudut LANCIP (radius
> 0–2px), angka monospace tabular, label uppercase tracking lebar. Patuhi `CLAUDE.md`
> (Next.js 16 — baca `node_modules/next/dist/docs/` bila ragu). File non-ASCII WAJIB diedit pakai
> tool Edit/Write, JANGAN `Set-Content`/`Get-Content`.

## 0. Konteks & tujuan

Dashboard owner sekarang ([apps/web/src/app/(owner)/owner/page.tsx](apps/web/src/app/(owner)/owner/page.tsx))
menonjolkan **omset (pendapatan)**: baris KPI global di paling atas, lalu kartu per-warung yang
angka besarnya = omset bulan ini.

Owner sebenarnya **tidak** menanyakan omset global lebih dulu. Yang ditanya owner adalah
**"warung ini berapa (rata-rata)?"** → yang harus menonjol adalah **rata-rata pendapatan harian
per warung**, bukan omset. Omset boleh tetap ada, tapi tampil **setelah kartu dipencet**
(drill-down).

### Keputusan yang sudah disepakati user (WAJIB)

1. **Angka utama tiap kartu warung = rata-rata pendapatan HARIAN**, dihitung atas **hari yang
   benar-benar ada transaksi** (BUKAN dibagi jumlah hari berjalan / kalender). → butuh data
   `active_days` per cabang dari DB. `avg_harian = revenue / active_days` (0 bila tak ada hari aktif).
2. Di kartu, **sisanya tetap ada** (laba bersih, badge, mini split warung/konter), KECUALI:
   - **HAPUS saldo dompet** dari kartu.
   - **HAPUS jumlah transaksi** dari kartu.
3. Mini split di bawah kartu = **warung & konter dalam OMSET** (sudah omset sekarang, dipertahankan).
4. **Ringkasan total semua warung** (KPI global gabungan + chart 30 hari + split global) **dipindah
   ke BAWAH** dan dibuat ringkas/kecil — bukan lagi pembuka halaman.
5. **Saat kartu warung dipencet → tampilkan omset penuh**: omset total + laba + chart 30 hari +
   leaderboard staff (panel drill-down yang sudah ada, dengan StatCard omset).

> Tidak menyentuh RLS, role, routing, atau apps/mobile. Hanya: 1 RPC (`branch_overview`) + 1 file
> halaman web. RPC `branch_overview` juga dipakai admin global view — penambahan kolom bersifat
> aditif & aman (lihat catatan kompatibilitas di FASE 2).

---

## FASE 1 — Database: tambah `active_days` ke `branch_overview`

> Lewat Supabase MCP. Karena **menambah kolom output** mengubah signature return, `create or
> replace` akan GAGAL — **harus `drop function` dulu lalu `create`**. Setelah sukses, simpan salinan
> SQL di `supabase/migrations/009_branch_overview_active_days.sql`, lalu jalankan
> `generate_typescript_types` dan timpa `packages/shared/src/database.types.ts`.

`apply_migration` (nama: `009_branch_overview_active_days`):

```sql
-- Tambah kolom active_days = jumlah hari (zona Asia/Jakarta) yang ada transaksi confirmed,
-- untuk hitung rata-rata pendapatan harian per cabang di dashboard owner.
drop function if exists public.branch_overview(timestamptz, timestamptz);

create or replace function public.branch_overview(p_from timestamptz, p_to timestamptz)
returns table (
  branch_id uuid, branch_name text, branch_code text,
  revenue numeric, net_profit numeric, tx_count bigint,
  warung_revenue numeric, konter_revenue numeric,
  active_shift_count bigint, wallet_balance numeric, pending_count bigint,
  active_days bigint
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (public.is_admin() or public.is_owner()) then
    raise exception 'Akses ditolak';
  end if;
  return query
    with tx as (
      select
        t.branch_id, t.segment, t.total, t.id,
        (t.created_at at time zone 'Asia/Jakarta')::date as tx_date,
        coalesce(pi.profit, 0) as profit
      from transactions t
      left join (
        select transaction_id, sum((unit_price - unit_cost) * qty) as profit
        from transaction_items group by transaction_id
      ) pi on pi.transaction_id = t.id
      where t.status = 'confirmed'
        and t.created_at >= p_from and t.created_at < p_to
    )
    select
      b.id,
      b.name,
      b.code,
      coalesce(sum(tx.total), 0),
      coalesce(sum(tx.profit), 0),
      count(tx.id),
      coalesce(sum(tx.total) filter (where tx.segment = 'warung'), 0),
      coalesce(sum(tx.total) filter (where tx.segment = 'konter'), 0),
      (select count(*) from shifts s where s.branch_id = b.id and s.status = 'active'),
      (select coalesce(sum(ds.balance), 0) from deposit_sources ds where ds.branch_id = b.id and ds.is_active),
      (select count(*) from transactions t2 where t2.branch_id = b.id and t2.status = 'pending_review'),
      count(distinct tx.tx_date)
    from branches b
    left join tx on tx.branch_id = b.id
    where b.is_active
    group by b.id, b.name, b.code
    order by b.name;
end;
$$;

-- Grants (drop menghapus grant lama — WAJIB re-grant, ikuti pola migration 004/008).
revoke all on function public.branch_overview(timestamptz, timestamptz) from public;
grant execute on function public.branch_overview(timestamptz, timestamptz) to authenticated;
```

**Acceptance FASE 1**
- `select * from branch_overview(date_trunc('month', now()), now() + interval '1 day');` jalan
  tanpa error dan kolom `active_days` muncul; untuk cabang dgn transaksi, `active_days >= 1`.
- `generate_typescript_types` → `packages/shared/src/database.types.ts` memuat `active_days: number`
  pada `Returns` fungsi `branch_overview`.

---

## FASE 2 — Web: rombak `(owner)/owner/page.tsx`

File tunggal: [apps/web/src/app/(owner)/owner/page.tsx](apps/web/src/app/(owner)/owner/page.tsx).
Pertahankan semua import, helper `StatCard`, pola Recharts, dan panel drill-down yang sudah ada.

### 2.1 Tipe & data
- Tambah `active_days: number` pada `type BranchRow`.
- `load()` tetap memanggil `branch_overview`, `revenue_series`, `segment_summary` seperti sekarang
  (tidak berubah — `active_days` ikut otomatis).
- Helper di komponen: `const avgHarian = (b: BranchRow) => Number(b.active_days) > 0 ? Number(b.revenue) / Number(b.active_days) : 0;`

### 2.2 Kompatibilitas admin global view (cek dulu, jangan sampai rusak)
`branch_overview` juga dipakai di `apps/web/src/app/(admin)/dashboard/page.tsx`. Penambahan kolom
bersifat aditif sehingga aman. **Tetap verifikasi**: buka file dashboard admin, pastikan tidak ada
destructuring/`Object.keys`/pemetaan kolom yang akan kaget oleh kolom baru. Jika hanya membaca
field bernama (`b.revenue`, dst.), tidak perlu ubah apa-apa di sana.

### 2.3 Tata letak baru (urut atas → bawah)

1. **Header** — pertahankan: "LAPORAN OWNER" + label bulan amber.

2. **Performa per Warung (PEMBUKA / fokus utama)** — pindahkan blok grid kartu warung ke ATAS,
   tepat di bawah header. Heading: "PERFORMA PER WARUNG — <Bulan Tahun>".
   Tiap kartu (ubah dari versi sekarang):
   - **Angka besar (mono, xl) = rata-rata pendapatan harian** `formatIDR(avgHarian(b))`,
     dengan label kecil di atasnya "RATA-RATA / HARI".
   - Di bawahnya tetap: **Bersih bulan ini** `formatIDR(b.net_profit)` (label perjelas
     "BERSIH BULAN INI" agar tak rancu dengan angka rata-rata).
   - **Mini split warung/konter (OMSET)** — pertahankan baris
     `Warung: {warung_revenue} · Konter: {konter_revenue}`.
   - **HAPUS** baris "Dompet {wallet_balance}" dan "{tx_count} transaksi".
   - Badge: pertahankan **SHIFT AKTIF** dan **PENDING** (pindahkan badge PENDING ke baris badge
     kanan-atas karena baris dompet/tx dihapus). Badge **TERATAS** sekarang dihitung dari
     **rata-rata harian tertinggi** (bukan omset): `topBranchId` = id cabang dgn `avgHarian` terbesar
     dan `avgHarian > 0`.
   - Kartu tetap `<button onClick={() => handleBranchClick(b)}>` (drill-down tak berubah).

3. **Panel drill-down** — pertahankan apa adanya (sudah menampilkan **omset penuh**: StatCard
   Pendapatan/Laba/Dompet/Shift + chart 30 hari + leaderboard). Inilah pemenuhan "omset tampil
   setelah dipencet". Tidak perlu diubah. (Dompet & omset BOLEH tetap muncul di sini — yang dihapus
   hanya dari kartu ringkas, bukan dari drill-down.)

4. **RINGKASAN SEMUA WARUNG (dipindah ke bawah, ringkas)** — bungkus dalam satu section dengan
   heading kecil "RINGKASAN SEMUA WARUNG — <Bulan Tahun>", berisi (boleh lebih kecil/rapat dari
   versi atas yang lama):
   - Baris KPI gabungan (StatCard): Pendapatan bulan ini (`totalRevenue`), Laba bersih
     (`totalProfit`), Rata-rata omset/hari (`avgDaily` = `totalRevenue / daysElapsed` — di sini
     boleh tetap pakai hari berjalan untuk angka makro), Total transaksi (`totalTx`).
   - Chart "Tren Pendapatan 30 Hari (Semua Cabang)" (pindahkan blok AreaChart global yg ada).
   - "Warung vs Konter — Bulan Ini" (pindahkan blok split global yg ada).

> Singkatnya: **potong** blok KPI global + chart + split dari posisi atas, **tempel** di bawah
> dalam section "Ringkasan Semua Warung"; **naikkan** blok kartu per-warung ke atas; **ubah** isi
> kartu sesuai 2.3 poin 2.

### 2.4 Hal yang TIDAK berubah
- `handleBranchClick`, state drill-down, panel detail, format chart, `StatCard`, threshold
  `LOW_WALLET_THRESHOLD` (masih dipakai di drill-down StatCard dompet).
- Range tanggal (bulan berjalan untuk overview/segment, 30 hari untuk series).

**Acceptance FASE 2**
- Login owner → `/owner` langsung menampilkan **kartu per-warung di paling atas**, angka besar =
  rata-rata harian; tidak ada dompet & jumlah tx di kartu; mini split warung/konter tetap omset.
- Ringkasan global (KPI + chart + split) ada di **bawah** dalam keadaan ringkas.
- Klik kartu → drill-down memunculkan omset penuh + chart + leaderboard.
- Badge TERATAS menempel pada cabang dgn rata-rata harian tertinggi.
- `cd apps/web && npx tsc --noEmit` bersih; `npm run build` sukses.

---

## FASE 3 — Verifikasi & dokumentasi

1. `cd apps/web && npx tsc --noEmit` — bersih.
2. `cd apps/web && npm run build` — sukses (Next.js 16).
3. Cek manual `npm run web`: login owner, pastikan tata letak & angka sesuai.
4. Update `CLAUDE.md` bagian RPC: `branch_overview` kini juga mengembalikan `active_days`
   (jumlah hari ada transaksi, untuk rata-rata harian dashboard owner).
5. Pastikan salinan SQL `009_branch_overview_active_days.sql` tersimpan di `supabase/migrations/`.

---

## Checklist file tersentuh

**DB (MCP + salinan di `supabase/migrations/`):**
- [ ] `009_branch_overview_active_days.sql` — drop+create `branch_overview` (+`active_days`), re-grant
- [ ] `packages/shared/src/database.types.ts` — hasil regen (timpa)

**Web:**
- [ ] `apps/web/src/app/(owner)/owner/page.tsx` — `active_days` di tipe, helper `avgHarian`,
      kartu per-warung dinaikkan & diubah (rata-rata harian, hapus dompet+tx, TERATAS by avg),
      ringkasan global dipindah ke bawah

**Docs:**
- [ ] `CLAUDE.md` — catat kolom `active_days` pada `branch_overview`

## Catatan untuk eksekutor
- `branch_overview` dipakai 2 tempat (owner & admin dashboard) — penambahan kolom aditif, verifikasi
  dashboard admin tidak meledak (FASE 2.2).
- JANGAN sentuh RLS/role/routing/apps/mobile.
- Teks UI Bahasa Indonesia. Edit file non-ASCII pakai Edit/Write (bukan Set-Content/Get-Content).
- Setiap perubahan skema: terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`.
```
