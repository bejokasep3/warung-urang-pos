// POS-KITA webhook-ingest
// Menerima POST dari automation tool (make.com / MacroDroid / dll) yang membaca
// notifikasi transaksi. Idealnya make.com mengirim field terstruktur:
//   { source, type, amount, cost, customer_ref, text }
// Semua opsional kecuali otentikasi; field yang kosong dicoba diparse dari `text`.
//
//   source       dompet: dana / seabank / gopay
//   type         jenis: pulsa / token / topup / transfer / tarik
//   amount       nominal untuk pelanggan (mis. pulsa 20000)
//   cost         modal sebenarnya yang terdebet (mis. 18289) — untuk pulsa/token
//   customer_ref no HP / no token listrik (untuk tracking)
//   text         teks mentah notifikasi (fallback parsing)
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-webhook-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Buang tag & entity HTML jadi teks bersih. */
function stripHtml(s: string): string {
  return s
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Baca SEMUA field string (apa pun namanya: text/Isi/subject/sender/dll), bersihkan HTML. */
function extractText(payload: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const v of Object.values(payload)) {
    if (typeof v === "string" && v.trim()) parts.push(stripHtml(v));
  }
  return parts.length > 0 ? parts.join(" | ") : JSON.stringify(payload);
}

/**
 * Untuk body form-urlencoded: rangkai SELURUH body jadi teks. Tahan walau value
 * HTML tidak ter-encode sehingga `&`/`=` di dalamnya memecah body jadi banyak
 * field (nominal dsb. tetap kebaca karena kita ambil semua, bukan per-field).
 */
function bodyToText(raw: string): string {
  let s = raw;
  try {
    s = decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    s = raw.replace(/\+/g, " ");
  }
  return stripHtml(s.replace(/[&=]/g, " "));
}

/** Petunjuk pengirim → dompet (sender email sering tak memuat nama dompet). */
const SOURCE_HINTS: { keys: string[]; name: string }[] = [
  { keys: ["gopay", "gotagihan", "gojek"], name: "gopay" },
  { keys: ["seabank", "sea bank"], name: "seabank" },
  { keys: ["dana"], name: "dana" },
];

function pickStr(payload: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function pickAmount(payload: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = payload[k];
    if (typeof v === "number" && v > 0) return v;
    if (typeof v === "string") {
      const n = Number(v.replace(/[^\d]/g, ""));
      if (n > 0) return n;
    }
  }
  return null;
}

/** Nominal rupiah dari teks: "Rp 50.000" / "Rp50.000,00" / "IDR 50000". */
function parseAmountFromText(text: string): number | null {
  const m = text.match(/(?:rp|idr)[\s.]*([\d][\d.,]*)/i);
  if (!m) return null;
  const n = Number(m[1].replace(/\./g, "").replace(/,\d*$/, ""));
  return n > 0 ? n : null;
}

/** Biaya admin/transfer bank dari teks: "Biaya: Rp400" / "Biaya Admin: Rp2.500". */
function parseFeeFromText(text: string): number {
  const m = text.match(/(?:biaya|admin|fee)[\s:]*(?:rp|idr)?[\s.]*([\d][\d.,]*)/i);
  if (!m) return 0;
  const n = Number(m[1].replace(/\./g, "").replace(/,\d*$/, ""));
  return n > 0 ? n : 0;
}

/** No HP (08xx) atau no token listrik (20 digit) dari teks. */
function parseCustomerRef(text: string): string | null {
  const token = text.match(/\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}(?:[-\s]?\d{4})?\b/);
  if (token) return token[0].replace(/[-\s]/g, "");
  const phone = text.match(/(?:\+?62|0)\d{8,13}/);
  return phone ? phone[0] : null;
}

/** Semua nominal Rp/IDR di teks (mis. [5000, 5400]). */
function allAmounts(text: string): number[] {
  const out: number[] = [];
  const re = /(?:rp|idr)[\s.]*([\d][\d.,]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/\./g, "").replace(/,\d*$/, ""));
    if (n > 0) out.push(n);
  }
  return out;
}

/** Nominal Rp yang berlabel tertentu (mis. "Total Pembayaran Rp5.400" → 5400). */
function labeledAmount(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const re = new RegExp(`${escapeRegex(label)}[\\s:]*\\D{0,12}?(?:rp|idr)?[\\s.]*([\\d][\\d.,]*)`, "i");
    const m = text.match(re);
    if (m) {
      const n = Number(m[1].replace(/\./g, "").replace(/,\d*$/, ""));
      if (n > 0) return n;
    }
  }
  return null;
}

/** No HP berlabel "Nomor HP / No HP / Telepon". */
function labeledPhone(text: string): string | null {
  const m = text.match(/(?:nomor\s*hp|no\.?\s*hp|no\.?\s*telp|telepon|tujuan)[\s:]*(\+?\d[\d\s-]{7,})/i);
  return m ? m[1].replace(/[\s-]/g, "") : null;
}

const COST_LABELS = ["total pembayaran", "total bayar", "total tagihan", "total", "dibayar", "tagihan", "jumlah bayar", "harga"];

const TYPE_SYNONYMS: { keys: string[]; name: string }[] = [
  { keys: ["pulsa"], name: "pulsa" },
  { keys: ["token", "pln", "listrik"], name: "token listrik" },
  { keys: ["tarik", "withdraw", "brilink"], name: "tarik tunai" },
  { keys: ["top up", "topup", "top-up", "isi saldo"], name: "top up" },
  // "uang masuk" / "dana masuk" / "terima" DIHAPUS — bisa top-up saldo, bukan omset
  { keys: ["transfer", "kirim", " tf "], name: "transfer" },
];

type ProductOption = { id: string; label: string; amount: number; price: number; cost: number; is_active: boolean };
type Product = {
  id: string; name: string; pricing_mode: "fixed" | "open_amount" | "preset";
  balance_effect: "debit" | "credit" | "none"; price: number; cost: number;
  product_options: ProductOption[];
};

function matchProductByType(products: Product[], typeText: string): Product | null {
  const low = ` ${typeText.toLowerCase()} `;
  for (const syn of TYPE_SYNONYMS) {
    if (syn.keys.some((k) => low.includes(k))) {
      const p = products.find((pp) => pp.name.toLowerCase() === syn.name);
      if (p) return p;
    }
  }
  return products.find((p) => low.includes(p.name.toLowerCase())) ?? null;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Parse body: terima JSON maupun application/x-www-form-urlencoded (make.com). */
function parseBody(raw: string, contentType: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || contentType.includes("json")) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") return obj as Record<string, unknown>;
    } catch { /* coba urlencoded */ }
  }
  if (trimmed.includes("=")) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of new URLSearchParams(trimmed)) out[k] = v;
    return out;
  }
  return {};
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Gunakan POST" }, 405);

  const rawBody = await req.text();
  const ct = req.headers.get("content-type") ?? "";
  const isJson = rawBody.trim().startsWith("{") || ct.includes("json");
  const payload = parseBody(rawBody, ct);
  if (Object.keys(payload).length === 0) {
    return json({ error: "Body kosong / tidak terbaca (kirim JSON atau form-urlencoded)" }, 400);
  }

  // Secret: header, query string, atau field body `secret`
  const url = new URL(req.url);
  const bodySecret = typeof payload.secret === "string" ? payload.secret : "";
  const given = req.headers.get("x-webhook-secret") ?? url.searchParams.get("secret") ?? bodySecret;
  delete payload.secret; // jangan ikut tersimpan di raw_payload

  // Resolusi cabang + autentikasi:
  // 1) Per-branch secret (webhook_secret kolom di branches) — cabang terdeteksi otomatis dari secret
  // 2) Fallback: global secret dari app_settings (backward-compat single-branch lama)
  const { data: branches } = await supabase
    .from("branches").select("id, code, webhook_secret").eq("is_active", true);

  let branchId: string | null = null;
  let authPassed = false;

  const matchedBranch = (branches ?? []).find(
    (b) => b.webhook_secret && b.webhook_secret === given,
  );
  if (matchedBranch) {
    branchId = matchedBranch.id;
    authPassed = true;
  }

  if (!authPassed) {
    const { data: secretRow } = await supabase
      .from("app_settings").select("value").eq("key", "webhook_secret").single();
    if (secretRow && given === secretRow.value) {
      authPassed = true;
      // Routing lama: field branch=<kode> → fallback utama/cabang tunggal
      const branchCode = pickStr(payload, ["branch", "cabang", "store", "outlet"]) ?? url.searchParams.get("branch");
      if (branchCode) {
        branchId = (branches ?? []).find((b) => b.code.toLowerCase() === branchCode.toLowerCase())?.id ?? null;
      }
      if (!branchId) {
        branchId = (branches ?? []).find((b) => b.code === "utama")?.id
          ?? (branches && branches.length === 1 ? branches[0].id : null);
      }
    }
  }

  if (!authPassed) {
    return json({ error: "Secret salah" }, 401);
  }

  // JSON: rangkai dari field. Form-urlencoded: ambil seluruh body (tahan ledakan field).
  // Dihitung lebih awal agar bisa disimpan ke webhook_events meski branchId belum diketahui.
  const text = isJson ? extractText(payload) : bodyToText(rawBody);
  const hash = await sha256(text);

  // Cabang wajib terdeteksi. Jika gagal (global secret + >1 cabang aktif tanpa kode "utama"),
  // catat ke webhook_events dengan error dan kembalikan 400 agar make.com bisa retry setelah
  // secret diperbaiki.
  if (!branchId) {
    const errMsg = "BRANCH TIDAK TERDETEKSI — gunakan per-branch webhook secret dari halaman Webhook di panel admin";
    await supabase.from("webhook_events").insert({
      raw_payload: isJson ? payload : { body: rawBody.slice(0, 2000) },
      payload_text: text.slice(0, 2000),
      payload_hash: hash,
      parsed_amount: null,
      matched_rule_id: null,
      transaction_id: null,
      status: "unmatched",
      error: errMsg,
    });
    return json({ error: errMsg }, 400);
  }

  // Idempoten: payload identik dalam 2 menit terakhir dianggap duplikat
  const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: dup } = await supabase
    .from("webhook_events").select("id")
    .eq("payload_hash", hash).gte("created_at", since).limit(1);
  if (dup && dup.length > 0) {
    return json({ status: "duplicate", message: "Payload sama baru saja diterima" });
  }

  // ── Parse semua sinyal ──
  const amountsInText = allAmounts(text);
  const amount = pickAmount(payload, ["amount", "nominal"]) ?? parseAmountFromText(text);
  const customerRef = pickStr(payload, ["customer_ref", "phone", "no_hp", "nomor", "meter", "serial"])
    ?? labeledPhone(text) ?? parseCustomerRef(text);

  // Dompet sumber: dari field `source` atau scan teks (DANA/SeaBank/GoPay) — per cabang
  const { data: sources } = await supabase
    .from("deposit_sources").select("id, name").eq("is_active", true).eq("branch_id", branchId);
  const sourceField = `${pickStr(payload, ["source", "wallet", "dompet", "akun", "sender", "from", "email"]) ?? ""} ${text}`;
  let sourceId: string | null = null;
  // 1. Nama dompet langsung (DANA / SeaBank / GoPay)
  for (const s of sources ?? []) {
    if (new RegExp(`\\b${escapeRegex(s.name)}\\b`, "i").test(sourceField)) {
      sourceId = s.id;
      break;
    }
  }
  // 2. Petunjuk pengirim (gotagihan/gojek → GoPay, dst.)
  if (!sourceId) {
    const low = sourceField.toLowerCase();
    for (const hint of SOURCE_HINTS) {
      if (hint.keys.some((k) => low.includes(k))) {
        const s = (sources ?? []).find((ss) => ss.name.toLowerCase() === hint.name);
        if (s) { sourceId = s.id; break; }
      }
    }
  }

  // Produk/jenis: dari field `type`, atau webhook_rules, atau sinonim di teks
  const { data: products } = await supabase
    .from("products")
    .select("id, name, pricing_mode, balance_effect, price, cost, product_options(id, label, amount, price, cost, is_active)")
    .eq("is_active", true).eq("branch_id", branchId);
  const productList = (products as unknown as Product[]) ?? [];

  const typeField = pickStr(payload, ["type", "product", "jenis", "kategori"]);
  let product: Product | null = typeField ? matchProductByType(productList, typeField) : null;
  let matchedRuleId: string | null = null;
  let matchedRulePaymentMethod: string | null = null;

  if (!product) {
    const { data: rules } = await supabase
      .from("webhook_rules")
      .select("id, pattern, product_id, payment_method")
      .eq("is_active", true)
      .eq("branch_id", branchId)
      .order("priority", { ascending: true });
    for (const rule of rules ?? []) {
      try {
        if (new RegExp(rule.pattern, "i").test(text)) {
          product = productList.find((p) => p.id === rule.product_id) ?? null;
          if (product) {
            matchedRuleId = rule.id;
            matchedRulePaymentMethod = rule.payment_method;
            break;
          }
        }
      } catch { /* pattern invalid */ }
    }
  }
  if (!product && typeText(text)) {
    product = matchProductByType(productList, text);
  }

  // ── Tentukan harga & modal sesuai jenis produk ──
  let confirmed = false;
  let total = amount ?? 0;
  let unitPrice = amount ?? 0;
  let unitCost = 0;
  let productName = "";
  let productId: string | null = null;
  let problemNote = ""; // label error yang ditempel di awal note transaksi review

  if (!product) {
    problemNote = "⚠ PRODUK TIDAK DIKENALI — ";
  } else {
    productId = product.id;
    productName = product.name;

    if (product.pricing_mode === "preset") {
      const active = (product.product_options ?? []).filter((o) => o.is_active);

      // Modal dari email: field eksplisit → label COST_LABELS → amount → angka terbesar di teks
      const fieldCost = pickAmount(payload, ["cost", "modal", "debit", "harga_modal"]);
      const emailCost: number | null = fieldCost
        ?? labeledAmount(text, COST_LABELS)
        ?? amount
        ?? (amountsInText.length ? Math.max(...amountsInText) : null);

      // (a) Exact match: nominal eksplisit dari field amount, atau nominal Rp yang literal ada di teks
      let opt: ProductOption | undefined =
        (amount != null ? active.find((o) => Number(o.amount) === amount) : undefined)
        ?? active.find((o) => amountsInText.includes(Number(o.amount)));

      // (b) Nearest-option: snap ke opsi terdekat berdasarkan modal dari email
      // Dipakai saat email hanya menyebut harga bayar (modal), bukan nominal produk eksplisit.
      // Mis. Token 50rb → harga bayar 51.400 → snap ke opsi amount=50.000
      if (!opt && emailCost != null && active.length) {
        const nearest = active.reduce((best, o) =>
          Math.abs(Number(o.amount) - emailCost) < Math.abs(Number(best.amount) - emailCost) ? o : best
        );
        // Toleransi: max(3000, 5% nominal opsi) — cegah snap ke nominal asing
        const tol = Math.max(3000, Number(nearest.amount) * 0.05);
        if (Math.abs(Number(nearest.amount) - emailCost) <= tol) opt = nearest;
      }

      if (opt) {
        total = Number(opt.price);      // harga jual (omset)
        unitPrice = Number(opt.price);
        unitCost = emailCost ?? Number(opt.cost) ?? 0;  // modal dari email, bukan dari setting
        productName = `${product.name} ${opt.label}`;
        confirmed = true;
      } else {
        const amtLabel = emailCost != null ? `Rp${emailCost.toLocaleString("id-ID")}` : "nominal tidak terbaca";
        problemNote = `⚠ OPSI ${amtLabel} TIDAK ADA DI ${product.name.toUpperCase()} — `;
      }
    } else if (product.pricing_mode === "open_amount") {
      if (amount && amount > 0) {
        const { data: fee } = await supabase.rpc("calc_fee", { p_product_id: product.id, p_amount: amount });
        const bankFee = parseFeeFromText(text);
        total = amount + (Number(fee) || 0);
        unitPrice = total;
        unitCost = amount + bankFee;
        confirmed = true;
      } else {
        problemNote = `⚠ NOMINAL TIDAK TERBACA DI ${product.name.toUpperCase()} — `;
      }
    } else {
      // fixed
      total = amount ?? Number(product.price);
      unitPrice = total;
      unitCost = Number(product.cost);
      confirmed = true;
    }
  }

  // Tautkan ke shift aktif (jika ada)
  const { data: activeShift } = await supabase
    .from("shifts").select("id, staff_id").eq("status", "active").eq("branch_id", branchId)
    .order("started_at", { ascending: false }).limit(1).maybeSingle();

  const note = (problemNote + text).slice(0, 500);
  let txId: string | null = null;
  let status: "matched" | "unmatched" = "unmatched";
  const paymentMethod = matchedRulePaymentMethod ?? "cash";

  if (confirmed && productId) {
    const { data: tx, error } = await supabase
      .from("transactions")
      .insert({
        shift_id: activeShift?.id ?? null,
        staff_id: activeShift?.staff_id ?? null,
        branch_id: branchId,
        source: "webhook",
        status: "confirmed",
        segment: "konter",
        total,
        payment_method: paymentMethod,
        note,
        source_id: sourceId,
        customer_ref: customerRef,
      })
      .select("id").single();
    if (error) return json({ error: error.message }, 500);
    txId = tx.id;
    status = "matched";
    const { error: itemError } = await supabase.from("transaction_items").insert({
      transaction_id: tx.id,
      product_id: productId,
      product_name: productName,
      qty: 1,
      unit_price: unitPrice,
      unit_cost: unitCost,
    });
    if (itemError) return json({ error: itemError.message }, 500);
  } else {
    // Belum bisa dikenali penuh → antrian review (tetap simpan sinyal yg ada)
    const { data: tx, error } = await supabase
      .from("transactions")
      .insert({
        shift_id: activeShift?.id ?? null,
        staff_id: activeShift?.staff_id ?? null,
        branch_id: branchId,
        source: "webhook",
        status: "pending_review",
        segment: "konter",
        total: amount ?? 0,
        payment_method: paymentMethod,
        note,
        source_id: sourceId,
        customer_ref: customerRef,
      })
      .select("id").single();
    if (error) return json({ error: error.message }, 500);
    txId = tx.id;
  }

  await supabase.from("webhook_events").insert({
    // Form-urlencoded bisa pecah jadi ribuan key — simpan ringkasnya saja
    raw_payload: isJson ? payload : { body: rawBody.slice(0, 2000) },
    payload_text: text.slice(0, 2000),
    payload_hash: hash,
    parsed_amount: amount,
    matched_rule_id: matchedRuleId,
    transaction_id: txId,
    branch_id: branchId,
    status,
  });

  return json({
    status,
    transaction_id: txId,
    product: productName || null,
    source_id: sourceId,
    parsed_amount: amount,
    customer_ref: customerRef,
  });
});

/** True kalau teks mengandung salah satu kata kunci jenis transaksi. */
function typeText(text: string): boolean {
  const low = ` ${text.toLowerCase()} `;
  return TYPE_SYNONYMS.some((syn) => syn.keys.some((k) => low.includes(k)));
}
