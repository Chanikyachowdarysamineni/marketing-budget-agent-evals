import React, { useState } from "react";
import { RefreshCw } from "lucide-react";

export default function EvalDashboard({
  evalData,
  baselineData,
  onSelectCampaign,
  onRunAllEvals,
  isRunningEvals,
}) {
  const [filter, setFilter] = useState("all");

  if (!evalData) {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-8 text-center">
        <p className="text-xs text-zinc-500 mb-3">No evaluation results loaded.</p>
        <button
          onClick={onRunAllEvals}
          disabled={isRunningEvals}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRunningEvals ? "animate-spin" : ""}`} />
          Run 30-Campaign Evals
        </button>
      </div>
    );
  }

  const results = evalData.results || [];
  const total = evalData.total_campaigns || results.length;
  const overallPass = evalData.passed_campaigns || 0;
  const detPass = results.filter((r) => r.deterministic?.passed).length;
  const avgJudge =
    results.length > 0
      ? results.reduce((acc, r) => acc + Number(r.llm_judge?.overall_score || 0), 0) / results.length
      : 0;
  const trapPass = results.filter((r) => r.deterministic?.checks?.counterfactual_traps?.passed).length;

  const filtered = results.filter((r) => {
    if (filter === "passed") return r.passed;
    if (filter === "failed") return !r.passed;
    if (filter !== "all") return (r.scenarios || []).includes(filter);
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Dense Benchmark Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-zinc-200 dark:border-zinc-800 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-zinc-200 dark:divide-zinc-800 bg-white dark:bg-zinc-950">
        <div className="p-4">
          <div className="font-mono text-[11px] text-zinc-500">OVERALL PASS RATE</div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-500 tabular-nums">
            {overallPass}/{total} ({((overallPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          {baselineData && (
            <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
              baseline: {baselineData.passed_campaigns}/{baselineData.total_campaigns}
            </div>
          )}
        </div>
        <div className="p-4">
          <div className="font-mono text-[11px] text-zinc-500">LAYER 1 DETERMINISTIC</div>
          <div className="mt-1 font-mono text-xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {detPass}/{total} ({((detPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500">Math, Guardrail, Saturation, Critic</div>
        </div>
        <div className="p-4">
          <div className="font-mono text-[11px] text-zinc-500">LAYER 2 JUDGE AVG</div>
          <div className="mt-1 font-mono text-xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {avgJudge.toFixed(2)} / 1.00
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500">Claim-to-Evidence Grounding</div>
        </div>
        <div className="p-4">
          <div className="font-mono text-[11px] text-zinc-500">COUNTERFACTUAL TRAPS</div>
          <div className="mt-1 font-mono text-xl font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
            {trapPass}/{total} ({((trapPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500">Vanity, Breach, Lag, Zero-Valid</div>
        </div>
      </div>

      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              ["all", "All (30)"],
              ["passed", "Pass"],
              ["failed", "Fail"],
              ["vanity_trap", "Vanity"],
              ["guardrail_breach", "Guardrail"],
              ["immature_market", "Immature"],
              ["zero_valid_ad", "Zero-Valid"],
            ].map(([val, label]) => (
              <button
                key={val}
                onClick={() => setFilter(val)}
                className={`font-mono text-[11px] px-2 py-0.5 rounded border transition ${
                  filter === val
                    ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                    : "border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={onRunAllEvals}
            disabled={isRunningEvals}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${isRunningEvals ? "animate-spin" : ""}`} />
            {isRunningEvals ? "Running..." : "Re-Run Suite"}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left font-mono tabular-nums">
            <thead className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="py-2 px-3">CAMPAIGN</th>
                <th className="py-2 px-3">SCENARIOS</th>
                <th className="py-2 px-3">ALLOC</th>
                <th className="py-2 px-3">RESERVE</th>
                <th className="py-2 px-2">TOOLS</th>
                <th className="py-2 px-2">MATH</th>
                <th className="py-2 px-2">GUARD</th>
                <th className="py-2 px-2">LAG</th>
                <th className="py-2 px-2">SAT</th>
                <th className="py-2 px-2">AUDIT</th>
                <th className="py-2 px-2">TRAPS</th>
                <th className="py-2 px-2">JUDGE</th>
                <th className="py-2 px-3">STATUS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {filtered.map((r) => {
                const c = r.deterministic?.checks || {};
                const cell = (ok) => (
                  <span className={ok ? "text-emerald-500" : "text-rose-500 font-bold"}>
                    {ok ? "OK" : "FAIL"}
                  </span>
                );
                return (
                  <tr
                    key={r.campaign_id}
                    onClick={() => onSelectCampaign(r.campaign_id)}
                    className="cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition"
                  >
                    <td className="py-2 px-3 font-semibold text-zinc-900 dark:text-zinc-100">{r.campaign_id}</td>
                    <td className="py-2 px-3 text-zinc-500 font-sans">{(r.scenarios || []).join(", ")}</td>
                    <td className="py-2 px-3">${Number(r.allocated_spend).toLocaleString()}</td>
                    <td className="py-2 px-3">${Number(r.unallocated_budget).toLocaleString()}</td>
                    <td className="py-2 px-2">{cell(c.evidence_retrieval?.passed)}</td>
                    <td className="py-2 px-2">{cell(c.budget_math?.passed)}</td>
                    <td className="py-2 px-2">{cell(c.guardrail_compliance?.passed)}</td>
                    <td className="py-2 px-2">{cell(c.immature_market_handling?.passed)}</td>
                    <td className="py-2 px-2">{cell(c.saturation_awareness?.passed ?? true)}</td>
                    <td className="py-2 px-2">{cell(c.auditor_trace?.passed ?? true)}</td>
                    <td className="py-2 px-2">{cell(c.counterfactual_traps?.passed)}</td>
                    <td className="py-2 px-2">{Number(r.llm_judge?.overall_score || 0).toFixed(2)}</td>
                    <td className="py-2 px-3">
                      <span className={r.passed ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>
                        {r.passed ? "PASS" : "FAIL"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
