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
  transaction_items: { id: string; product_name: string; qty: number; unit_price: number }[];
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
    let query = sb
      .from("transactions")
      .select("id, total, status, source, payment_method, note, customer_ref, created_at, profiles(display_name), source_wallet:source_id(name), transaction_items(id, product_name, qty, unit_price)")
      .eq("branch_id", branchId)
      .gte("created_at", new Date(`${fromDate}T00:00:00`).toISOString())
      .lt("created_at", new Date(new Date(`${toDate}T00:00:00`).getTime() + 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(200);
    if (statusFilter !== "all") query = query.eq("status", statusFilter as Tx["status"]);
    if (sourceFilter !== "all") query = query.eq("source", sourceFilter as Tx["source"]);
    const { data } = await query;
    setTxs((data as unknown as Tx[]) ?? []);
  }, [fromDate, toDate, statusFilter, sourceFilter, branchId]);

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
    if (!confirm(`Void transaksi ${formatIDR(Number(tx.total))}? Stok/saldo akan dikembalikan.`)) return;
    const { error: rpcError } = await supabase().rpc("void_transaction", { p_tx_id: tx.id });
    if (rpcError) {
      alert(rpcError.message);
      return;
    }
    load();
  }

  async function handleDelete(tx: Tx) {
    if (!confirm(`Hapus transaksi webhook ini secara permanen?\n\n${tx.note ?? "(tanpa keterangan)"}\n${formatIDR(Number(tx.total))}\n\nData akan hilang — gunakan Void untuk transaksi yang sudah dikonfirmasi.`)) return;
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
      setError("Pilih opsi nominal dulu");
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
    if (!depositTx || !depositSourceId) { setError("Pilih dompet dulu"); return; }
    const amount = Number(depositAmount);
    if (!amount || amount <= 0) { setError("Nominal tidak valid"); return; }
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

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">History Transaksi</h1>

      {pending.length > 0 && (
        <Card title={`Perlu Review (${pending.length})`} className="border-amber-500/40">
          <div className="space-y-2">
            {pending.map((tx) => (
              <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 rounded-none bg-amber-500/10 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{tx.note ?? "(tanpa keterangan)"}</p>
                  <p className="text-xs text-zinc-500">
                    {new Date(tx.created_at).toLocaleString("id-ID")} · {formatIDR(Number(tx.total))}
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
                    Bukan transaksi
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
                    Pilih produk
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label="Dari">
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          </Field>
          <Field label="Sampai">
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          </Field>
          <Field label="Status">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">Semua</option>
              <option value="confirmed">Confirmed</option>
              <option value="pending_review">Perlu review</option>
              <option value="voided">Voided</option>
            </Select>
          </Field>
          <Field label="Sumber">
            <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="all">Semua</option>
              <option value="manual">Manual (staff)</option>
              <option value="webhook">Webhook (otomatis)</option>
            </Select>
          </Field>
        </div>
        <p className="mt-3 text-xs text-zinc-500">
          {txs?.length ?? 0} transaksi · total confirmed <b>{formatIDR(totalShown)}</b>
        </p>
      </Card>

      {!txs ? (
        <Spinner />
      ) : txs.length === 0 ? (
        <Card><EmptyState message="Tidak ada transaksi pada filter ini" /></Card>
      ) : (
        <Card className="!p-0">
          <div className="divide-y divide-zinc-800">
            {txs.map((tx) => {
              const badge = STATUS_BADGE[tx.status];
              return (
                <div key={tx.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {tx.transaction_items.length > 0
                        ? tx.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
                        : tx.note ?? "(tanpa item)"}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {new Date(tx.created_at).toLocaleString("id-ID", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                      {" · "}{tx.profiles?.display_name ?? (tx.source === "webhook" ? "Webhook" : "—")}
                      {tx.source_wallet && ` · ${tx.source_wallet.name}`}
                      {" · "}{PAYMENT_METHOD_LABELS[tx.payment_method]}
                      {tx.source === "webhook" && " · otomatis"}
                    </p>
                    {tx.customer_ref && (
                      <p className="font-mono text-xs text-sky-400/80">ref: {tx.customer_ref}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge color={badge.color}>{badge.label}</Badge>
                    <span className="w-24 text-right text-sm font-semibold">{formatIDR(Number(tx.total))}</span>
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
                          className="!px-2 text-xs !text-red-400 hover:!text-red-300"
                          onClick={() => handleDelete(tx)}
                          title="Hapus permanen"
                        >
                          Hapus
                        </Button>
                      </>
                    ) : tx.status !== "voided" ? (
                      <Button variant="ghost" className="!px-2 text-xs !text-red-400 hover:!text-red-300" onClick={() => handleVoid(tx)}>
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

      <Modal open={depositTx !== null} title="Tambah ke Saldo Dompet" onClose={() => setDepositTx(null)}>
        <div className="space-y-3">
          <div className="rounded-none bg-zinc-800/40 p-3 text-sm">
            <p className="text-xs uppercase tracking-widest text-zinc-500">ISI NOTIFIKASI</p>
            <p className="mt-1">{depositTx?.note ?? "—"}</p>
          </div>
          <Field label="DOMPET">
            <Select value={depositSourceId} onChange={(e) => setDepositSourceId(e.target.value)}>
              <option value="">— pilih dompet —</option>
              {depositSources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (saldo {formatIDR(Number(s.balance))})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="NOMINAL MASUK">
            <Input
              type="number"
              min="1"
              value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)}
              placeholder="Nominal yang masuk ke dompet"
            />
          </Field>
          <Field label="CATATAN (OPSIONAL)">
            <Input
              type="text"
              value={depositNote}
              onChange={(e) => setDepositNote(e.target.value)}
              placeholder="mis. Refill modal dari pak Agus"
            />
          </Field>
          <p className="text-xs text-zinc-500">
            Saldo dompet akan bertambah. Notifikasi ini akan di-<b>void</b> dan tidak dihitung sebagai omset.
          </p>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDepositTx(null)}>Batal</Button>
            <Button onClick={handleDeposit} disabled={saving || !depositSourceId}>
              {saving ? "Menyimpan..." : "Konfirmasi"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={assignTx !== null} title="Kategorikan Transaksi" onClose={() => setAssignTx(null)}>
        <div className="space-y-3">
          <div className="rounded-none bg-zinc-800/40 p-3 text-sm">
            <p className="text-xs text-zinc-500">Isi notifikasi:</p>
            <p className="mt-1">{assignTx?.note ?? "—"}</p>
            <p className="mt-1 font-semibold">{formatIDR(Number(assignTx?.total ?? 0))}</p>
          </div>
          <Field label="Produk">
            <Select
              value={assignProductId}
              onChange={(e) => { setAssignProductId(e.target.value); setAssignOptionId(""); }}
            >
              <option value="">— pilih produk —</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.pricing_mode === "open_amount" ? "(nominal bebas)" : p.pricing_mode === "preset" ? "(preset)" : `(${formatIDR(Number(p.price))})`}
                </option>
              ))}
            </Select>
          </Field>
          {assignIsPreset ? (
            <Field label="Opsi nominal">
              <Select value={assignOptionId} onChange={(e) => setAssignOptionId(e.target.value)}>
                <option value="">— pilih opsi —</option>
                {(assignProduct?.product_options ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.label} ({formatIDR(Number(o.price))})</option>
                ))}
              </Select>
              <p className="mt-1 text-xs text-zinc-500">
                Modal diambil dari nominal yang terbaca webhook; laba = jual − modal.
              </p>
            </Field>
          ) : assignProduct?.pricing_mode === "open_amount" ? (
            <p className="text-xs text-zinc-500">
              Biaya admin (laba) dihitung otomatis dari nominal transaksi sesuai aturan range produk ini.
            </p>
          ) : (
            <Field label="Qty">
              <Input type="number" min="1" value={assignQty} onChange={(e) => setAssignQty(e.target.value)} />
            </Field>
          )}
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAssignTx(null)}>Batal</Button>
            <Button onClick={handleAssign} disabled={saving || !assignProductId}>
              {saving ? "Menyimpan..." : "Konfirmasi"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
