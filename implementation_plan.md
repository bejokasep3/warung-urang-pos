# Rencana Implementasi — Pengaturan Stok + Batch Kulakan (FIFO)

**Tanggal:** 2026-06-30
**Status:** ✅ SELESAI — migration `042` ter-apply ke LIVE, FIFO+void terverifikasi (uji rollback), UI tab Kulakan live. Cakupan **semua produk fisik** (`type='physical'`).

## Tujuan
Menambah pengelolaan stok berbasis **batch pembelian (kulakan)** untuk **produk fisik (voucher)**, di mana
setiap batch punya **modal (HPP) sendiri**. Saat barang terjual, modal dihitung **FIFO**: habiskan stok
batch lama dulu; kalau batch lama habis, lanjut ke batch baru dengan modal barunya.

## Keputusan (sudah dikonfirmasi user)
- **Metode HPP: FIFO** — jual batch tertua dulu, modal mengikuti batch yang dikonsumsi.
- **Input: form per-produk** (set jumlah masuk + modal/unit + catatan). *Upload gambar: BELUM, tahap berikutnya.*
- **Cakupan: produk fisik (voucher) saja.** Digital tidak tersentuh.
- **UI: tab khusus** di halaman Inventory.

---

## 1. Perubahan Database

> Migration baru: `supabase/migrations/042_stock_batches_fifo.sql`.
> Diterapkan via MCP `apply_migration`. Default ke **dev** dulu; ke **live** kalau user minta.

### 1a. Tabel `stock_batches`
Riwayat tiap kulakan + sisa stok per batch (sumber kebenaran FIFO).

| kolom | tipe | ket |
|---|---|---|
| `id` | uuid pk | |
| `branch_id` | uuid not null | RLS scoped |
| `product_id` | uuid not null → products | |
| `qty_received` | numeric(14,2) not null | jumlah masuk |
| `qty_remaining` | numeric(14,2) not null | sisa belum terjual (untuk FIFO) |
| `unit_cost` | numeric(14,2) not null | modal/unit batch ini |
| `note` | text | opsional |
| `created_by` | uuid | staff pencatat |
| `created_at` | timestamptz default now() | urutan FIFO |

RLS: mirror `products` (`is_super_admin() or branch_id = current_branch()`); guard insert/update lewat RPC.
Index: `(product_id, created_at)` untuk konsumsi FIFO, `(branch_id)`.

### 1b. Tabel `stock_batch_consumptions`
Catatan batch mana yang terpakai per item transaksi — supaya **void bisa mengembalikan stok ke batch yang benar**.

| kolom | tipe |
|---|---|
| `id` | uuid pk |
| `transaction_item_id` | uuid → transaction_items (on delete cascade) |
| `batch_id` | uuid → stock_batches |
| `qty` | numeric(14,2) |
| `unit_cost` | numeric(14,2) (snapshot) |
| `created_at` | timestamptz default now() |

### 1c. RPC `add_stock_batch(p_product_id, p_qty, p_unit_cost, p_note default null)`
`security definer`, guard `is_admin()`/staff + cek produk milik cabang & `type='physical'`.
- Insert `stock_batches` (`qty_remaining = p_qty`, `created_by = auth.uid()`).
- Panggil `_sync_product_stock(p_product_id)`.

### 1d. Helper `_sync_product_stock(p_product_id)`
- `products.stock_qty = Σ qty_remaining` semua batch produk.
- `products.cost = unit_cost` batch tertua yang `qty_remaining > 0` (= batch yang sedang dijual / front FIFO). Kalau tak ada sisa, biarkan cost terakhir.

### 1e. Modifikasi `_apply_item_stock` (potong stok saat jual)
Untuk produk **physical + ada batch**:
- Loop batch `order by created_at asc where qty_remaining > 0`, konsumsi sampai `qty` terpenuhi.
- Tiap batch terpakai: kurangi `qty_remaining`, insert `stock_batch_consumptions`, akumulasi `Σ(qty×unit_cost)`.
- Kalau stok batch **kurang** dari qty (oversell): sisa qty pakai `products.cost` sebagai fallback (tidak memblok penjualan).
- Set `transaction_items.unit_cost = total_cost / qty` (modal FIFO tertimbang) → laba otomatis benar di semua laporan.
- Panggil `_sync_product_stock`.
- Produk physical **tanpa batch** (data lama) → perilaku LAMA tetap (kurangi `stock_qty`, `unit_cost` tak diubah). **Backward-compatible.**

### 1f. Modifikasi `_reverse_item_stock` (void / batal)
Untuk produk physical:
- Kalau ada `stock_batch_consumptions` utk item → kembalikan `qty_remaining` per batch, hapus baris konsumsi, `_sync_product_stock`.
- Kalau tidak ada (data lama) → perilaku LAMA (`stock_qty + qty`).

### 1g. Integrasi `aset_voucher` (Keuangan)
`treasury_overview` & `konter_capital_overview` (migration 022) menghitung Stok Voucher = `Σ stock_qty × products.cost`.
Dengan multi-batch ini tak akurat. Ubah jadi:
- Nilai voucher = `Σ(qty_remaining × unit_cost)` dari `stock_batches` untuk produk kategori voucher (per cabang),
- **Fallback** ke `stock_qty × products.cost` untuk produk voucher yang belum punya batch (data lama).

---

## 2. Perubahan Web (`apps/web`)

### 2a. Restrukturisasi `/inventory` jadi tab (mirror pola `/keuangan`)
Tab bar + ekstrak komponen ke file `_tab-*.tsx`:
- **Tab "Stok"** — tabel produk fisik existing (badge stok + "Ubah stok" manual), ditambah kolom **Modal aktif** & **jml batch**.
- **Tab "Kulakan (Batch)"** — *BARU*:
  - Form catat batch: pilih produk fisik → jumlah masuk → modal/unit → catatan → `add_stock_batch`.
  - Per produk: daftar batch aktif (sisa qty, modal, tanggal) urut FIFO; badge **"sedang dijual"** di batch front.
- **Tab "Dompet"** — kartu saldo deposit existing (dipindah dari halaman utama).

Semua query tetap pakai `useBranch()` + gate `if (!branchId) return;` + `branch_id` (sesuai konvensi).

### 2b. Komponen UI
Pakai komponen existing (`Card/Button/Input/Field/Modal/Badge/table*`). Tema dark lancip, angka tabular — sesuai konvensi.

---

## 3. Tipe & Codegen
- `generate_typescript_types` via MCP setelah migration → update `packages/shared/src/database.types.ts`
  (tabel `stock_batches`, `stock_batch_consumptions`, RPC `add_stock_batch`). Collapse overload bila muncul (sesuai aturan).

---

## 4. Urutan Kerja
1. Tulis & terapkan migration `042` (dev dulu / live bila diminta).
2. Regenerate types, rapikan `database.types.ts`.
3. Restrukturisasi `/inventory` ke tab + tab Kulakan baru.
4. `cd apps/web && npx tsc --noEmit` + build cek.
5. Verifikasi di preview: catat batch → jual (seed) → cek `unit_cost` FIFO benar → void → stok balik.

## 5. Risiko & Catatan
- **Tidak menyentuh `transactions` UPDATE** (aman dari isu `updated_at`). FIFO hanya UPDATE `transaction_items` & `stock_batches`.
- **Oversell** dibiarkan (fallback `products.cost`) supaya tak memblok kasir; bisa diperketat nanti.
- **`create_sale` `p_cost` override** diabaikan untuk produk physical ber-batch (FIFO yang menentukan) — sesuai tujuan.
- **Mobile**: tidak ada perubahan native; alur jual kasir tetap sama (FIFO transparan di backend).
- Tahap berikutnya (di luar scope): upload gambar nota batch.

## 6. Butuh Konfirmasi
1. **Lokasi terap migration**: dev (`izkdvojjcdsanthptutl`) dulu, atau langsung live (`xcxfafvkzorevpoeozjf`)?
2. **Identifikasi voucher**: pakai `category='voucher'` (seperti `aset_voucher` sekarang) atau semua produk `type='physical'`?
