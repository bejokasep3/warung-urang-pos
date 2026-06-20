"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil } from "lucide-react";
import { type Database } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Field, Modal, Badge, Spinner,
  tableClass, thClass, tdClass,
} from "@/components/ui";

type Branch = Database["public"]["Tables"]["branches"]["Row"];

const emptyForm = { id: null as string | null, name: "", code: "", is_active: true };

export default function BranchesPage() {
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
  useEffect(() => { load(); }, [load]);

  function openCreate() { setForm(emptyForm); setError(""); setOpen(true); }
  function openEdit(b: Branch) {
    setForm({ id: b.id, name: b.name, code: b.code, is_active: b.is_active });
    setError(""); setOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true); setError("");
    const code = form.code.trim().toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!code) { setError("Kode wajib (huruf kecil/angka/underscore)"); setSaving(false); return; }
    const payload = { name: form.name.trim(), code, is_active: form.is_active };
    const sb = supabase();
    const { error: dbError } = form.id
      ? await sb.from("branches").update(payload).eq("id", form.id)
      : await sb.from("branches").insert(payload);
    setSaving(false);
    if (dbError) {
      setError(/duplicate|unique/i.test(dbError.message) ? "Kode cabang sudah dipakai" : dbError.message);
      return;
    }
    setOpen(false);
    load();
    reloadBranches();
  }

  if (!branches) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Cabang</h1>
        <Button onClick={openCreate}><Plus size={15} /> Tambah</Button>
      </div>

      <Card className="overflow-x-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Nama</th>
              <th className={thClass}>Kode (webhook)</th>
              <th className={thClass}>Status</th>
              <th className={thClass}></th>
            </tr>
          </thead>
          <tbody>
            {branches.map((b) => (
              <tr key={b.id} className="hover:bg-zinc-800/40">
                <td className={`${tdClass} font-medium`}>{b.name}</td>
                <td className={`${tdClass} font-mono`}>{b.code}</td>
                <td className={tdClass}>
                  <Badge color={b.is_active ? "green" : "red"}>{b.is_active ? "Aktif" : "Nonaktif"}</Badge>
                </td>
                <td className={tdClass}>
                  <Button variant="ghost" onClick={() => openEdit(b)} aria-label="Edit"><Pencil size={14} /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Modal open={open} title={form.id ? "Edit Cabang" : "Tambah Cabang"} onClose={() => setOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Nama cabang">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Kode cabang (untuk webhook — huruf kecil/angka)">
            <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="cabang2" required />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
            Cabang aktif
          </label>
          <p className="text-xs text-zinc-500">
            Setelah buat cabang, atur secret webhook-nya di menu <strong>Webhook</strong>, lalu atur produk & dompet: pilih cabang ini di pemilih atas, tambah di menu Produk & Inventory.
          </p>
          {error && <p className="text-sm text-red-400">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Batal</Button>
            <Button type="submit" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
