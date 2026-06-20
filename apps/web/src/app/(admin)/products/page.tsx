"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState,
  tableClass, thClass, tdClass,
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
        setTiers(data.map((t) => ({
          min: String(Number(t.min_amount)),
          max: t.max_amount === null ? "" : String(Number(t.max_amount)),
          fee: String(Number(t.fee)),
        })));
      }
    } else if (p.pricing_mode === "preset") {
      const { data } = await supabase()
        .from("product_options")
        .select("label, amount, price, cost")
        .eq("product_id", p.id)
        .order("sort");
      if (data && data.length > 0) {
        setOptions(data.map((o) => ({
          label: o.label,
          amount: String(Number(o.amount)),
          price: String(Number(o.price)),
          cost: String(Number(o.cost)),
        })));
      }
    }
  }

  async function handleDelete(p: Product) {
    if (!confirm(`Hapus produk "${p.name}"? Tindakan ini permanen.`)) return;
    const sb = supabase();
    const { error: dbError } = await sb.from("products").delete().eq("id", p.id);
    if (dbError) {
      // Produk sudah dipakai di transaksi (foreign key) — tawarkan nonaktifkan
      const ok = confirm(
        `"${p.name}" tidak bisa dihapus karena sudah punya riwayat transaksi.\n\nNonaktifkan saja (disembunyikan dari POS, riwayat tetap utuh)?`,
      );
      if (ok) {
        await sb.from("products").update({ is_active: false }).eq("id", p.id);
        load();
      }
      return;
    }
    load();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const sb = supabase();
    const isDigital = form.type === "digital";
    const mode: PricingMode = isDigital ? form.pricing_mode : "fixed";
    const openAmount = isDigital && mode === "open_amount";
    const preset = isDigital && mode === "preset";
    const payload = {
      name: form.name.trim(),
      type: form.type,
      category: form.category.trim() || null,
      pricing_mode: mode,
      balance_effect: (isDigital ? form.balance_effect : "none") as BalanceEffect,
      price: openAmount || preset ? 0 : Number(form.price) || 0,
      cost: openAmount || preset ? 0 : Number(form.cost) || 0,
      stock_qty: form.type === "physical" && form.trackStock ? Number(form.stock_qty) || 0 : null,
      deposit_source_id: isDigital && form.deposit_source_id ? form.deposit_source_id : null,
      is_active: form.is_active,
      branch_id: branchId,
    };

    let productId = form.id;
    if (productId) {
      const { error: dbError } = await sb.from("products").update(payload).eq("id", productId);
      if (dbError) {
        setError(dbError.message);
        setSaving(false);
        return;
      }
    } else {
      const { data: created, error: dbError } = await sb
        .from("products").insert(payload).select("id").single();
      if (dbError || !created) {
        setError(dbError?.message ?? "Gagal menyimpan");
        setSaving(false);
        return;
      }
      productId = created.id;
    }

    // Aturan biaya admin (nominal bebas): ganti seluruh tier dengan isi editor
    if (openAmount) {
      await sb.from("fee_tiers").delete().eq("product_id", productId);
      const rows = tiers
        .filter((t) => t.min !== "" || t.fee !== "")
        .map((t) => ({
          product_id: productId!,
          min_amount: Number(t.min) || 0,
          max_amount: t.max === "" ? null : Number(t.max),
          fee: Number(t.fee) || 0,
        }));
      if (rows.length > 0) {
        const { error: tierError } = await sb.from("fee_tiers").insert(rows);
        if (tierError) {
          setError(tierError.message);
          setSaving(false);
          return;
        }
      }
    }

    // Opsi preset (pulsa/token): ganti seluruh opsi dengan isi editor
    if (preset) {
      await sb.from("product_options").delete().eq("product_id", productId);
      const rows = options
        .filter((o) => o.label.trim() !== "" || o.price !== "")
        .map((o, i) => ({
          product_id: productId!,
          label: o.label.trim() || `${Number(o.amount) / 1000}rb`,
          amount: Number(o.amount) || 0,
          price: Number(o.price) || 0,
          cost: Number(o.cost) || 0,
          sort: i + 1,
        }));
      if (rows.length > 0) {
        const { error: optError } = await sb.from("product_options").insert(rows);
        if (optError) {
          setError(optError.message);
          setSaving(false);
          return;
        }
      }
    }

    setSaving(false);
    setModalOpen(false);
    load();
  }

  if (!products) return <Spinner />;

  const filtered = products.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.category ?? "").toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Produk</h1>
        <Button onClick={openCreate}><Plus size={15} /> Tambah</Button>
      </div>

      <Input
        placeholder="Cari produk / kategori..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="max-w-sm"
      />

      <Card className="overflow-x-auto">
        {filtered.length === 0 ? (
          <EmptyState message="Tidak ada produk" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Nama</th>
                <th className={thClass}>Tipe</th>
                <th className={thClass}>Kategori</th>
                <th className={thClass}>Harga</th>
                <th className={thClass}>Modal</th>
                <th className={thClass}>Stok</th>
                <th className={thClass}>Status</th>
                <th className={thClass}></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className="hover:bg-zinc-800/40">
                  <td className={`${tdClass} font-medium`}>{p.name}</td>
                  <td className={tdClass}>
                    <Badge color={p.type === "digital" ? "blue" : "gray"}>
                      {p.type === "digital" ? "Digital" : "Fisik"}
                    </Badge>
                  </td>
                  <td className={tdClass}>{p.category ?? "—"}</td>
                  <td className={`${tdClass} font-mono tabular-nums`}>
                    {p.pricing_mode === "open_amount" ? (
                      <Badge color="green">Nominal bebas</Badge>
                    ) : p.pricing_mode === "preset" ? (
                      <Badge color="blue">Preset</Badge>
                    ) : (
                      formatIDR(Number(p.price))
                    )}
                  </td>
                  <td className={`${tdClass} font-mono tabular-nums`}>
                    {p.pricing_mode === "open_amount"
                      ? "admin/tier"
                      : p.pricing_mode === "preset"
                        ? "per opsi"
                        : formatIDR(Number(p.cost))}
                  </td>
                  <td className={tdClass}>
                    {p.type === "digital"
                      ? "Saldo"
                      : p.stock_qty === null
                        ? "—"
                        : Number(p.stock_qty)}
                  </td>
                  <td className={tdClass}>
                    <Badge color={p.is_active ? "green" : "red"}>
                      {p.is_active ? "Aktif" : "Nonaktif"}
                    </Badge>
                  </td>
                  <td className={`${tdClass} whitespace-nowrap`}>
                    <Button variant="ghost" onClick={() => openEdit(p)} aria-label="Edit">
                      <Pencil size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      className="!text-red-400 hover:!text-red-300"
                      onClick={() => handleDelete(p)}
                      aria-label="Hapus"
                    >
                      <Trash2 size={14} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={modalOpen} title={form.id ? "Edit Produk" : "Tambah Produk"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Nama produk">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Tipe">
              <Select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as "physical" | "digital" })}
              >
                <option value="physical">Fisik (barang warung)</option>
                <option value="digital">Digital (konter)</option>
              </Select>
            </Field>
            <Field label="Kategori">
              <Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Pulsa / Makanan / ..." />
            </Field>
          </div>

          {form.type === "digital" && (
            <div className="space-y-3">
              <Field label="Model harga">
                <Select
                  value={form.pricing_mode}
                  onChange={(e) => setForm({ ...form, pricing_mode: e.target.value as PricingMode })}
                >
                  <option value="preset">Preset / opsi nominal baku (pulsa, token)</option>
                  <option value="open_amount">Nominal bebas + biaya admin (top up, transfer, tarik tunai)</option>
                  <option value="fixed">Harga tetap tunggal (voucher, dll)</option>
                </Select>
              </Field>
              <Field label="Perilaku saldo dompet">
                <Select
                  value={form.balance_effect}
                  onChange={(e) => setForm({ ...form, balance_effect: e.target.value as BalanceEffect })}
                >
                  <option value="debit">Dompet membayar → saldo turun (top up, transfer, pulsa, token)</option>
                  <option value="credit">Dompet menerima → saldo naik (tarik tunai)</option>
                  <option value="none">Tidak menyentuh saldo dompet</option>
                </Select>
              </Field>
            </div>
          )}

          {form.type === "digital" && form.pricing_mode === "open_amount" ? (
            <div className="space-y-2 rounded-none bg-zinc-800/40 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                Biaya admin per range nominal
              </p>
              {tiers.map((t, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    type="number" min="0" placeholder="Dari (Rp)"
                    value={t.min}
                    onChange={(e) => setTiers(tiers.map((row, j) => (j === i ? { ...row, min: e.target.value } : row)))}
                  />
                  <span className="text-zinc-600">—</span>
                  <Input
                    type="number" min="0" placeholder="Sampai (kosong = ∞)"
                    value={t.max}
                    onChange={(e) => setTiers(tiers.map((row, j) => (j === i ? { ...row, max: e.target.value } : row)))}
                  />
                  <Input
                    type="number" min="0" placeholder="Admin (Rp)"
                    value={t.fee}
                    onChange={(e) => setTiers(tiers.map((row, j) => (j === i ? { ...row, fee: e.target.value } : row)))}
                  />
                  <button
                    type="button"
                    onClick={() => setTiers(tiers.filter((_, j) => j !== i))}
                    className="shrink-0 p-1.5 text-zinc-500 hover:text-red-400"
                    aria-label="Hapus tier"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                className="!py-1 text-xs"
                onClick={() => setTiers([...tiers, { min: "", max: "", fee: "" }])}
              >
                <Plus size={13} /> Tambah range
              </Button>
              <p className="text-xs text-zinc-500">
                Contoh: 0—100.000 admin 2.000; 100.001—500.000 admin 3.000; 500.001—∞ admin 5.000.
                Biaya admin = laba. Staff tinggal mengisi nominal di POS.
              </p>
            </div>
          ) : form.type === "digital" && form.pricing_mode === "preset" ? (
            <div className="space-y-2 rounded-none bg-zinc-800/40 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
                Opsi nominal baku
              </p>
              <div className="flex gap-2 px-1 text-[10px] uppercase tracking-wider text-zinc-600">
                <span className="w-14">Label</span>
                <span className="flex-1">Nominal</span>
                <span className="flex-1">Jual</span>
                <span className="flex-1">Modal</span>
                <span className="w-6" />
              </div>
              {options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Input
                    className="!w-14" placeholder="20rb" value={o.label}
                    onChange={(e) => setOptions(options.map((r, j) => (j === i ? { ...r, label: e.target.value } : r)))}
                  />
                  <Input
                    type="number" min="0" placeholder="20000" value={o.amount}
                    onChange={(e) => setOptions(options.map((r, j) => (j === i ? { ...r, amount: e.target.value } : r)))}
                  />
                  <Input
                    type="number" min="0" placeholder="21500" value={o.price}
                    onChange={(e) => setOptions(options.map((r, j) => (j === i ? { ...r, price: e.target.value } : r)))}
                  />
                  <Input
                    type="number" min="0" placeholder="0" value={o.cost}
                    onChange={(e) => setOptions(options.map((r, j) => (j === i ? { ...r, cost: e.target.value } : r)))}
                  />
                  <button
                    type="button"
                    onClick={() => setOptions(options.filter((_, j) => j !== i))}
                    className="shrink-0 p-1.5 text-zinc-500 hover:text-red-400"
                    aria-label="Hapus opsi"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                className="!py-1 text-xs"
                onClick={() => setOptions([...options, { label: "", amount: "", price: "", cost: "0" }])}
              >
                <Plus size={13} /> Tambah opsi
              </Button>
              <p className="text-xs text-zinc-500">
                Nominal = angka pencocokan webhook (mis. 20000). Modal boleh 0 → diisi otomatis dari
                data webhook; laba = jual − modal. Staff tinggal pilih opsi di POS.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Harga jual (Rp)">
                <Input type="number" min="0" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required />
              </Field>
              <Field label="Modal (Rp)">
                <Input type="number" min="0" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} required />
              </Field>
            </div>
          )}

          {form.type === "physical" ? (
            <div className="space-y-2 rounded-none bg-zinc-800/40 p-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={form.trackStock}
                  onChange={(e) => setForm({ ...form, trackStock: e.target.checked })}
                />
                Lacak stok satuan
              </label>
              {form.trackStock && (
                <Field label="Jumlah stok saat ini">
                  <Input type="number" min="0" value={form.stock_qty} onChange={(e) => setForm({ ...form, stock_qty: e.target.value })} />
                </Field>
              )}
            </div>
          ) : (
            <Field label="Potong dari saldo deposit">
              <Select
                value={form.deposit_source_id}
                onChange={(e) => setForm({ ...form, deposit_source_id: e.target.value })}
              >
                <option value="">(tidak potong saldo)</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </Field>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
            Produk aktif (muncul di POS staff)
          </label>

          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Batal</Button>
            <Button type="submit" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
