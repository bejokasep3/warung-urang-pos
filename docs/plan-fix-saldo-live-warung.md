# Plan: Fix Saldo Live Warung tidak ikut update saat brankas dikoreksi

**Status:** rencana, belum dikerjakan
**Eksekutor:** Sonnet
**File:** `apps/web/src/app/(admin)/keuangan/page.tsx` (tab Saldo Live)

---

## 1. Keluhan user

Di tab **Saldo Live**, angka besar "Saldo Live" tiap segmen seharusnya = **total saldo di SEMUA kantong** segmen itu:

- **Warung** = brankas + laci + QRIS (tidak ada tempat uang lain).
- **Konter** = brankas + laci + dompet e-money/bank + stok voucher.

User memasukkan penyesuaian (adjust) ke **Brankas Warung** → jadi Rp 20.000.000 (terlihat di section BRANKAS, TOTAL warung = Rp 20.000.000), **tapi angka besar "Saldo Live" kartu Warung tetap Rp 0**. Tidak ikut update.

(Sisi Konter benar: saldo total Rp 2.500.000 cocok dengan TOTAL kantong konter.)

---

## 2. Diagnosis (sudah diverifikasi di kode)

`keuangan/page.tsx:251`:

```ts
const saldoWarungLive = lastShift
  ? (lastShift.closing_cash_warung ?? lastShift.opening_cash_warung)
  : null;
const saldoKonterLive = (overview?.aset_dompet ?? 0) + (overview?.aset_voucher ?? 0) + (overview?.aset_tunai ?? 0);
```

**Akar masalah — warung & konter pakai sumber data BEDA:**

| | Sumber `saldoLive` sekarang | Ikut adjust brankas? |
|---|---|---|
| **Warung** | `lastShift.closing_cash_warung` (snapshot kas laci saat shift terakhir) | ❌ TIDAK — shift tidak berubah saat `adjust_cash` |
| **Konter** | `overview.aset_tunai` (= `cash_accounts` laci+brankas konter, dari `treasury_overview`) + dompet + voucher | ✅ YA — `adjust_cash` → `_cash_move` update `cash_accounts`, `treasury_overview` baca itu |

Jadi konter membaca **saldo kantong live** (`cash_accounts`), sedangkan warung membaca **snapshot shift**. Penyesuaian manual (`adjust_cash`) hanya mengubah `cash_accounts` → konter ikut, warung tidak.

Bukti pendukung: `pockets` (dari `treasury_overview`) sudah benar — `warungPockets` total = Rp 20.000.000 (itu yang ditampilkan di section BRANKAS). Hanya angka "Saldo Live" yang salah sumber.

---

## 3. Perbaikan

Samakan warung dengan pola konter: **hitung dari kantong (`pockets`), bukan dari shift.**

### 3a. Ganti perhitungan `saldoWarungLive` (`page.tsx:251`)

`saldoWarungLive` = jumlah semua kantong warung (brankas + laci + QRIS), sama dengan TOTAL yang sudah dihitung `PocketGroup`.

```ts
const saldoWarungLive = pockets
  .filter(p => p.segment === "warung")
  .reduce((s, p) => s + p.balance, 0);
```

> Catatan urutan: `saldoWarungLive` (baris 251) dideklarasikan **sebelum** `warungPockets` (baris 281). Boleh: (a) inline `pockets.filter(...)` seperti di atas, atau (b) pindahkan deklarasi `warungPockets`/`konterPockets` ke atas lalu pakai `warungPockets.reduce(...)`. Pilih salah satu — konsisten.

Hasilnya `saldoWarungLive` selalu `number` (0 kalau kosong), tidak lagi `null`.

### 3b. Sesuaikan render kartu Warung (`page.tsx:399`–`409`)

- Fallback `"—"` untuk `null` tidak perlu lagi → cukup `{formatIDR(saldoWarungLive)}`.
- Subjudul kartu (`:401`) `"Kas fisik warung (shift terakhir)"` sudah tidak akurat (bukan lagi dari shift, dan termasuk QRIS yang non-fisik). Ganti jadi mis. `"Brankas + laci + QRIS warung"` atau `"Total semua kantong warung"`.
- Caption kecil di sebelah angka tetap `"saldo live"`.

### 3c. Update teks "Cara Baca" (`page.tsx:~543`)

Baris `Saldo Live Warung — uang fisik di laci saat shift terakhir (closing jika sudah tutup, opening jika masih buka).`
→ ganti jadi: `Saldo Live Warung — total semua kantong warung (brankas + laci + QRIS), update otomatis saat shift & koreksi manual.`

### 3d. Bersihkan state shift yang jadi tak terpakai (opsional tapi disarankan)

Setelah 3a, `lastShift` tidak dipakai lagi. Jika benar tidak ada konsumen lain (cek!), hapus:
- state `lastShift` + `setLastShift` (`:86`, `:134`)
- query `shiftRes` di `Promise.all` (`:118`–`119`) dan destrukturisasinya
- tipe `lastShift` inline

Kalau ragu / ingin minimal diff, boleh dibiarkan (tidak mengganggu) — tapi lebih bersih kalau dihapus.

---

## 4. Yang TIDAK diubah

- Sisi **Konter** sudah benar — jangan disentuh.
- RPC `treasury_overview`, `adjust_cash`, `_cash_move` — sudah benar, tidak diubah.
- Logika rekonsiliasi modal konter, laba bulan, setoran — di luar scope.
- Tidak menambah "grand total warung + konter" (user terima tampilan terpisah; jangan tambah fitur yang tidak diminta).

---

## 5. Verifikasi

1. `cd apps/web && npx tsc --noEmit` lolos.
2. Buka `/keuangan` tab Saldo Live. Angka besar "Saldo Live" kartu Warung harus **= TOTAL warung di section BRANKAS** (kasus user: Rp 20.000.000), bukan Rp 0.
3. Klik **Koreksi → Kas**, ubah Brankas Warung (mis. +5.000.000), Simpan → setelah refresh, angka "Saldo Live" Warung ikut naik.
4. Pastikan kartu Konter tidak berubah perilaku (tetap cocok dgn TOTAL konter).
5. `npm run build` lolos.
