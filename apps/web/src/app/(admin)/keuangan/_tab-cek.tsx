"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";
import { formatIDR } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { useBranch } from "@/lib/branch";
import { Button, Card, Input, Spinner, Badge } from "@/components/ui";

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

  if (!ready || sources === null) return <Spinner />;
  if (!branchId) return null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-widest text-gray-800">Check Wallet</h2>
          <p className="text-[10px] text-gray-500">
            Compare the balance in your wallet app against the POS records.
          </p>
        </div>
        <Button variant="secondary" onClick={load} disabled={refreshing} className="py-1.5 text-xs">
          <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>

      {sources.length === 0 ? (
        <div className="rounded-lg border border-gray-200 py-8 text-center text-sm text-gray-500">
          No active wallets for this branch.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map((src) => {
            const check = checks[src.id];
            const posBalance = Number(src.balance);
            const rawInput = check?.actual ?? "";
            const actualNum = rawInput === "" ? null : Number(rawInput.replace(/[^0-9.-]/g, ""));
            const variance = actualNum !== null && !isNaN(actualNum) ? actualNum - posBalance : null;
            const isZero = variance === 0;
            const hasSaved = !!check?.savedAt;

            return (
              <div key={src.id} className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-widest text-gray-800">{src.name}</p>
                  {hasSaved && variance !== null && (
                    isZero
                      ? <Badge color="green"><CheckCircle2 size={10} className="mr-1" />Match</Badge>
                      : <Badge color="red"><AlertTriangle size={10} className="mr-1" />Variance</Badge>
                  )}
                </div>

                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">POS Balance</p>
                  <p className="mt-0.5 font-mono text-xl font-bold tabular-nums text-gray-900">{formatIDR(posBalance)}</p>
                  {check?.savedAt && (
                    <p className="mt-0.5 text-[10px] text-gray-400">
                      Checked at {check.savedAt.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  )}
                </div>

                <div>
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-gray-500">Actual balance (in app)</p>
                  <Input
                    type="number" min="0" step="1" placeholder="Enter balance…"
                    value={rawInput}
                    onChange={(e) => setActual(src.id, e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>

                {variance !== null && !isNaN(variance) && (
                  <div className={`rounded-lg border p-3 ${isZero ? "border-green-500/30 bg-green-500/5" : "border-red-500/30 bg-red-500/5"}`}>
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-500">Variance (actual − POS)</p>
                    <p className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${isZero ? "text-green-600" : "text-red-600"}`}>
                      {variance > 0 ? "+" : ""}{formatIDR(variance)}
                    </p>
                    <p className="mt-1 text-[11px] text-gray-500">
                      {isZero
                        ? "Balances match — no missing transactions."
                        : variance > 0
                          ? "Actual is HIGHER — there is income not yet recorded in POS."
                          : "Actual is LOWER — there is an expense not yet recorded in POS."}
                    </p>
                  </div>
                )}

                <Button
                  variant="secondary" className="w-full py-1.5 text-xs"
                  onClick={() => saveCheck(src.id)}
                  disabled={actualNum === null || isNaN(actualNum!)}
                >
                  Save Check Result
                </Button>
              </div>
            );
          })}
        </div>
      )}

      {Object.values(checks).some((c) => c.savedAt) && (
        <SummaryCard sources={sources} checks={checks} />
      )}

      <Card title="Guide">
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-widest text-green-600">Variance = 0</p>
            <p className="mt-1 text-xs text-gray-500">All transactions are correctly recorded.</p>
          </div>
          <div className="rounded-lg border border-gray-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-widest text-red-600">Variance &gt; 0</p>
            <p className="mt-1 text-xs text-gray-500">Actual is higher — there is income not yet recorded (e.g. top-up, cash withdrawal).</p>
          </div>
          <div className="rounded-lg border border-gray-200 p-3">
            <p className="text-[10px] font-bold uppercase tracking-widest text-red-600">Variance &lt; 0</p>
            <p className="mt-1 text-xs text-gray-500">Actual is lower — there is an expense not yet recorded.</p>
          </div>
        </div>
      </Card>
    </div>
  );
}

function SummaryCard({ sources, checks }: { sources: DepositSource[]; checks: Record<string, CheckState> }) {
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
    <Card title="Today's Check Summary">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-[10px] uppercase tracking-widest text-gray-500">
              <th className="pb-2 text-left font-semibold">Wallet</th>
              <th className="pb-2 text-right font-semibold">POS Balance</th>
              <th className="pb-2 text-right font-semibold">Actual Balance</th>
              <th className="pb-2 text-right font-semibold">Variance</th>
              <th className="pb-2 text-right font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200/70">
            {rows.map((r) => (
              <tr key={r.name}>
                <td className="py-2 pr-3 font-medium text-gray-800">{r.name}</td>
                <td className="py-2 text-right font-mono tabular-nums text-gray-600">{formatIDR(r.pos)}</td>
                <td className="py-2 text-right font-mono tabular-nums text-gray-800">{formatIDR(r.actual)}</td>
                <td className={`py-2 text-right font-mono tabular-nums ${r.variance === 0 ? "text-green-600" : "font-bold text-red-600"}`}>
                  {r.variance > 0 ? "+" : ""}{formatIDR(r.variance)}
                </td>
                <td className="py-2 text-right">
                  {r.variance === 0 ? <Badge color="green">Match</Badge> : <Badge color="red">Variance</Badge>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {anyVariance && (
        <p className="mt-3 text-xs text-amber-600">
          There is a variance in one or more wallets. Check the transaction history or confirm with staff.
        </p>
      )}
    </Card>
  );
}
