/**
 * Deteksi operator seluler dari prefix nomor HP Indonesia.
 * Nama brand mengikuti kolom `brand` katalog Digiflazz (huruf besar).
 */

const PREFIX_BRAND: Record<string, string> = {
  // Telkomsel
  "0811": "TELKOMSEL", "0812": "TELKOMSEL", "0813": "TELKOMSEL",
  "0821": "TELKOMSEL", "0822": "TELKOMSEL", "0823": "TELKOMSEL",
  "0851": "TELKOMSEL", "0852": "TELKOMSEL", "0853": "TELKOMSEL",
  // Indosat Ooredoo
  "0814": "INDOSAT", "0815": "INDOSAT", "0816": "INDOSAT",
  "0855": "INDOSAT", "0856": "INDOSAT", "0857": "INDOSAT", "0858": "INDOSAT",
  // XL
  "0817": "XL", "0818": "XL", "0819": "XL",
  "0859": "XL", "0877": "XL", "0878": "XL",
  // Axis
  "0831": "AXIS", "0832": "AXIS", "0833": "AXIS", "0838": "AXIS",
  // Tri
  "0895": "TRI", "0896": "TRI", "0897": "TRI", "0898": "TRI", "0899": "TRI",
  // Smartfren
  "0881": "SMARTFREN", "0882": "SMARTFREN", "0883": "SMARTFREN",
  "0884": "SMARTFREN", "0885": "SMARTFREN", "0886": "SMARTFREN",
  "0887": "SMARTFREN", "0888": "SMARTFREN", "0889": "SMARTFREN",
};

/**
 * Kembalikan brand operator dari nomor HP (mis. "081234..." → "TELKOMSEL"),
 * atau null jika prefix tidak dikenal / nomor terlalu pendek.
 * Menerima format 08xx maupun 628xx.
 */
export function detectOperator(phone: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("62")) digits = "0" + digits.slice(2);
  if (digits.length < 4 || !digits.startsWith("08")) return null;
  return PREFIX_BRAND[digits.slice(0, 4)] ?? null;
}
