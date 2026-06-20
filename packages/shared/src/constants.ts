export const APP_NAME = "WARUNG-URANG";

/** Domain sintetis untuk auth username+PIN via Supabase Auth. */
export const AUTH_EMAIL_DOMAIN = "pos.local";

export const usernameToEmail = (username: string) =>
  `${username.trim().toLowerCase()}@${AUTH_EMAIL_DOMAIN}`;

export const PAYMENT_METHODS = ["cash", "transfer", "emoney", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Tunai",
  transfer: "Transfer",
  emoney: "E-Money",
  other: "Lainnya",
};

export const formatIDR = (value: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(value);
