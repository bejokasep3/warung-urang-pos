"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle, Wallet, ShieldCheck, ArrowRightLeft } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { BentoCard, StatusPill, Spinner, EmptyState, Button } from "@/components/ui";

type DepositSource = { id: string; name: string; balance: number };
type CheckState = { actual: string; savedAt: Date | null };

export function TabCek() {
  const { branchId, ready } = useBranch();
  const [sources, setSources] = useState<DepositSource[] | null>(null);
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!branchId) return;
    setRefreshing(true);
    const { data } = await supabase()
      .from("deposit_sources")
      .select("id, name, balance")
      .eq("branch_id", branchId)
      .eq("is_active", true)
      .order("name");
    setSources((data as DepositSource[]) ?? []);
    setRefreshing(false);
  }, [branchId]);

  useEffect(() => {
    if (ready && branchId) load();
  }, [ready, branchId, load]);

  function setActual(sourceId: string, value: string) {
    setChecks((prev) => ({
      ...prev,
      [sourceId]: { actual: value, savedAt: prev[sourceId]?.savedAt ?? null },
    }));
  }

  function saveCheck(sourceId: string) {
    setChecks((prev) => ({
      ...prev,
      [sourceId]: { ...prev[sourceId], savedAt: new Date() },
    }));
  }

  if (!ready || sources === null) return <div className="p-8 flex justify-center"><Spinner /></div>;
  if (!branchId) return null;

  return (
    <div className="space-y-6">
      {/* ── Subtitle & Refresh Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-stone-900 font-display">
            Physical Wallet vs POS Balance Check
          </h2>
          <p className="text-xs text-stone-500 mt-0.5">
            Compare actual cash & digital wallet balances in your phone/app against recorded POS books
          </p>
        </div>
        <button
          onClick={load}
          disabled={refreshing}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 shadow-2xs transition-colors"
        >
          <RefreshCw size={13} className={refreshing ? "animate-spin text-stone-900" : "text-stone-400"} />
          <span>Refresh Balances</span>
        </button>
      </div>

      {sources.length === 0 ? (
        <div className="py-12 bg-white/70 rounded-2xl border border-stone-200/70 p-6 text-center">
          <EmptyState message="No active deposit sources or wallets configured for this branch." />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map((src) => {
            const check = checks[src.id];
            const posBalance = Number(src.balance);
            const rawInput = check?.actual ?? "";
            const actualNum = rawInput === "" ? null : Number(rawInput.replace(/[^0-9.-]/g, ""));
            const variance = actualNum !== null && !isNaN(actualNum) ? actualNum - posBalance : null;
            const isZero = variance === 0;
            const hasSaved = !!check?.savedAt;

            return (
              <BentoCard
                key={src.id}
                variant="frosted"
                padding="sm"
                className="flex flex-col justify-between space-y-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-stone-100">
                    <div className="flex items-center gap-2">
                      <div className="h-7 w-7 rounded-lg bg-stone-100 border border-stone-200/60 flex items-center justify-center text-stone-700">
                        <Wallet size={14} />
                      </div>
                      <p className="text-xs font-bold uppercase tracking-wider text-stone-900">
                        {src.name}
                      </p>
                    </div>

                    {hasSaved && variance !== null && (
                      <StatusPill
                        status={isZero ? "healthy" : "low"}
                        label={isZero ? "Match" : "Variance"}
                      />
                    )}
                  </div>

                  <div className="mt-3">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      POS System Balance
                    </p>
                    <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-stone-900">
                      {formatIDR(posBalance)}
                    </p>
                    {check?.savedAt && (
                      <p className="mt-1 text-[10px] text-stone-400 font-mono">
                        Checked at {check.savedAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                      </p>
                    )}
                  </div>

                  <div className="mt-3.5">
                    <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-stone-400">
                      Actual App / Drawer Balance
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      placeholder="Input counted balance…"
                      value={rawInput}
                      onChange={(e) => setActual(src.id, e.target.value)}
                      className="w-full rounded-xl border border-stone-200 bg-white/90 px-3 py-2 font-mono text-xs font-semibold text-stone-900 placeholder:text-stone-300 focus:border-stone-900 focus:outline-none"
                    />
                  </div>

                  {variance !== null && !isNaN(variance) && (
                    <div
                      className={`mt-3.5 rounded-xl border p-3 ${
                        isZero
                          ? "border-emerald-200 bg-emerald-50/70"
                          : "border-rose-200 bg-rose-50/70"
                      }`}
                    >
                      <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">
                        Variance (Actual − POS)
                      </p>
                      <p
                        className={`mt-0.5 font-mono text-base font-bold tabular-nums ${
                          isZero ? "text-emerald-700" : "text-rose-700"
                        }`}
                      >
                        {variance > 0 ? "+" : ""}
                        {formatIDR(variance)}
                      </p>
                      <p className="mt-1 text-[11px] text-stone-600 leading-tight">
                        {isZero
                          ? "✓ Balances match perfectly — no unrecorded transactions."
                          : variance > 0
                          ? "⚠ Actual is HIGHER — money entered that wasn't recorded in POS."
                          : "⚠ Actual is LOWER — money was spent without POS record."}
                      </p>
                    </div>
                  )}
                </div>

                <button
                  onClick={() => saveCheck(src.id)}
                  disabled={actualNum === null || isNaN(actualNum!)}
                  className="w-full rounded-xl bg-stone-900 hover:bg-stone-800 text-white py-2 text-xs font-bold transition-all disabled:opacity-30 disabled:cursor-not-allowed shadow-2xs"
                >
                  Confirm & Save Check
                </button>
              </BentoCard>
            );
          })}
        </div>
      )}

      {/* ── Summary of completed checks ── */}
      {Object.values(checks).some((c) => c.savedAt) && (
        <SummaryCard sources={sources} checks={checks} />
      )}

      {/* ── Guidance Reference ── */}
      <BentoCard
        variant="frosted"
        title="Reconciliation Guidance"
        subtitle="Standard operating procedures for managing wallet variances"
      >
        <div className="grid gap-3 sm:grid-cols-3 text-xs text-stone-600">
          <div className="rounded-xl border border-emerald-200/60 bg-emerald-50/40 p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
              Variance = 0 (Match)
            </p>
            <p className="mt-1 text-stone-600 leading-relaxed">
              All digital mutations and cash movements are 100% reconciled. Shift is ready for handoff.
            </p>
          </div>
          <div className="rounded-xl border border-amber-200/60 bg-amber-50/40 p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
              Variance &gt; 0 (Surplus)
            </p>
            <p className="mt-1 text-stone-600 leading-relaxed">
              Actual wallet contains more funds than POS records. Record missing top-up or customer incoming transfer.
            </p>
          </div>
          <div className="rounded-xl border border-rose-200/60 bg-rose-50/40 p-3.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-rose-800">
              Variance &lt; 0 (Deficit)
            </p>
            <p className="mt-1 text-stone-600 leading-relaxed">
              Actual wallet has less funds than recorded. Check for cashier operational expenses, fees, or pending refund.
            </p>
          </div>
        </div>
      </BentoCard>
    </div>
  );
}

function SummaryCard({
  sources,
  checks,
}: {
  sources: DepositSource[];
  checks: Record<string, CheckState>;
}) {
  const rows = sources
    .map((src) => {
      const check = checks[src.id];
      if (!check?.savedAt) return null;
      const posBalance = Number(src.balance);
      const actualNum = check.actual === "" ? null : Number(check.actual.replace(/[^0-9.-]/g, ""));
      if (actualNum === null || isNaN(actualNum)) return null;
      return { name: src.name, pos: posBalance, actual: actualNum, variance: actualNum - posBalance };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  if (rows.length === 0) return null;

  const anyVariance = rows.some((r) => r.variance !== 0);

  return (
    <BentoCard
      variant="frosted"
      title="Today's Checked Wallets Summary"
      subtitle="Audited balances recorded during this reconciliation session"
    >
      <div className="overflow-x-auto -mx-5 -mb-4">
        <table className="w-full text-xs text-left border-collapse">
          <thead>
            <tr className="border-b border-stone-200/70 bg-stone-50/60 text-[10px] font-bold uppercase tracking-wider text-stone-400">
              <th className="py-2.5 pl-5 pr-2">Wallet</th>
              <th className="py-2.5 px-2 text-right">POS Book Balance</th>
              <th className="py-2.5 px-2 text-right">Counted Balance</th>
              <th className="py-2.5 px-2 text-right">Variance</th>
              <th className="py-2.5 pr-5 pl-2 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map((r) => (
              <tr key={r.name} className="hover:bg-stone-50/60 transition-colors">
                <td className="py-2.5 pl-5 pr-2 font-semibold text-stone-900">{r.name}</td>
                <td className="py-2.5 px-2 text-right font-mono text-stone-500">{formatIDR(r.pos)}</td>
                <td className="py-2.5 px-2 text-right font-mono font-medium text-stone-900">{formatIDR(r.actual)}</td>
                <td
                  className={`py-2.5 px-2 text-right font-mono font-bold ${
                    r.variance === 0 ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {r.variance > 0 ? "+" : ""}
                  {formatIDR(r.variance)}
                </td>
                <td className="py-2.5 pr-5 pl-2 text-right">
                  <StatusPill
                    status={r.variance === 0 ? "healthy" : "low"}
                    label={r.variance === 0 ? "Match" : "Variance"}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {anyVariance && (
        <div className="mt-4 rounded-xl bg-amber-50/80 border border-amber-200/60 p-3 text-xs text-amber-800">
          Note: Discrepancies detected in audited wallets. Please review corresponding shift transaction journals before closing accounts.
        </div>
      )}
    </BentoCard>
  );
}
