"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Plus, Pencil, Store, Radio, ShieldCheck, AlertCircle } from "lucide-react";
import { type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard, StatusPill, Button, Input, Field, Modal, Spinner,
} from "@/components/ui";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const emptyForm = { id: null as string | null, name: "", code: "", is_active: true };

export default function BranchesPage() {
  const pathname = usePathname();
  const { reloadBranches } = useBranch();
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data } = await supabase().from("branches").select("*").order("name");
    setBranches(data ?? []);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(t);
  }, [load]);

  function openCreate() {
    setForm(emptyForm);
    setError("");
    setOpen(true);
  }

  function openEdit(b: Branch) {
    setForm({ id: b.id, name: b.name, code: b.code, is_active: b.is_active });
    setError("");
    setOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const code = form.code.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!code) {
      setError("Code is required (lowercase alphanumeric and underscore only)");
      setSaving(false);
      return;
    }
    const payload = { name: form.name.trim(), code, is_active: form.is_active };
    const sb = supabase();
    const { error: dbError } = form.id
      ? await sb.from("branches").update(payload).eq("id", form.id)
      : await sb.from("branches").insert(payload);
    setSaving(false);
    if (dbError) {
      setError(/duplicate|unique/i.test(dbError.message) ? "Branch code is already in use by another store" : dbError.message);
      return;
    }
    setOpen(false);
    load();
    reloadBranches();
  }

  if (!branches) return <div className="p-8 flex justify-center"><Spinner /></div>;

  const activeBranches = branches.filter((b) => b.is_active);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* ── Top Header with Sub-tabs ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-stone-200/60 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-stone-900 font-display">
            Team & Branches
          </h1>
          <p className="text-xs text-stone-500 mt-0.5">
            Configure store branches, branch codes for automated webhook routing, and multi-location setups
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 p-1 bg-stone-200/60 rounded-xl">
            <Link
              href="/staff"
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                pathname === "/staff"
                  ? "bg-white text-stone-900 shadow-xs"
                  : "text-stone-600 hover:text-stone-900"
              }`}
            >
              Staff & Shifts
            </Link>
            <Link
              href="/branches"
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                pathname === "/branches"
                  ? "bg-white text-stone-900 shadow-xs"
                  : "text-stone-600 hover:text-stone-900"
              }`}
            >
              Store Branches
            </Link>
          </div>

          <Button
            onClick={openCreate}
            className="bg-stone-900 hover:bg-stone-800 text-white shadow-sm flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl"
          >
            <Plus size={15} />
            <span>Add Branch</span>
          </Button>
        </div>
      </div>

      {/* ── Summary KPI Strip ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Total Branches</p>
            <div className="h-7 w-7 rounded-lg bg-stone-100 flex items-center justify-center text-stone-600">
              <Store size={15} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-mono text-stone-900">{branches.length}</p>
          <div className="mt-1 flex items-center gap-2">
            <StatusPill status="active" label={`${activeBranches.length} operational`} />
          </div>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Webhook Routing</p>
            <div className="h-7 w-7 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600">
              <Radio size={15} />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold font-mono text-stone-900">{branches.filter(b => b.code).length}</p>
          <p className="mt-1 text-xs text-stone-500">Branches configured with routing codes</p>
        </div>

        <div className="rounded-2xl border border-stone-200/70 bg-white/70 p-4 backdrop-blur-md shadow-xs">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">Security & Isolation</p>
            <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-600">
              <ShieldCheck size={15} />
            </div>
          </div>
          <p className="mt-2 text-sm font-semibold text-stone-900">Row-Level Security</p>
          <p className="mt-1 text-xs text-stone-500">Branch-scoped inventory, shifts, & cash registers</p>
        </div>
      </div>

      {/* ── Branch Cards Grid ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {branches.map((b) => (
          <div
            key={b.id}
            className="group rounded-2xl border border-stone-200/80 bg-white/80 p-5 backdrop-blur-md shadow-xs hover:border-stone-400 hover:shadow-sm transition-all flex flex-col justify-between"
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-xl bg-stone-100 border border-stone-200/70 flex items-center justify-center text-stone-700">
                    <Store size={18} />
                  </div>
                  <div>
                    <h3 className="font-bold text-stone-900 group-hover:text-blue-600 transition-colors">
                      {b.name}
                    </h3>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-stone-500">
                      <span>slug:</span>
                      <code className="px-1.5 py-0.5 rounded bg-stone-100 border border-stone-200/60 text-stone-700 font-semibold text-[11px]">
                        {b.code}
                      </code>
                    </div>
                  </div>
                </div>

                <StatusPill
                  status={b.is_active ? "active" : "inactive"}
                  label={b.is_active ? "Active" : "Disabled"}
                />
              </div>

              <div className="mt-4 pt-3 border-t border-stone-100 text-xs text-stone-500 space-y-1.5">
                <p className="flex items-center justify-between">
                  <span>Routing Identifier:</span>
                  <span className="font-mono text-stone-700 font-medium">/{b.code}</span>
                </p>
                <p className="flex items-center justify-between">
                  <span>Branch ID:</span>
                  <span className="font-mono text-[10px] text-stone-400 truncate max-w-[150px]" title={b.id}>
                    {b.id}
                  </span>
                </p>
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-stone-100 flex items-center justify-between">
              <span className="text-[11px] text-stone-400">
                Created branch
              </span>
              <button
                onClick={() => openEdit(b)}
                className="flex items-center gap-1.5 text-xs font-semibold text-stone-700 hover:text-stone-900 px-3 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 transition-colors"
              >
                <Pencil size={12} />
                <span>Edit Branch</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* ── Integration Instructions BentoCard ── */}
      <BentoCard
        variant="frosted"
        title="Store Branch Configuration Guide"
        subtitle="How branch routing codes connect with webhooks, cash registers, and physical stock"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-stone-600">
          <div className="rounded-xl border border-stone-200/70 bg-stone-50/60 p-3.5 space-y-1.5">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <span className="flex h-5 w-5 rounded-full bg-stone-900 text-white items-center justify-center text-[10px] font-bold">1</span>
              <span>Branch Webhook Secret</span>
            </p>
            <p className="text-stone-500 leading-relaxed">
              After creating a new branch, head to the <strong>Webhook Settings</strong> page under Integrations to configure its incoming HMAC secret token for SMS / QRIS gateway alerts.
            </p>
          </div>

          <div className="rounded-xl border border-stone-200/70 bg-stone-50/60 p-3.5 space-y-1.5">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <span className="flex h-5 w-5 rounded-full bg-stone-900 text-white items-center justify-center text-[10px] font-bold">2</span>
              <span>Wallets & Deposit Sources</span>
            </p>
            <p className="text-stone-500 leading-relaxed">
              Switch your branch in the top header switcher, then go to <strong>Inventory & Wallets</strong> to initialize cash registers and digital deposit wallets specifically for this store.
            </p>
          </div>

          <div className="rounded-xl border border-stone-200/70 bg-stone-50/60 p-3.5 space-y-1.5">
            <p className="font-bold text-stone-900 flex items-center gap-1.5">
              <span className="flex h-5 w-5 rounded-full bg-stone-900 text-white items-center justify-center text-[10px] font-bold">3</span>
              <span>Cashier Accounts</span>
            </p>
            <p className="text-stone-500 leading-relaxed">
              Assign cashiers and store admins under <strong>Staff & Shifts</strong>. Each cashier logs into the POS app using their 6-digit PIN bound to this branch location.
            </p>
          </div>
        </div>
      </BentoCard>

      {/* ── Modal: Tambah / Edit Cabang ── */}
      <Modal open={open} title={form.id ? "Edit Branch" : "Add Store Branch"} onClose={() => setOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Branch Display Name">
            <Input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Warung Urang - Cabang 2"
              required
            />
          </Field>

          <Field label="Branch Code (Webhook routing slug — lowercase letters / numbers / underscores)">
            <Input
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder="cabang2"
              required
            />
          </Field>

          <label className="flex items-center gap-2.5 text-xs font-semibold text-stone-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
              className="rounded border-stone-300 text-stone-900 focus:ring-stone-800"
            />
            <span>Branch is active and available for cashier selection</span>
          </label>

          <p className="text-xs text-stone-500 rounded-xl bg-stone-50 border border-stone-200 p-3 leading-relaxed">
            Note: Changing the branch code will change the webhook routing URL for automated payment confirmations. Ensure webhook forwarders are updated accordingly.
          </p>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-stone-200/60">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="bg-stone-900 hover:bg-stone-800 text-white font-semibold"
            >
              {saving ? "Saving..." : "Save Branch"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
