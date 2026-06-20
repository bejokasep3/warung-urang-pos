# Implementation Plan — Rekonsiliasi Saldo Dompet (Safety Net)

> Dokumen handoff untuk dikerjakan model Sonnet. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi, larangan, infra) sebelum mulai.

## 1. Latar Belakang & Keputusan Desain

Konter memproses transaksi digital (top-up, pulsa, token, transfer, tarik tunai) **langsung di aplikasi dompet** (DANA/GoPay/SeaBank), bukan via API. Untuk GoPay & SeaBank, notifikasi email sudah diparse otomatis lewat `webhook-ingest`. **DANA tidak mengirim email notifikasi**, dan DANA Merchant API **tidak relevan** (dirancang untuk menerima pembayaran, bukan memantau saldo dompet keluar/masuk). Lihat kesimpulan riset di histori chat.

Karena itu tetap ada celah: transaksi bisa **terlewat dicatat** staff (sibuk melayani, antri, lupa). Fitur ini adalah **jaring pengaman (safety net)**: di akhir hari/shift, admin upload **mutasi/statement dompet**, sistem mencocokkannya dengan transaksi yang sudah tercatat, lalu menandai mana yang **belum tercatat** agar bisa dikonfirmasi.

### Prinsip yang WAJIB dipegang
1. **Tidak memblokir tutup shift.** Tutup shift tetap seperti sekarang (`close_shift`). Rekonsiliasi adalah fitur admin **terpisah**, bisa dijalankan kapan saja (per periode atau per shift). Jangan bikin shift bergantung pada upload file.
2. **Rekonsiliasi dilakukan terhadap `deposit_mutations`, BUKAN `transactions.total`.** Alasan: `transactions.total` = harga ke pelanggan (mis. pulsa 20k dijual 21k), sedangkan pergerakan saldo dompet sebenarnya = **modal/HPP** yang terdebet (mis. 18.289). `deposit_mutations.amount` adalah ledger riil per dompet (positif = masuk, negatif = keluar) — inilah yang harus dicocokkan dengan baris statement.
3. **Analogi mental:** fitur ini ke **saldo dompet** seperti `cash_variance` ke **laci kas**. User sudah paham konsep selisih kas; framing-nya sama.
4. **Review manual sebelum membuat transaksi.** Sistem TIDAK auto-create transaksi dari statement. Selalu tampilkan diff, staff/admin yang konfirmasi.
5. **Web admin only.** Mobile (app kasir) TIDAK disentuh. Parsing file & UI review jauh lebih mudah di web. (CLAUDE.md: admin web responsive, bisa dari HP.)

## 2. Arsitektur

```
Admin web  ──upload file──▶  Storage bucket `statements` (privat)
   │                                    │
   │  panggil Edge Function             ▼
   └──────────────▶  Edge Function `statement-reconcile`
                         - parse file → daftar baris (tgl, nominal, arah, saldo, ref)
                         - cocokkan ke deposit_mutations (per branch + source + nominal + waktu)
                         - simpan statement_imports + statement_lines
                         - balikkan diff (matched / unrecorded / unmatched-di-POS)
                                    │
                         Admin review di /reconciliation
                         - banner selisih saldo (closing_balance vs deposit_sources.balance)
                         - tabel diff + aksi per baris
```

Komponen mobile, H2H PPOB, dan auto-create **di luar scope** dokumen ini.

## 3. Pengiriman Bertahap (Milestones)

Kerjakan berurutan; tiap milestone bisa dirilis sendiri.

### M1 — Cek Selisih Saldo (cepat, tanpa parser) ⭐ mulai dari sini
Nilai tertinggi dengan effort terkecil, dan **tidak butuh parser file** (men-de-risk ketidakpastian format, lihat §7).

- UI admin: per dompet, input "saldo aktual menurut aplikasi" → tampilkan `deposit_sources.balance` (versi POS) → hitung **selisih**.
- Selisih = 0 → semua beres. Selisih ≠ 0 → ada transaksi belum tercatat / salah catat senilai selisih itu.
- Simpan hasil cek (opsional) untuk audit. Tampilkan di halaman `/reconciliation` dan/atau kartu dashboard.
- Tidak ada upload, tidak ada matching baris. Hanya angka vs angka.

### M2 — Upload Statement + Pencocokan Baris (inti safety net)
Pinpoint **transaksi mana** yang terlewat, bukan sekadar "ada selisih".
- Skema DB (§4), Storage bucket, Edge Function parser + matcher (§5), UI review (§6).
- **Tergantung Fase 0** (§7): butuh sample statement asli tiap dompet.

### M3 — Integrasi Laporan (opsional, fase lanjut)
- Tautkan hasil rekonsiliasi ke laporan shift / `branch_overview`.
- Badge "sudah direkonsiliasi" per periode; ringkasan selisih di owner/admin dashboard.

## 4. Skema Database (M2)

Terapkan via Supabase MCP `apply_migration` **dan** simpan salinan di `supabase/migrations/009_wallet_reconciliation.sql`. Project ref ada di memory `pos-kita-infrastructure`.

```sql
-- 009_wallet_reconciliation.sql
create type public.statement_match_status as enum ('matched', 'unrecorded', 'ignored');
create type public.statement_import_status as enum ('draft', 'reviewing', 'done');

create table public.statement_imports (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches (id),
  source_id uuid not null references public.deposit_sources (id),
  uploaded_by uuid references public.profiles (id),
  file_path text,                       -- path di bucket 'statements'
  period_from timestamptz,
  period_to timestamptz,
  opening_balance numeric(14,2),
  closing_balance numeric(14,2),        -- saldo akhir menurut statement
  pos_balance_snapshot numeric(14,2),   -- deposit_sources.balance saat import
  balance_variance numeric(14,2),       -- closing_balance - pos_balance_snapshot
  row_count int not null default 0,
  status public.statement_import_status not null default 'draft',
  created_at timestamptz not null default now()
);

create table public.statement_lines (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.statement_imports (id) on delete cascade,
  occurred_at timestamptz,
  amount numeric(14,2) not null,        -- SELALU positif; arah ada di kolom direction
  direction text not null check (direction in ('in','out')),
  running_balance numeric(14,2),
  description text,
  counterparty_ref text,                -- no HP / no rekening / nama lawan transaksi
  raw text,                             -- baris asli (audit)
  match_status public.statement_match_status not null default 'unrecorded',
  matched_mutation_id uuid references public.deposit_mutations (id),
  matched_transaction_id uuid references public.transactions (id),
  created_at timestamptz not null default now()
);
create index statement_lines_import_idx on public.statement_lines (import_id);
create index statement_imports_branch_idx on public.statement_imports (branch_id, created_at desc);
```

**RLS** (ikuti pola tabel lain — lihat `003_rls_storage.sql` & migration RLS yang ada):
- `statement_imports`: select & write `is_super_admin() or branch_id = current_branch()`, write hanya `is_admin()`.
- `statement_lines`: scope lewat join ke `import_id` (cek branch dari parent import).
- Bucket Storage `statements`: privat, pola sama seperti bucket `attendance`.

## 5. Edge Function `statement-reconcile` (M2)

Lokasi: `supabase/functions/statement-reconcile/index.ts`. Deploy via MCP `deploy_edge_function`.

### 5a. Parser (pluggable per dompet/format)
Buat dispatcher: `parseStatement(source, fileBuffer, mime) → StatementLine[]`. Implementasikan per kombinasi sumber+format sesuai sample dari Fase 0. Reuse helper dari `supabase/functions/webhook-ingest/index.ts` (sudah teruji):
- `stripHtml`, parsing nominal `Rp/IDR`, `parseCustomerRef` (no HP/no token), `labeledAmount`.
- Pertimbangkan refactor helper bersama ke file util (mis. `supabase/functions/_shared/parse.ts`) agar dipakai dua function. Cek dukungan import path di config Edge Function dulu.

Format yang mungkin (urut preferensi kemudahan):
1. **CSV/Excel** — deterministik, paling disukai. Map kolom → `StatementLine`.
2. **Paste teks** — fallback: textarea, staff tempel daftar mutasi; parse baris-per-baris pakai helper webhook.
3. **PDF** — perlu ekstraksi teks; layout beda tiap provider; paling rapuh. Hanya kalau itu satu-satunya yang bisa diekspor.

Setiap baris hasil parse: `occurred_at, amount (positif), direction ('in'|'out'), running_balance?, description, counterparty_ref?, raw`.

### 5b. Algoritma Pencocokan
Untuk satu import (branch + source + periode):
1. Ambil `deposit_mutations` untuk `source_id` tsb. dalam rentang `period_from..period_to` (join ke `transactions` untuk konteks; sertakan yang `transaction_id` null = adjustment manual).
   - mutasi `amount < 0` ⇒ pasangan untuk baris statement `direction='out'`.
   - mutasi `amount > 0` ⇒ pasangan untuk baris statement `direction='in'`.
2. Untuk tiap baris statement, cari mutasi cocok: **`abs(mutasi.amount) == baris.amount`** DAN arah sesuai DAN `occurred_at` dalam jendela waktu (mis. ±10 menit, atau dalam window shift). Greedy one-to-one (sebuah mutasi hanya dipakai sekali).
3. Klasifikasi:
   - **matched** — baris ⇄ mutasi ketemu. Set `matched_mutation_id`, `matched_transaction_id`.
   - **unrecorded** — baris statement tanpa pasangan mutasi ⇒ **kandidat transaksi terlewat**. Inilah target utama fitur.
   - **unmatched-di-POS** — mutasi tanpa pasangan baris statement ⇒ kemungkinan salah catat / dobel / di luar cutoff statement. Tandai untuk ditinjau, **jangan auto-hapus**.
4. Hitung & simpan `balance_variance = closing_balance - pos_balance_snapshot`.

## 6. UI Web Admin (M2)

Halaman baru `apps/web/src/app/(admin)/reconciliation/page.tsx` (+ link sidebar). Ikuti konvensi UI WAJIB di CLAUDE.md: **dark cool-black, sudut lancip (radius 0–2px), angka tabular/monospace, label uppercase tracking lebar**. Gunakan `useBranch()` dan gating `if (!branchId) return;` + `.eq("branch_id", branchId)` + `branchId` di dependency array. Super-admin pakai BranchSwitcher yang sudah ada.

Alur halaman:
1. Pilih dompet (source) + periode (default: rentang shift terakhir / hari ini).
2. Upload file (atau textarea paste) → panggil Edge Function.
3. **Banner selisih saldo** paling atas (paling penting): `Saldo {DOMPET} — Statement: Rp X · POS: Rp Y · Selisih: Rp Z`. Hijau jika 0, merah jika ≠ 0.
4. Tiga kelompok tabel: **Belum Tercatat (unrecorded)**, **Cocok (matched)**, **Ada di POS tapi tak ada di statement (unmatched)**.
5. Aksi per baris **unrecorded**:
   - **Catat sebagai transaksi** → pilih produk/jenis (mirip alur `assign_pending_transaction`) → panggil `create_sale` (signature: `p_product_id, p_qty, p_payment, p_price, p_note, p_amount, p_source_id, p_option_id, p_customer_ref`). RPC ini sudah set `segment` & `deposit_mutations` dengan benar.
   - **Tandai non-penjualan** (mis. top-up saldo pribadi staff, pindah antar dompet) → `adjust_deposit` agar saldo ikut terkoreksi (cek signature via `generate_typescript_types`), set baris `match_status='ignored'`.
   - **Abaikan** → `match_status='ignored'` tanpa efek.

## 7. Fase 0 — Dependensi Kritis (lakukan SEBELUM M2)

**Parser tidak bisa difinalkan tanpa sample statement asli.** Sebelum menulis parser:
1. Kumpulkan file ekspor nyata dari tiap dompet yang dipakai (DANA, GoPay, SeaBank) — minta ke user.
2. Tentukan format yang benar-benar bisa diekspor user dari tiap aplikasi (CSV? PDF? hanya bisa screenshot/copy?).
3. Kalau suatu dompet **tidak bisa** ekspor sama sekali → untuk dompet itu, M2 gugur; andalkan M1 (cek selisih saldo manual) saja.

> Jika user belum menyediakan sample saat M2 dimulai, **stop dan minta sample** — jangan menebak format.

## 8. Di Luar Scope (jangan dikerjakan)
- Perubahan apa pun di `apps/mobile`.
- Auto-create transaksi tanpa review manusia.
- Integrasi H2H PPOB / DANA Merchant API (diskusi terpisah; bukan bagian fitur ini).
- Sinkronisasi real-time saldo DANA (tidak ada API-nya).

## 9. Catatan Teknis (jangan kena jebakan)
- **apps/web = Next.js 16** (breaking changes). Baca `node_modules/next/dist/docs/` sebelum tulis kode Next.
- **Jangan edit file non-ASCII via PowerShell `Set-Content`/`Get-Content`** → mojibake. Pakai tool Edit/Write.
- `transactions.segment` **NOT NULL** — jangan insert transaksi mentah; lewat `create_sale`/RPC yang sudah menangani `segment`.
- `deposit_mutations.amount`: **positif = masuk, negatif = keluar**. Konsisten dengan ini saat matching.
- Operasi DB/Edge Function lewat **Supabase MCP**; tiap ubah skema → terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`.
- Setelah ubah skema, jalankan `generate_typescript_types` dan perbarui `packages/shared`.
- Typecheck sebelum selesai: `cd apps/web && npx tsc --noEmit`.

## 10. Checklist Eksekusi
- [ ] M1: UI cek selisih saldo per dompet (tanpa parser).
- [ ] Fase 0: kumpulkan sample statement asli tiap dompet (dari user).
- [ ] M2-DB: migration 009 + RLS + bucket `statements` (MCP + salinan SQL).
- [ ] M2-types: `generate_typescript_types` → update `packages/shared`.
- [ ] M2-fn: Edge Function `statement-reconcile` (parser per format + matcher).
- [ ] M2-ui: halaman `/reconciliation` + aksi review (create_sale / adjust_deposit / ignore).
- [ ] M3 (opsional): integrasi laporan shift / dashboard.
- [ ] `npx tsc --noEmit` web bersih; uji satu siklus end-to-end dengan sample asli.
