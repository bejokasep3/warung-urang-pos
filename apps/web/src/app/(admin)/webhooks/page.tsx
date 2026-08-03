"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Copy, Send, RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase, FUNCTIONS_URL } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  Card, Button, Input, Select, Field, Modal, Badge, Spinner, EmptyState,
  tableClass, thClass, tdClass,
} from "@/components/ui";

type Rule = Database["public"]["Tables"]["webhook_rules"]["Row"] & {
  products: { name: string } | null;
};
type WebhookEvent = Database["public"]["Tables"]["webhook_events"]["Row"];
type ProductOption = { id: string; name: string };
type BranchConfig = { id: string; name: string; code: string; webhook_secret: string | null };

const emptyForm = {
  id: null as string | null,
  name: "",
  pattern: "",
  product_id: "",
  payment_method: "transfer" as Database["public"]["Enums"]["payment_method"],
  priority: "100",
  is_active: true,
};

function todayLocalISO(): string {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

function shiftDateBy(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + days);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

const STATUS_BADGE: Record<string, { color: "green" | "yellow" | "gray"; label: string }> = {
  matched: { color: "green", label: "Matched" },
  unmatched: { color: "yellow", label: "Review" },
  ignored: { color: "gray", label: "Ignored" },
};

export default function WebhooksPage() {
  const { branchId } = useBranch();

  const [branchConfig, setBranchConfig] = useState<BranchConfig | null>(null);
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [events, setEvents] = useState<WebhookEvent[] | null>(null);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [logDate, setLogDate] = useState<string>(todayLocalISO);

  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [testText, setTestText] = useState("DANA Anda menerima Rp 50.000 dari BUDI");
  const [testResult, setTestResult] = useState("");
  const [testing, setTesting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const webhookUrl = `${FUNCTIONS_URL}/webhook-ingest`;
  const today = todayLocalISO();

  // ── Config: konfigurasi cabang terpilih + daftar produk ──
  const loadConfig = useCallback(async () => {
    if (!branchId) return;
    const sb = supabase();
    const [branchRes, productsRes] = await Promise.all([
      sb.from("branches").select("id, name, code, webhook_secret").eq("id", branchId).single(),
      sb.from("products").select("id, name").eq("is_active", true).eq("branch_id", branchId).order("name"),
    ]);
    setBranchConfig((branchRes.data as unknown as BranchConfig) ?? null);
    setProducts((productsRes.data as ProductOption[]) ?? []);
  }, [branchId]);

  // ── Rules: aturan pencocokan cabang terpilih ──
  const loadRules = useCallback(async () => {
    if (!branchId) return;
    const { data } = await supabase()
      .from("webhook_rules")
      .select("*, products(name)")
      .eq("branch_id", branchId)
      .order("priority");
    setRules((data as unknown as Rule[]) ?? []);
  }, [branchId]);

  // ── Log: event per hari cabang terpilih ──
  const loadLog = useCallback(async () => {
    if (!branchId) return;
    const start = new Date(`${logDate}T00:00:00`);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const { data } = await supabase()
      .from("webhook_events")
      .select("*")
      .eq("branch_id", branchId)
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: false });
    setEvents(data ?? []);
  }, [branchId, logDate]);

  useEffect(() => {
    setBranchConfig(null);
    setRules(null);
    setEvents(null);
    loadConfig();
    loadRules();
  }, [loadConfig, loadRules]);

  useEffect(() => {
    setEvents(null);
    loadLog();
  }, [loadLog]);

  async function handleRegenerate() {
    if (!branchId) return;
    if (!confirm("Regenerating the secret will disconnect active make.com scenarios. Continue?")) return;
    setRegenerating(true);
    const { data, error: rpcError } = await supabase().rpc("regenerate_branch_webhook_secret", { p_branch_id: branchId });
    setRegenerating(false);
    if (rpcError) { alert(rpcError.message); return; }
    setBranchConfig((prev) => prev ? { ...prev, webhook_secret: data as string } : prev);
  }

  function copyConfig() {
    if (!branchConfig) return;
    navigator.clipboard.writeText(
      `URL: ${webhookUrl}\nHeader: x-webhook-secret: ${branchConfig.webhook_secret ?? ""}\nBranch: ${branchConfig.name} (${branchConfig.code})\nMethod: POST (JSON)\nBody example: {"text": "<notification content>"}`,
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function openCreate() { setForm(emptyForm); setError(""); setModalOpen(true); }

  function openEdit(rule: Rule) {
    setForm({
      id: rule.id,
      name: rule.name,
      pattern: rule.pattern,
      product_id: rule.product_id,
      payment_method: rule.payment_method,
      priority: String(rule.priority),
      is_active: rule.is_active,
    });
    setError("");
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branchId) return;
    setSaving(true);
    setError("");
    try { new RegExp(form.pattern); }
    catch { setError("Pattern is not a valid regex"); setSaving(false); return; }
    const payload = {
      name: form.name.trim(),
      pattern: form.pattern,
      product_id: form.product_id,
      payment_method: form.payment_method,
      priority: Number(form.priority) || 100,
      is_active: form.is_active,
      branch_id: branchId,
    };
    const sb = supabase();
    const { error: dbError } = form.id
      ? await sb.from("webhook_rules").update(payload).eq("id", form.id)
      : await sb.from("webhook_rules").insert(payload);
    setSaving(false);
    if (dbError) { setError(dbError.message); return; }
    setModalOpen(false);
    loadRules();
  }

  async function handleDelete(rule: Rule) {
    if (!confirm(`Delete rule "${rule.name}"?`)) return;
    await supabase().from("webhook_rules").delete().eq("id", rule.id);
    loadRules();
  }

  async function sendTest() {
    if (!branchConfig?.webhook_secret) return;
    setTesting(true);
    setTestResult("");
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-webhook-secret": branchConfig.webhook_secret,
        },
        body: JSON.stringify({ text: testText }),
      });
      const result = await res.json();
      setTestResult(JSON.stringify(result, null, 2));
      loadLog();
    } catch (err) {
      setTestResult(String(err));
    } finally {
      setTesting(false);
    }
  }

  const logSummary = events
    ? {
        total: events.length,
        matched: events.filter((e) => e.status === "matched").length,
        other: events.filter((e) => e.status !== "matched").length,
      }
    : null;

  const formattedDate = new Date(`${logDate}T00:00:00`).toLocaleDateString("en-US", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
  });

  if (!branchId) return <Spinner />;

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">Webhook</h1>

      {/* Konfigurasi cabang terpilih */}
      <Card title={`Webhook Configuration${branchConfig ? ` — ${branchConfig.name}` : ""}`}>
        {!branchConfig ? (
          <Spinner />
        ) : (
          <div className="space-y-4 text-sm">
            <p className="text-xs text-gray-500">
              Set header <code className="text-gray-700">x-webhook-secret</code> = the secret below
              on this branch&apos;s make.com scenario. The branch is detected automatically from the secret — no extra fields needed.
            </p>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-gray-400">Endpoint</p>
              <code className="block break-all rounded-lg bg-white border border-gray-200 px-2 py-1 text-xs text-blue-700/90">
                {webhookUrl}
              </code>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-gray-400">Header</p>
              <code className="block break-all rounded-lg bg-white border border-gray-200 px-2 py-1 text-xs text-blue-700/90">
                x-webhook-secret: {branchConfig.webhook_secret ?? "—"}
              </code>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={copyConfig}>
                <Copy size={13} /> {copied ? "Copied!" : "Copy"}
              </Button>
              <Button
                variant="ghost"
                className="!text-amber-600 hover:!text-amber-700 text-xs"
                onClick={handleRegenerate}
                disabled={regenerating}
              >
                <RefreshCw size={13} className={regenerating ? "animate-spin" : ""} />
                {regenerating ? "Updating..." : "Regenerate secret"}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Tes Webhook */}
      <Card title="Test Webhook">
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder="Sample notification text"
            />
            <Button
              onClick={sendTest}
              disabled={testing || !branchConfig?.webhook_secret}
              className="shrink-0"
            >
              <Send size={14} /> {testing ? "Sending..." : "Send test"}
            </Button>
          </div>
        </div>
        {testResult && (
          <pre className="mt-2 overflow-x-auto rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs text-gray-800">
            {testResult}
          </pre>
        )}
      </Card>

      {/* Aturan Pencocokan */}
      <Card
        title={`Matching Rules${branchConfig ? ` — ${branchConfig.name}` : ""}`}
        action={<Button onClick={openCreate}><Plus size={14} /> New rule</Button>}
        className="overflow-x-auto"
      >
        {rules === null ? (
          <Spinner />
        ) : rules.length === 0 ? (
          <EmptyState message="No rules yet — all webhooks will go into the review queue" />
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Priority</th>
                <th className={thClass}>Name</th>
                <th className={thClass}>Pattern (regex)</th>
                <th className={thClass}>Product</th>
                <th className={thClass}>Status</th>
                <th className={thClass}></th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={rule.id} className="hover:bg-gray-100/70">
                  <td className={tdClass}>{rule.priority}</td>
                  <td className={`${tdClass} font-medium`}>{rule.name}</td>
                  <td className={tdClass}><code className="text-xs">{rule.pattern}</code></td>
                  <td className={tdClass}>{rule.products?.name ?? "—"}</td>
                  <td className={tdClass}>
                    <Badge color={rule.is_active ? "green" : "red"}>
                      {rule.is_active ? "Active" : "Off"}
                    </Badge>
                  </td>
                  <td className={`${tdClass} whitespace-nowrap`}>
                    <Button variant="ghost" onClick={() => openEdit(rule)} aria-label="Edit">
                      <Pencil size={14} />
                    </Button>
                    <Button
                      variant="ghost"
                      className="!text-red-600 hover:!text-red-700"
                      onClick={() => handleDelete(rule)}
                    >
                      Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {/* Log Webhook per hari */}
      <Card
        title="Log Webhook"
        action={
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              className="px-1"
              onClick={() => setLogDate((d) => shiftDateBy(d, -1))}
              aria-label="Previous day"
            >
              <ChevronLeft size={16} />
            </Button>
            <input
              type="date"
              value={logDate}
              max={today}
              onChange={(e) => e.target.value && setLogDate(e.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-800 focus:outline-none focus:border-gray-500"
            />
            <Button
              variant="ghost"
              className="px-1"
              onClick={() => setLogDate((d) => shiftDateBy(d, 1))}
              disabled={logDate >= today}
              aria-label="Next day"
            >
              <ChevronRight size={16} />
            </Button>
            {logDate !== today && (
              <Button variant="ghost" className="text-xs !text-gray-600" onClick={() => setLogDate(today)}>
                Today
              </Button>
            )}
          </div>
        }
      >
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs text-gray-500">{formattedDate}</p>
          {logSummary && logSummary.total > 0 && (
            <p className="font-mono text-xs text-gray-500">
              {logSummary.total} events · {logSummary.matched} matched · {logSummary.other} other
            </p>
          )}
        </div>
        {events === null ? (
          <Spinner />
        ) : events.length === 0 ? (
          <EmptyState message="No webhooks received on this date" />
        ) : (
          <div className="divide-y divide-gray-200">
            {events.map((ev) => {
              const badge = STATUS_BADGE[ev.status] ?? { color: "gray" as const, label: ev.status };
              return (
                <div key={ev.id} className="flex items-start justify-between gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{ev.payload_text ?? JSON.stringify(ev.raw_payload)}</p>
                    <p className="text-xs text-gray-500">
                      {new Date(ev.created_at).toLocaleString("en-US")}
                      {ev.parsed_amount !== null && ` · ${formatIDR(Number(ev.parsed_amount))}`}
                    </p>
                  </div>
                  <Badge color={badge.color}>{badge.label}</Badge>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Modal Rule */}
      <Modal open={modalOpen} title={form.id ? "Edit Rule" : "New Rule"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSubmit} className="space-y-3">
          <Field label="Rule name">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </Field>
          <Field label="Pattern (regex, case-insensitive)">
            <Input
              value={form.pattern}
              onChange={(e) => setForm({ ...form, pattern: e.target.value })}
              placeholder="e.g. dana.*(received|incoming)"
              required
            />
          </Field>
          <Field label="Product to log">
            <Select value={form.product_id} onChange={(e) => setForm({ ...form, product_id: e.target.value })} required>
              <option value="">— select product —</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payment method">
              <Select
                value={form.payment_method}
                onChange={(e) => setForm({ ...form, payment_method: e.target.value as typeof form.payment_method })}
              >
                <option value="transfer">Transfer</option>
                <option value="emoney">E-Money</option>
                <option value="cash">Cash</option>
                <option value="other">Other</option>
              </Select>
            </Field>
            <Field label="Priority (lower = first)">
              <Input
                type="number"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
            />
            Rule active
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save"}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
