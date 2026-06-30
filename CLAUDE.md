# POS-KITA

POS internal untuk bisnis gabungan **warung kelontong (barang fisik)** + **konter digital (pulsa, token, top-up, transfer, tarik tunai)**. Bahasa UI & komentar: Indonesia. Mata uang IDR.

## Arsitektur

Monorepo (npm workspaces, **kecuali mobile**):

| Path | Isi | Stack |
|---|---|---|
| `apps/web` | Panel admin (responsive, bisa dari HP) | Next.js 16 (App Router, Turbopack), Tailwind v4, Recharts, **xlsx (SheetJS)** |
| `apps/mobile` | App kasir staff | Expo SDK 54 + expo-router + expo-camera + AsyncStorage |
| `packages/shared` | Tipe DB hasil codegen + konstanta | TypeScript (`@pos-kita/shared`) |
| `supabase/functions` | Edge Functions (Deno) | `webhook-ingest`, `admin-staff` |
| `supabase/migrations` | Salinan referensi migration SQL | — |

Backend: **Supabase** (Postgres + Auth + Storage + Edge Functions). Project ref & rahasia infra tersimpan di memory (`pos-kita-infrastructure.md`) — baca itu untuk ref project, akun default, dan catatan free-tier.

> ⚠️ **apps/mobile SENGAJA di luar workspaces** (punya `package-lock.json` sendiri). Jangan masukkan kembali — hoisting npm memasang versi react-native salah karena web & mobile beda versi React. `@pos-kita/shared` terhubung via `file:../../packages/shared` + Metro `watchFolders`.

## Perintah

```bash
npm run web                              # dev server admin web (apps/web)
npm run mobile                           # Expo dev server (staff) — user scan QR di HP
cd apps/web && npx tsc --noEmit          # typecheck web
cd apps/mobile && npx tsc --noEmit       # typecheck mobile
cd apps/web && npm run build             # build web
cd apps/mobile && eas update --channel production --message "..."  # OTA update mobile (JS only)
cd apps/mobile && eas build --platform android --profile preview   # build APK baru (kalau ada native change)
```

Operasi DB/Edge Function via **Supabase MCP tools** (`apply_migration`, `execute_sql`, `deploy_edge_function`, `generate_typescript_types`, dll). Setiap ubah skema: terapkan via MCP **dan** simpan salinan SQL di `supabase/migrations/`.

## Model Data (inti)

- **Auth**: username + PIN 6 digit → email sintetis `<username>@pos.local` (PIN = password). Tabel `profiles` (id, username, display_name, role `admin`/`staff`/`owner`, is_active, **branch_id**).
  - Role `owner`: read-only, global (`branch_id = NULL`). Login ke `/owner`, bukan `/dashboard`. Hanya boleh akses RPC `security definer`. Tidak menyentuh tabel mentah (tidak ada RLS write untuk owner).
- **Multi-cabang**: tabel `branches` (id, name, **code**, is_active, **webhook_secret**). `branch_id` ada di profiles/products/deposit_sources/shifts/transactions. Helper SQL: `current_branch()`, `is_super_admin()` (admin + branch_id NULL = **super-admin**, lihat semua cabang), `is_owner()`. RLS semua tabel scoped: `is_super_admin() or branch_id = current_branch()`. Cabang default `utama` menampung data lama.
- **Shift**: 1 shift `active` per staff (partial unique index). Punya kas **KONTER** (`opening_cash`, `closing_cash`, `cash_variance`) + **WARUNG** (`*_warung`). Absen selfie → Storage bucket `attendance` (privat). Resume otomatis jika app ditutup.
- **Produk** (`products`): `type` physical/digital; `pricing_mode` fixed/open_amount/preset; `balance_effect` debit/credit/none. Preset → tabel `product_options` (label/amount/price/cost). open_amount → `fee_tiers` (biaya admin = laba per range nominal).
- **Dompet** (`deposit_sources`): saldo per sumber (DANA/SeaBank/GoPay). `deposit_mutations` mencatat tiap perubahan. Tarik tunai → `balance_effect=credit` (saldo dompet NAIK).
- **Transaksi**: `source` manual/webhook, `status` confirmed/pending_review/voided, `segment` warung(fisik)/konter(digital), `source_id` (dompet per-transaksi), `customer_ref` (no HP/no token dari webhook). ⚠️ Tabel `transactions` **TIDAK punya kolom `updated_at`** — jangan tambahkan di SQL/RPC apapun yang UPDATE tabel ini (runtime error 42703).
- **RPC penting**: `create_sale(p_product_id, p_cost?, p_source_id?, ...)` — `p_cost` opsional, override modal produk untuk transaksi preset; `start_shift`/`close_shift` (terima 2 saldo konter+warung), `adjust_deposit`, `void_transaction`, `assign_pending_transaction`, `revenue_series`/`segment_summary`/`shift_leaderboard` (semua terima `p_branch_id` opsional, `security definer` dengan guard `is_admin() or is_owner()`), `branch_overview(p_from, p_to)` (rollup per cabang — dipakai owner dashboard & admin global view).
- **Laporan bulanan**: tabel `branches` punya kolom `warung_margin_pct numeric(5,2) default 13` (margin % per cabang). RPC `report_monthly(p_year, p_month, p_branch_id?)` → data harian (warung_omset, warung_tx, konter_omset, konter_profit, konter_tx), generate_series agar tanggal lengkap. RPC `set_warung_margin(p_branch_id, p_pct)` untuk update margin (admin cabangnya sendiri saja; super-admin bebas). **Laba warung dihitung di klien** (omset × margin%), bukan di RPC — supaya margin bisa di-override sementara tanpa ubah DB.

## Webhook (otomasi transaksi digital)

Alur: notif email diteruskan → **make.com** → POST ke `functions/v1/webhook-ingest` (auth header `x-webhook-secret`, **bukan JWT**). make.com kirim data **mentah** (`application/x-www-form-urlencoded`, field `sender`/`subject`/`Isi`) — **parsing dilakukan di edge function**, bukan di make.com. Function: strip HTML, deteksi sumber/jenis/nominal/modal, cocokkan ke produk preset, set transaksi confirmed atau `pending_review` jika tak dikenal.

**Routing cabang via secret per-cabang** (migration `013`): tiap cabang punya `branches.webhook_secret` unik. Edge function cek `x-webhook-secret` lawan `webhook_secret` semua cabang aktif → cabang terdeteksi otomatis. Fallback: cek global secret di `app_settings.webhook_secret` lalu routing lama `branch=<code>` / fallback `utama` (backward-compat). RPC `regenerate_branch_webhook_secret(p_branch_id)` untuk rotate secret. UI setting ada di `/webhooks` (admin).

Setup make.com per warung: buat skenario mailhook → forward email notif warung ke alamat mailhook → set header `x-webhook-secret = <secret cabang dari halaman Webhook>` → POST ke endpoint. Tidak perlu field `branch=` tambahan.

- **Filter non-transaksi**: `IGNORE_PATTERNS` di `webhook-ingest` menyaring laporan bulanan, promo, OTP. Email yang cocok masuk `webhook_events` dengan `status='ignored'` dan tidak dibuat transaksi.
- **`segment` wajib diisi**: setiap insert transaksi dari webhook harus set `segment: "konter"`.
- **Modal dari email**: `labeledAmount(text, COST_LABELS)` mengekstrak "Total Pembayaran / Harga / Modal" dari teks notif sebagai modal (cost) produk preset.
- **Pencocokan opsi preset (pulsa/token) — nearest-option**: nominal di email adalah **harga bayar (modal)**, BUKAN nominal produk (mis. token 50rb dibayar 51.400). Logika: (a) exact match `amount === opt.amount` dulu; (b) jika gagal, snap ke opsi dengan `amount` **terdekat** ke `emailCost` dengan toleransi `max(3000, 5% nominal opsi)`. `unit_price = opt.price` (harga jual dari setting), `unit_cost = emailCost` (modal dari email). Jangan ubah ke exact-only — akan selalu unmatched untuk pulsa/token.
- **Transaksi `pending_review` + `webhook`** bisa dihapus permanen dari halaman `/transactions` admin (RLS DELETE policy migration `012`). Gunakan ini untuk top-up saldo dompet yang salah terbaca sebagai omset.

## Struktur Route Web (`apps/web/src/app/`)

| Route Group | Path | Keterangan |
|---|---|---|
| `(admin)` | `/dashboard`, `/staff`, `/products`, dst. | Layout sidebar + BranchProvider. Guard: role admin/staff, is_active. |
| `(admin)` | `/reports` | Laporan bulanan: tabel harian M1–M4, KPI, export XLS 2-sheet. |
| `(owner)` | `/owner` | Layout header minimal (amber). Guard: role owner saja. Tanpa sidebar/BranchProvider. |
| `login/` | `/login` | Publik. Redirect: owner → `/owner`, admin/staff → `/dashboard`. |
| `page.tsx` (root) | `/` | Client component — cek auth lalu redirect ke `/owner` atau `/dashboard`. |

### Halaman `/staff`
Riwayat shift **per-tanggal** (bukan per-orang) — pilih tanggal via tombol ‹ prev / next › / "Hari ini". Klik kartu shift → buka `ShiftDetailModal` (modal lebar): foto absen, KPI, `SegmentCard` report tutup shift (mirror mobile `end-shift.tsx`), transaksi expandable dengan detail item+laba, mutasi dompet. Komponen ada di `apps/web/src/components/shift-detail.tsx`. Per-orang tidak diperlukan — tidak ada accordion inline.

### Admin Dashboard — Global View
Super-admin (`role=admin, branch_id=NULL`) otomatis masuk mode **Global** di `/dashboard`. Toggle [Global] / [Per Cabang] tersedia. Global view: KPI semua cabang, chart 30 hari, tabel performa per cabang, daftar shift aktif lintas cabang, leaderboard global.

### Owner Dashboard (`/owner`)
Read-only, semua cabang. KPI bulan ini, AreaChart 30 hari, split warung/konter, kartu per cabang (badge TERATAS/PENDING/SHIFT AKTIF, merah jika wallet < 50k). Klik kartu → drill-down chart + leaderboard cabang.

## Konvensi UI/UX (preferensi user — WAJIB)

- **Tema dark "cool black", sudut LANCIP** (radius 0–2px) — JANGAN generik/rounded.
- Angka monospace/tabular, label uppercase tracking lebar.
- Login mobile: **PIN pad ala lockscreen** — brand lockup (logo mark lancip + nama app), card identitas "MASUK SEBAGAI" dengan badge UBAH, dots PIN dengan bounce animation, numpad 68px per tombol dengan card + border hairline, safe area insets, status text kontekstual. Auto-submit 6 digit, no system keyboard, ingat username terakhir via AsyncStorage.
- Numpad custom di semua input (NO keyboard sistem — pernah jadi masalah menutupi input).
- **Shift close — konter strict**: banner variance konter: ANY selisih ≠ 0 → banner merah "⚠ TIDAK SESUAI". Warung tetap amber (lebih) / merah (kurang). Prop `strict` di komponen `SegmentCard`.
- Halaman admin: pakai `useBranch()` dari `@/lib/branch`, gate query `if (!branchId) return;` lalu `.eq("branch_id", branchId)` + `branchId` di dependency array. Super-admin punya BranchSwitcher; insert sertakan `branch_id`.

## Aturan kerja

- **Wajib Rencana Implementasi (`implementation_plan.md`)**: Selama masa trial/live testing ini, semua perubahan, fix, atau modifikasi skema database wajib membuat Rencana Implementasi terlebih dahulu dan disetujui user sebelum mulai coding/eksekusi.
- **Migrasi Database**: Rencana implementasi tetap wajib (lihat di atas) & disetujui user dulu. Setelah disetujui, **push/apply ke live (`xcxfafvkzorevpoeozjf`) boleh langsung kalau user memintanya** — termasuk migrasi destruktif (DROP, ALTER COLUMN, data mutation). Default tetap rekomendasikan test di dev (`izkdvojjcdsanthptutl`) dulu untuk perubahan destruktif/berisiko, tapi kalau user sudah minta langsung ke live, kerjakan. Jangan input data uji coba ke live.
- **OTA update mobile**: `EXPO_PUBLIC_*` env vars di-inline saat build. Untuk `eas update` (OTA), env vars **wajib ada di EAS Project Environment Variables** (expo.dev → project → Settings → Environment Variables) — bukan hanya di `eas.json` `env` (itu hanya untuk `eas build`). Kalau tidak di-set di sana, bundle OTA akan `undefined` → network error saat login. Sudah di-setup untuk project `pos-kita-kasir`. OTA hanya untuk perubahan JS — kalau ada perubahan native (tambah package dengan native module, ubah app.json config native), tetap perlu `eas build` baru.
- **Pahami maksud user dulu sebelum eksekusi — jangan bikin asumsi sendiri.**
- JANGAN jalankan/preview app mobile sendiri — **user yang test di HP**-nya.
- JANGAN edit file ber-karakter non-ASCII via PowerShell `Set-Content`/`Get-Content` (mojibake `Â`/`Ã—`). Pakai tool Edit/Write, atau `[IO.File]::WriteAllText` dengan UTF8 eksplisit.
- **apps/web pakai Next.js 16 yang punya breaking changes** — baca `node_modules/next/dist/docs/` sebelum tulis kode Next. **apps/mobile Expo SDK 54** — baca `https://docs.expo.dev/versions/v54.0.0/`.
- **Buat user Supabase via SQL:** saat INSERT manual ke `auth.users`, kolom token (`confirmation_token`, `recovery_token`, `email_change`, `email_change_token_new`, `email_change_token_current`, `phone_change`, `phone_change_token`, `reauthentication_token`) HARUS diisi `''` (string kosong), **bukan NULL**. GoTrue Go gagal scan NULL ke `string` → login error generik. Selalu gunakan Edge Function `admin-staff` untuk buat user baru agar ini otomatis tertangani. `auth.identities` juga wajib diisi manual jika INSERT langsung; `provider_id` harus `user_id::text` (bukan email).
- **`packages/shared/src/database.types.ts`**: di-maintain manual (hasil `generate_typescript_types` via MCP). Setelah generate ulang, cek kalau ada overload union di RPC — collapse ke satu definisi dengan semua param opsional supaya TypeScript tidak menolak param yang ada di salah satu overload saja. Contoh: `create_sale` pernah generate 2 overload (dengan/tanpa `p_cost`) — harus digabung jadi satu.

# Code Philosophy
Before writing any code, stop at the first rung that holds:
1. Does this need to exist? → no: skip it (YAGNI)
2. Does stdlib do it? → use it
3. Native platform feature? → use it  
4. Installed dependency already does it? → use it
5. Can it be one line? → one line
6. Only then: write the minimum that works

Never sacrifice: validation, error handling, security, accessibility.