"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { PackagePlus } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Select, Field, Badge, Spinner, EmptyState,
  tableClass, thClass, tdClass,
} from "@/components/ui";

type ProductLite = { id: string; name: string; stock_qty: number | null; cost: number; category: string | null };
type Batch = {
  id: string;
  product_id: string;
  qty_received: number;
  qty_remaining: number;
  unit_cost: number;
  note: string | null;
  created_at: string;
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

export function TabBatch({ onChanged }: { onChanged?: () => void }) {
  const { branchId } = useBranch();
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);

  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!branchId) return;
    setLoading(true);
    const sb = supabase();
    const [prodRes, batchRes] = await Promise.all([
      sb.from("products").select("id,name,stock_qty,cost,category")
        .eq("type", "physical").eq("branch_id", branchId).eq("is_active", true).order("name"),
      sb.from("stock_batches").select("id,product_id,qty_received,qty_remaining,unit_cost,note,created_at")
        .eq("branch_id", branchId).order("created_at", { ascending: true }),
    ]);
    setProducts((prodRes.data ?? []) as ProductLite[]);
    setBatches((batchRes.data ?? []) as Batch[]);
    setLoading(false);
  }, [branchId]);

  useEffect(() => { load(); }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!productId) { setError("Pilih produk terlebih dahulu"); return; }
    const q = Number(qty);
    const c = Number(cost);
    if (!q || q <= 0) { setError("Jumlah harus lebih dari 0"); return; }
    if (cost === "" || c < 0) { setError("Modal tidak valid"); return; }
    setSaving(true);
    setError("");
    const { error: rpcError } = await supabase().rpc("add_stock_batch", {
      p_product_id: productId,
      p_qty: q,
      p_unit_cost: c,
      p_note: note.trim() || undefined,
    });
    setSaving(false);
    if (rpcError) { setError(rpcError.message); return; }
    setQty(""); setCost(""); setNote("");
    load();
    onChanged?.();
  }

  if (loading) return <Spinner />;

  const productsWithBatches = products
    .map((p) => ({ product: p, list: batches.filter((b) => b.product_id === p.id) }))
    .filter((g) => g.list.length > 0);

  return (
    <div className="space-y-4">
      <Card title="Catat Kulakan (Batch Baru)">
        {products.length === 0 ? (
          <EmptyState message="Belum ada produk fisik. Buat produk dulu di halaman Produk." />
        ) : (
          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Produk">
              <Select value={productId} onChange={(e) => setProductId(e.target.value)} required>
                <option value="">— pilih produk —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Jumlah masuk">
              <Input type="number" min="1" inputMode="numeric" placeholder="0"
                value={qty} onChange={(e) => setQty(e.target.value)} className="text-right font-mono tabular-nums" />
            </Field>
            <Field label="Modal / unit (Rp)">
              <Input type="number" min="0" inputMode="numeric" placeholder="0"
                value={cost} onChange={(e) => setCost(e.target.value)} className="text-right font-mono tabular-nums" />
            </Field>
            <Field label="Catatan (opsional)">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="mis. kulakan Toko A" />
            </Field>
            <div className="sm:col-span-2 lg:col-span-4 flex items-center justify-between gap-3">
              {error ? <p className="text-sm text-red-400">{error}</p> : <span />}
              <Button type="submit" disabled={saving}>
                <PackagePlus size={14} /> {saving ? "Menyimpan..." : "Tambah Batch"}
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Card title="Batch per Produk (urut FIFO — yang lama dijual dulu)">
        {productsWithBatches.length === 0 ? (
          <EmptyState message="Belum ada batch kulakan. Catat batch pertama di atas." />
        ) : (
          <div className="space-y-5">
            {productsWithBatches.map(({ product, list }) => {
              const frontId = list.find((b) => Number(b.qty_remaining) > 0)?.id ?? null;
              const totalRemaining = list.reduce((s, b) => s + Number(b.qty_remaining), 0);
              const nilaiStok = list.reduce((s, b) => s + Number(b.qty_remaining) * Number(b.unit_cost), 0);
              return (
                <div key={product.id} className="border border-zinc-800">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-zinc-800 bg-zinc-900/60 px-3 py-2">
                    <p className="text-sm font-semibold">{product.name}</p>
                    <p className="text-[10px] uppercase tracking-widest text-zinc-500">
                      Sisa <span className="font-mono text-zinc-200">{totalRemaining}</span>
                      {" · "}Nilai <span className="font-mono text-emerald-400">{formatIDR(nilaiStok)}</span>
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className={tableClass}>
                      <thead>
                        <tr>
                          <th className={thClass}>Tanggal</th>
                          <th className={thClass}>Masuk</th>
                          <th className={thClass}>Sisa</th>
                          <th className={thClass}>Modal/unit</th>
                          <th className={thClass}>Catatan</th>
                          <th className={thClass}>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((b) => {
                          const remaining = Number(b.qty_remaining);
                          const depleted = remaining <= 0;
                          return (
                            <tr key={b.id} className={depleted ? "text-zinc-600" : "hover:bg-zinc-800/40"}>
                              <td className={tdClass}>{fmtDate(b.created_at)}</td>
                              <td className={`${tdClass} font-mono tabular-nums`}>{Number(b.qty_received)}</td>
                              <td className={`${tdClass} font-mono tabular-nums`}>{remaining}</td>
                              <td className={`${tdClass} font-mono tabular-nums`}>{formatIDR(Number(b.unit_cost))}</td>
                              <td className={tdClass}>{b.note ?? "—"}</td>
                              <td className={tdClass}>
                                {depleted ? (
                                  <Badge color="gray">Habis</Badge>
                                ) : b.id === frontId ? (
                                  <Badge color="green">Sedang dijual</Badge>
                                ) : (
                                  <Badge color="yellow">Antri</Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
