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
    ? (isExact ? "text-green-600" : "text-red-600")
    : isOmset
      ? (omsetVal > 0 ? "text-green-600" : omsetVal === 0 ? "text-amber-600" : "text-red-600")
      : (isExact ? "text-green-600" : variance < 0 ? "text-red-600" : "text-amber-600");

  const varBg = isStrict
    ? (isExact ? "bg-green-500/5 border-green-500/20" : "bg-red-500/10 border-red-500/30")
    : isOmset
      ? (omsetVal > 0 ? "bg-green-500/5 border-green-500/20" : omsetVal === 0 ? "bg-amber-500/10 border-amber-500/20" : "bg-red-500/10 border-red-500/30")
      : (isExact ? "bg-green-500/5 border-green-500/20" : "bg-amber-500/10 border-amber-500/20");

  const varLabel = isStrict
    ? (isExact ? "✓  MATCH" : "⚠  MISMATCH")
    : isOmset ? "SHIFT REVENUE"
    : (isExact ? "✓  EXACT" : variance > 0 ? "SURPLUS" : "DEFICIT");

  const varNote = isStrict && !isExact
    ? (variance > 0
      ? "Cash surplus in drawer — check for unrecorded withdrawals or change."
      : "Cash deficit in drawer — check for missing transactions.")
    : null;

  const varValue = isOmset
    ? formatIDR(omsetVal)
    : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`;

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-blue-600">{title}</p>
      <div className="space-y-2">
        <SummaryRow label="Opening cash" value={formatIDR(opening)} />
        {!hideSales && <SummaryRow label="Cash sales" value={formatIDR(sales)} />}
        {expense > 0 && <SummaryRow label="Expenses" value={`− ${formatIDR(expense)}`} valueClass="text-amber-600" />}
        {!isActive ? (
          <>
            <SummaryRow label="Expected cash" value={formatIDR(expected)} />
            <SummaryRow label="Counted cash" value={formatIDR(counted)} />
            {isOmset && (
              <SummaryRow
                label="Cash variance"
                value={`${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                valueClass={variance === 0 ? undefined : variance < 0 ? "text-red-600" : "text-amber-600"}
              />
            )}
            <div className={`rounded-lg border p-3 ${varBg}`}>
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
          <div className="border border-gray-300 bg-white p-2 text-center text-[10px] font-bold uppercase tracking-widest text-gray-500">
            ACTIVE SHIFT
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryRow({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-gray-600">{label}</span>
      <span className={`font-mono font-semibold tabular-nums ${valueClass ?? "text-gray-900"}`}>{value}</span>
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
    <div className="border-b border-gray-200/70 last:border-0">
      <button
        className="flex w-full items-start gap-2 p-2.5 text-left transition-colors hover:bg-gray-100/60"
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="mt-0.5 shrink-0 text-gray-400">
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`truncate text-xs font-medium ${isVoided ? "line-through text-gray-400" : "text-gray-700"}`}>
            {itemLabel}
          </p>
          <p className="text-[10px] text-gray-500">
            {new Date(tx.created_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
            {" · "}{tx.payment_method}
            {" · "}{tx.segment}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={`font-mono text-xs font-semibold tabular-nums ${isVoided ? "line-through text-gray-400" : "text-gray-800"}`}>
            {formatIDR(Number(tx.total))}
          </p>
          <Badge color={statusColor as "green" | "red" | "yellow"}>{tx.status}</Badge>
        </div>
      </button>

      {expanded && (
        <div className="border-t border-gray-200/60 bg-gray-100/80 px-3 pb-3 pt-2 text-[11px]">
          {tx.transaction_items.length > 0 && (
            <table className="mb-2 w-full">
              <thead>
                <tr className="text-gray-500">
                  <th className="py-0.5 pr-2 text-left font-medium">Product</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Qty</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Price</th>
                  <th className="py-0.5 pr-2 text-right font-medium">Cost</th>
                  <th className="py-0.5 text-right font-medium">Profit</th>
                </tr>
              </thead>
              <tbody>
                {tx.transaction_items.map((item, i) => {
                  const laba = (item.unit_price - item.unit_cost) * item.qty;
                  return (
                    <tr key={i} className="text-gray-700">
                      <td className="py-0.5 pr-2">{item.product_name}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums">{item.qty}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums">{formatIDR(item.unit_price)}</td>
                      <td className="py-0.5 pr-2 text-right tabular-nums text-gray-500">{formatIDR(item.unit_cost)}</td>
                      <td className={`py-0.5 text-right tabular-nums ${laba > 0 ? "text-blue-600" : laba < 0 ? "text-red-600" : "text-gray-600"}`}>
                        {laba >= 0 ? "+" : ""}{formatIDR(laba)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-gray-500">
            {tx.deposit_sources?.name && (
              <span>Source: <span className="text-gray-700">{tx.deposit_sources.name}</span></span>
            )}
            {tx.customer_ref && (
              <span>Ref: <span className="text-gray-700">{tx.customer_ref}</span></span>
            )}
            {tx.note && (
              <span>Note: <span className="text-gray-700">{tx.note}</span></span>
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
          className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-lg border border-gray-200 bg-white shadow-2xl shadow-black/20"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex shrink-0 items-start justify-between border-b border-gray-200 px-4 py-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-semibold text-gray-900">{staffName}</p>
                <Badge color={isActive ? "green" : "gray"}>{isActive ? "ACTIVE" : "ENDED"}</Badge>
                {!isActive && (
                  <button
                    onClick={onEdit}
                    className="rounded-lg border border-gray-300 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-gray-600 transition-colors hover:border-blue-600 hover:text-blue-600"
                  >
                    Edit Shift
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-xs text-gray-500">
                {new Date(shift.started_at).toLocaleDateString("en-US", {
                  weekday: "long", day: "2-digit", month: "long", year: "numeric",
                })}
                {" · "}
                {new Date(shift.started_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                {" — "}
                {shift.ended_at
                  ? new Date(shift.ended_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
                  : "now"}
                {" · "}{durasiH}h {durasiM}m
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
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
                  <button onClick={() => setLightboxUrl(photoUrl)} title="View attendance photo">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl} alt="Attendance" className="h-20 w-20 cursor-zoom-in border border-gray-300 object-cover" />
                  </button>
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center border border-gray-200 bg-gray-100 px-1 text-center text-[10px] leading-tight text-gray-400">
                    No photo
                  </div>
                )}
              </div>
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-2">
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Transactions</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-gray-900">{confirmedTxs.length}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Total Sales</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-gray-900">{formatIDR(totalSales)}</p>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Duration</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-gray-900">{durasiH}h {durasiM}m</p>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="flex justify-center py-10">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600" />
              </div>
            ) : (
              <>
                {/* Report Tutup Shift */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">End-of-Shift Report</p>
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
                    <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">
                      Wallet Balance Check ({details!.walletCounts.length})
                    </p>
                    <div className="divide-y divide-gray-200 border border-gray-200">
                      {details!.walletCounts.map((w) => {
                        const variance = Number(w.variance);
                        const exact = variance === 0;
                        return (
                          <div key={w.id} className="flex items-center justify-between p-2.5">
                            <div>
                              <p className="text-xs font-medium text-gray-700">{w.deposit_sources?.name ?? "—"}</p>
                              <p className="text-[10px] text-gray-500">
                                POS {formatIDR(Number(w.expected_balance))} · actual {formatIDR(Number(w.counted_balance))}
                              </p>
                            </div>
                            <span className={`font-mono text-sm font-semibold tabular-nums ${exact ? "text-green-600" : "text-red-600"}`}>
                              {exact ? "✓ MATCH" : `${variance > 0 ? "+" : ""}${formatIDR(variance)}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Transaksi */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">
                    Transactions ({txs.length})
                  </p>
                  {txs.length === 0 ? (
                    <p className="py-4 text-center text-xs italic text-gray-400">No transactions</p>
                  ) : (
                    <div className="border border-gray-200">
                      {txs.map((t) => <TransactionRow key={t.id} tx={t} />)}
                    </div>
                  )}
                </div>

                {/* Mutasi Saldo Dompet */}
                <div>
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">
                    Wallet Mutations ({details?.mutations.length ?? 0})
                  </p>
                  {(details?.mutations.length ?? 0) === 0 ? (
                    <p className="py-4 text-center text-xs italic text-gray-400">No wallet mutations</p>
                  ) : (
                    <div className="divide-y divide-gray-200 border border-gray-200">
                      {details!.mutations.map((m) => (
                        <div key={m.id} className="flex items-center justify-between p-2.5">
                          <div>
                            <p className="text-xs font-medium text-gray-700">{m.deposit_sources?.name}</p>
                            <p className="text-[10px] text-gray-500">
                              {new Date(m.created_at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                              {m.note ? ` · ${m.note}` : ""}
                            </p>
                          </div>
                          <span className={`font-mono text-sm font-semibold tabular-nums ${Number(m.amount) < 0 ? "text-red-600" : "text-blue-600"}`}>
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
