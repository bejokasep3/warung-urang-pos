# Plan: Saldo Awal Brankas + koneksi ke Laporan Bulanan

**Status:** rencana, belum dikerjakan
**Eksekutor:** Sonnet
**Konteks:** Saat aplikasi diterapkan di toko nyata, brankas sudah punya saldo awal. Saat ini hanya ada "Penyesuaian Kas" (koreksi), belum ada cara meng-input **saldo awal brankas** yang nyambung ke "Saldo Awal" di Laporan Bulanan. Berlaku untuk warung & konter, dipakai sekali saat setup.

---

## Temuan kunci — asimetri konter vs warung

Setelah migration 024, mutasi non-kasir (`adjustment`, `isi_emoney`, `transfer`) **terlipat otomatis jadi Saldo Awal** di `cash_book_monthly`. Tapi hanya kartu **Konter** di Laporan yang baca `cash_book_monthly`. Kartu **Warung** masih pakai `report_monthly` (omset/shift-based) yang tidak membaca brankas.

| | Sumber kartu Laporan | Set saldo awal brankas → muncul di Saldo Awal Laporan? |
|---|---|---|
| **Konter** | `cash_book_monthly` | ✅ otomatis (terlipat ke opening) |
| **Warung** | `report_monthly` | ❌ tidak terbaca |

Konsekuensi: untuk warung benar-benar "nyambung", kartu Warung di Laporan harus pindah ke `cash_book_monthly` (= Opsi A pertanyaan lama). Karena itu plan dibagi 2 fase.

---

## FASE 1 — Entri "Saldo Awal Brankas" (UI + backend)

Deliverable inti permintaan user. Setelah fase ini: konter langsung nyambung ke Laporan; warung tampil di Saldo Live (baris "Saldo Brankas") tapi belum di Laporan (perlu Fase 2).

### 1.1 Backend — tipe mutasi `baseline` + RPC

**Migration `025_opening_balance.sql`:**

(a) RPC baru `set_opening_brankas` — set saldo brankas ke nominal absolut (mode "set"), dicatat sebagai tipe `baseline` (bukan `adjustment`) agar audit jelas & bisa dibedakan di histori.

```sql
create or replace function public.set_opening_brankas(
  p_branch  uuid,
  p_segment text,           -- 'warung' | 'konter'
  p_amount  numeric,
  p_note    text default null
) returns numeric
language plpgsql security definer set search_path = public as $$
declare
  v_current numeric;
  v_delta   numeric;
begin
  if not public.is_admin() then raise exception 'Akses ditolak'; end if;
  if not (public.is_super_admin() or p_branch = public.current_branch()) then
    raise exception 'Cabang tidak diizinkan';
  end if;
  if p_segment not in ('warung','konter') then
    raise exception 'segment harus warung atau konter';
  end if;

  select coalesce(balance, 0) into v_current
  from public.cash_accounts
  where branch_id = p_branch and segment = p_segment and kind = 'brankas';

  v_delta := p_amount - coalesce(v_current, 0);

  return public._cash_move(p_branch, p_segment, 'brankas', v_delta,
    'baseline', null, null, coalesce(p_note, 'Saldo awal brankas'));
end; $$;
grant execute on function public.set_opening_brankas(uuid, text, numeric, text) to authenticated;
```

(b) Update `cash_book_monthly` agar `baseline` ikut diperlakukan non-kasir (terlipat ke opening, bukan flow). Tambahkan `'baseline'` ke kedua daftar di migration 024:
- `adj_in_month`: `cm.type in ('adjustment','isi_emoney','transfer','baseline')`
- `daily`: `cm.type not in ('adjustment','isi_emoney','transfer','baseline')`

> Catatan: copy ulang seluruh fungsi `cash_book_monthly` (versi 024) dengan daftar tipe diperbarui. Terapkan via MCP `apply_migration` + simpan file.

> Alternatif lebih ringan (jika user mau minimal): lewati tipe `baseline`, pakai ulang `adjust_cash(mode='set')` dengan note "Saldo awal brankas". Sudah otomatis terlipat (tipe `adjustment`). **Kekurangan:** tidak terbedakan dari koreksi biasa di histori. Rekomendasi tetap pakai `baseline`.

### 1.2 UI — tombol & form di Penyesuaian (`keuangan/page.tsx`)

- Tambah `FormMode` baru: `"opening-brankas"`.
- Di baris tombol Penyesuaian (`:346`), tambah tombol **"Saldo Awal Brankas"** (icon mis. `Landmark`/`Wallet`).
- Form (pakai `TreasuryForm`): selector Segment (warung/konter) + `AmountField` + `NoteField`. **Tampilkan saldo brankas saat ini** sebagai hint ("Brankas warung sekarang: Rp …") agar user sadar ini meng-SET, bukan menambah. Tambah teks kecil: "Dipakai sekali saat setup. Saldo brankas akan di-set ke nominal ini."
- Handler `handleSetOpeningBrankas`:
  ```ts
  const { error: e } = await supabase().rpc("set_opening_brankas", {
    p_branch: branchId, p_segment: formSegment,
    p_amount: Number(formAmount.replace(/\D/g, "")),
    p_note: formNote || "Saldo awal brankas",
  });
  ```
- Setelah sukses: `resetForm(); load();`

### 1.3 Types

Tambahkan `set_opening_brankas` ke `packages/shared/src/database.types.ts` (regenerate via MCP `generate_typescript_types`, atau tambah manual mengikuti pola `adjust_cash`). Collapse overload bila ada.

### 1.4 Verifikasi Fase 1
- `cd apps/web && npx tsc --noEmit` lolos.
- Set Saldo Awal Brankas **konter** = mis. 3.000.000 → buka Laporan Bulanan konter → **Saldo Awal** kartu konter = 3.000.000, tidak muncul di Kas Masuk/Keluar. ✓
- Set Saldo Awal Brankas **warung** → Saldo Live kartu Warung baris "Saldo Brankas" terupdate. (Belum tampil di Laporan warung — itu Fase 2.)

---

## FASE 2 — Sambungkan kartu Warung di Laporan ke treasury  ⚠️ KONFIRMASI DULU

**Keputusan yang perlu dikonfirmasi user sebelum dikerjakan**, karena mengubah arti tabel harian warung:

| Sekarang (report_monthly) | Setelah (cash_book_monthly) |
|---|---|
| Kolom: SALDO AWAL · **OMSET** · **BELANJA** · SALDO AKHIR | Kolom: SALDO AWAL · **KAS MASUK** · **KAS KELUAR** · SALDO AKHIR |
| Saldo awal = laci shift (brankas diabaikan) | Saldo awal = total kantong warung (brankas+laci+qris) di awal bulan |
| Saldo akhir = closing laci | Saldo akhir = total treasury warung = cocok dgn Saldo Live |
| Omset gross tampil di tabel | Omset & Laba 13% pindah ke strip KPI atas (sudah ada di sana) |

Ini pemisahan Buku Kas vs Laba sesuai filosofi v4. Konter sudah seperti ini.

### Implementasi (jika disetujui) — `_tab-laporan.tsx`
- Di `load()`: tambah promise `cash_book_monthly` untuk `p_segment: "warung"` (sekarang hanya konter di `:129`). Simpan ke state `warungCashBook`.
- Kartu Warung (`:269`–`358`): ganti panel ringkasan + tabel harian dari basis `report_monthly` ke basis `warungCashBook`, **persis meniru struktur kartu Konter** (`:360`–`434`) — pakai `groupCashBookByWeek`, `BKRow`, kolom KAS MASUK/KAS KELUAR.
- Strip KPI atas (`:238`–`263`) **tetap** (omset/laba warung dari `report_monthly`) — `report_monthly` masih di-load untuk KPI & laba.
- Selisih-vs-kasir warung lama dihapus (tidak relevan untuk cash book penuh; rekonsiliasi jadi: Saldo Akhir = Saldo Live).

### Export XLS — `lib/report-xlsx.ts`
- `buildReportWorkbook` sekarang terima `konterCashBook`. Tambah `warungCashBook` dan ubah sheet warung agar pakai cash book (kolom Kas Masuk/Keluar) sejajar konter. Periksa pemanggil di `handleExport` (`_tab-laporan.tsx:153`).

### Verifikasi Fase 2
- Saldo Awal Brankas warung (Fase 1) kini muncul sebagai **Saldo Awal** di kartu Warung Laporan. ✓
- Saldo Akhir kartu Warung Laporan = total Saldo Live warung.
- Buka transaksi/shift warung → kas masuk/keluar tetap tercatat sebagai flow (bukan baseline).
- `npm run build` lolos.

---

## Out of scope
- Tidak mengubah `report_monthly` (tetap sumber KPI omset/laba).
- Tidak menambah saldo awal untuk laci (di-set saat shift buka) / e-money (sudah dari `deposit_sources`) / voucher (dari produk). Hanya **brankas**.
- Guard saldo negatif brankas tidak ditambah.

## Urutan
1. **Fase 1** dulu — deliver entri Saldo Awal Brankas, konter langsung nyambung.
2. **Konfirmasi** keputusan tabel warung (lihat Fase 2).
3. **Fase 2** — sambungkan kartu Warung Laporan.
