"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus, Wallet, History } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState,
  tableClass, thClass, tdClass,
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
  const [topup, setTopup] = useState<{ source: DepositSource; amount: string; type: "topup" | "adjustment"; note: string } | null>(null);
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
    if (!window.confirm(`Delete manual mutation of ${formatIDR(Number(m.amount))}? This will reverse the wallet balance change.`)) {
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

  if (!physical) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-bold">Inventory</h1>
        <Link href="/keuangan" className="text-[10px] uppercase tracking-widest text-blue-600 hover:text-blue-700 hover:underline">
          Wallet reconciliation → Finance
        </Link>
      </div>

      <div className="flex border-b border-gray-200">
        {(["stok", "batch"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-xs font-semibold uppercase tracking-widest transition-colors ${
              tab === t
                ? "border-b-2 border-blue-500 text-blue-600"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            {t === "stok" ? "Stock & Wallet" : "Restock (Batch)"}
          </button>
        ))}
      </div>

      {tab === "batch" && <TabBatch onChanged={load} />}

      {tab === "stok" && (
      <div className="space-y-4">
      <Card
        title="Deposit Balance (digital products)"
        action={<Button variant="secondary" onClick={() => { setError(""); setNewSourceOpen(true); }}><Plus size={14} /> New source</Button>}
      >
        {sources.length === 0 ? (
          <EmptyState message="No deposit sources yet" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {sources.map((s) => (
              <div key={s.id} className="rounded-lg border border-gray-200 p-3">
                <div className="flex items-center gap-2">
                  <Wallet size={15} className="text-blue-600" />
                  <p className="flex-1 text-sm font-semibold">{s.name}</p>
                  {!s.is_active && <Badge color="red">Inactive</Badge>}
                </div>
                <p className={`mt-1 font-mono text-lg font-bold tabular-nums ${Number(s.balance) < 0 ? "text-red-600" : ""}`}>
                  {formatIDR(Number(s.balance))}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1 !py-1 text-xs"
                    onClick={() => { setError(""); setTopup({ source: s, amount: "", type: "topup", note: "" }); }}
                  >
                    Top-up
                  </Button>
                  <Button variant="ghost" className="!py-1 text-xs" onClick={() => openHistory(s)}>
                    <History size={13} /> History
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Physical Product Stock" className="overflow-x-auto">
        {physical.length === 0 ? (
          <EmptyState message="No physical products yet" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Product</th>
                <th className={thClass}>Category</th>
                <th className={thClass}>Stock</th>
                <th className={thClass}>Active cost</th>
                <th className={thClass}></th>
              </tr>
            </thead>
            <tbody>
              {physical.map((p) => {
                const qty = p.stock_qty === null ? null : Number(p.stock_qty);
                return (
                  <tr key={p.id} className="hover:bg-gray-100/70">
                    <td className={`${tdClass} font-medium`}>{p.name}</td>
                    <td className={tdClass}>{p.category ?? "—"}</td>
                    <td className={tdClass}>
                      {qty === null ? (
                        <Badge color="gray">Not tracked</Badge>
                      ) : (
                        <Badge color={qty <= 5 ? "red" : qty <= 15 ? "yellow" : "green"}>{qty}</Badge>
                      )}
                    </td>
                    <td className={`${tdClass} font-mono tabular-nums`}>{formatIDR(Number(p.cost))}</td>
                    <td className={tdClass}>
                      <Button
                        variant="ghost"
                        className="text-xs"
                        onClick={() => {
                          setError("");
                          setStockEdit({ product: p, value: qty === null ? "" : String(qty) });
                        }}
                      >
                        Edit stock
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      </div>
      )}

      <Modal
        open={stockEdit !== null}
        title={`Edit stock: ${stockEdit?.product.name ?? ""}`}
        onClose={() => setStockEdit(null)}
      >
        <form onSubmit={saveStock} className="space-y-3">
          <Field label="Stock qty (leave empty to stop tracking)">
            <Input
              type="number"
              min="0"
              value={stockEdit?.value ?? ""}
              onChange={(e) => stockEdit && setStockEdit({ ...stockEdit, value: e.target.value })}
            />
          </Field>
          <p className="text-[11px] text-amber-600/80">
            Quick manual correction. To add stock with a new restock cost, use the <strong>Restock (Batch)</strong> tab for accurate COGS.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setStockEdit(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>Save</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={topup !== null}
        title={`${topup?.type === "topup" ? "Top-up" : "Adjustment"}: ${topup?.source.name ?? ""}`}
        onClose={() => setTopup(null)}
      >
        <form onSubmit={saveTopup} className="space-y-3">
          <Field label="Type">
            <Select
              value={topup?.type ?? "topup"}
              onChange={(e) => topup && setTopup({ ...topup, type: e.target.value as "topup" | "adjustment" })}
            >
              <option value="topup">Top-up (add balance)</option>
              <option value="adjustment">Adjustment (+/-)</option>
            </Select>
          </Field>
          <Field label="Amount (Rp, negative for adjustment)">
            <Input
              type="number"
              value={topup?.amount ?? ""}
              onChange={(e) => topup && setTopup({ ...topup, amount: e.target.value })}
              required
            />
          </Field>
          <Field label="Note (optional)">
            <Input
              value={topup?.note ?? ""}
              onChange={(e) => topup && setTopup({ ...topup, note: e.target.value })}
            />
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTopup(null)}>Cancel</Button>
            <Button type="submit" disabled={saving}>Save</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={historySource !== null}
        title={`History: ${historySource?.name ?? ""}`}
        onClose={() => setHistorySource(null)}
      >
        {error && <p className="mb-3 text-xs text-red-600">{error}</p>}
        {!mutations ? (
          <Spinner />
        ) : mutations.length === 0 ? (
          <EmptyState message="No mutations yet" />
        ) : (
          <div className="divide-y divide-gray-200">
            {mutations.map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2 text-sm">
                <div>
                  <p className="font-medium">{MUTATION_LABELS[m.type] ?? m.type}</p>
                  <p className="text-xs text-gray-500">
                    {new Date(m.created_at).toLocaleString("en-US")}
                    {m.note ? ` · ${m.note}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`font-semibold ${Number(m.amount) < 0 ? "text-red-600" : "text-blue-600"}`}>
                    {Number(m.amount) > 0 ? "+" : ""}{formatIDR(Number(m.amount))}
                  </span>
                  {m.transaction_id ? (
                    <span className="text-[10px] text-gray-400" title="Mutations from cashier transactions cannot be deleted directly.">
                      Locked
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      className="text-[11px] !text-red-500 hover:!bg-red-500/10 px-1 py-0.5 h-auto rounded-lg"
                      onClick={() => handleDeleteMutation(m)}
                      disabled={saving}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal open={newSourceOpen} title="New Deposit Source" onClose={() => setNewSourceOpen(false)}>
        <form onSubmit={createSource} className="space-y-3">
          <Field label="Name (e.g. Pulsa Agent Balance, DANA, BCA Account)">
            <Input value={newSourceName} onChange={(e) => setNewSourceName(e.target.value)} required />
          </Field>
          <Field label="Opening balance (Rp)">
            <Input type="number" min="0" value={newSourceBalance} onChange={(e) => setNewSourceBalance(e.target.value)} />
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNewSourceOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
