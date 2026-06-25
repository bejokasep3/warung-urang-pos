"use client";

import { useState } from "react";
import { X, ChevronDown, ChevronRight } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { Badge, Lightbox } from "@/components/ui";

type Shift = Database["public"]["Tables"]["shifts"]["Row"];

type TxItem = { product_name: string; qty: number; unit_price: number; unit_cost: number };

export type TxRow = {
  id: string;
  total: number;
  payment_method: string;
  status: string;
  segment: string;
  note: string | null;
  customer_ref: string | null;
  created_at: string;
  source_id: string | null;
  deposit_sources: { name: string } | null;
  transaction_items: TxItem[];
};

export type MutationRow = {
  id: string;
  amount: number;
  type: string;
  note: string | null;
  created_at: string;
  deposit_sources: { name: string; branch_id: string } | null;
};

export type WalletCountRow = {
  id: string;
  expected_balance: number;
  counted_balance: number;
  variance: number;
  deposit_sources: { name: string } | null;
};

export type ShiftDetails = {
  transactions: TxRow[];
  mutations: MutationRow[];
  walletCounts: WalletCountRow[];
};

// ─── SegmentCard — port logika dari mobile end-shift.tsx ──────────────────────

function SegmentCard({
  title, opening, sales, expense, expected, counted, variance, mode, hideSales = false, isActive = false,
}: {
  title: string; opening: number; sales: number; expense: number;
  expected: number; counted: number; variance: number;
  mode: "strict" | "omset"; hideSales?: boolean; isActive?: boolean;
}) {
  const isExact = variance === 0;
  const isStrict = mode === "strict";
  const isOmset = mode === "omset";
  const omsetVal = counted - opening;

  const varColor = isStrict
    ? (isExact ? "text-emerald-400" : "text-red-400")
    : isOmset
      ? (omsetVal > 0 ? "text-emerald-400" : omsetVal === 0 ? "text-amber-400" : "text-red-400")
      : (isExact ? "text-emerald-400" : variance < 0 ? "text-red-400" : "text-amber-400");

  const varBg = isStrict
    ? (isExact ? "bg-emerald-500/5 border-emerald-500/20" : "bg-red-500/10 border-red-500/30")
    : isOmset
      ? (omsetVal > 0 ? "bg-emerald-500/5 border-emerald-500/20" : omsetVal === 0 ? "bg-amber-500/10 border-amber-500/20" : "bg-red-500/10 border-red-500/30")
      : (isExact ? "bg-emerald-500/5 border-emerald-500/20" : "bg-amber-500/10 border-amber-500/20");

  const varLabel = isStrict
    ? (isExact ? "✓  SESUAI" : "⚠  TIDAK SESUAI")
    : isOmset ? "OMSET SHIFT"
    : (isExact ? "✓  PAS" : variance > 0 ? "LEBIH" : "KURANG");

  const varNote = isStrict && !isExact
    ? (variance > 0
      ? "Ada uang lebih di laci — periksa apakah ada tarik tunai/kembalian yang belum tercatat."
      : "Ada uang kurang di laci — periksa transaksi yang mungkin terlewat.")
    : null;

  const varValue = isOmset
    ? formatIDR(omsetVal)
    : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`;

  return (
    <div className="border border-zinc-800 bg-zinc-950 p-4">
      <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-emerald-500">{title}</p>
      <div className="space-y-2">
        <SummaryRow label="Kas awal" value={formatIDR(opening)} />
        {!hideSales && <SummaryRow label="Penjualan tunai" value={formatIDR(sales)} />}
        {expense > 0 && <SummaryRow label="Pengeluaran" value={`− ${formatIDR(expense)}`} valueClass="text-amber-400" />}
        {!isActive ? (
          <>
            <SummaryRow label="Kas seharusnya" value={formatIDR(expected)} />
            <SummaryRow label="Kas dihitung" value={formatIDR(counted)} />
            {isOmset && (
              <SummaryRow
                label="Selisih kas"
                value={`${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                valueClass={variance === 0 ? undefined : variance < 0 ? "text-red-400" : "text-amber-400"}
              />
            )}
            <div className={`border p-3 ${varBg}`}>
              <div className="flex items-center justify-between">
                <span className={`text-[10px] font-bold uppercase tracking-widest ${varColor}`}>{varLabel}</span>
                <span className={`font-mono text-lg font-bold tabular-nums ${varColor}`}>{varValue}</span>
              </div>
              {varNote && (
                <p className={`mt-2 text-[11px] leading-relaxed opacity-85 ${varColor}`}>{varNote}</p>
              )}
            </div>
          </>
        ) : (
          <div className="border border-zinc-700 bg-zinc-900 p-2 text-center text-[10px] font-bold uppercase tracking-widest text-zinc-500">
            SHIFT BERJALAN
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryRow({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-zinc-400">{label}</span>
      <span className={`font-mono font-semibold tabular-nums ${valueClass ?? "text-zinc-100"}`}>{value}</span>
    </div>
  );
}

// ─── Baris transaksi yang bisa di-expand ──────────────────────────────────────

function TransactionRow({ tx }: { tx: TxRow }) {
  const [expanded, setExpanded] = useState(false);
  const isVoided = tx.status === "voided";
  const itemLabel = tx.transaction_items.length > 0
    ? tx.transaction_items.map((i) => `${i.product_name} ×${i.qty}`).join(", ")
    : tx.note ?? "—";
  const statusColor =
    tx.status === "confirmed" ? "green" : tx.status === "voided" ? "red" : "yellow";

  return (
    <div className="border-b border-zinc-800/60 last:border-0">
      <button
        className="flex w-full items-start gap-2 p-2.5 text-left transition-colors hover:bg-zinc-800/20"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="mt-0.5 shrink-0 text-zinc-600">
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`truncate text-xs font-medium ${isVoided ? "line-through text-zinc-600" : "text-zinc-300"}`}>
            {itemLabel}
          </p>
          <p className="text-[10px] text-zinc-500">
            {new Date(tx.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
            {" · "}{tx.payment_method}
            {" · "}{tx.segment}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`font-mono text-xs font-semibold tabular-nums ${isVoided ? "line-through text-zinc-600" : "text-zinc-200"}`}>
            {formatIDR(Number(tx.total))}
          </p>
          <Badge color={statusColor as "green" | "red" | "yellow"}>{tx.status}</Badge>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-zinc-800/40 bg-zinc-950/60 px-3 pb-3 pt-2 text-[11px]">
          {tx.transaction_items.length > 0 && (
            <table className="mb-2 w-full">
              <thead>
                <tr className="text-zinc-500">
                  <th className="py-0.5 pr-2 text-left font-medium">Produk</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Qty</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Harga jual</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Modal</th>
                  <th className="py-0.5 text-right font-medium">Laba</th>
                </tr>
              </thead>
              <tbody>
                {tx.transaction_items.map((item, i) => {
                  const laba = (item.unit_price - item.unit_cost) * item.qty;
                  return (
                    <tr key={i} className="text-zinc-300">
                      <td className="py-0.5 pr-2">{item.product_name}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums">{item.qty}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums">{formatIDR(item.unit_price)}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums text-zinc-500">{formatIDR(item.unit_cost)}</td>
                      <td className={`py-0.5 text-right tabular-nums ${laba > 0 ? "text-emerald-400" : laba < 0 ? "text-red-400" : "text-zinc-400"}`}>
                        {laba >= 0 ? "+" : ""}{formatIDR(laba)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-zinc-500">
            {tx.deposit_sources?.name && (
              <span>Sumber: <span className="text-zinc-300">{tx.deposit_sources.name}</span></span>
            )}
            {tx.customer_ref && (
              <span>Ref: <span className="text-zinc-300">{tx.customer_ref}</span></span>
            )}
            {tx.note && (
              <span>Catatan: <span className="text-zinc-300">{tx.note}</span></span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── ShiftDetailModal ─────────────────────────────────────────────────────────

export function ShiftDetailModal({
  shift, staffName, photoUrl, details, loading, onClose, onEdit,
}: {
  shift: Shift;
  staffName: string;
  photoUrl: string | null;
  details: ShiftDetails | null;
  loading: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const isActive = shift.status === "active";

  const durasiMs = isActive
    ? Date.now() - new Date(shift.started_at).getTime()
    : shift.ended_at
    ? new Date(shift.ended_at).getTime() - new Date(shift.started_at).getTime()
    : 0;
  const durasiH = Math.floor(durasiMs / 3_600_000);
  const durasiM = Math.floor((durasiMs % 3_600_000) / 60_000);

  const txs = details?.transactions ?? [];
  const confirmedTxs = txs.filter((t) => t.status === "confirmed");
  const cashTxs = confirmedTxs.filter((t) => t.payment_method === "cash");
  const konterCash = cashTxs.filter((t) => t.segment === "konter").reduce((s, t) => s + Number(t.total), 0);
  const warungCash = cashTxs.filter((t) => t.segment === "warung").reduce((s, t) => s + Number(t.total), 0);
  const totalSales = confirmedTxs.reduce((s, t) => s + Number(t.total), 0);

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
        <div
          className="flex max-h-[92vh] w-full max-w-2xl flex-col border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/50"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex shrink-0 items-start justify-between border-b border-zinc-800 px-4 py-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-semibold text-zinc-100">{staffName}</p>
                <Badge color={isActive ? "green" : "gray"}>{isActive ? "AKTIF" : "SELESAI"}</Badge>
                {!isActive && (
                  <button
                    onClick={onEdit}
                    className="border border-zinc-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-zinc-400 transition-colors hover:border-emerald-600 hover:text-emerald-400"
                  >
                    Edit Shift
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-xs text-zinc-500">
                {new Date(shift.started_at).toLocaleDateString("id-ID", {
                  weekday: "long", day: "2-digit", month: "long", year: "numeric",
                })}
                {" · "}
                {new Date(shift.started_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                {" — "}
                {shift.ended_at
                  ? new Date(shift.ended_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
                  : "sekarang"}
                {" · "}{durasiH}j {durasiM}m
              </p>
            </div>
            <button
              onClick={onClose}
              className="shrink-0 p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-300"
            >
              <X size={16} />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* Absensi + KPI */}
            <div className="flex gap-3">
              <div className="shrink-0">
                {photoUrl ? (
                  <button onClick={() => setLightboxUrl(photoUrl)} title="Lihat foto absen">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl} alt="Absen" className="h-20 w-20 cursor-zoom-in border border-zinc-700 object-cover" />
                  </button>
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center border border-zinc-800 bg-zinc-800 px-1 text-center text-[10px] leading-tight text-zinc-600">
                    No foto
                  </div>
                )}
              </div>
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
                <div className="border border-zinc-800 bg-zinc-950 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Transaksi</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-100">{confirmedTxs.length}</p>
                </div>
                <div className="border border-zinc-800 bg-zinc-950 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Total Penjualan</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-zinc-100">{formatIDR(totalSales)}</p>
                </div>
                <div className="border border-zinc-800 bg-zinc-950 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">Durasi</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-zinc-100">{durasiH}j {durasiM}m</p>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="flex justify-center py-10">
                <div className="h-6 w-6 animate-spin border-2 border-zinc-700 border-t-emerald-500" />
              </div>
            ) : (
              <>
                {/* Report Tutup Shift */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-zinc-500">Report Tutup Shift</p>
                  <div className="grid grid-cols-2 gap-2">
                    <SegmentCard
                      title="Konter (digital)"
                      opening={Number(shift.opening_cash)}
                      sales={konterCash}
                      expense={Number(shift.expense_konter ?? 0)}
                      expected={Number(shift.expected_cash ?? 0)}
                      counted={Number(shift.closing_cash ?? 0)}
                      variance={Number(shift.cash_variance ?? 0)}
                      mode="strict"
                      hideSales
                      isActive={isActive}
                    />
                    <SegmentCard
                      title="Warung (kelontong)"
                      opening={Number(shift.opening_cash_warung)}
                      sales={warungCash}
                      expense={Number(shift.expense_warung ?? 0)}
                      expected={Number(shift.expected_cash_warung ?? 0)}
                      counted={Number(shift.closing_cash_warung ?? 0)}
                      variance={Number(shift.cash_variance_warung ?? 0)}
                      mode="omset"
                      isActive={isActive}
                    />
                  </div>
                </div>

                {/* Cek Saldo Dompet (checkpoint tutup shift) */}
                {(details?.walletCounts.length ?? 0) > 0 && (
                  <div>
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                      Cek Saldo Dompet ({details!.walletCounts.length})
                    </p>
                    <div className="divide-y divide-zinc-800 border border-zinc-800">
                      {details!.walletCounts.map((w) => {
                        const variance = Number(w.variance);
                        const exact = variance === 0;
                        return (
                          <div key={w.id} className="flex items-center justify-between p-2.5">
                            <div>
                              <p className="text-xs font-medium text-zinc-300">{w.deposit_sources?.name ?? "—"}</p>
                              <p className="text-[10px] text-zinc-500">
                                POS {formatIDR(Number(w.expected_balance))} · nyata {formatIDR(Number(w.counted_balance))}
                              </p>
                            </div>
                            <span className={`font-mono text-sm font-semibold tabular-nums ${exact ? "text-emerald-400" : "text-red-400"}`}>
                              {exact ? "✓ COCOK" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Transaksi */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    Transaksi ({txs.length})
                  </p>
                  {txs.length === 0 ? (
                    <p className="py-4 text-center text-xs italic text-zinc-600">Tidak ada transaksi</p>
                  ) : (
                    <div className="border border-zinc-800">
                      {txs.map((t) => <TransactionRow key={t.id} tx={t} />)}
                    </div>
                  )}
                </div>

                {/* Mutasi Saldo Dompet */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-zinc-500">
                    Mutasi Saldo Dompet ({details?.mutations.length ?? 0})
                  </p>
                  {(details?.mutations.length ?? 0) === 0 ? (
                    <p className="py-4 text-center text-xs italic text-zinc-600">Tidak ada mutasi saldo</p>
                  ) : (
                    <div className="divide-y divide-zinc-800 border border-zinc-800">
                      {details!.mutations.map((m) => (
                        <div key={m.id} className="flex items-center justify-between p-2.5">
                          <div>
                            <p className="text-xs font-medium text-zinc-300">{m.deposit_sources?.name}</p>
                            <p className="text-[10px] text-zinc-500">
                              {new Date(m.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                              {m.note ? ` · ${m.note}` : ""}
                            </p>
                          </div>
                          <span className={`font-mono text-sm font-semibold tabular-nums ${Number(m.amount) < 0 ? "text-red-400" : "text-emerald-400"}`}>
                            {Number(m.amount) > 0 ? "+" : ""}{formatIDR(Number(m.amount))}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <Lightbox url={lightboxUrl} onClose={() => setLightboxUrl(null)} />
    </>
  );
}
