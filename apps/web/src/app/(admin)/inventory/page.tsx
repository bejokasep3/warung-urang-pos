"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus, Wallet, History, Boxes, Package, ArrowUpRight, ArrowRight, RefreshCw, X } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import {
  BentoCard,
  PillTabs,
  StatusPill,
  Spinner,
  formatShortIDR,
} from "@/components/ui";
import { useBranch } from "@/lib/branch";
import { TabBatch } from "./_tab-batch";

type Product = Database["public"]["Tables"]["products"]["Row"];
type Tab = "stok" | "batch";
type DepositSource = Database["public"]["Tables"]["deposit_sources"]["Row"];
type Mutation = Database["public"]["Tables"]["deposit_mutations"]["Row"];

const MUTATION_LABELS: Record<string, string> = {
  topup: "Top-up",
  sale: "Sale",
  adjustment: "Adjustment",
  refund: "Refund (void)",
};

export default function InventoryPage() {
  const { branchId } = useBranch();
  const [tab, setTab] = useState<Tab>("stok");
  const [physical, setPhysical] = useState<Product[] | null>(null);
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [stockEdit, setStockEdit] = useState<{ product: Product; value: string } | null>(null);
  const [topup, setTopup] = useState<{
    source: DepositSource;
    amount: string;
    type: "topup" | "adjustment";
    note: string;
  } | null>(null);
  const [historySource, setHistorySource] = useState<DepositSource | null>(null);
  const [mutations, setMutations] = useState<Mutation[] | null>(null);
  const [newSourceOpen, setNewSourceOpen] = useState(false);
  const [newSourceName, setNewSourceName] = useState("");
  const [newSourceBalance, setNewSourceBalance] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!branchId) return;
    const sb = supabase();
    const [productsRes, sourcesRes] = await Promise.all([
      sb.from("products").select("*").eq("type", "physical").eq("branch_id", branchId).order("name"),
      sb.from("deposit_sources").select("*").eq("branch_id", branchId).order("name"),
    ]);
    setPhysical(productsRes.data ?? []);
    setSources(sourcesRes.data ?? []);
  }, [branchId]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveStock(e: FormEvent) {
    e.preventDefault();
    if (!stockEdit) return;
    setSaving(true);
    const { error: dbError } = await supabase()
      .from("products")
      .update({ stock_qty: stockEdit.value === "" ? null : Number(stockEdit.value) })
      .eq("id", stockEdit.product.id);
    setSaving(false);
    if (dbError) {
      setError(dbError.message);
      return;
    }
    setStockEdit(null);
    load();
  }

  async function saveTopup(e: FormEvent) {
    e.preventDefault();
    if (!topup) return;
    setSaving(true);
    setError("");
    const amount = Number(topup.amount);
    const { error: rpcError } = await supabase().rpc("adjust_deposit", {
      p_source_id: topup.source.id,
      p_amount: topup.type === "adjustment" ? amount : Math.abs(amount),
      p_type: topup.type,
      p_note: topup.note || undefined,
    });
    setSaving(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setTopup(null);
    load();
  }

  async function createSource(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const sb = supabase();
    const { data: created, error: dbError } = await sb
      .from("deposit_sources")
      .insert({ name: newSourceName.trim(), balance: 0, branch_id: branchId })
      .select("id")
      .single();
    if (!dbError && created && Number(newSourceBalance) > 0) {
      await sb.rpc("adjust_deposit", {
        p_source_id: created.id,
        p_amount: Number(newSourceBalance),
        p_type: "topup",
        p_note: "Opening balance",
      });
    }
    setSaving(false);
    if (dbError) {
      setError(dbError.message);
      return;
    }
    setNewSourceOpen(false);
    setNewSourceName("");
    setNewSourceBalance("");
    load();
  }

  async function openHistory(source: DepositSource) {
    setHistorySource(source);
    setMutations(null);
    const { data } = await supabase()
      .from("deposit_mutations")
      .select("*")
      .eq("source_id", source.id)
      .order("created_at", { ascending: false })
      .limit(50);
    setMutations(data ?? []);
  }

  async function handleDeleteMutation(m: Mutation) {
    if (
      !window.confirm(
        `Delete manual mutation of ${formatIDR(Number(m.amount))}? This will reverse the wallet balance change.`
      )
    ) {
      return;
    }
    setSaving(true);
    setError("");
    const { error: dbError } = await supabase().rpc("delete_manual_mutation", {
      p_mutation_id: m.id,
    });
    setSaving(false);
    if (dbError) {
      setError(dbError.message);
      return;
    }
    if (historySource) {
      openHistory(historySource);
    }
    load();
  }

  if (!physical) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Row: Title + Sub-Tabs */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
            FIFO Inventory &amp; Stock
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Physical retail quantities, deposit sources, and FIFO purchase batch logs
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Subtabs linking to products */}
          <div className="inline-flex items-center bg-surface-subtle p-1 rounded-full border border-border-hairline">
            <Link
              href="/products"
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-ink-muted hover:text-ink"
            >
              Catalog &amp; Products
            </Link>
            <Link
              href="/inventory"
              className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-ink text-white shadow-sm"
            >
              FIFO Inventory Batches
            </Link>
          </div>
        </div>
      </section>

      {/* In-page Tab Switcher */}
      <div className="flex items-center justify-between gap-3">
        <PillTabs
          tabs={[
            { id: "stok", label: "Physical Stock & Deposit Wallets" },
            { id: "batch", label: "Restock FIFO Batches" },
          ]}
          activeId={tab}
          onChange={(id) => setTab(id as Tab)}
          size="sm"
        />

        <Link
          href="/keuangan"
          className="text-xs font-bold text-ink hover:text-warung inline-flex items-center gap-1 transition-colors"
        >
          <span>Wallet reconciliation</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-konter-soft text-konter-ink text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Tab: Restock FIFO Batches */}
      {tab === "batch" && (
        <BentoCard variant="frosted" padding="md">
          <TabBatch onChanged={load} />
        </BentoCard>
      )}

      {/* Tab: Stock & Wallets */}
      {tab === "stok" && (
        <div className="space-y-5">
          {/* Deposit Wallets Bento Card */}
          <BentoCard variant="frosted" padding="md" className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-ink">Deposit Wallets (Digital Products)</h2>
                <p className="text-xs text-ink-muted">Prepaid balances used for PLN, pulsa, and voucher sales</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setNewSourceOpen(true);
                }}
                className="px-3 py-1.5 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer flex items-center gap-1"
              >
                <Plus size={13} />
                <span>New Wallet</span>
              </button>
            </div>

            {sources.length === 0 ? (
              <div className="py-8 text-center text-xs text-ink-muted">No deposit sources configured.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {sources.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-tile bg-surface-subtle border border-border-hairline flex flex-col justify-between min-h-[120px] transition-transform hover:-translate-y-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Wallet size={15} className="text-warung" />
                        <span className="font-bold text-xs text-ink">{s.name}</span>
                      </div>
                      {!s.is_active && <StatusPill status="inactive" label="Inactive" />}
                    </div>

                    <div className="mt-2">
                      <div className="text-lg font-extrabold idr-num text-ink">
                        {formatIDR(Number(s.balance))}
                      </div>
                    </div>

                    <div className="mt-3 pt-2 border-t border-black/[0.05] flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setError("");
                          setTopup({ source: s, amount: "", type: "topup", note: "" });
                        }}
                        className="flex-1 py-1 rounded-full bg-ink text-white text-[11px] font-bold hover:bg-black/80 transition-colors cursor-pointer"
                      >
                        Top-up
                      </button>
                      <button
                        type="button"
                        onClick={() => openHistory(s)}
                        className="px-3 py-1 rounded-full bg-white border border-border-hairline text-ink text-[11px] font-semibold hover:bg-black/[0.04] transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <History size={12} />
                        <span>History</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </BentoCard>

          {/* Physical Product Stock Bento Card */}
          <BentoCard variant="frosted" padding="md" className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-ink">Physical Retail Product Stock</h2>
                <p className="text-xs text-ink-muted">Grocery inventory and active purchase cost</p>
              </div>
            </div>

            {physical.length === 0 ? (
              <div className="py-8 text-center text-xs text-ink-muted">No physical products found.</div>
            ) : (
              <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-black/[0.06] text-[10px] uppercase tracking-widest text-ink-muted font-bold">
                      <th className="py-2.5">Product</th>
                      <th className="py-2.5">Category</th>
                      <th className="py-2.5 text-right">Stock Qty</th>
                      <th className="py-2.5 text-right">Active Cost</th>
                      <th className="py-2.5 text-right">Quick Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {physical.map((p) => {
                      const qty = p.stock_qty === null ? null : Number(p.stock_qty);
                      return (
                        <tr key={p.id} className="hover:bg-black/[0.02] transition-colors">
                          <td className="py-3 font-bold text-xs text-ink">{p.name}</td>
                          <td className="py-3 text-ink-muted">{p.category ?? "—"}</td>
                          <td className="py-3 text-right">
                            {qty === null ? (
                              <span className="text-ink-muted">Not tracked</span>
                            ) : (
                              <StatusPill
                                status={qty <= 5 ? "low" : "healthy"}
                                label={`${qty} units`}
                                tone={qty <= 5 ? "konter" : "warung"}
                              />
                            )}
                          </td>
                          <td className="py-3 text-right font-mono idr-num text-xs text-ink">
                            {formatIDR(Number(p.cost))}
                          </td>
                          <td className="py-3 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setStockEdit({
                                  product: p,
                                  value: p.stock_qty !== null ? String(p.stock_qty) : "",
                                })
                              }
                              className="px-2.5 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-ink text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              Edit Stock
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </BentoCard>
        </div>
      )}

      {/* Modal: Edit Stock */}
      {stockEdit && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-ink">Update Stock: {stockEdit.product.name}</h2>
                <p className="text-xs text-ink-muted">Empty field = not tracked</p>
              </div>
              <button
                type="button"
                onClick={() => setStockEdit(null)}
                className="w-7 h-7 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>
            <form onSubmit={saveStock} className="space-y-3">
              <input
                type="number"
                min="0"
                value={stockEdit.value}
                onChange={(e) => setStockEdit({ ...stockEdit, value: e.target.value })}
                placeholder="Stock quantity"
                className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-sm font-bold text-ink focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setStockEdit(null)}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer"
                >
                  {saving ? "Saving..." : "Save Quantity"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Wallet Top-Up / Adjustment */}
      {topup && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-ink">Top-Up: {topup.source.name}</h2>
                <p className="text-xs text-ink-muted">Current balance: {formatIDR(Number(topup.source.balance))}</p>
              </div>
              <button
                type="button"
                onClick={() => setTopup(null)}
                className="w-7 h-7 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>
            <form onSubmit={saveTopup} className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Type of Operation
                </label>
                <select
                  value={topup.type}
                  onChange={(e) => setTopup({ ...topup, type: e.target.value as "topup" | "adjustment" })}
                  className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-semibold text-ink"
                >
                  <option value="topup">Top-up Deposit (Increases balance)</option>
                  <option value="adjustment">Manual Adjustment (+ or -)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Amount (IDR)
                </label>
                <input
                  type="number"
                  required
                  value={topup.amount}
                  onChange={(e) => setTopup({ ...topup, amount: e.target.value })}
                  placeholder="0"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-sm font-bold text-ink idr-num focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Note
                </label>
                <input
                  type="text"
                  value={topup.note}
                  onChange={(e) => setTopup({ ...topup, note: e.target.value })}
                  placeholder="e.g. Bank transfer BCA"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTopup(null)}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer"
                >
                  {saving ? "Saving..." : "Confirm Top-up"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: New Wallet Source */}
      {newSourceOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-ink">New Deposit Wallet</h2>
                <p className="text-xs text-ink-muted">Add a new digital payment or prepaid source</p>
              </div>
              <button
                type="button"
                onClick={() => setNewSourceOpen(false)}
                className="w-7 h-7 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>
            <form onSubmit={createSource} className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Wallet Name
                </label>
                <input
                  type="text"
                  required
                  value={newSourceName}
                  onChange={(e) => setNewSourceName(e.target.value)}
                  placeholder="e.g. DANA Bisnis, OVO, SeaBank"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-bold text-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Opening Balance (IDR)
                </label>
                <input
                  type="number"
                  min="0"
                  value={newSourceBalance}
                  onChange={(e) => setNewSourceBalance(e.target.value)}
                  placeholder="0"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-mono idr-num"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setNewSourceOpen(false)}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85"
                >
                  {saving ? "Creating..." : "Create Wallet"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Wallet Mutation History */}
      {historySource && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-black/[0.06]">
              <div>
                <h2 className="text-base font-bold text-ink">Mutations: {historySource.name}</h2>
                <p className="text-xs text-ink-muted">Balance history and deposit log</p>
              </div>
              <button
                type="button"
                onClick={() => setHistorySource(null)}
                className="w-8 h-8 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>

            {!mutations ? (
              <div className="py-12 flex justify-center">
                <Spinner />
              </div>
            ) : mutations.length === 0 ? (
              <div className="py-8 text-center text-xs text-ink-muted">No mutation records found.</div>
            ) : (
              <div className="divide-y divide-black/[0.05] text-xs">
                {mutations.map((m) => (
                  <div key={m.id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-ink">{MUTATION_LABELS[m.type] ?? m.type}</div>
                      <div className="text-[10px] text-ink-muted">
                        {new Date(m.created_at).toLocaleString("en-US")} {m.note && `· ${m.note}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-extrabold idr-num ${
                          Number(m.amount) >= 0 ? "text-warung" : "text-konter"
                        }`}
                      >
                        {Number(m.amount) >= 0 ? "+" : ""}
                        {formatIDR(Number(m.amount))}
                      </span>
                      {m.type === "topup" && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMutation(m)}
                          className="p-1 text-konter hover:bg-konter-soft rounded-lg"
                          title="Reverse topup"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
