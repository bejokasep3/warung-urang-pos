# Implementation Plan — Webhook Page & Log Per-Cabang + Filter Tanggal

> Dokumen handoff untuk dikerjakan model Sonnet. Tulis kode mengikuti gaya kode sekitar.
> Baca dulu `CLAUDE.md` (konvensi, larangan, infra) + `apps/web/AGENTS.md` (Next.js 16 breaking changes) sebelum mulai.

> ## ⚙️ STATUS SAAT INI (baca dulu!)
> **Backend SUDAH SELESAI & live** — jangan diulang:
> - ✅ Migration `015_webhook_per_branch.sql` sudah di-apply ke DB + salinan ada di `supabase/migrations/`.
> - ✅ Edge function `webhook-ingest` sudah deploy **v17** (set `branch_id` di insert event + filter rules per cabang).
> - ✅ `packages/shared/src/database.types.ts` sudah di-update (`branch_id` di `webhook_events` & `webhook_rules`).
>
> **Yang TERSISA = hanya Frontend, dan ARAHNYA SALAH** — implementasi frontend sebelumnya membuat **selector cabang di dalam halaman** (`viewBranchId`). Itu KELIRU. Tugas Sonnet: **revisi frontend** agar halaman webhook **mengikuti `branchId` global** dari BranchSwitcher (sama seperti `/products`, `/staff`, `/transactions`) — TANPA selector cabang di halaman. Detail di **Bagian 4** (lihat blok "Yang HARUS DIREVERT"). Bagian 2 & 3 hanya untuk konteks/referensi.

## 1. Latar Belakang & Masalah

Halaman `/webhooks` ([apps/web/src/app/(admin)/webhooks/page.tsx](../apps/web/src/app/(admin)/webhooks/page.tsx)) sekarang:

- **Konfigurasi** & **Tes Webhook** → SUDAH per-cabang (pakai `branchesWithSecret`, `testBranchId`). ✅
- **Aturan Pencocokan** (`webhook_rules`) → **global**, tabel tidak punya `branch_id`. ❌
- **Log Webhook** (`webhook_events`) → **global**, tabel tidak punya `branch_id`, query `.limit(50)` tanpa filter cabang/tanggal. ❌

Akar masalah: `webhook_events` dan `webhook_rules` **tidak punya kolom `branch_id`**, dan RLS-nya admin-only global (`webhook_events_admin` / `webhook_rules_admin` di [003_rls_storage.sql:66-70](../supabase/migrations/003_rls_storage.sql)). Akibatnya admin cabang melihat rules & log **semua cabang** tercampur — susah dilacak.

**Keputusan user yang sudah dikonfirmasi:**
1. **Rules JUGA per-cabang** (bukan cuma log). Tiap cabang punya aturan pencocokan sendiri.
2. Filter log: **date picker + navigasi hari** (default hari ini, tombol ◄ ► pindah hari, input tanggal untuk loncat ke tanggal manapun). Tampilan fokus per-hari, bisa lihat hari-hari sebelumnya.

> Catatan penting: di edge function `webhook-ingest`, `branchId` SUDAH diketahui sebelum insert `webhook_events` (baris 476) dan sebelum query `webhook_rules` (baris 327). Jadi tidak ada blocker di sisi parsing — tinggal tambah kolom & filter.

---

## 2. Perubahan Backend (Supabase) — migration `015_webhook_per_branch.sql`

Terapkan via MCP `apply_migration` **dan** simpan salinan SQL di `supabase/migrations/015_webhook_per_branch.sql`.

### 2a. Tambah kolom `branch_id`

```sql
-- webhook_events
alter table public.webhook_events
  add column branch_id uuid references public.branches(id);

-- Backfill dari transaksi terkait (event yang sudah jadi transaksi)
update public.webhook_events e
  set branch_id = t.branch_id
  from public.transactions t
  where e.transaction_id = t.id and e.branch_id is null;

-- Sisa event lama tanpa transaksi → cabang default 'utama' (data lama)
update public.webhook_events e
  set branch_id = (select id from public.branches where code = 'utama' limit 1)
  where e.branch_id is null;

-- Index untuk query log per cabang per tanggal
create index if not exists webhook_events_branch_created_idx
  on public.webhook_events (branch_id, created_at desc);

-- webhook_rules
alter table public.webhook_rules
  add column branch_id uuid references public.branches(id);

-- Rules lama → assign ke cabang 'utama' (atau duplikasi ke semua cabang aktif — lihat catatan)
update public.webhook_rules
  set branch_id = (select id from public.branches where code = 'utama' limit 1)
  where branch_id is null;
```

> ⚠️ **Keputusan migrasi rules lama**: rules existing di-assign ke cabang `utama` saja (paling aman, sesuai konvensi "cabang default utama menampung data lama"). Kalau user mau rules lama berlaku di SEMUA cabang, alternatifnya duplikasi baris per cabang aktif — TANYA user dulu kalau ragu; default: ke `utama`.
>
> Setelah backfill, pertimbangkan `alter column branch_id set not null` untuk `webhook_rules` (rules harus selalu punya cabang). **JANGAN** set NOT NULL untuk `webhook_events.branch_id` — event "BRANCH TIDAK TERDETEKSI" (baris 264 edge function) memang sengaja insert tanpa cabang.

### 2b. Update RLS — scope per cabang

Ganti policy global jadi branch-scoped, konsisten dengan tabel lain (`is_super_admin() or branch_id = current_branch()`). Tetap admin-only (bukan staff).

```sql
drop policy if exists "webhook_events_admin" on public.webhook_events;
create policy "webhook_events_admin" on public.webhook_events
  for all to authenticated
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()))
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));

drop policy if exists "webhook_rules_admin" on public.webhook_rules;
create policy "webhook_rules_admin" on public.webhook_rules
  for all to authenticated
  using (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()))
  with check (public.is_admin() and (public.is_super_admin() or branch_id = public.current_branch()));
```

> Cek nama helper persis di [002_functions_triggers.sql](../supabase/migrations/002_functions_triggers.sql) / migration 013 — gunakan `is_super_admin()`, `current_branch()`, `is_admin()` yang sudah ada. Jangan bikin helper baru.

### 2c. Regenerate TypeScript types

Setelah migration, jalankan MCP `generate_typescript_types` dan update [packages/shared/src/database.types.ts](../packages/shared/src/database.types.ts): tambahkan `branch_id` di Row/Insert/Update untuk `webhook_events` & `webhook_rules`. Cek tidak ada overload union baru (lihat catatan `create_sale` di CLAUDE.md).

---

## 3. Perubahan Edge Function — `webhook-ingest`

File: [supabase/functions/webhook-ingest/index.ts](../supabase/functions/webhook-ingest/index.ts). Deploy via MCP `deploy_edge_function`.

### 3a. Set `branch_id` saat insert `webhook_events`

- **Baris ~476** (insert event sukses): tambahkan `branch_id: branchId` ke object insert.
- **Baris ~264** (insert event "BRANCH TIDAK TERDETEKSI"): biarkan `branch_id` tetap **tidak diisi / null** — ini memang event tanpa cabang. (Pastikan kolom nullable, lihat 2a.)

### 3b. Filter `webhook_rules` per cabang

- **Baris ~327-331**: tambahkan `.eq("branch_id", branchId)` pada query rules:

```ts
const { data: rules } = await supabase
  .from("webhook_rules")
  .select("id, pattern, product_id")
  .eq("is_active", true)
  .eq("branch_id", branchId)      // ← baru
  .order("priority", { ascending: true });
```

> `products` (baris ~316-319) sudah di-scope `branch_id` — jadi rule per-cabang otomatis cocok dengan produk per-cabang. Konsisten.

---

## 4. Perubahan Frontend — `apps/web/.../webhooks/page.tsx`

### Prinsip utama (KOREKSI dari implementasi sebelumnya)

Halaman webhook **mengikuti cabang yang dipilih di BranchSwitcher global** (header admin, [layout.tsx](../apps/web/src/app/(admin)/layout.tsx)) — **persis seperti** `/products`, `/staff`, `/transactions`. Sumbernya tunggal: `const { branchId } = useBranch()`. **JANGAN** ada selector/dropdown pemilih cabang di dalam halaman webhook. Saat super-admin ganti cabang di switcher global → **seluruh** isi halaman (Konfigurasi, Tes, Rules, Log) otomatis ikut cabang itu.

Pola wajib (lihat [products/page.tsx](../apps/web/src/app/(admin)/products/page.tsx)):
```ts
const { branchId } = useBranch();
// di loader:
if (!branchId) return;
... .eq("branch_id", branchId) ...
// dependency array: [branchId]
// di insert: branch_id: branchId
```

> ⚠️ **Yang HARUS DIREVERT dari implementasi sebelumnya** (kalau sudah terlanjur dibuat — versi ini salah arah):
> - **Hapus** state `viewBranchId` dan semua turunannya. Ganti semua pemakaian `viewBranchId` → `branchId`.
> - **Hapus** blok JSX selector cabang di tengah halaman (kotak "Lihat Cabang" / `isSuper && branchesWithSecret.length > 1`).
> - **Hapus** dropdown pemilih cabang di section **Tes Webhook** (`testBranchId`). Tes pakai secret cabang terpilih (`branchId`) langsung.
> - **Konfigurasi**: jangan tampilkan semua cabang untuk super-admin. Tampilkan **hanya cabang terpilih** (`branchId`).

### 4a. Konfigurasi (hanya cabang terpilih)

- Fetch secret hanya untuk cabang terpilih: `sb.from("branches").select("id, name, code, webhook_secret").eq("id", branchId).single()` (gate `if (!branchId) return;`, dep `[branchId]`).
- Tampilkan satu kartu konfigurasi (endpoint + header secret + tombol Salin + Regenerasi) untuk cabang itu saja. `regenerate_branch_webhook_secret(branchId)` tetap dipakai.
- Judul boleh diberi konteks: "Konfigurasi Webhook — {nama cabang}".

### 4b. Tes Webhook (pakai cabang terpilih)

- Hilangkan `testBranchId` + dropdown. `sendTest()` pakai `webhook_secret` cabang terpilih (dari hasil fetch 4a).
- Sisanya (input teks contoh, tombol kirim, tampilan hasil JSON) tetap. Setelah kirim → `loadLog()` agar event baru muncul.

### 4c. Rules per-cabang

- Loader rules: `if (!branchId) return;` → `.eq("branch_id", branchId)` → `.order("priority")`. Dep `[branchId]`.
- Form rule (`handleSubmit`): saat **insert** sertakan `branch_id: branchId`. Update biarkan `branch_id` apa adanya.
- Judul section: "Aturan Pencocokan — {nama cabang}".

### 4d. Log per-cabang + filter tanggal (date picker + navigasi hari)

Ganti section **"Log Webhook Terakhir"** jadi log per-hari yang bisa di-navigasi:

**State tanggal:**
```ts
const [logDate, setLogDate] = useState<string>(todayLocalISO);  // "YYYY-MM-DD" zona lokal (WIB)
```

**Query** (cabang terpilih + per hari, rentang [00:00, 24:00) lokal):
```ts
if (!branchId) return;
const start = new Date(`${logDate}T00:00:00`);          // lokal (WIB browser)
const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
const { data } = await sb
  .from("webhook_events")
  .select("*")
  .eq("branch_id", branchId)
  .gte("created_at", start.toISOString())
  .lt("created_at", end.toISOString())
  .order("created_at", { ascending: false });           // tanpa limit 50; satu hari wajar
```

> ⚠️ Timezone: `created_at` disimpan UTC. Bentuk batas hari dari waktu **lokal** (`new Date("YYYY-MM-DDT00:00:00")` memakai zona browser = WIB) lalu `.toISOString()` untuk query. Jangan bandingkan string tanggal mentah ke kolom timestamptz.

**UI kontrol tanggal** (di header Card Log):
- Tombol **◄** → `logDate` mundur 1 hari.
- **`<input type="date">`** (native — ini admin web, bukan numpad kasir mobile) `value={logDate}` `max={today}`.
- Tombol **►** → maju 1 hari; **disable** kalau `logDate >= today` (tidak ada log masa depan).
- Tombol cepat **"Hari ini"** untuk reset (tampil hanya saat bukan hari ini).
- Label tanggal terformat `id-ID` + ringkasan "N event · M cocok · K lainnya".

**Helper tanggal** (atas komponen):
```ts
function todayLocalISO(): string {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}
function shiftDateBy(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}
```

**Tampilan list**: pertahankan markup baris event (`payload_text`, waktu `toLocaleString`, badge status). `EmptyState` "Belum ada webhook masuk di tanggal ini".

> Status badge: enum `webhook_event_status` = `matched` / `unmatched` / `ignored`. Beri warna beda — `matched`→green ("Cocok"), `unmatched`→yellow ("Review"), `ignored`→gray ("Abaikan").

### 4e. Loader & dependency

- Pisah 3 loader: `loadConfig` (dep `[branchId]`), `loadRules` (dep `[branchId]`), `loadLog` (dep `[branchId, logDate]`) — supaya ganti tanggal hanya refetch log, bukan semua.
- Semua di-gate `if (!branchId) return;`.
- Saat `branchId` berubah (switcher global), ketiga loader otomatis jalan ulang karena `branchId` di dep array. Tidak perlu state cabang tambahan apa pun.

### 4f. Komponen `Card` (kalau perlu header kompleks)

Header Log butuh teks + kontrol tanggal di satu baris. `Card.title` saat ini bertipe `string` ([ui.tsx](../apps/web/src/components/ui.tsx)). Kalau mau menaruh ringkasan/JSX di title, longgarkan ke `ReactNode` (string tetap dirender sebagai `<h2>`, non-string dirender apa adanya). Alternatif tanpa ubah `ui.tsx`: taruh kontrol tanggal di prop `action`, judul tetap string.

---

## 5. Urutan Kerja yang Disarankan

1. Migration `015` (kolom + backfill + index + RLS) via MCP, simpan salinan SQL.
2. `generate_typescript_types` → update `database.types.ts` (`branch_id` di `webhook_events` & `webhook_rules`).
3. Edge function: set `branch_id` di insert event + filter rules `.eq("branch_id", branchId)` → deploy.
4. Frontend: ikat **semua** section ke `branchId` global (TANPA selector di page) → konfig+tes hanya cabang terpilih → rules per-cabang → log per-hari + navigasi tanggal.
5. `cd apps/web && npx tsc --noEmit` → `npm run build`.
6. Tes manual: di switcher global pilih cabang A → konfig/rule/log hanya cabang A; ganti ke cabang B → semua ikut berubah. Kirim tes webhook → muncul di log cabang aktif. Navigasi tanggal mundur/maju jalan, tombol ► disable di hari ini.

## 6. Hal yang TIDAK berubah

- Routing cabang via `x-webhook-secret` (migration 013) tetap.
- Logika parsing/nearest-option preset di edge function tetap.
- BranchSwitcher global di [layout.tsx](../apps/web/src/app/(admin)/layout.tsx) sudah ada — **jangan** buat switcher baru di halaman webhook.

## 7. Catatan keputusan (sudah dikunci)

- Rules lama → di-backfill ke cabang `utama`.
- **Halaman webhook mengikuti `branchId` global, BUKAN selector dalam halaman.** (Koreksi user — ini poin paling penting.)
- Date input: native `<input type="date">` (admin web).
