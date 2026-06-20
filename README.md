# POS-KITA

POS internal untuk warung kelontong + konter digital. Staff mencatat penjualan
lewat aplikasi mobile (Expo), admin memantau lewat web (Next.js), dan transaksi
digital (transfer bank, e-money, dll.) tercatat **otomatis** lewat webhook dari
automation tool yang membaca notifikasi.

## Struktur

```
apps/web        → Admin web (Next.js 16 + Tailwind + Recharts)
apps/mobile     → Aplikasi kasir staff (Expo SDK 54 + expo-router)
packages/shared → Tipe database (codegen Supabase) + konstanta bersama
supabase/       → Migrations + source edge functions (sudah ter-deploy)
```

Catatan: `apps/mobile` sengaja **di luar** npm workspaces (install terpisah)
agar dependensi native React Native tidak bentrok hoisting dengan web.

Backend: **Supabase** project `POS-KITA` (`wxbcedhfmogvgwxbdlrd`, region ap-northeast-1)
— Postgres + Auth + Storage (foto absen) + Realtime + 2 Edge Functions.

## Menjalankan

```bash
npm install                      # root: web + shared
npm install --prefix apps/mobile # mobile (terpisah, sekali saja)

npm run web            # admin web → http://localhost:3000
npm run mobile         # staff app → scan QR dengan Expo Go (SDK 54) di HP
```

Konfigurasi env sudah terisi di `apps/web/.env.local` dan `apps/mobile/.env`
(URL + publishable key, aman untuk client).

## Akun

| Username | PIN | Role | Catatan |
|---|---|---|---|
| `admin` | `123456` | admin | **Segera ganti PIN** lewat halaman Staff |
| `tono` | `222222` | staff | Akun contoh untuk tes aplikasi kasir |

Login memakai username + PIN 6 digit (di belakang layar dipetakan ke
`<username>@pos.local` di Supabase Auth). Tambah/ubah akun dari menu **Staff**
di admin web.

## Alur Staff (mobile)

1. Login username + PIN.
2. Kamera depan terbuka → selfie absensi (tersimpan, bisa dilihat admin).
3. Masukkan saldo awal kas laci → shift dimulai.
4. POS cepat tanpa keranjang: tap produk → qty + metode bayar → OK.
   Header menampilkan timer durasi shift + total penjualan berjalan.
5. App ditutup/pindah aplikasi? Buka lagi → **langsung kembali ke POS**
   selama shift masih aktif.
6. Tutup Shift → masukkan saldo akhir → ringkasan (durasi, penjualan,
   kas seharusnya vs dihitung, selisih) → logout.

## Model Transaksi

**3 dompet (deposit_sources):** DANA, SeaBank, GoPay — saldo digital warung.

**5 produk digital:**

| Produk | Mode | Di POS staff | Saldo dompet |
|---|---|---|---|
| Top Up | nominal bebas + fee tier | isi nominal + **pilih dompet sumber** | turun (debit) sebesar nominal |
| Transfer | nominal bebas + fee tier | isi nominal + **pilih dompet sumber** | turun (debit) sebesar nominal |
| Tarik Tunai | nominal bebas + fee tier | isi nominal + **bayar ke** (cash/dompet) | naik (credit) sebesar uang masuk |
| Pulsa | preset (opsi nominal) | **pilih opsi** (5rb/10rb/…) + no HP opsional | turun sebesar modal |
| Token Listrik | preset (opsi nominal) | **pilih opsi** + no token opsional | turun sebesar modal |

- **Biaya admin = laba**, dihitung otomatis dari aturan range (Top Up/Transfer/Tarik Tunai) — atur di form produk.
- **Pulsa/Token**: admin set opsi nominal + harga jual; **modal akurat datang dari webhook** (mis. pulsa 20rb modal 18.289) → laba = jual − modal otomatis. Manual = modal default opsi (boleh 0).
- Produk fisik (kelontong) tetap didukung: stok satuan, tanpa dompet.
- **Pendapatan bersih** = Σ (harga jual − modal) per item.
- Void mengembalikan stok/saldo otomatis.

## Webhook (otomasi transaksi digital — make.com)

Endpoint (POST, JSON):

```
https://wxbcedhfmogvgwxbdlrd.supabase.co/functions/v1/webhook-ingest
Header: x-webhook-secret: <lihat menu Webhook di admin web>
```

**Payload terstruktur (disarankan — make.com mengisi dari email):**

```json
{
  "source": "seabank",
  "type": "pulsa",
  "amount": 20000,
  "cost": 18289,
  "customer_ref": "081234567890",
  "text": "<teks mentah notifikasi (fallback)>"
}
```

| Field | Isi | Catatan |
|---|---|---|
| `source` | dana / seabank / gopay | dompet; kalau kosong, dicari di teks |
| `type` | pulsa / token / topup / transfer / tarik | jenis; kalau kosong, dari rules/teks |
| `amount` | nominal pelanggan | wajib untuk dicocokkan |
| `cost` | modal sebenarnya yang terdebet | **kunci pulsa/token** (harga kagok 18.289) |
| `customer_ref` | no HP / no token | untuk tracking; juga diparse dari teks |
| `text` | teks notifikasi mentah | fallback kalau field di atas kosong |

- Cocok → transaksi `confirmed`, dompet otomatis ter-debit/credit, laba auto.
- Tidak cocok / nominal tak terbaca → `pending_review` (tetap simpan sumber, ref, nominal yang sempat terbaca) untuk dikategorikan di admin/POS.
- Payload identik dalam 2 menit = duplikat (idempoten).

Endpoint menerima **JSON _maupun_ `application/x-www-form-urlencoded`** (cara
default make.com). Secret boleh dikirim sebagai header `x-webhook-secret`,
query `?secret=...`, atau **field body `secret`** — pilih yang paling mudah.

### Cara paling simpel: forward isi email mentah

make.com cukup kirim isi email apa adanya — parser **baca semua field** (nama
field bebas), **buang tag HTML** otomatis, lalu memilah sumber, jenis, nominal,
modal, dan no HP/token sendiri. Body-nya boleh **HTML content** maupun text.

Contoh setting HTTP (yang sudah diuji, sesuai email GoPay):

```
POST  (Body content type: application/x-www-form-urlencoded)
Header: x-webhook-secret: <secret>
Body fields:
  sender  = {{Sender}}        ← untuk deteksi dompet (gotagihan/gojek → GoPay)
  subject = {{Subject}}       ← untuk deteksi jenis (mis. "...pulsa...")
  Isi     = {{HTML content}}  ← nominal, Total Pembayaran (modal), Nomor HP
```

Hasil uji resi GoPay: sumber **GoPay** (dari pengirim), produk **Pulsa 5rb**,
modal **5.400** (dari "Total Pembayaran"), no HP **+62…**, laba otomatis. Tidak
perlu bikin regex/parser di make.com.

Yang dibaca app dari teks: nama dompet **atau pengirim** (gotagihan/gojek→GoPay,
seabank→SeaBank, dana→DANA), kata kunci jenis (pulsa/token/top up/transfer/tarik/
uang masuk), nominal `Rp…`, modal berlabel "Total Pembayaran/Total/Dibayar", no HP
berlabel "Nomor HP". Kalau ga kebaca penuh → masuk antrian review (tidak hilang).

Kalau suatu sumber formatnya unik, baru pakai cara terstruktur (map `amount`,
`cost`, dll.) di bawah untuk sumber itu saja.

### Setup di make.com

1. **Trigger**: *Email* (Gmail) — "Watch emails" dari pengirim resi (mis. `receipts@gotagihan.gojek.com`).
2. **HTTP → Make a request**:
   - URL: endpoint di atas, Method `POST`
   - Body type: **Application/x-www-form-urlencoded** (atau Raw + JSON)
   - Header `x-webhook-secret` = nilai dari menu Webhook (atau tambah field `secret`)
   - Fields: `source`, `type`, `amount`, `cost`, `customer_ref` — diisi dari isi email
3. **DANA tidak ada email** → transaksi DANA dicatat **manual** oleh staff di POS.

**Contoh mapping email GoPay "Bukti transaksi pulsa"** (resi GoTagihan):

| Field webhook | Isi dari email | Contoh |
|---|---|---|
| `source` | tetap `gopay` | `gopay` |
| `type` | tetap `pulsa` (atau dari subject) | `pulsa` |
| `amount` | nominal pulsa (baris "Pulsa Rp5.000") | `5000` |
| `cost` | **Total Pembayaran** (modal asli) | `5400` |
| `customer_ref` | **Nomor HP** | `6282343502196` |

Hasil: ke-match ke opsi "Pulsa 5rb", modal 5.400, laba = jual − 5.400 otomatis.
`amount` = nominal pulsa (untuk mencocokkan opsi), **bukan** Total Pembayaran.

Tombol **Kirim tes** di menu Webhook untuk memastikan rule & parsing bekerja.

> Catatan v1: tarik tunai via dompet menaikkan saldo dompet & mencatat laba, tapi
> pengurangan **kas laci** untuk uang yang diberikan belum masuk hitungan selisih
> shift otomatis (akan disempurnakan bila perlu).

## Keamanan

- RLS aktif di semua tabel: staff hanya melihat data miliknya + antrian review;
  admin penuh.
- Foto absen di bucket privat, diakses lewat signed URL.
- Semua penulisan transaksi lewat RPC (`create_sale`, `close_shift`, dll.)
  dengan validasi server-side; fungsi internal tidak bisa dipanggil via API.
- Edge function `admin-staff` (CRUD akun) hanya bisa dipanggil admin;
  `webhook-ingest` dilindungi secret.
