"use client";

// Halaman admin Digiflazz: saldo deposit, sync katalog, aturan markup,
// katalog produk (toggle aktif + override harga), dan order terakhir.
// Data Digiflazz bersifat GLOBAL (bukan per cabang) — tidak pakai useBranch.

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, Pencil, Plus, Trash2, Wallet, AlertTriangle } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Badge, Button, Card, Field, Input, Modal, Select } from "@/components/ui";

type PricedProduct = Database["public"]["Views"]["digiflazz_products_priced"]["Row"];
type MarkupRule = Database["public"]["Tables"]["digiflazz_markup_rules"]["Row"];
type DfOrder = Database["public"]["Tables"]["digiflazz_orders"]["Row"];

const MIN_MARKUP = 1500; // keputusan user: markup minimal produk mepet

export default function DigiflazzPage() {
  const [saldo, setSaldo] = useState<number | null>(null);
  const [saldoAt, setSaldoAt] = useState<string | null>(null);
  const [rules, setRules] = useState<MarkupRule[]>([]);
  const [products, setProducts] = useState<PricedProduct[]>([]);
  const [orders, setOrders] = useState<DfOrder[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [brands, setBrands] = useState<string[]>([]);

  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [brand, setBrand] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState("");

  // Modal override harga
  const [editing, setEditing] = useState<PricedProduct | null>(null);
  const [overrideStr, setOverrideStr] = useState("");
  // Modal aturan markup
  const [ruleModal, setRuleModal] = useState(false);
  const [ruleMin, setRuleMin] = useState("");
  const [ruleMax, setRuleMax] = useState("");
  const [ruleMarkup, setRuleMarkup] = useState("");

  const sb = supabase();

  const loadMeta = useCallback(async () => {
    const { data: settings } = await sb
      .from("app_settings")
      .select("key, value")
      .in("key", ["digiflazz_saldo", "digiflazz_saldo_updated_at"]);
    for (const s of settings ?? []) {
      if (s.key === "digiflazz_saldo") setSaldo(Number(s.value) || 0);
      if (s.key === "digiflazz_saldo_updated_at") setSaldoAt(s.value || null);
    }
    const { data: r } = await sb
      .from("digiflazz_markup_rules")
      .select("*")
      .order("min_price");
    setRules(r ?? []);
    const { data: o } = await sb
      .from("digiflazz_orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(20);
    setOrders(o ?? []);
  }, [sb]);

  const loadProducts = useCallback(async () => {
    let query = sb.from("digiflazz_products_priced").select("*");
    if (category) query = query.eq("category", category);
    if (brand) query = query.eq("brand", brand);
    if (q.trim()) query = query.or(`product_name.ilike.%${q.trim()}%,buyer_sku_code.ilike.%${q.trim()}%`);
    const { data } = await query.order("category").order("brand").order("price").limit(300);
    setProducts(data ?? []);
  }, [sb, category, brand, q]);

  const loadFilters = useCallback(async () => {
    const { data } = await sb.from("digiflazz_products").select("category, brand").limit(5000);
    const cats = new Set<string>();
    const brs = new Set<string>();
    for (const row of data ?? []) {
      if (row.category) cats.add(row.category);
      if (row.brand) brs.add(row.brand);
    }
    setCategories([...cats].sort());
    setBrands([...brs].sort());
  }, [sb]);

  useEffect(() => { loadMeta(); loadFilters(); }, [loadMeta, loadFilters]);
  useEffect(() => { loadProducts(); }, [loadProducts]);

  function showNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice(""), 4000);
  }

  async function handleSync() {
    setSyncing(true);
    const { data, error } = await sb.functions.invoke("digiflazz-sync", { body: {} });
    setSyncing(false);
    if (error) { showNotice(`Sync failed: ${error.message}`); return; }
    showNotice(`Sync complete (${data?.mode}): ${data?.upserted} products, balance ${data?.saldo != null ? formatIDR(Number(data.saldo)) : "—"}`);
    loadMeta(); loadFilters(); loadProducts();
  }

  async function toggleEnabled(p: PricedProduct) {
    const { error } = await sb
      .from("digiflazz_products")
      .update({ is_enabled: !p.is_enabled })
      .eq("buyer_sku_code", p.buyer_sku_code);
    if (error) { showNotice(`Failed: ${error.message}`); return; }
    loadProducts();
  }

  function openOverride(p: PricedProduct) {
    setEditing(p);
    setOverrideStr(p.sell_price_override != null ? String(p.sell_price_override) : "");
  }

  const overrideNum = overrideStr === "" ? null : Number(overrideStr.replace(/\D/g, "")) || 0;
  const overrideMargin = editing && overrideNum != null ? overrideNum - editing.price : null;

  async function saveOverride() {
    if (!editing) return;
    if (overrideNum != null && overrideMargin != null && overrideMargin < MIN_MARKUP) {
      const ok = window.confirm(
        `Markup hanya ${formatIDR(overrideMargin)} (di bawah minimum ${formatIDR(MIN_MARKUP)}). Tetap simpan?`,
      );
      if (!ok) return;
    }
    const { error } = await sb
      .from("digiflazz_products")
      .update({ sell_price_override: overrideNum })
      .eq("buyer_sku_code", editing.buyer_sku_code);
    if (error) { showNotice(`Failed: ${error.message}`); return; }
    setEditing(null);
    loadProducts();
  }

  async function saveRule() {
    const min = Number(ruleMin.replace(/\D/g, "")) || 0;
    const max = ruleMax.trim() === "" ? null : Number(ruleMax.replace(/\D/g, "")) || 0;
    const markup = Number(ruleMarkup.replace(/\D/g, "")) || 0;
    if (markup <= 0) { showNotice("Markup must be > 0"); return; }
    const { error } = await sb.from("digiflazz_markup_rules").insert({ min_price: min, max_price: max, markup });
    if (error) { showNotice(`Failed: ${error.message}`); return; }
    setRuleModal(false);
    setRuleMin(""); setRuleMax(""); setRuleMarkup("");
    loadMeta(); loadProducts();
  }

  async function deleteRule(id: string) {
    if (!window.confirm("Delete this markup rule?")) return;
    const { error } = await sb.from("digiflazz_markup_rules").delete().eq("id", id);
    if (error) { showNotice(`Failed: ${error.message}`); return; }
    loadMeta(); loadProducts();
  }

  const statusBadge = (s: string) =>
    s === "Sukses" ? <Badge color="green">Success</Badge>
    : s === "Gagal" ? <Badge color="red">Failed</Badge>
    : <Badge color="yellow">Pending</Badge>;

  const enabledCount = useMemo(() => products.filter((p) => p.is_enabled).length, [products]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-gray-900">Digiflazz</h1>
          <p className="text-xs text-gray-500">PPOB catalog, markup, and deposit balance — global across all branches</p>
        </div>
        <Button onClick={handleSync} disabled={syncing}>
          <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
          {syncing ? "Syncing..." : "Sync Catalog + Balance"}
        </Button>
      </div>

      {notice && (
        <div className="rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-xs text-blue-700">
          {notice}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card title="Deposit Balance">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-sky-600/20 text-sky-600">
              <Wallet size={18} />
            </div>
            <div>
              <p className="font-mono text-xl font-bold tabular-nums text-gray-900">
                {saldo != null ? formatIDR(saldo) : "—"}
              </p>
              <p className="text-[10px] uppercase tracking-wider text-gray-500">
                {saldoAt ? `Updated ${new Date(saldoAt).toLocaleString("en-US")}` : "Never synced"}
              </p>
            </div>
          </div>
          {saldo != null && saldo < 200000 && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-600">
              <AlertTriangle size={13} /> Balance below 200rb — top up the deposit soon
            </p>
          )}
        </Card>

        <Card
          title="Markup Rules"
          action={
            <Button variant="secondary" className="!px-2 !py-1 text-xs" onClick={() => setRuleModal(true)}>
              <Plus size={13} /> Add
            </Button>
          }
          className="md:col-span-2"
        >
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500">
                <th className="pb-2">Cost From</th>
                <th className="pb-2">To</th>
                <th className="pb-2">Markup</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {rules.map((r) => (
                <tr key={r.id} className="border-t border-gray-200 text-gray-800">
                  <td className="py-1.5">{formatIDR(r.min_price)}</td>
                  <td className="py-1.5">{r.max_price != null ? formatIDR(r.max_price) : "∞"}</td>
                  <td className="py-1.5 text-blue-600">+{formatIDR(r.markup)}</td>
                  <td className="py-1.5 text-right">
                    <button onClick={() => deleteRule(r.id)} className="p-1 text-gray-500 hover:text-red-600">
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
              {rules.length === 0 && (
                <tr><td colSpan={4} className="py-3 text-center text-xs text-gray-500">No rules yet — sell price = cost</td></tr>
              )}
            </tbody>
          </table>
          <p className="mt-2 text-[10px] text-gray-500">
            Sell price = cost + markup from the matching range, unless the product has its own override.
          </p>
        </Card>
      </div>

      <Card
        title={`Catalog (${products.length} shown, ${enabledCount} enabled)`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Search product / SKU..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="!w-44 !py-1.5 text-xs"
            />
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="!w-32 !py-1.5 text-xs">
              <option value="">All Categories</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
            <Select value={brand} onChange={(e) => setBrand(e.target.value)} className="!w-36 !py-1.5 text-xs">
              <option value="">All Brands</option>
              {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </Select>
          </div>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500">
                <th className="pb-2 pr-3">Product</th>
                <th className="pb-2 pr-3">Category / Brand</th>
                <th className="pb-2 pr-3 text-right">Cost</th>
                <th className="pb-2 pr-3 text-right">Sell Price</th>
                <th className="pb-2 pr-3 text-right">Profit</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2 pr-3">Sell</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const laba = p.sell_price - p.price;
                const sellerOff = !p.buyer_product_status || !p.seller_product_status;
                return (
                  <tr key={p.buyer_sku_code} className="border-t border-gray-200">
                    <td className="py-2 pr-3">
                      <p className="font-medium text-gray-800">{p.product_name}</p>
                      <p className="font-mono text-[10px] text-gray-500">{p.buyer_sku_code}</p>
                    </td>
                    <td className="py-2 pr-3 text-xs text-gray-600">{p.category} · {p.brand}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-gray-600">{formatIDR(p.price)}</td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-gray-900">
                      {formatIDR(p.sell_price)}
                      {p.sell_price_override != null && (
                        <span className="ml-1 text-[9px] uppercase text-sky-600">ovr</span>
                      )}
                    </td>
                    <td className={`py-2 pr-3 text-right font-mono tabular-nums ${laba < MIN_MARKUP ? "text-amber-600" : "text-blue-600"}`}>
                      +{formatIDR(laba)}
                    </td>
                    <td className="py-2 pr-3">
                      {sellerOff ? <Badge color="red">Seller off</Badge> : <Badge color="green">Available</Badge>}
                    </td>
                    <td className="py-2 pr-3">
                      <button
                        onClick={() => toggleEnabled(p)}
                        role="switch"
                        aria-checked={!!p.is_enabled}
                        className={`h-5 w-9 rounded-full border transition-colors ${
                          p.is_enabled ? "border-blue-600 bg-blue-600" : "border-gray-300 bg-gray-200"
                        }`}
                        title={p.is_enabled ? "Enabled — click to hide" : "Disabled — click to enable"}
                      >
                        <span
                          className={`block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                            p.is_enabled ? "translate-x-[18px]" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </td>
                    <td className="py-2 text-right">
                      <button onClick={() => openOverride(p)} className="p-1 text-gray-500 hover:text-gray-800" title="Override sell price">
                        <Pencil size={13} />
                      </button>
                    </td>
                  </tr>
                );
              })}
              {products.length === 0 && (
                <tr><td colSpan={8} className="py-6 text-center text-xs text-gray-500">
                  Catalog is empty — click &quot;Sync Catalog + Balance&quot; to pull the pricelist.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Recent Orders">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500">
                <th className="pb-2 pr-3">Time</th>
                <th className="pb-2 pr-3">SKU</th>
                <th className="pb-2 pr-3">Number</th>
                <th className="pb-2 pr-3 text-right">Price</th>
                <th className="pb-2 pr-3">Status</th>
                <th className="pb-2">SN / Message</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} className="border-t border-gray-200">
                  <td className="py-2 pr-3 text-xs text-gray-600">
                    {new Date(o.created_at).toLocaleString("en-US")}
                    {o.attempt > 1 && <span className="ml-1 text-[9px] text-amber-600">#{o.attempt}</span>}
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs text-gray-700">{o.buyer_sku_code}</td>
                  <td className="py-2 pr-3 font-mono text-xs text-gray-700">{o.customer_no}</td>
                  <td className="py-2 pr-3 text-right font-mono tabular-nums text-gray-800">{formatIDR(o.sell_price)}</td>
                  <td className="py-2 pr-3">{statusBadge(o.status)}</td>
                  <td className="py-2 font-mono text-[11px] text-gray-600">{o.sn || o.message || "—"}</td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr><td colSpan={6} className="py-6 text-center text-xs text-gray-500">No orders yet</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal override harga jual */}
      <Modal open={!!editing} title={`Override Price — ${editing?.product_name ?? ""}`} onClose={() => setEditing(null)}>
        {editing && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Cost</p>
                <p className="font-mono tabular-nums text-gray-800">{formatIDR(editing.price)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Normal price (markup)</p>
                <p className="font-mono tabular-nums text-gray-800">{formatIDR(editing.sell_price_override != null ? editing.price : editing.sell_price)}</p>
              </div>
            </div>
            <Field label="Sell price override (leave empty to fall back to markup rules)">
              <Input
                inputMode="numeric"
                placeholder="e.g. 12500"
                value={overrideStr}
                onChange={(e) => setOverrideStr(e.target.value.replace(/\D/g, ""))}
              />
            </Field>
            {overrideNum != null && overrideMargin != null && (
              <p className={`text-xs ${overrideMargin < MIN_MARKUP ? "text-amber-600" : "text-blue-600"}`}>
                New markup: +{formatIDR(overrideMargin)}
                {overrideMargin < MIN_MARKUP && ` — below minimum ${formatIDR(MIN_MARKUP)}!`}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button onClick={saveOverride}>Save</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal tambah aturan markup */}
      <Modal open={ruleModal} title="Add Markup Rule" onClose={() => setRuleModal(false)}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cost from (Rp)">
              <Input inputMode="numeric" placeholder="0" value={ruleMin} onChange={(e) => setRuleMin(e.target.value.replace(/\D/g, ""))} />
            </Field>
            <Field label="To (empty = no limit)">
              <Input inputMode="numeric" placeholder="∞" value={ruleMax} onChange={(e) => setRuleMax(e.target.value.replace(/\D/g, ""))} />
            </Field>
          </div>
          <Field label="Markup (Rp)">
            <Input inputMode="numeric" placeholder="2000" value={ruleMarkup} onChange={(e) => setRuleMarkup(e.target.value.replace(/\D/g, ""))} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRuleModal(false)}>Cancel</Button>
            <Button onClick={saveRule}>Save</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
