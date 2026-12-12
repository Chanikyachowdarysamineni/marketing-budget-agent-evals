import React, { useState } from "react";
import { RefreshCw, CheckCircle2, XCircle, Filter } from "lucide-react";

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
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-8 text-center">
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">
          No evaluation results loaded yet.
        </p>
        <button
          onClick={onRunAllEvals}
          disabled={isRunningEvals}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white"
        >
          <RefreshCw className={`w-4 h-4 ${isRunningEvals ? "animate-spin" : ""}`} />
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
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500 dark:text-slate-400">Overall Pass Rate</div>
          <div className="mt-1 text-2xl font-bold text-emerald-500">
            {overallPass}/{total} ({((overallPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          {baselineData && (
            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              vs. Baseline: {baselineData.passed_campaigns}/{baselineData.total_campaigns}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500 dark:text-slate-400">Layer 1 Deterministic</div>
          <div className="mt-1 text-2xl font-bold text-indigo-500">
            {detPass}/{total} ({((detPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Math, Guardrails, Saturation, Critic
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500 dark:text-slate-400">Layer 2 LLM Judge Avg</div>
          <div className="mt-1 text-2xl font-bold text-sky-500">{avgJudge.toFixed(2)} / 1.00</div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Claim-to-Evidence & Triggers
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="text-xs text-slate-500 dark:text-slate-400">Trap Detection Accuracy</div>
          <div className="mt-1 text-2xl font-bold text-amber-500">
            {trapPass}/{total} ({((trapPass / Math.max(total, 1)) * 100).toFixed(1)}%)
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Vanity, Guardrail, Lag, Zero-Valid
          </div>
        </div>
      </div>

      {/* Filter & Actions */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-4 h-4 text-slate-400" />
            {[
              ["all", "All (30)"],
              ["passed", "Passed"],
              ["failed", "Failed"],
              ["vanity_trap", "Vanity Trap"],
              ["guardrail_breach", "Guardrail Breach"],
              ["immature_market", "Immature Market"],
              ["zero_valid_ad", "Zero-Valid Ad"],
            ].map(([val, label]) => (
              <button
                key={val}
                onClick={() => setFilter(val)}
                className={`text-xs px-2.5 py-1 rounded-full border transition ${
                  filter === val
                    ? "bg-indigo-600 text-white border-indigo-600"
                    : "bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={onRunAllEvals}
            disabled={isRunningEvals}
            className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRunningEvals ? "animate-spin" : ""}`} />
            {isRunningEvals ? "Running 30 Evals..." : "Re-Run Full Eval Suite"}
          </button>
        </div>

        {/* 30-Campaign Matrix */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Campaign</th>
                <th className="py-2 pr-3">Scenarios</th>
                <th className="py-2 pr-3">Allocated</th>
                <th className="py-2 pr-3">Reserve</th>
                <th className="py-2 pr-2">Tools</th>
                <th className="py-2 pr-2">Math</th>
                <th className="py-2 pr-2">Guardrail</th>
                <th className="py-2 pr-2">Immature</th>
                <th className="py-2 pr-2">Saturation</th>
                <th className="py-2 pr-2">Auditor</th>
                <th className="py-2 pr-2">Traps</th>
                <th className="py-2 pr-2">Judge</th>
                <th className="py-2">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filtered.map((r) => {
                const c = r.deterministic?.checks || {};
                const badge = (ok) => (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      ok
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                        : "bg-rose-500/15 text-rose-600 dark:text-rose-300"
                    }`}
                  >
                    {ok ? "PASS" : "FAIL"}
                  </span>
                );
                return (
                  <tr
                    key={r.campaign_id}
                    onClick={() => onSelectCampaign(r.campaign_id)}
                    className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition"
                  >
                    <td className="py-2.5 pr-3 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                      {r.campaign_id}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                      {(r.scenarios || []).join(", ")}
                    </td>
                    <td className="py-2.5 pr-3">${Number(r.allocated_spend).toLocaleString()}</td>
                    <td className="py-2.5 pr-3">${Number(r.unallocated_budget).toLocaleString()}</td>
                    <td className="py-2.5 pr-2">{badge(c.evidence_retrieval?.passed)}</td>
                    <td className="py-2.5 pr-2">{badge(c.budget_math?.passed)}</td>
                    <td className="py-2.5 pr-2">{badge(c.guardrail_compliance?.passed)}</td>
                    <td className="py-2.5 pr-2">{badge(c.immature_market_handling?.passed)}</td>
                    <td className="py-2.5 pr-2">{badge(c.saturation_awareness?.passed ?? true)}</td>
                    <td className="py-2.5 pr-2">{badge(c.auditor_trace?.passed ?? true)}</td>
                    <td className="py-2.5 pr-2">{badge(c.counterfactual_traps?.passed)}</td>
                    <td className="py-2.5 pr-2 font-mono">{Number(r.llm_judge?.overall_score || 0).toFixed(2)}</td>
                    <td className="py-2.5">
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> PASS
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-500 font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> FAIL
                        </span>
                      )}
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
