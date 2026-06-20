# Plan: Fix Penyesuaian Kas (2 isu)

**Status:** rencana, belum dikerjakan
**Eksekutor:** Sonnet
**Konteks:** Dua isu pada fitur koreksi/penyesuaian kas di tab Saldo Live & dampaknya ke Laporan Bulanan konter.

---

## Isu 1 — Penyesuaian manual muncul sebagai Kas Masuk/Keluar di Laporan

### Keluhan
Saat user menyesuaikan saldo Brankas Konter, nominalnya **tercatat di kolom Kas Masuk & Kas Keluar** buku kas konter (Laporan Bulanan). Harusnya tidak — kolom itu hanya untuk **flow dari kasir/operator** (penjualan, shift), bukan penyesuaian manual admin.

### Diagnosis (sudah diverifikasi via query DB)
Semua mutasi konter brankas saat ini `type = 'adjustment'`:

| created_at | type | amount | balance_after |
|---|---|---|---|
| 18 Jun 10:07 | adjustment | +1.000.000 | 1.000.000 |
| 18 Jun 10:09 | adjustment | +14.000.000 | 15.000.000 |
| 18 Jun 10:09 | adjustment | −27.500.000 | −12.500.000 |
| 18 Jun 10:10 | adjustment | +15.000.000 | 2.500.000 |

`cash_book_monthly` ([023_cash_book.sql](supabase/migrations/023_cash_book.sql)) mengagregasi **semua** mutasi tanpa filter `type`: positif → cash_in (1+14+15 = 30jt), negatif → cash_out (27.5jt). Itulah angka 30jt masuk / 27.5jt keluar di screenshot. Net 2.5jt = saldo benar, tapi flow-nya palsu.

> Catatan: hanya **buku kas konter** yang kena (pakai `cash_book_monthly` dari `cash_mutations`). Sisi **warung** di Laporan pakai `report_monthly` (omset/expense/setoran dari transaksi & shift) — penyesuaian brankas warung TIDAK masuk situ, jadi tidak terpengaruh.

### Perbaikan — migration `024_cashbook_exclude_adjustment.sql`

Ubah `cash_book_monthly`: **mutasi `type='adjustment'` diperlakukan sebagai penyesuaian SALDO AWAL (modal/baseline), bukan flow.** Jadi:
- Dikeluarkan dari agregasi `cash_in` / `cash_out`.
- Tetap dilipat ke **opening** supaya saldo akhir buku kas tetap = saldo asli (rekonsiliasi tidak rusak).

Logika baru (CTE di dalam fungsi):

```sql
-- adj_in_month: total penyesuaian dalam bulan ini → masuk ke opening, bukan flow
adj_in_month as (
  select coalesce(sum(cm.amount), 0::numeric) as total
  from   public.cash_mutations cm
  where  cm.account_id in (select id from accounts)
    and  cm.created_at >= v_month_start
    and  cm.created_at  < v_month_end
    and  cm.type = 'adjustment'
),
-- daily: HANYA operasional (exclude adjustment)
daily as (
  select
    cm.created_at::date as day,
    sum(case when cm.amount > 0 then  cm.amount else 0::numeric end) as cash_in,
    sum(case when cm.amount < 0 then -cm.amount else 0::numeric end) as cash_out
  from   public.cash_mutations cm
  where  cm.account_id in (select id from accounts)
    and  cm.created_at >= v_month_start
    and  cm.created_at  < v_month_end
    and  cm.type <> 'adjustment'          -- ← tambahan
  group  by cm.created_at::date
),
```

Dan di CTE `running`, opening base jadi `pre_bal + adj_in_month`:

```sql
running as (
  select
    j.day, j.cash_in, j.cash_out,
    ((select total from pre_bal) + (select total from adj_in_month)) +
      coalesce(
        sum(j.cash_in - j.cash_out) over (
          order by j.day rows between unbounded preceding and 1 preceding
        ), 0
      ) as opening
  from joined j
)
```

**Kenapa benar:** `saldo_akhir_terakhir = pre_bal + adj_in_month + Σ(operasional) = pre_bal + Σ(semua mutasi) = saldo asli` ✓. Dan tiap baris tetap konsisten `saldo_akhir = saldo_awal + masuk − keluar` ✓. Penyesuaian "menghilang" dari kolom masuk/keluar dan terlipat rapi ke Saldo Awal.

Sisanya (signature, guard, grant) tetap. Terapkan via MCP `apply_migration` **dan** simpan salinan di `supabase/migrations/024_cashbook_exclude_adjustment.sql`.

### ⚠️ Keputusan terbuka (perlu konfirmasi user sebelum/saadt eksekusi)
Selain `adjustment`, ada tipe non-kasir lain: `isi_emoney` (brankas konter → e-money) & `transfer` (antar brankas). Keduanya **juga bukan flow kasir**. Saat ini belum ada datanya, jadi belum mengganggu.
- **Default plan ini: hanya exclude `adjustment`** (sesuai keluhan eksplisit user).
- Jika user mau, `isi_emoney` & `transfer` bisa ikut diperlakukan sama (ganti `cm.type <> 'adjustment'` jadi `cm.type not in ('adjustment','isi_emoney','transfer')` dan masukkan ke opening fold). **Tunggu konfirmasi** — jangan asumsi.

---

## Isu 2 — "Koreksi" harusnya "Penyesuaian" yang menambah/mengurangi, bukan mengganti

### Keluhan
Tombol/form "Koreksi Kas" di Saldo Live: input-nya seharusnya **menambah atau mengurangi** saldo sesuai nominal (dengan tanda +/−), **bukan mengganti** saldo jadi nominal yang diinput. Plus istilah "Koreksi" → "Penyesuaian".

### Diagnosis
UI sudah punya toggle tanda +/− (`SignField`) dan menghitung `delta = sign === "-" ? -raw : raw`. **TAPI** `handleAdjustKas` memanggil `adjust_cash` **tanpa `p_mode`**, sehingga default `p_mode='set'`. Di `adjust_cash` ([022_treasury.sql](supabase/migrations/022_treasury.sql:239)):
```sql
v_delta := case when p_mode = 'set' then p_amount - coalesce(v_current,0) else p_amount end;
```
Mode `set` → `v_delta = nominal − saldo_sekarang`, artinya saldo **di-SET** ke nominal (bukan ditambah). Inilah kenapa hasilnya jadi liar (lihat tabel Isu 1: saldo loncat ke −12.5jt dst) — UI menjanjikan +/− tapi backend men-set absolut.

### Perbaikan — `apps/web/src/app/(admin)/keuangan/page.tsx` (tanpa ubah DB; `adjust_cash` sudah mendukung mode aditif)

1. **`handleAdjustKas`**: tambahkan `p_mode: "add"` pada pemanggilan `adjust_cash`. Karena `p_mode <> 'set'` → `v_delta = p_amount = delta` (signed) → saldo benar-benar **ditambah/dikurangi**.
   ```ts
   const { error: e } = await supabase().rpc("adjust_cash", {
     p_branch: branchId, p_segment: formSegment, p_kind: formKind,
     p_amount: delta, p_mode: "add", p_note: formNote || "Penyesuaian manual",
   });
   ```
   (default note diisi biar mutasi traceable; saat ini `null`.)

2. **Rename istilah "Koreksi" → "Penyesuaian"** di UI:
   - Label baris tombol `Koreksi:` (`:346`) → `Penyesuaian:`
   - Form title `"Koreksi Saldo Kas"` → `"Penyesuaian Saldo Kas"`
   - Form title `"Koreksi QRIS"` → `"Penyesuaian QRIS"`
   - (opsional) helper text kecil di form kas: "Saldo akan ditambah/dikurangi sesuai nominal, bukan diganti."

3. **QRIS (`handleAdjustQris`)**: `adjust_qris` **sudah aditif** (qris_in `+` / qris_out `−`), jadi **tidak ada perubahan logika** — cukup rename istilah saja (poin 2).

4. **Verifikasi tipe param**: pastikan `p_mode` ada di tipe `adjust_cash` pada `packages/shared/src/database.types.ts`. Jika belum, tambahkan `p_mode?: string` (opsional) supaya TS tidak menolak. (RPC sudah punya param `p_mode default 'set'` di DB.)

---

## Urutan kerja & verifikasi

1. **Isu 2 dulu** (UI, cepat): rename + `p_mode: "add"` → `npx tsc --noEmit`.
   - Uji: di Saldo Live, Brankas Konter misal 2.5jt. Penyesuaian `+1.000.000` → jadi 3.5jt (bukan di-set ke 1jt). Penyesuaian `−500.000` → jadi 3jt.
2. **Isu 1** (migration 024): apply via MCP + simpan file.
   - Uji: buka Laporan Bulanan konter. Penyesuaian manual **tidak lagi** muncul di Kas Masuk/Keluar; muncul terlipat di Saldo Awal. Saldo Akhir buku kas tetap = Saldo Live konter.
   - Buat 1 transaksi kasir tunai konter (atau shift open/close) → pastikan ITU tetap muncul sebagai Kas Masuk/Keluar (flow operator tetap tercatat).
3. `npm run build` lolos.

## Out of scope
- Tidak menambah guard saldo negatif pada brankas (isu terpisah; data −12.5jt sebelumnya akibat bug mode set, akan tidak terjadi lagi setelah Isu 2).
- Tidak membersihkan data penyesuaian uji yang sudah ada (saldo akhir 2.5jt dibiarkan; user bisa sesuaikan ulang bila perlu).
- Keputusan exclude `isi_emoney`/`transfer` menunggu konfirmasi user (lihat Isu 1).
