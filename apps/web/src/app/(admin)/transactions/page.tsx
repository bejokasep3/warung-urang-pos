"use client";

import { useCallback, useEffect, useState } from "react";
import { formatIDR, PAYMENT_METHOD_LABELS, type PaymentMethod, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState,
} from "@/components/ui";

type Tx = {
  id: string;
  total: number;
  status: Database["public"]["Enums"]["tx_status"];
  source: Database["public"]["Enums"]["tx_source"];
  payment_method: PaymentMethod;
  note: string | null;
  customer_ref: string | null;
  created_at: string;
  profiles: { display_name: string } | null;
  source_wallet: { id: string; name: string } | null;
  transaction_items: { id: string; product_name: string; qty: number; unit_price: number; product_id: string | null }[];
};
type OptRow = { id: string; label: string; price: number };
type ProductOption = {
  id: string; name: string; price: number;
  pricing_mode: "fixed" | "open_amount" | "preset";
  product_options: OptRow[];
};
type DepositSource = { id: string; name: string; balance: number };

const STATUS_BADGE: Record<string, { color: "green" | "yellow" | "red"; label: string }> = {
  confirmed: { color: "green", label: "OK" },
  pending_review: { color: "yellow", label: "Review" },
  voided: { color: "red", label: "Void" },
};

function localDateInput(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function TransactionsPage() {
  const { branchId } = useBranch();
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 6);
  const [fromDate, setFromDate] = useState(localDateInput(weekAgo));
  const [toDate, setToDate] = useState(localDateInput(new Date()));
  const [statusFilter, setStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [productFilter, setProductFilter] = useState("all");
  const [txs, setTxs] = useState<Tx[] | null>(null);
  const [assignTx, setAssignTx] = useState<Tx | null>(null);
  const [depositTx, setDepositTx] = useState<Tx | null>(null);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [depositSources, setDepositSources] = useState<DepositSource[]>([]);
  const [assignProductId, setAssignProductId] = useState("");
  const [assignOptionId, setAssignOptionId] = useState("");
  const [assignQty, setAssignQty] = useState("1");
  const [depositSourceId, setDepositSourceId] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [depositNote, setDepositNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!branchId) return;
    const sb = supabase();
    const itemsEmbed = productFilter !== "all"
      ? "transaction_items!inner(id, product_name, qty, unit_price, product_id)"
      : "transaction_items(id, product_name, qty, unit_price, product_id)";
    let query = sb
      .from("transactions")
      .select(`id, total, status, source, payment_method, note, customer_ref, created_at, profiles(display_name), source_wallet:source_id(name), ${itemsEmbed}`)
      .eq("branch_id", branchId)
      .gte("created_at", new Date(`${fromDate}T00:00:00`).toISOString())
      .lt("created_at", new Date(new Date(`${toDate}T00:00:00`).getTime() + 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(200);
    if (statusFilter !== "all") query = query.eq("status", statusFilter as Tx["status"]);
    if (sourceFilter !== "all") query = query.eq("source", sourceFilter as Tx["source"]);
    if (productFilter !== "all") query = query.eq("transaction_items.product_id", productFilter);
    const { data } = await query;
    setTxs((data as unknown as Tx[]) ?? []);
  }, [fromDate, toDate, statusFilter, sourceFilter, productFilter, branchId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!branchId) return;
    const sb = supabase();
    sb.from("products")
      .select("id, name, price, pricing_mode, product_options(id, label, price)")
      .eq("is_active", true)
      .eq("branch_id", branchId)
      .order("name")
      .then(({ data }) => setProducts((data as unknown as ProductOption[]) ?? []));
    sb.from("deposit_sources")
      .select("id, name, balance")
      .eq("is_active", true)
      .eq("branch_id", branchId)
      .order("name")
      .then(({ data }) => setDepositSources((data as DepositSource[]) ?? []));
  }, [branchId]);

  async function handleVoid(tx: Tx) {
    if (!confirm(`Void transaction ${formatIDR(Number(tx.total))}? Stock/balance will be reversed.`)) return;
    const { error: rpcError } = await supabase().rpc("void_transaction", { p_tx_id: tx.id });
    if (rpcError) {
      alert(rpcError.message);
      return;
    }
    load();
  }

  async function handleDelete(tx: Tx) {
    if (!confirm(`Permanently delete this webhook transaction?\n\n${tx.note ?? "(no description)"}\n${formatIDR(Number(tx.total))}\n\nThis cannot be undone — use Void for confirmed transactions.`)) return;
    const { error: dbError } = await supabase().from("transactions").delete().eq("id", tx.id);
    if (dbError) {
      alert(dbError.message);
      return;
    }
    load();
  }

  const assignProduct = products.find((p) => p.id === assignProductId);
  const assignIsPreset = assignProduct?.pricing_mode === "preset";

  async function handleAssign() {
    if (!assignTx || !assignProductId) return;
    if (assignIsPreset && !assignOptionId) {
      setError("Please select an option first");
      return;
    }
    setSaving(true);
    setError("");
    const { error: rpcError } = await supabase().rpc("assign_pending_transaction", {
      p_tx_id: assignTx.id,
      p_product_id: assignProductId,
      p_qty: Number(assignQty) || 1,
      ...(assignIsPreset ? { p_option_id: assignOptionId } : {}),
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setAssignTx(null);
    load();
  }

  function openDepositModal(tx: Tx) {
    setError("");
    setDepositSourceId(tx.source_wallet?.id ?? "");
    setDepositAmount(String(tx.total));
    setDepositNote("");
    setDepositTx(tx);
  }

  async function handleDeposit() {
    if (!depositTx || !depositSourceId) { setError("Please select a wallet first"); return; }
    const amount = Number(depositAmount);
    if (!amount || amount <= 0) { setError("Invalid amount"); return; }
    setSaving(true);
    setError("");
    const { error: rpcError } = await supabase().rpc("resolve_pending_as_deposit", {
      p_tx_id: depositTx.id,
      p_source_id: depositSourceId,
      p_amount: amount,
      p_note: depositNote || undefined,
    });
    setSaving(false);
    if (rpcError) { setError(rpcError.message); return; }
    setDepositTx(null);
    load();
  }

  const pending = txs?.filter((t) => t.status === "pending_review") ?? [];
  const totalShown = txs?.filter((t) => t.status === "confirmed")
    .reduce((sum, t) => sum + Number(t.total), 0) ?? 0;

  const productStats = productFilter !== "all" && txs
    ? txs
        .filter((t) => t.status === "confirmed")
        .reduce(
          (acc, t) => {
            const item = t.transaction_items.find((i) => i.product_id === productFilter);
            if (item) {
              acc.qty += Number(item.qty);
              acc.omset += Number(item.unit_price) * Number(item.qty);
            }
            return acc;
          },
          { qty: 0, omset: 0 },
        )
    : null;

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">Transaction History</h1>

      {pending.length > 0 && (
        <Card title={`Needs Review (${pending.length})`} className="border-amber-500/40">
          <div className="space-y-2">
            {pending.map((tx) => (
              <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{tx.note ?? "(no description)"}</p>
                  <p className="text-xs text-gray-500">
                    {new Date(tx.created_at).toLocaleString("en-US")} · {formatIDR(Number(tx.total))}
                    {tx.source_wallet && ` · ${tx.source_wallet.name}`}
                    {tx.customer_ref && ` · ${tx.customer_ref}`}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="!py-1.5 text-xs"
                    onClick={() => openDepositModal(tx)}
                  >
                    Not a transaction
                  </Button>
                  <Button
                    className="!py-1.5 text-xs"
                    onClick={() => {
                      setError("");
                      setAssignProductId("");
                      setAssignOptionId("");
                      setAssignQty("1");
                      setAssignTx(tx);
                    }}
                  >
                    Assign product
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
          <Field label="From">
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </Field>
          <Field label="Status">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="confirmed">Confirmed</option>
              <option value="pending_review">Needs review</option>
              <option value="voided">Voided</option>
            </Select>
          </Field>
          <Field label="Source">
            <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="manual">Manual (staff)</option>
              <option value="webhook">Webhook (automatic)</option>
            </Select>
          </Field>
          <Field label="Product">
            <Select value={productFilter} onChange={(e) => setProductFilter(e.target.value)}>
              <option value="all">All products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
          <span>{txs?.length ?? 0} transactions · total confirmed <b className="font-mono tabular-nums">{formatIDR(totalShown)}</b></span>
          {productStats && (
            <span className="text-sky-600">
              {products.find((p) => p.id === productFilter)?.name ?? "This product"}:{" "}
              <b>{productStats.qty} sold</b> · revenue <b>{formatIDR(productStats.omset)}</b>
            </span>
          )}
        </div>
      </Card>

      {!txs ? (
        <Spinner />
      ) : txs.length === 0 ? (
        <Card><EmptyState message="No transactions for this filter" /></Card>
      ) : (
        <Card className="!p-0">
          <div className="divide-y divide-gray-200">
            {txs.map((tx) => {
              const badge = STATUS_BADGE[tx.status];
              return (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {tx.transaction_items.length > 0
                        ? tx.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
                        : tx.note ?? "(no items)"}
                    </p>
                    <p className="text-xs text-gray-500">
                      {new Date(tx.created_at).toLocaleString("en-US", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      {" · "}{tx.profiles?.display_name ?? (tx.source === "webhook" ? "Webhook" : "—")}
                      {tx.source_wallet && ` · ${tx.source_wallet.name}`}
                      {" · "}{PAYMENT_METHOD_LABELS[tx.payment_method]}
                      {tx.source === "webhook" && " · auto"}
                    </p>
                    {tx.customer_ref && (
                      <p className="font-mono text-xs text-sky-600/80">ref: {tx.customer_ref}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge color={badge.color}>{badge.label}</Badge>
                    <span className="w-24 text-right font-mono text-sm font-semibold tabular-nums">{formatIDR(Number(tx.total))}</span>
                    {tx.status === "pending_review" && tx.source === "webhook" ? (
                      <>
                        <Button
                          variant="ghost"
                          className="!px-2 text-xs"
                          onClick={() => {
                            setError("");
                            setAssignProductId("");
                            setAssignOptionId("");
                            setAssignQty("1");
                            setAssignTx(tx);
                          }}
                        >
                          Assign
                        </Button>
                        <Button
                          variant="ghost"
                          className="!px-2 text-xs !text-red-600 hover:!text-red-700"
                          onClick={() => handleDelete(tx)}
                          title="Delete permanently"
                        >
                          Delete
                        </Button>
                      </>
                    ) : tx.status !== "voided" ? (
                      <Button variant="ghost" className="!px-2 text-xs !text-red-600 hover:!text-red-700" onClick={() => handleVoid(tx)}>
                        Void
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <Modal open={depositTx !== null} title="Add to Wallet Balance" onClose={() => setDepositTx(null)}>
        <div className="space-y-3">
          <div className="rounded-lg bg-gray-100/60 p-3 text-sm">
            <p className="text-xs uppercase tracking-widest text-gray-500">NOTIFICATION CONTENT</p>
            <p className="mt-1">{depositTx?.note ?? "—"}</p>
          </div>
          <Field label="WALLET">
            <Select value={depositSourceId} onChange={(e) => setDepositSourceId(e.target.value)}>
              <option value="">— select wallet —</option>
              {depositSources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (balance {formatIDR(Number(s.balance))})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="AMOUNT IN">
            <Input
              type="number"
              min="1"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              placeholder="Amount deposited to wallet"
            />
          </Field>
          <Field label="NOTE (OPTIONAL)">
            <Input
              type="text"
              value={depositNote}
              onChange={(e) => setDepositNote(e.target.value)}
              placeholder="e.g. Top-up from owner"
            />
          </Field>
          <p className="text-xs text-gray-500">
            Wallet balance will increase. This notification will be <b>voided</b> and not counted as revenue.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDepositTx(null)}>Cancel</Button>
            <Button onClick={handleDeposit} disabled={saving || !depositSourceId}>
              {saving ? "Saving..." : "Confirm"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={assignTx !== null} title="Categorise Transaction" onClose={() => setAssignTx(null)}>
        <div className="space-y-3">
          <div className="rounded-lg bg-gray-100/60 p-3 text-sm">
            <p className="text-xs text-gray-500">Notification content:</p>
            <p className="mt-1">{assignTx?.note ?? "—"}</p>
            <p className="mt-1 font-semibold">{formatIDR(Number(assignTx?.total ?? 0))}</p>
          </div>
          <Field label="Product">
            <Select
              value={assignProductId}
              onChange={(e) => { setAssignProductId(e.target.value); setAssignOptionId(""); }}
            >
              <option value="">— select product —</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.pricing_mode === "open_amount" ? "(open amount)" : p.pricing_mode === "preset" ? "(preset)" : `(${formatIDR(Number(p.price))})`}
                </option>
              ))}
            </Select>
          </Field>
          {assignIsPreset ? (
            <Field label="Option">
              <Select value={assignOptionId} onChange={(e) => setAssignOptionId(e.target.value)}>
                <option value="">— select option —</option>
                {(assignProduct?.product_options ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.label} ({formatIDR(Number(o.price))})</option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-gray-500">
                Cost is taken from the amount parsed from the webhook; profit = price − cost.
              </p>
            </Field>
          ) : assignProduct?.pricing_mode === "open_amount" ? (
            <p className="text-xs text-gray-500">
              Admin fee (profit) is automatically calculated from the transaction amount based on this product&apos;s fee tiers.
            </p>
          ) : (
            <Field label="Qty">
              <Input type="number" min="1" value={assignQty} onChange={(e) => setAssignQty(e.target.value)} />
            </Field>
          )}
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAssignTx(null)}>Cancel</Button>
            <Button onClick={handleAssign} disabled={saving || !assignProductId}>
              {saving ? "Saving..." : "Confirm"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
