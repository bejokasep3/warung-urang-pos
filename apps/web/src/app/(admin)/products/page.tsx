"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Plus, Pencil, Trash2, Package, Search, Tag, DollarSign, Layers } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard,
  PillTabs,
  StatusPill,
  Spinner,
  formatShortIDR,
} from "@/components/ui";

type Product = Database["public"]["Tables"]["products"]["Row"];
type DepositSource = { id: string; name: string };
type TierRow = { min: string; max: string; fee: string };
type OptionRow = { label: string; amount: string; price: string; cost: string };
type PricingMode = "fixed" | "open_amount" | "preset";
type BalanceEffect = "debit" | "credit" | "none";

const emptyForm = {
  id: null as string | null,
  name: "",
  type: "physical" as "physical" | "digital",
  category: "",
  pricing_mode: "fixed" as PricingMode,
  balance_effect: "debit" as BalanceEffect,
  price: "",
  cost: "",
  trackStock: false,
  stock_qty: "",
  deposit_source_id: "",
  is_active: true,
};

const defaultTiers: TierRow[] = [{ min: "0", max: "", fee: "2000" }];
const defaultOptions: OptionRow[] = [{ label: "", amount: "", price: "", cost: "0" }];

const CATALOG_SUBTABS = [
  { id: "products", label: "Catalog & Products" },
  { id: "inventory", label: "FIFO Inventory Batches" },
];

export default function ProductsPage() {
  const { branchId } = useBranch();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [tiers, setTiers] = useState<TierRow[]>(defaultTiers);
  const [options, setOptions] = useState<OptionRow[]>(defaultOptions);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const load = useCallback(async () => {
    if (!branchId) return;
    const sb = supabase();
    const [productsRes, sourcesRes] = await Promise.all([
      sb.from("products").select("*").eq("branch_id", branchId).order("name"),
      sb.from("deposit_sources").select("id, name").eq("is_active", true).eq("branch_id", branchId).order("name"),
    ]);
    setProducts(productsRes.data ?? []);
    setSources(sourcesRes.data ?? []);
  }, [branchId]);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setForm(emptyForm);
    setTiers(defaultTiers);
    setOptions(defaultOptions);
    setError("");
    setModalOpen(true);
  }

  async function openEdit(p: Product) {
    setForm({
      id: p.id,
      name: p.name,
      type: p.type,
      category: p.category ?? "",
      pricing_mode: p.pricing_mode,
      balance_effect: (p.balance_effect as BalanceEffect) ?? "debit",
      price: String(p.price),
      cost: String(p.cost),
      trackStock: p.stock_qty !== null,
      stock_qty: p.stock_qty !== null ? String(p.stock_qty) : "",
      deposit_source_id: p.deposit_source_id ?? "",
      is_active: p.is_active,
    });
    setTiers(defaultTiers);
    setOptions(defaultOptions);
    setError("");
    setModalOpen(true);

    if (p.pricing_mode === "open_amount") {
      const { data } = await supabase()
        .from("fee_tiers")
        .select("min_amount, max_amount, fee")
        .eq("product_id", p.id)
        .order("min_amount");
      if (data && data.length > 0) {
        setTiers(
          data.map((t) => ({
            min: String(t.min_amount),
            max: t.max_amount !== null ? String(t.max_amount) : "",
            fee: String(t.fee),
          }))
        );
      }
    } else if (p.pricing_mode === "preset") {
      const { data } = await supabase()
        .from("product_options")
        .select("label, amount, price, cost")
        .eq("product_id", p.id)
        .order("sort_order");
      if (data && data.length > 0) {
        setOptions(
          data.map((o) => ({
            label: o.label,
            amount: String(o.amount),
            price: String(o.price),
            cost: String(o.cost),
          }))
        );
      }
    }
  }

  async function handleDelete(p: Product) {
    if (!confirm(`Delete "${p.name}"? Products with existing sales history cannot be deleted.`)) return;
    const { error: dbError } = await supabase().from("products").delete().eq("id", p.id);
    if (dbError) {
      alert(
        dbError.message.includes("violates foreign key")
          ? "This product has sales history. To hide it, edit and uncheck 'Active' instead."
          : dbError.message
      );
      return;
    }
    load();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branchId) return;
    setSaving(true);
    setError("");

    const isDigital = form.type === "digital";
    const pricingMode: PricingMode = isDigital ? form.pricing_mode : "fixed";
    const balanceEffect: BalanceEffect = isDigital ? form.balance_effect : "debit";

    let price = Number(form.price) || 0;
    let cost = Number(form.cost) || 0;

    if (isDigital && pricingMode === "open_amount") {
      price = 0;
      cost = 0;
    } else if (isDigital && pricingMode === "preset") {
      price = Number(options[0]?.price) || 0;
      cost = Number(options[0]?.cost) || 0;
    }

    const payload = {
      name: form.name.trim(),
      type: form.type,
      category: form.category.trim() || null,
      pricing_mode: pricingMode,
      balance_effect: balanceEffect,
      price,
      cost,
      stock_qty: form.trackStock && form.stock_qty !== "" ? Number(form.stock_qty) : null,
      deposit_source_id: form.deposit_source_id || null,
      is_active: form.is_active,
      branch_id: branchId,
    };

    const sb = supabase();
    let productId = form.id;

    if (productId) {
      const { error: dbError } = await sb.from("products").update(payload).eq("id", productId);
      if (dbError) {
        setError(dbError.message);
        setSaving(false);
        return;
      }
    } else {
      const { data, error: dbError } = await sb.from("products").insert(payload).select("id").single();
      if (dbError || !data) {
        setError(dbError?.message ?? "Failed to save product");
        setSaving(false);
        return;
      }
      productId = data.id;
    }

    if (isDigital && pricingMode === "open_amount") {
      await sb.from("fee_tiers").delete().eq("product_id", productId);
      const tierRows = tiers
        .map((t) => ({
          product_id: productId!,
          min_amount: Number(t.min) || 0,
          max_amount: t.max !== "" ? Number(t.max) : null,
          fee: Number(t.fee) || 0,
        }))
        .filter((t) => t.fee >= 0);
      if (tierRows.length > 0) {
        const { error: tErr } = await sb.from("fee_tiers").insert(tierRows);
        if (tErr) {
          setError(tErr.message);
          setSaving(false);
          return;
        }
      }
    } else if (isDigital && pricingMode === "preset") {
      await sb.from("product_options").delete().eq("product_id", productId);
      const optRows = options
        .map((o, i) => ({
          product_id: productId!,
          label: o.label.trim(),
          amount: Number(o.amount) || 0,
          price: Number(o.price) || 0,
          cost: Number(o.cost) || 0,
          sort: i,
        }))
        .filter((o) => o.label && o.price > 0);
      if (optRows.length > 0) {
        const { error: oErr } = await sb.from("product_options").insert(optRows);
        if (oErr) {
          setError(oErr.message);
          setSaving(false);
          return;
        }
      }
    }

    setSaving(false);
    setModalOpen(false);
    load();
  }

  const categories = Array.from(new Set((products ?? []).map((p) => p.category).filter(Boolean)));

  const filtered = (products ?? []).filter((p) => {
    const matchSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.category && p.category.toLowerCase().includes(search.toLowerCase()));
    const matchCat = categoryFilter === "all" || p.category === categoryFilter;
    return matchSearch && matchCat;
  });

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Row */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
            Catalog &amp; Products
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Retail items, digital vouchers, open-amount fee tiers, and stock management
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Subtabs linking to inventory */}
          <div className="inline-flex items-center bg-surface-subtle p-1 rounded-full border border-border-hairline">
            <Link
              href="/products"
              className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-ink text-white shadow-sm"
            >
              Catalog &amp; Products
            </Link>
            <Link
              href="/inventory"
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-ink-muted hover:text-ink"
            >
              FIFO Inventory Batches
            </Link>
          </div>

          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Product</span>
          </button>
        </div>
      </section>

      {/* Main Catalog Bento Card */}
      <BentoCard variant="frosted" padding="md">
        {/* Filters Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-black/[0.06]">
          <div className="relative flex-1 sm:w-72">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products by name or category..."
              className="w-full pl-9 pr-3.5 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-ink"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none"
            >
              <option value="all">All Categories ({products?.length ?? 0})</option>
              {categories.map((c) => (
                <option key={c} value={c!}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Products Table */}
        {!products ? (
          <div className="py-12 flex justify-center">
            <Spinner />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-ink-muted">
            No products found matching your search.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-black/[0.06] text-[10px] uppercase tracking-widest text-ink-muted font-bold">
                  <th className="py-2.5">Product Name</th>
                  <th className="py-2.5">Segment / Type</th>
                  <th className="py-2.5">Pricing Mode</th>
                  <th className="py-2.5 text-right">Price (IDR)</th>
                  <th className="py-2.5 text-right">Cost (IDR)</th>
                  <th className="py-2.5 text-right">Stock</th>
                  <th className="py-2.5 text-center">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {filtered.map((p) => (
                  <tr key={p.id} className="hover:bg-black/[0.02] transition-colors">
                    <td className="py-3">
                      <div className="font-bold text-xs text-ink">{p.name}</div>
                      <div className="text-[10px] text-ink-muted">{p.category ?? "General"}</div>
                    </td>
                    <td className="py-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          p.type === "physical"
                            ? "bg-warung-soft text-warung-ink"
                            : "bg-konter-soft text-konter-ink"
                        }`}
                      >
                        {p.type === "physical" ? "Warung Retail" : "Konter Digital"}
                      </span>
                    </td>
                    <td className="py-3">
                      <span className="font-mono text-[11px] text-ink font-semibold">
                        {p.pricing_mode === "open_amount"
                          ? "Open Amount"
                          : p.pricing_mode === "preset"
                          ? "Preset Options"
                          : "Fixed Retail"}
                      </span>
                    </td>
                    <td className="py-3 text-right font-extrabold idr-num text-xs text-ink">
                      {p.pricing_mode === "open_amount"
                        ? "Fee Tier"
                        : p.pricing_mode === "preset"
                        ? "Options"
                        : formatIDR(Number(p.price))}
                    </td>
                    <td className="py-3 text-right font-mono idr-num text-xs text-ink-muted">
                      {p.pricing_mode === "fixed" ? formatIDR(Number(p.cost)) : "—"}
                    </td>
                    <td className="py-3 text-right font-mono idr-num text-xs">
                      {p.stock_qty !== null ? (
                        <span
                          className={
                            Number(p.stock_qty) <= 5
                              ? "text-konter font-bold"
                              : "text-ink"
                          }
                        >
                          {Number(p.stock_qty)}
                        </span>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="py-3 text-center">
                      <StatusPill
                        status={p.is_active ? "active" : "inactive"}
                        label={p.is_active ? "Active" : "Inactive"}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-black/[0.04] transition-colors cursor-pointer"
                          title="Edit"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(p)}
                          className="p-1 rounded-lg text-ink-muted hover:text-konter hover:bg-konter-soft transition-colors cursor-pointer"
                          title="Delete"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </BentoCard>

      {/* Create / Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-black/[0.06]">
              <div>
                <h2 className="text-base font-extrabold text-ink tracking-tight">
                  {form.id ? "Edit Catalog Product" : "Add New Product"}
                </h2>
                <p className="text-xs text-ink-muted">Set price, pricing mode, and inventory options</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full bg-surface-subtle flex items-center justify-center text-ink hover:bg-[#EAE5DA]"
              >
                ✕
              </button>
            </div>

            {error && <div className="text-xs text-konter font-semibold">{error}</div>}

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Beras 5kg or Pulsa Telkomsel"
                  className="w-full px-3.5 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-sm font-bold text-ink focus:outline-none focus:border-ink"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                    Type / Segment
                  </label>
                  <select
                    value={form.type}
                    onChange={(e) =>
                      setForm({ ...form, type: e.target.value as "physical" | "digital" })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-semibold text-ink focus:outline-none"
                  >
                    <option value="physical">Physical (Warung Grocery)</option>
                    <option value="digital">Digital (Konter Voucher/E-Money)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                    Category
                  </label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    placeholder="Sembako / Pulsa / Data"
                    className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none"
                  />
                </div>
              </div>

              {form.type === "digital" && (
                <div className="space-y-3 p-3 rounded-2xl bg-canvas border border-border-hairline">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Pricing Mode
                      </label>
                      <select
                        value={form.pricing_mode}
                        onChange={(e) =>
                          setForm({ ...form, pricing_mode: e.target.value as PricingMode })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none"
                      >
                        <option value="preset">Preset Options (Pulsa, Token)</option>
                        <option value="open_amount">Open Amount + Fee Tier</option>
                        <option value="fixed">Fixed Price</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                        Wallet Balance Effect
                      </label>
                      <select
                        value={form.balance_effect}
                        onChange={(e) =>
                          setForm({ ...form, balance_effect: e.target.value as BalanceEffect })
                        }
                        className="w-full px-3 py-1.5 rounded-xl bg-white border border-border-hairline text-xs font-medium text-ink focus:outline-none"
                      >
                        <option value="debit">Wallet Pays → Debit Balance</option>
                        <option value="credit">Wallet Receives → Credit Balance</option>
                        <option value="none">None</option>
                      </select>
                    </div>
                  </div>

                  {/* Open Amount Fee Tiers */}
                  {form.pricing_mode === "open_amount" && (
                    <div className="space-y-2 pt-2 border-t border-black/[0.05]">
                      <span className="text-[10px] font-bold text-ink-muted uppercase block">
                        Admin Fee Tiers by Amount
                      </span>
                      {tiers.map((t, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            placeholder="Min (IDR)"
                            value={t.min}
                            onChange={(e) =>
                              setTiers(
                                tiers.map((row, j) => (j === i ? { ...row, min: e.target.value } : row))
                              )
                            }
                            className="w-24 px-2.5 py-1.5 rounded-xl bg-white border border-border-hairline text-xs font-mono"
                          />
                          <span>—</span>
                          <input
                            type="number"
                            min="0"
                            placeholder="Max (∞)"
                            value={t.max}
                            onChange={(e) =>
                              setTiers(
                                tiers.map((row, j) => (j === i ? { ...row, max: e.target.value } : row))
                              )
                            }
                            className="w-24 px-2.5 py-1.5 rounded-xl bg-white border border-border-hairline text-xs font-mono"
                          />
                          <input
                            type="number"
                            min="0"
                            placeholder="Fee (IDR)"
                            value={t.fee}
                            onChange={(e) =>
                              setTiers(
                                tiers.map((row, j) => (j === i ? { ...row, fee: e.target.value } : row))
                              )
                            }
                            className="flex-1 px-2.5 py-1.5 rounded-xl bg-white border border-border-hairline text-xs font-mono font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => setTiers(tiers.filter((_, j) => j !== i))}
                            className="p-1 text-konter hover:bg-konter-soft rounded-lg"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => setTiers([...tiers, { min: "", max: "", fee: "" }])}
                        className="px-3 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-xs font-bold text-ink"
                      >
                        + Add Fee Tier
                      </button>
                    </div>
                  )}

                  {/* Preset Options */}
                  {form.pricing_mode === "preset" && (
                    <div className="space-y-2 pt-2 border-t border-black/[0.05]">
                      <span className="text-[10px] font-bold text-ink-muted uppercase block">
                        Preset Options (Label / Amount / Price / Cost)
                      </span>
                      {options.map((o, i) => (
                        <div key={i} className="flex items-center gap-1.5">
                          <input
                            placeholder="Label"
                            value={o.label}
                            onChange={(e) =>
                              setOptions(
                                options.map((r, j) => (j === i ? { ...r, label: e.target.value } : r))
                              )
                            }
                            className="w-16 px-2 py-1 rounded-xl bg-white border border-border-hairline text-xs"
                          />
                          <input
                            type="number"
                            placeholder="Amt"
                            value={o.amount}
                            onChange={(e) =>
                              setOptions(
                                options.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r))
                              )
                            }
                            className="flex-1 px-2 py-1 rounded-xl bg-white border border-border-hairline text-xs font-mono"
                          />
                          <input
                            type="number"
                            placeholder="Price"
                            value={o.price}
                            onChange={(e) =>
                              setOptions(
                                options.map((r, j) => (j === i ? { ...r, price: e.target.value } : r))
                              )
                            }
                            className="flex-1 px-2 py-1 rounded-xl bg-white border border-border-hairline text-xs font-mono font-bold"
                          />
                          <button
                            type="button"
                            onClick={() => setOptions(options.filter((_, j) => j !== i))}
                            className="p-1 text-konter hover:bg-konter-soft rounded-lg"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setOptions([...options, { label: "", amount: "", price: "", cost: "0" }])
                        }
                        className="px-3 py-1 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] text-xs font-bold text-ink"
                      >
                        + Add Preset Option
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Retail Price and Cost for fixed pricing */}
              {(form.type === "physical" || form.pricing_mode === "fixed") && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                      Selling Price (IDR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={form.price}
                      onChange={(e) => setForm({ ...form, price: e.target.value })}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-bold idr-num focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                      Unit Cost (IDR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={form.cost}
                      onChange={(e) => setForm({ ...form, cost: e.target.value })}
                      placeholder="0"
                      className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-mono idr-num focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Stock Tracking Toggle */}
              {form.type === "physical" && (
                <div className="p-3 rounded-2xl bg-surface-subtle flex items-center justify-between">
                  <div>
                    <span className="font-bold text-xs text-ink block">Track Physical Stock</span>
                    <span className="text-[10px] text-ink-muted">Decrements stock on sale</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.trackStock}
                    onChange={(e) => setForm({ ...form, trackStock: e.target.checked })}
                    className="w-4 h-4 accent-ink cursor-pointer"
                  />
                </div>
              )}

              {/* Active Toggle */}
              <div className="p-3 rounded-2xl bg-surface-subtle flex items-center justify-between">
                <div>
                  <span className="font-bold text-xs text-ink block">Product Active in POS</span>
                  <span className="text-[10px] text-ink-muted">Visible for cashier sales</span>
                </div>
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="w-4 h-4 accent-ink cursor-pointer"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-black/[0.06]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted hover:bg-surface-subtle"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {saving ? "Saving..." : "Save Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
