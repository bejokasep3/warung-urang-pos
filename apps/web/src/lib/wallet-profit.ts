// Engine klasifikasi & perhitungan laba dari mutasi dompet (PDF) — MURNI dari PDF,
// tidak menyentuh data transaksi/mutasi POS.
//
// Tiap app punya kosakata sendiri (DANA vs GoPay), jadi aturan pemetaan
// "deskripsi mentah → produk" dibuat per-app. Laba dihitung dari setting produk
// cabang (opsi preset pulsa/token + fee_tiers transfer/topup/tarik).
//
// Aturan (dikonfirmasi user):
//   DANA:  Sendmoney → Top Up · Telco → Pulsa · Electricity → Token ·
//          Receivemoney → Tarik Tunai · Topup / Withdraw…Balance → abaikan (isi saldo)
//   GoPay: Ditransfer ke <nama orang> → Transfer ·
//          Ditransfer ke Dnid… → Top Up (−1.000 admin GoPay→DANA) ·
//          Ditransfer ke Gp/e-wallet… → Top Up (laba penuh) ·
//          Diterima dari… → Tarik Tunai · GoPay Top Up → abaikan ·
//          GoTagihan → Pulsa/Token (snap nominal terdekat)

export type WalletApp = "dana" | "gopay";

export type ProductKind = "pulsa" | "token" | "transfer" | "topup" | "tarik" | "ignore";

export type PriceOption = { amount: number; price: number; cost: number; label: string };
export type FeeTier = { min: number; max: number; fee: number };

export type ProductData = {
  pulsa: PriceOption[];
  token: PriceOption[];
  transferTiers: FeeTier[];
  topupTiers: FeeTier[];
  tarikTiers: FeeTier[];
};

export const KIND_LABEL: Record<ProductKind, string> = {
  pulsa: "Pulsa",
  token: "Token Listrik",
  transfer: "Transfer",
  topup: "Top Up",
  tarik: "Tarik Tunai",
  ignore: "Bukan penjualan",
};

// Hasil analisis 1 baris.
export type ProfitResult = {
  kind: ProductKind;
  extraCost: number;      // biaya admin tambahan yang mengurangi laba (mis. GoPay→DANA 1.000)
  profit: number | null;  // null = tidak dihitung (abaikan / nominal tak dikenal)
  matchLabel: string;     // penjelasan singkat cara laba dihitung
  nominal: number;        // nominal acuan (untuk pulsa/token = nominal opsi, lainnya = |amount|)
};

// ── Helper perhitungan ────────────────────────────────────────────────────────

function feeFor(tiers: FeeTier[], nominal: number): number {
  const t = tiers.find((x) => nominal >= x.min && nominal <= x.max);
  return t ? t.fee : 0;
}

// Snap nominal (modal yang terdebet) ke opsi preset terdekat, dengan toleransi.
function nearestOption(opts: PriceOption[], cost: number): PriceOption | null {
  if (!opts.length) return null;
  const best = opts.reduce((a, b) =>
    Math.abs(b.amount - cost) < Math.abs(a.amount - cost) ? b : a,
  );
  const tol = Math.max(3000, best.amount * 0.05);
  return Math.abs(best.amount - cost) <= tol ? best : null;
}

// ── Klasifikasi awal (produk default) per-app ────────────────────────────────

// GoTagihan / tagihan GoPay: pulsa atau token? Pilih yang opsinya paling dekat.
function decidePulsaOrToken(cost: number, data: ProductData): ProductKind {
  const p = nearestOption(data.pulsa, cost);
  const t = nearestOption(data.token, cost);
  if (p && !t) return "pulsa";
  if (t && !p) return "token";
  if (!p && !t) return "pulsa"; // default tebakan; user bisa koreksi
  const dp = Math.abs(p!.amount - cost);
  const dt = Math.abs(t!.amount - cost);
  return dp <= dt ? "pulsa" : "token";
}

// Kode e-wallet tujuan pada GoPay "Ditransfer ke <kode> …" → Top Up.
const EWALLET_CODES = /^(dnid|dana|gp|gopay|ovo|sp|spay|shopeepay|linkaja)$/;

export function classifyInitial(
  app: WalletApp,
  description: string,
  amount: number,
  data: ProductData,
): { kind: ProductKind; extraCost: number } {
  const t = description.toLowerCase();
  const cost = Math.abs(amount);

  if (app === "dana") {
    if (/telco/.test(t)) return { kind: "pulsa", extraCost: 0 };
    if (/electricity/.test(t)) return { kind: "token", extraCost: 0 };
    if (amount < 0 && /sendmoney/.test(t)) return { kind: "topup", extraCost: 0 };
    if (amount > 0 && /receivemoney/.test(t)) return { kind: "tarik", extraCost: 0 };
    // Topup(+) / Withdraw…To Balance(+) = isi saldo pribadi → abaikan
    return { kind: "ignore", extraCost: 0 };
  }

  // GoPay
  if (/gotagihan|tagihan/.test(t)) return { kind: decidePulsaOrToken(cost, data), extraCost: 0 };
  if (/diterima dari/.test(t)) return { kind: "tarik", extraCost: 0 };
  if (/ditransfer ke/.test(t)) {
    const m = t.match(/ditransfer ke\s+([a-z0-9]+)/);
    const code = m?.[1] ?? "";
    if (code === "dnid" || code === "dana") return { kind: "topup", extraCost: 1000 }; // GoPay→DANA admin
    if (EWALLET_CODES.test(code)) return { kind: "topup", extraCost: 0 };              // sesama e-wallet, laba penuh
    return { kind: "transfer", extraCost: 0 };                                          // nama orang → transfer
  }
  // "GoPay Top Up" / isi saldo pribadi → abaikan
  return { kind: "ignore", extraCost: 0 };
}

// ── Hitung laba untuk kind tertentu (dipakai ulang saat user override) ────────

export function computeProfit(
  kind: ProductKind,
  amount: number,
  extraCost: number,
  data: ProductData,
): ProfitResult {
  const cost = Math.abs(amount);

  if (kind === "pulsa" || kind === "token") {
    const opts = kind === "pulsa" ? data.pulsa : data.token;
    const opt = nearestOption(opts, cost);
    if (!opt) {
      return { kind, extraCost, profit: null, matchLabel: "nominal tak dikenal", nominal: cost };
    }
    return {
      kind, extraCost,
      profit: opt.price - cost,
      matchLabel: `${KIND_LABEL[kind]} ${opt.label} · jual ${opt.price.toLocaleString("id-ID")} − modal ${cost.toLocaleString("id-ID")}`,
      nominal: opt.amount,
    };
  }

  if (kind === "transfer" || kind === "topup" || kind === "tarik") {
    const tiers = kind === "transfer" ? data.transferTiers
      : kind === "topup" ? data.topupTiers : data.tarikTiers;
    const fee = feeFor(tiers, cost);
    const profit = fee - extraCost;
    const extraNote = extraCost > 0 ? ` − admin ${extraCost.toLocaleString("id-ID")}` : "";
    return {
      kind, extraCost, profit,
      matchLabel: `${KIND_LABEL[kind]} · fee ${fee.toLocaleString("id-ID")}${extraNote}`,
      nominal: cost,
    };
  }

  return { kind: "ignore", extraCost, profit: null, matchLabel: "—", nominal: cost };
}

export function analyzeLine(
  app: WalletApp,
  description: string,
  amount: number,
  data: ProductData,
): ProfitResult {
  const { kind, extraCost } = classifyInitial(app, description, amount, data);
  return computeProfit(kind, amount, extraCost, data);
}
