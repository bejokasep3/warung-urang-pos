# Implementation Plan — Tandai "Bukan Transaksi, Tambah Saldo Dompet"

> Dokumen handoff untuk dikerjakan model Sonnet. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi, larangan, infra) sebelum mulai.

## 1. Latar Belakang & Masalah

Email yang **menambah saldo dompet** (DANA/SeaBank/GoPay) ada **dua jenis** yang notifikasinya mirip ("uang masuk" / "uang diterima"):

1. **Tarik tunai** (pelanggan tarik tunai → saldo dompet naik). Ini **transaksi nyata** (ada laba/biaya admin) dan **harus tercatat** sebagai transaksi (produk `tarik tunai`, `balance_effect=credit`).
2. **Pengisian saldo oleh admin/kepala toko** (refill modal supaya bisa jualan pulsa/token). Ini **BUKAN transaksi/omset** — hanya menambah saldo dompet.

Karena teks notif keduanya hampir identik (sama-sama "uang masuk Rp X"), **sistem tidak bisa membedakan otomatis**. Di `webhook-ingest`, sinonim `"uang masuk" / "dana masuk" / "terima"` memang **sengaja dihapus** dari `TYPE_SYNONYMS` ([webhook-ingest/index.ts:176](../supabase/functions/webhook-ingest/index.ts)). Akibatnya kedua email itu jatuh ke antrian `pending_review` di `/transactions`.

**Keputusan desain:** keputusan diserahkan ke **admin secara manual** di antrian review:
- Jika **tarik tunai** → admin pakai tombol **"Pilih produk"** yang sudah ada → kategorikan ke produk `tarik tunai` (alur `assign_pending_transaction` — saldo otomatis kredit, dihitung omset/laba).
- Jika **pengisian saldo admin** → admin pakai tombol **BARU** **"Bukan transaksi (tambah saldo)"** → saldo dompet bertambah, transaksi pending **di-void** (tetap terlihat di history dengan badge Void, tidak dihitung omset).

> Keputusan user yang sudah dikonfirmasi:
> - Tarik tunai **tetap jadi transaksi** (bukan masuk alur "bukan transaksi").
> - Entri pending yang ditandai "bukan transaksi" → **disimpan sebagai `voided`** (bukan dihapus permanen). Saldo tetap bertambah & tercatat di `deposit_mutations`.

## 2. Perubahan Backend (Supabase)

### 2a. RPC baru: `resolve_pending_as_deposit`
Terapkan via MCP `apply_migration` **dan** simpan salinan SQL di `supabase/migrations/014_resolve_pending_as_deposit.sql`. Project ref ada di memory `pos-kita-infrastructure`.

Atomik: kredit saldo + catat mutasi + void transaksi dalam satu fungsi `security definer`.

```sql
-- 014_resolve_pending_as_deposit.sql
-- Tandai transaksi webhook pending_review sebagai "bukan transaksi":
-- tambah saldo dompet (deposit_sources) + catat deposit_mutations (topup),
-- lalu void transaksinya supaya tidak dihitung omset.
create or replace function public.resolve_pending_as_deposit(
  p_tx_id uuid,
  p_source_id uuid,
  p_amount numeric,
  p_note text default null
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_tx transactions%rowtype;
  v_src deposit_sources%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Hanya admin';
  end if;

  select * into v_tx from transactions where id = p_tx_id for update;
  if not found or v_tx.status <> 'pending_review' then
    raise exception 'Transaksi tidak ditemukan atau bukan pending review';
  end if;

  -- Scoping cabang: super-admin bebas; admin cabang hanya cabangnya
  if not public.is_super_admin()
     and v_tx.branch_id is distinct from public.current_branch() then
    raise exception 'Transaksi di luar cabang Anda';
  end if;

  select * into v_src from deposit_sources where id = p_source_id;
  if not found or v_src.branch_id is distinct from v_tx.branch_id then
    raise exception 'Dompet tidak ditemukan / beda cabang';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal tidak valid';
  end if;

  -- Tambah saldo + catat mutasi (positif = masuk)
  update deposit_sources set balance = balance + p_amount where id = p_source_id;
  insert into deposit_mutations (source_id, amount, type, transaction_id, note)
    values (p_source_id, p_amount, 'topup', p_tx_id,
            coalesce(nullif(btrim(p_note), ''), 'Pengisian saldo (bukan transaksi)'));

  -- Buang item sementara yang belum apply, lalu void transaksi
  delete from transaction_items where transaction_id = p_tx_id and not stock_applied;
  update transactions set status = 'voided' where id = p_tx_id;
end;
$$;

grant execute on function public.resolve_pending_as_deposit(uuid, uuid, numeric, text) to authenticated;
```

Catatan:
- `deposit_mutations.type` enum sudah punya nilai `topup` (dipakai `adjust_deposit`). `amount` positif = masuk (konsisten dgn ledger). `transaction_id` ditautkan untuk jejak audit.
- Helper `is_admin()`, `is_super_admin()`, `current_branch()` sudah ada (lihat `002_functions_triggers.sql` & helper multi-cabang).
- Pakai `p_source_id` yang dipilih admin (jangan paksa pakai `v_tx.source_id` — dompet hasil deteksi webhook bisa salah/null).

### 2b. Regenerate types
Setelah migration: jalankan MCP `generate_typescript_types`, perbarui `packages/shared/src/database.types.ts`. Tambah signature `resolve_pending_as_deposit`. Cek tidak ada overload union (kalau ada, collapse jadi satu — lihat catatan `create_sale` di CLAUDE.md).

## 3. Perubahan Frontend (`apps/web`)

File: `apps/web/src/app/(admin)/transactions/page.tsx`.

1. **Load daftar dompet** (untuk picker). Tambah query `deposit_sources` scoped cabang:
   ```ts
   // di useEffect yang sudah ada untuk products, atau effect baru
   supabase().from("deposit_sources")
     .select("id, name, balance").eq("is_active", true).eq("branch_id", branchId)
   ```
   Gate `if (!branchId) return;`, masukkan `branchId` ke dependency array (konvensi CLAUDE.md).

2. **Tombol kedua di kartu "Perlu Review".** Di samping tombol "Pilih produk" yang sudah ada (sekitar [transactions/page.tsx:157](../apps/web/src/app/(admin)/transactions/page.tsx)), tambah tombol **"Bukan transaksi"** (`variant="secondary"`/ghost) yang membuka modal baru `depositTx`.

3. **Modal baru "Tambah ke Saldo Dompet".** Mirip modal "Kategorikan Transaksi" yang sudah ada:
   - Tampilkan isi notif (`tx.note`) + nominal terbaca.
   - `Select` **Dompet** dari `deposit_sources` — **prefill** ke `tx.source_id` jika webhook sudah deteksi dompet (`source_wallet`), kalau tidak biarkan kosong/wajib pilih.
   - `Input` **Nominal** — prefill `tx.total` (boleh diedit admin kalau parse meleset). Pakai pola input angka yang sudah ada di app.
   - `Input`/textarea **Catatan** opsional.
   - Tombol Konfirmasi → panggil:
     ```ts
     await supabase().rpc("resolve_pending_as_deposit", {
       p_tx_id: tx.id, p_source_id: sourceId, p_amount: amount, p_note: note || null,
     });
     ```
   - Sukses → `setDepositTx(null)` + `load()`.

4. **UI/UX wajib** (CLAUDE.md): dark cool-black, **sudut lancip (radius 0–2px)**, angka tabular/monospace, label uppercase tracking lebar. Reuse komponen `Modal/Field/Select/Input/Button` dari `@/components/ui`. Ikut gaya modal yang sudah ada.

5. Setelah aksi, transaksi muncul sebagai **Void** di history (badge merah, lewat `STATUS_BADGE.voided`) — tidak masuk `totalShown` (sudah difilter `status === "confirmed"`). Tidak perlu ubah filter.

## 4. Verifikasi (WAJIB sebelum selesai)

1. **Cek alur tarik tunai sudah benar kredit saldo.** Pastikan versi **terdeploy** dari `assign_pending_transaction` + trigger `_apply_item_stock` benar-benar **menambah** saldo dompet saat produk `balance_effect='credit'` (file migration `002` yang ada di repo adalah versi LAMA yang selalu mengurangi `cost` & abaikan `balance_effect` — versi rework ada di project, lihat catatan `006_digital_workflow.sql:42`). Inspeksi via MCP `execute_sql` (`pg_get_functiondef`) sebelum mengandalkannya. Jika ternyata belum menangani credit/`source_id` dengan benar, **stop & lapor** — itu bug terpisah, jangan diam-diam dibetulkan tanpa konfirmasi.
2. **Investigasi laporan "transaksi pulsa tidak terbaca".** Belum bisa didiagnosis tanpa data nyata. Via MCP:
   - Lihat `webhook_events` terbaru (kolom `payload_text`, `status`, `transaction_id`) untuk email pulsa yang dimaksud — apakah jatuh `ignored` / `unmatched` / `matched`.
   - Lihat tabel `webhook_rules` — apakah ada rule (pattern) buatan user yang terlalu lebar sehingga menyalahkategorikan email. Jika ada rule "topup/uang masuk" yang nyangkut, **konsultasikan ke user** apakah dihapus/dipersempit (jangan auto-hapus).
   - Laporkan temuan; perbaikan parser/rule di luar scope dokumen ini kecuali user setuju.
3. `cd apps/web && npx tsc --noEmit` bersih.
4. Uji end-to-end satu siklus di web (user yang akan test webhook nyata dari HP — JANGAN jalankan app mobile sendiri).

## 5. Di Luar Scope
- Perubahan `apps/mobile`.
- Auto-deteksi tarik tunai vs topup (tidak reliable — sengaja manual).
- Parser/aturan webhook baru, kecuali temuan §4.2 disetujui user.
- Fitur rekonsiliasi statement (`plan-rekonsiliasi-dompet.md`) — terpisah.

## 6. Checklist Eksekusi
- [ ] Migration `014_resolve_pending_as_deposit.sql` (MCP + salinan SQL).
- [ ] `generate_typescript_types` → update `packages/shared/src/database.types.ts`.
- [ ] Frontend: load `deposit_sources`, tombol "Bukan transaksi", modal tambah saldo, panggil RPC.
- [ ] Verifikasi §4 (alur tarik tunai + investigasi pulsa + tsc).
- [ ] Konfirmasi ke user untuk test webhook nyata dari HP.
