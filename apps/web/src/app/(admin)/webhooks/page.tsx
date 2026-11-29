"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Plus, Pencil, Copy, Send, RefreshCw, ChevronLeft, ChevronRight, Webhook, Zap, Trash2, CheckCircle2 } from "lucide-react";
import { formatIDR, type Database } from "@pos-kita/shared";
import { supabase, FUNCTIONS_URL } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import {
  BentoCard,
  PillTabs,
  StatusPill,
  Spinner,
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

export default function WebhooksPage() {
  const { branchId } = useBranch();

  const [branchConfig, setBranchConfig] = useState<BranchConfig | null>(null);
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [events, setEvents] = useState<WebhookEvent[] | null>(null);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const [testText, setTestText] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState("");

  const [logDate, setLogDate] = useState<string>(todayLocalISO);
  const [selectedEvent, setSelectedEvent] = useState<WebhookEvent | null>(null);

  const webhookUrl = `${FUNCTIONS_URL}/webhook-ingest`;

  const loadConfig = useCallback(async () => {
    if (!branchId) return;
    const { data } = await supabase()
      .from("branches")
      .select("id, name, code, webhook_secret")
      .eq("id", branchId)
      .single();
    setBranchConfig((data as BranchConfig) ?? null);
  }, [branchId]);

  const loadRules = useCallback(async () => {
    if (!branchId) return;
    const { data } = await supabase()
      .from("webhook_rules")
      .select("*, products(name)")
      .eq("branch_id", branchId)
      .order("priority", { ascending: false });
    setRules((data as unknown as Rule[]) ?? []);
  }, [branchId]);

  const loadLog = useCallback(async () => {
    if (!branchId) return;
    const start = new Date(`${logDate}T00:00:00+07:00`).toISOString();
    const end = new Date(new Date(`${logDate}T00:00:00+07:00`).getTime() + 86_400_000).toISOString();
    const { data } = await supabase()
      .from("webhook_events")
      .select("*")
      .eq("branch_id", branchId)
      .gte("created_at", start)
      .lt("created_at", end)
      .order("created_at", { ascending: false })
      .limit(200);
    setEvents((data as WebhookEvent[]) ?? []);
  }, [branchId, logDate]);

  useEffect(() => {
    loadConfig();
    loadRules();
    loadLog();
  }, [loadConfig, loadRules, loadLog]);

  useEffect(() => {
    if (!branchId) return;
    supabase()
      .from("products")
      .select("id, name")
      .eq("is_active", true)
      .eq("branch_id", branchId)
      .order("name")
      .then(({ data }) => setProducts((data as ProductOption[]) ?? []));
  }, [branchId]);

  function copyConfig() {
    if (!branchConfig?.webhook_secret) return;
    navigator.clipboard.writeText(branchConfig.webhook_secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleRegenerate() {
    if (!branchId) return;
    if (
      !confirm(
        "Regenerate secret for this branch? Existing Make.com scenarios must be updated with the new secret."
      )
    )
      return;
    setRegenerating(true);
    const newSecret = Array.from(crypto.getRandomValues(new Uint8Array(24)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const { error: dbError } = await supabase()
      .from("branches")
      .update({ webhook_secret: newSecret })
      .eq("id", branchId);
    setRegenerating(false);
    if (dbError) {
      alert(dbError.message);
      return;
    }
    loadConfig();
  }

  function openCreate() {
    setForm(emptyForm);
    setError("");
    setModalOpen(true);
  }

  function openEdit(r: Rule) {
    setForm({
      id: r.id,
      name: r.name,
      pattern: r.pattern,
      product_id: r.product_id ?? "",
      payment_method: r.payment_method,
      priority: String(r.priority),
      is_active: r.is_active,
    });
    setError("");
    setModalOpen(true);
  }

  async function handleDelete(r: Rule) {
    if (!confirm(`Delete rule "${r.name}"?`)) return;
    const { error: dbError } = await supabase().from("webhook_rules").delete().eq("id", r.id);
    if (dbError) {
      alert(dbError.message);
      return;
    }
    loadRules();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branchId) return;
    setSaving(true);
    setError("");
    const payload = {
      name: form.name.trim(),
      pattern: form.pattern.trim(),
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
    if (dbError) {
      setError(dbError.message);
      return;
    }
    setModalOpen(false);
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

  if (!branchId) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Top Row: Title */}
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ink">
            Webhooks Ingestion &amp; Logs
          </h1>
          <p className="text-xs sm:text-sm text-ink-muted mt-1">
            Incoming bank &amp; e-wallet transaction parser rules, webhook secrets, and raw event log
          </p>
        </div>
      </section>

      {/* Row 1: Webhook Config Card + Test Console */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Endpoint & Secret Configuration */}
        <BentoCard variant="frosted" padding="md" className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-ink tracking-tight">
              Webhook Credentials ({branchConfig?.name ?? "Branch"})
            </h2>
            <button
              type="button"
              disabled={regenerating}
              onClick={handleRegenerate}
              className="text-[11px] font-semibold text-konter hover:underline flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw size={12} className={regenerating ? "animate-spin" : ""} />
              <span>Regenerate</span>
            </button>
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <span className="text-[10px] font-bold text-ink-muted uppercase block mb-1">
                Ingest Endpoint URL
              </span>
              <code className="block p-2 rounded-xl bg-surface-subtle border border-border-hairline font-mono text-[11px] text-ink break-all select-all">
                {webhookUrl}
              </code>
            </div>

            <div>
              <span className="text-[10px] font-bold text-ink-muted uppercase block mb-1">
                Header: x-webhook-secret
              </span>
              <div className="flex items-center gap-2">
                <code className="flex-1 p-2 rounded-xl bg-surface-subtle border border-border-hairline font-mono text-[11px] text-ink break-all select-all">
                  {branchConfig?.webhook_secret ?? "—"}
                </code>
                <button
                  type="button"
                  onClick={copyConfig}
                  className="px-3 py-2 rounded-xl bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer shrink-0"
                >
                  {copied ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
          </div>
        </BentoCard>

        {/* Test Console */}
        <BentoCard variant="frosted" padding="md" className="space-y-3">
          <h2 className="text-sm font-bold text-ink tracking-tight">Test Ingestion Simulator</h2>
          <div className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                placeholder="Paste sample SMS / app notification text..."
                className="flex-1 px-3.5 py-1.5 rounded-full bg-surface-subtle border border-border-hairline text-xs text-ink focus:outline-none"
              />
              <button
                type="button"
                disabled={testing || !branchConfig?.webhook_secret}
                onClick={sendTest}
                className="px-4 py-1.5 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5 shrink-0"
              >
                <Send size={12} />
                <span>{testing ? "Testing..." : "Send Test"}</span>
              </button>
            </div>
            {testResult && (
              <pre className="p-3 rounded-2xl bg-canvas border border-border-hairline font-mono text-[11px] text-ink max-h-36 overflow-auto">
                {testResult}
              </pre>
            )}
          </div>
        </BentoCard>
      </section>

      {/* Row 2: Matching Rules Bento Card */}
      <BentoCard variant="frosted" padding="md" className="space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
          <div>
            <h2 className="text-base font-bold text-ink">Regex Matching Rules</h2>
            <p className="text-xs text-ink-muted">Automatic regex patterns matched against incoming payloads</p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="px-3.5 py-1.5 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85 transition-colors cursor-pointer flex items-center gap-1"
          >
            <Plus size={13} />
            <span>New Rule</span>
          </button>
        </div>

        {rules === null ? (
          <div className="py-8 flex justify-center">
            <Spinner />
          </div>
        ) : rules.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-muted">
            No matching rules configured. All incoming webhooks will queue in Pending Review.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 sm:-mx-6 px-5 sm:px-6">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-black/[0.06] text-[10px] uppercase tracking-widest text-ink-muted font-bold">
                  <th className="py-2.5">Priority</th>
                  <th className="py-2.5">Rule Name</th>
                  <th className="py-2.5">Pattern (Regex)</th>
                  <th className="py-2.5">Assigned Product</th>
                  <th className="py-2.5 text-center">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-black/[0.02] transition-colors">
                    <td className="py-3 font-mono font-bold text-xs">{r.priority}</td>
                    <td className="py-3 font-bold text-xs text-ink">{r.name}</td>
                    <td className="py-3">
                      <code className="p-1 rounded bg-surface-subtle font-mono text-[11px]">
                        {r.pattern}
                      </code>
                    </td>
                    <td className="py-3 text-ink-muted">{r.products?.name ?? "—"}</td>
                    <td className="py-3 text-center">
                      <StatusPill
                        status={r.is_active ? "active" : "inactive"}
                        label={r.is_active ? "Active" : "Off"}
                      />
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="p-1 rounded-lg text-ink-muted hover:text-ink cursor-pointer"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(r)}
                          className="p-1 rounded-lg text-ink-muted hover:text-konter cursor-pointer"
                        >
                          <Trash2 size={13} />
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

      {/* Row 3: Webhook Events Log */}
      <BentoCard variant="frosted" padding="md" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-black/[0.06]">
          <div>
            <h2 className="text-base font-bold text-ink">Ingestion Event Log</h2>
            <p className="text-xs text-ink-muted">Raw payload events received for date: {logDate}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLogDate(shiftDateBy(logDate, -1))}
              className="p-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] cursor-pointer"
            >
              <ChevronLeft size={14} />
            </button>
            <input
              type="date"
              value={logDate}
              onChange={(e) => setLogDate(e.target.value)}
              className="px-3 py-1 rounded-full bg-surface-subtle border border-border-hairline text-xs font-semibold"
            />
            <button
              type="button"
              onClick={() => setLogDate(shiftDateBy(logDate, 1))}
              className="p-1.5 rounded-full bg-surface-subtle hover:bg-[#EAE5DA] cursor-pointer"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>

        {!events ? (
          <div className="py-8 flex justify-center">
            <Spinner />
          </div>
        ) : events.length === 0 ? (
          <div className="py-8 text-center text-xs text-ink-muted">No webhook events logged for this date.</div>
        ) : (
          <div className="divide-y divide-black/[0.05] max-h-72 overflow-y-auto">
            {events.map((ev) => (
              <div
                key={ev.id}
                onClick={() => setSelectedEvent(ev)}
                className="py-2.5 flex items-center justify-between text-xs cursor-pointer hover:bg-black/[0.02] px-2 rounded-xl transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[11px] text-ink truncate">
                    {ev.payload_text
                      ? ev.payload_text.slice(0, 80)
                      : JSON.stringify(ev.raw_payload).slice(0, 80)}
                  </div>
                  <div className="text-[10px] text-ink-muted mt-0.5">
                    {new Date(ev.created_at).toLocaleTimeString("en-US")}
                  </div>
                </div>
                <StatusPill
                  status={ev.status === "matched" ? "completed" : "pending_review"}
                  label={ev.status}
                />
              </div>
            ))}
          </div>
        )}
      </BentoCard>

      {/* Modal: Add/Edit Rule */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-black/[0.06]">
              <div>
                <h2 className="text-base font-bold text-ink">
                  {form.id ? "Edit Matching Rule" : "New Webhook Rule"}
                </h2>
                <p className="text-xs text-ink-muted">Configure pattern and target product</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-7 h-7 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>

            {error && <div className="text-xs text-konter font-semibold">{error}</div>}

            <form onSubmit={handleSubmit} className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Rule Name
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. SeaBank Transfer In"
                  className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-semibold text-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Regex Pattern
                </label>
                <input
                  type="text"
                  required
                  value={form.pattern}
                  onChange={(e) => setForm({ ...form, pattern: e.target.value })}
                  placeholder="e.g. transfer.*berhasil"
                  className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-mono text-ink"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-ink-muted uppercase mb-1">
                  Assigned Product
                </label>
                <select
                  value={form.product_id}
                  onChange={(e) => setForm({ ...form, product_id: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-surface-subtle border border-border-hairline text-xs font-semibold text-ink"
                >
                  <option value="">— Automatic Review Queue —</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-full text-xs font-semibold text-ink-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-full bg-ink text-white text-xs font-bold hover:bg-black/85"
                >
                  Save Rule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Event Payload Inspector */}
      {selectedEvent && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-bento border border-border-hairline shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-ink">Webhook Event Payload</h2>
                <p className="text-xs text-ink-muted">Event ID: {selectedEvent.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="w-7 h-7 rounded-full bg-surface-subtle flex items-center justify-center text-ink"
              >
                ✕
              </button>
            </div>
            <pre className="p-4 rounded-2xl bg-canvas border border-border-hairline font-mono text-xs text-ink max-h-72 overflow-auto">
              {JSON.stringify(selectedEvent, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
