"use client";

import { useCallback, useEffect, useState, useMemo } from "react";
import {
  formatIDR,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  type Database,
} from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard,
  FilterDataTable,
  StatusPill,
  ActionDrawer,
  Spinner,
  type Column,
  type TabItem,
} from "@/components/ui";
import {
  ReceiptText,
  Search,
  Filter,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Trash2,
  CornerDownRight,
  Plus,
  ArrowRight,
  Wallet,
} from "lucide-react";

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
  transaction_items: {
    id: string;
    product_name: string;
    qty: number;
    unit_price: number;
    product_id: string | null;
  }[];
};
type OptRow = { id: string; label: string; price: number };
type ProductOption = {
  id: string;
  name: string;
  price: number;
  pricing_mode: "fixed" | "open_amount" | "preset";
  product_options: OptRow[];
};
type DepositSource = { id: string; name: string; balance: number };

function localDateInput(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export default function TransactionsPage() {
  const { branchId } = useBranch();
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 6);

  const [fromDate, setFromDate] = useState(localDateInput(weekAgo));
  const [toDate, setToDate] = useState(localDateInput(new Date()));
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [productFilter, setProductFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [txs, setTxs] = useState<Tx[] | null>(null);
  const [selectedTx, setSelectedTx] = useState<Tx | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Modals & Action Drawer states
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [depositSources, setDepositSources] = useState<DepositSource[]>([]);

  // Assign Product form state
  const [assignProductId, setAssignProductId] = useState("");
  const [assignOptionId, setAssignOptionId] = useState("");
  const [assignQty, setAssignQty] = useState("1");

  // Resolve as Deposit form state
  const [isDepositMode, setIsDepositMode] = useState(false);
  const [depositSourceId, setDepositSourceId] = useState("");
  const [depositAmount, setDepositAmount] = useState("");
  const [depositNote, setDepositNote] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!branchId) return;
    const sb = supabase();
    const itemsEmbed =
      productFilter !== "all"
        ? "transaction_items!inner(id, product_name, qty, unit_price, product_id)"
        : "transaction_items(id, product_name, qty, unit_price, product_id)";

    let query = sb
      .from("transactions")
      .select(
        `id, total, status, source, payment_method, note, customer_ref, created_at, profiles(display_name), source_wallet:source_id(name), ${itemsEmbed}`
      )
      .eq("branch_id", branchId)
      .gte("created_at", new Date(`${fromDate}T00:00:00`).toISOString())
      .lt(
        "created_at",
        new Date(new Date(`${toDate}T00:00:00`).getTime() + 86_400_000).toISOString()
      )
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
    if (!confirm(`Void transaction ${formatIDR(Number(tx.total))}? Stock/balance will be reversed.`))
      return;
    const { error: rpcError } = await supabase().rpc("void_transaction", { p_tx_id: tx.id });
    if (rpcError) {
      alert(rpcError.message);
      return;
    }
    setIsDrawerOpen(false);
    setSelectedTx(null);
    load();
  }

  async function handleDelete(tx: Tx) {
    if (
      !confirm(
        `Permanently delete this webhook transaction?\n\n${tx.note ?? "(no description)"}\n${formatIDR(
          Number(tx.total)
        )}\n\nThis cannot be undone — use Void for confirmed transactions.`
      )
    )
      return;
    const { error: dbError } = await supabase().from("transactions").delete().eq("id", tx.id);
    if (dbError) {
      alert(dbError.message);
      return;
    }
    setIsDrawerOpen(false);
    setSelectedTx(null);
    load();
  }

  const assignProduct = products.find((p) => p.id === assignProductId);
  const assignIsPreset = assignProduct?.pricing_mode === "preset";

  async function handleAssign() {
    if (!selectedTx || !assignProductId) return;
    if (assignIsPreset && !assignOptionId) {
      setError("Please select an option first");
      return;
    }
    setSaving(true);
    setError("");
    const { error: rpcError } = await supabase().rpc("assign_pending_transaction", {
      p_tx_id: selectedTx.id,
      p_product_id: assignProductId,
      p_qty: Number(assignQty) || 1,
      ...(assignIsPreset ? { p_option_id: assignOptionId } : {}),
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setIsDrawerOpen(false);
    setSelectedTx(null);
    load();
  }

  async function handleDeposit() {
    if (!selectedTx || !depositSourceId) {
      setError("Please select a wallet first");
      return;
    }
    const amount = Number(depositAmount);
    if (!amount || amount <= 0) {
      setError("Invalid amount");
      return;
    }
    setSaving(true);
    setError("");
    const { error: rpcError } = await supabase().rpc("resolve_pending_as_deposit", {
      p_tx_id: selectedTx.id,
      p_source_id: depositSourceId,
      p_amount: amount,
      p_note: depositNote || undefined,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setIsDrawerOpen(false);
    setSelectedTx(null);
    load();
  }

  const pending = txs?.filter((t) => t.status === "pending_review") ?? [];
  const totalConfirmed =
    txs?.filter((t) => t.status === "confirmed").reduce((sum, t) => sum + Number(t.total), 0) ?? 0;

  // Filter transactions by search query
  const filteredTxs = useMemo(() => {
    if (!txs) return [];
    if (!searchQuery) return txs;
    const q = searchQuery.toLowerCase();
    return txs.filter((t) => {
      const items = t.transaction_items.map((i) => i.product_name).join(" ");
      const match =
        t.id.toLowerCase().includes(q) ||
        (t.note && t.note.toLowerCase().includes(q)) ||
        (t.customer_ref && t.customer_ref.toLowerCase().includes(q)) ||
        (t.profiles?.display_name && t.profiles.display_name.toLowerCase().includes(q)) ||
        (t.source_wallet?.name && t.source_wallet.name.toLowerCase().includes(q)) ||
        items.toLowerCase().includes(q);
      return match;
    });
  }, [txs, searchQuery]);

  const openDrawerForTx = (tx: Tx) => {
    setSelectedTx(tx);
    setError("");
    setAssignProductId("");
    setAssignOptionId("");
    setAssignQty("1");
    setIsDepositMode(false);
    setDepositSourceId(tx.source_wallet?.id ?? "");
    setDepositAmount(String(tx.total));
    setDepositNote("");
    setIsDrawerOpen(true);
  };

  const columns: Column<Tx>[] = [
    {
      key: "item",
      header: "Transaction & Items",
      render: (tx) => {
        const title =
          tx.transaction_items.length > 0
            ? tx.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
            : tx.note ?? "(no items)";
        return (
          <div className="min-w-0 max-w-md">
            <div className="font-bold text-xs sm:text-sm text-ink truncate">{title}</div>
            <div className="text-[11px] text-ink-muted flex items-center gap-1.5 mt-0.5 font-mono">
              <span>
                {new Date(tx.created_at).toLocaleString("en-US", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <span>•</span>
              <span className="font-sans">
                {tx.profiles?.display_name ?? (tx.source === "webhook" ? "Webhook" : "—")}
              </span>
              {tx.customer_ref && (
                <>
                  <span>•</span>
                  <span className="text-warung-ink font-mono">ref: {tx.customer_ref}</span>
                </>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: "source",
      header: "Channel",
      render: (tx) => (
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
            tx.source === "webhook"
              ? "bg-konter-soft text-konter-ink"
              : "bg-surface-subtle text-ink"
          }`}
        >
          {tx.source === "webhook" ? "Webhook" : "POS Manual"}
        </span>
      ),
    },
    {
      key: "wallet",
      header: "Payment Method",
      render: (tx) => (
        <div className="text-xs">
          <div className="font-semibold text-ink">
            {PAYMENT_METHOD_LABELS[tx.payment_method]}
          </div>
          {tx.source_wallet && (
            <div className="text-[10px] text-ink-muted">{tx.source_wallet.name}</div>
          )}
        </div>
      ),
    },
    {
      key: "total",
      header: "Amount (IDR)",
      align: "right",
      render: (tx) => (
        <div className="text-right">
          <div className="font-extrabold idr-num text-xs sm:text-sm text-ink">
            {formatIDR(Number(tx.total))}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      align: "center",
      render: (tx) => {
        if (tx.status === "confirmed") {
          return <StatusPill status="completed" label="Confirmed" />;
        }
        if (tx.status === "pending_review") {
          return <StatusPill status="pending_review" label="Review" />;
        }
        return <StatusPill status="voided" label="Voided" />;
      },
    },
    {
      key: "actions",
      header: "Action",
      align: "right",
      render: (tx) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          {tx.status === "pending_review" ? (
            <button
              type="button"
              onClick={() => openDrawerForTx(tx)}
              className="px-2.5 py-1 rounded-full bg-warung hover:bg-[#356653] text-white text-[10px] font-bold transition-colors cursor-pointer"
            >
              Assign
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openDrawerForTx(tx)}
              className="px-2.5 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-[10px] font-bold transition-colors cursor-pointer"
            >
              Details
            </button>
          )}
        </div>
      ),
    },
  ];

  const filterTabs: TabItem[] = [
    { id: "all", label: "All Transactions", count: txs?.length },
    {
      id: "confirmed",
      label: "Confirmed",
      count: txs?.filter((t) => t.status === "confirmed").length,
    },
    {
      id: "pending_review",
      label: "Needs Review",
      count: pending.length,
      tone: "konter",
    },
    {
      id: "voided",
      label: "Voided",
      count: txs?.filter((t) => t.status === "voided").length,
    },
  ];

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Row: Title + Confirmed KPI Figure */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
            Transactions Ledger
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Unified retail sales, digital voucher purchases, and webhook notifications
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="bento-frosted px-4 py-2.5 flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-warung-soft text-warung flex items-center justify-center shrink-0">
              <ReceiptText className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                Total Confirmed
              </div>
              <div className="text-base font-extrabold idr-num text-ink">
                {formatIDR(totalConfirmed)}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Date Range & Secondary Filters Bar */}
      <BentoCard variant="frosted" padding="sm">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] font-bold text-ink-muted uppercase tracking-wider mb-1">
              From Date
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none focus:border-ink"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-ink-muted uppercase tracking-wider mb-1">
              To Date
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none focus:border-ink"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-ink-muted uppercase tracking-wider mb-1">
              Channel Source
            </label>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full px-3 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none focus:border-ink"
            >
              <option value="all">All Channels</option>
              <option value="manual">POS Manual (Staff)</option>
              <option value="webhook">Webhook (Automatic)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-ink-muted uppercase tracking-wider mb-1">
              Product SKU
            </label>
            <select
              value={productFilter}
              onChange={(e) => setProductFilter(e.target.value)}
              className="w-full px-3 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none focus:border-ink truncate"
            >
              <option value="all">All Products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </BentoCard>

      {/* Main Full-Width FilterDataTable Bento Card */}
      <BentoCard variant="frosted" padding="md">
        <FilterDataTable
          data={filteredTxs}
          columns={columns}
          keyExtractor={(tx) => tx.id}
          filterTabs={filterTabs}
          activeFilter={statusFilter}
          onFilterChange={setStatusFilter}
          searchValue={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Search ID, item name, cashier, wallet, or ref..."
          onRowClick={openDrawerForTx}
          emptyMessage="No transactions matching this filter period."
          isLoading={!txs}
        />
      </BentoCard>

      {/* Slide-Over ActionDrawer for Transaction Details / Assign / Deposit / Void */}
      <ActionDrawer
        isOpen={isDrawerOpen && selectedTx !== null}
        onClose={() => {
          setIsDrawerOpen(false);
          setSelectedTx(null);
        }}
        title={
          selectedTx?.status === "pending_review"
            ? "Review Pending Transaction"
            : "Transaction Details"
        }
        subtitle={`ID: ${selectedTx?.id} · ${
          selectedTx ? new Date(selectedTx.created_at).toLocaleString("en-US") : ""
        }`}
        maxWidth="max-w-md"
      >
        {selectedTx && (
          <div className="space-y-4">
            {/* Amount Banner */}
            <div className="p-4 rounded-2xl bg-canvas border border-border-hairline flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                  Total Amount
                </span>
                <div className="text-xl font-extrabold idr-num text-ink mt-0.5">
                  {formatIDR(Number(selectedTx.total))}
                </div>
              </div>
              <StatusPill
                status={
                  selectedTx.status === "confirmed"
                    ? "completed"
                    : selectedTx.status === "pending_review"
                    ? "pending_review"
                    : "voided"
                }
              />
            </div>

            {/* Notification / Items details */}
            <div className="space-y-2 text-xs">
              <div className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                Transaction Metadata
              </div>
              <div className="p-3 rounded-2xl bg-surface-subtle space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Cashier / Source:</span>
                  <span className="font-semibold text-ink">
                    {selectedTx.profiles?.display_name ?? selectedTx.source}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Payment Method:</span>
                  <span className="font-semibold text-ink">
                    {PAYMENT_METHOD_LABELS[selectedTx.payment_method]}
                  </span>
                </div>
                {selectedTx.source_wallet && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Source Wallet:</span>
                    <span className="font-semibold text-ink">
                      {selectedTx.source_wallet.name}
                    </span>
                  </div>
                )}
                {selectedTx.customer_ref && (
                  <div className="flex justify-between font-mono">
                    <span className="text-ink-muted">Customer Ref:</span>
                    <span className="font-bold text-ink">{selectedTx.customer_ref}</span>
                  </div>
                )}
                {selectedTx.note && (
                  <div className="pt-1.5 border-t border-black/[0.05]">
                    <span className="text-ink-muted block text-[11px]">Note / Payload:</span>
                    <span className="font-medium text-ink mt-0.5 block">{selectedTx.note}</span>
                  </div>
                )}
              </div>
            </div>

            {/* If Confirmed: Items list */}
            {selectedTx.transaction_items.length > 0 && (
              <div className="space-y-2">
                <div className="text-[10px] font-bold text-ink-muted uppercase tracking-wider">
                  Purchased Items
                </div>
                <div className="divide-y divide-black/[0.05] rounded-2xl border border-border-hairline bg-white p-3">
                  {selectedTx.transaction_items.map((item) => (
                    <div key={item.id} className="py-2 first:pt-0 last:pb-0 flex justify-between text-xs">
                      <div>
                        <div className="font-bold text-ink">{item.product_name}</div>
                        <div className="text-[11px] text-ink-muted">Qty: {item.qty}</div>
                      </div>
                      <div className="font-extrabold idr-num text-ink">
                        {formatIDR(Number(item.unit_price) * Number(item.qty))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Pending Review Actions Zone */}
            {selectedTx.status === "pending_review" && (
              <div className="space-y-3 pt-2 border-t border-black/[0.07]">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-ink">Resolution Action</div>
                  <div className="inline-flex gap-1 bg-surface-subtle p-0.5 rounded-full">
                    <button
                      type="button"
                      onClick={() => setIsDepositMode(false)}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                        !isDepositMode ? "bg-ink text-white" : "text-ink-muted"
                      }`}
                    >
                      Assign Product
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsDepositMode(true)}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                        isDepositMode ? "bg-ink text-white" : "text-ink-muted"
                      }`}
                    >
                      Add to Deposit
                    </button>
                  </div>
                </div>

                {!isDepositMode ? (
                  /* Assign Product Form */
                  <div className="space-y-3 p-3 rounded-2xl bg-surface-subtle">
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Select Product
                      </label>
                      <select
                        value={assignProductId}
                        onChange={(e) => {
                          setAssignProductId(e.target.value);
                          setAssignOptionId("");
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                      >
                        <option value="">— select product —</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}{" "}
                            {p.pricing_mode === "open_amount"
                              ? "(Open Amount)"
                              : p.pricing_mode === "preset"
                              ? "(Preset)"
                              : `(${formatIDR(Number(p.price))})`}
                          </option>
                        ))}
                      </select>
                    </div>

                    {assignIsPreset ? (
                      <div>
                        <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                          Select Preset Option
                        </label>
                        <select
                          value={assignOptionId}
                          onChange={(e) => setAssignOptionId(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                        >
                          <option value="">— select option —</option>
                          {(assignProduct?.product_options ?? []).map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label} ({formatIDR(Number(o.price))})
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : assignProduct?.pricing_mode === "open_amount" ? (
                      <p className="text-[11px] text-ink-muted">
                        Profit margin is automatically calculated from the fee tier table.
                      </p>
                    ) : (
                      <div>
                        <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                          Quantity
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={assignQty}
                          onChange={(e) => setAssignQty(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                        />
                      </div>
                    )}

                    {error && <p className="text-xs text-konter font-semibold">{error}</p>}

                    <button
                      type="button"
                      disabled={saving || !assignProductId}
                      onClick={handleAssign}
                      className="w-full py-2 rounded-full bg-warung hover:bg-[#356653] text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? "Assigning..." : "Confirm & Complete Sale"}
                    </button>
                  </div>
                ) : (
                  /* Resolve as Deposit Form */
                  <div className="space-y-3 p-3 rounded-2xl bg-surface-subtle">
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Select Destination Wallet
                      </label>
                      <select
                        value={depositSourceId}
                        onChange={(e) => setDepositSourceId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                      >
                        <option value="">— select wallet —</option>
                        {depositSources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} (Balance {formatIDR(Number(s.balance))})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Amount to Deposit
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={depositAmount}
                        onChange={(e) => setDepositAmount(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink idr-num"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Note (Optional)
                      </label>
                      <input
                        type="text"
                        value={depositNote}
                        onChange={(e) => setDepositNote(e.target.value)}
                        placeholder="e.g. Top-up injection from owner"
                        className="w-full px-3 py-2 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none focus:border-ink"
                      />
                    </div>

                    {error && <p className="text-xs text-konter font-semibold">{error}</p>}

                    <button
                      type="button"
                      disabled={saving || !depositSourceId}
                      onClick={handleDeposit}
                      className="w-full py-2 rounded-full bg-ink hover:bg-black/85 text-white text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? "Saving..." : "Add to Deposit & Void Notification"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Void / Delete Buttons */}
            <div className="pt-3 border-t border-black/[0.07] flex items-center justify-between gap-2">
              {selectedTx.status === "pending_review" && selectedTx.source === "webhook" ? (
                <button
                  type="button"
                  onClick={() => handleDelete(selectedTx)}
                  className="px-3 py-1.5 rounded-full text-xs font-bold text-konter hover:bg-konter-soft transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Webhook</span>
                </button>
              ) : selectedTx.status !== "voided" ? (
                <button
                  type="button"
                  onClick={() => handleVoid(selectedTx)}
                  className="px-3 py-1.5 rounded-full text-xs font-bold text-konter hover:bg-konter-soft transition-colors cursor-pointer"
                >
                  Void Transaction
                </button>
              ) : (
                <span className="text-xs text-ink-muted italic">Transaction is voided.</span>
              )}
            </div>
          </div>
        )}
      </ActionDrawer>
    </div>
  );
}
