import React, { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Wrench,
  AlertTriangle,
  ShieldAlert,
  CheckCircle2,
  GitCompare,
} from "lucide-react";

export default function AgentStreamLog({
  toolCalls = [],
  draftPlan = null,
  auditorCritiques = [],
  performance = [],
  simulation = null,
  isStreaming = false,
}) {
  const [openSteps, setOpenSteps] = useState({});

  const toggleStep = (idx) => {
    setOpenSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  // Derive edge-case warning badges from raw performance & simulation
  const warnings = [];
  const immatureMarkets = [...new Set(performance.filter((r) => !r.is_mature).map((r) => r.market))];
  if (immatureMarkets.length > 0) {
    warnings.push(`Immature Market Detected (${immatureMarkets.join(", ")})`);
  }
  const breachedAds = [...new Set(performance.filter((r) => r.is_mature && !r.guardrail_compliant).map((r) => r.ad_id))];
  if (breachedAds.length > 0) {
    warnings.push(`Guardrail Breach Blocked (${breachedAds.join(", ")})`);
  }
  if (simulation?.saturation_warning) {
    warnings.push("Saturation Warning (>15% Marginal CPA Inflation)");
  }

  const finalCritique = auditorCritiques.length > 0 ? auditorCritiques[auditorCritiques.length - 1] : null;
  const draftAllocTotal = (draftPlan?.allocations || []).reduce((acc, a) => acc + Number(a.amount || 0), 0);

  return (
    <div className="space-y-4">
      {/* Edge-Case Alerts */}
      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-300 mb-2">
            <AlertTriangle className="w-4 h-4" />
            Detected Edge-Case Signals
          </div>
          <div className="flex flex-wrap gap-2">
            {warnings.map((w) => (
              <span
                key={w}
                className="text-xs font-medium px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/30"
              >
                {w}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Agent Critic Card */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <GitCompare className="w-4 h-4 text-indigo-500" />
            Two-Agent Critic Loop (Propose &rarr; Critique &rarr; Finalize)
          </div>
          {finalCritique && (
            <span
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                finalCritique.approved
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30"
                  : "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30"
              }`}
            >
              {finalCritique.approved ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              {finalCritique.approved ? "Auditor Approved" : "Revision Required"}
            </span>
          )}
        </div>

        {!draftPlan && !isStreaming ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click <strong>Run Live Agent</strong> or <strong>Load Saved Trace</strong> to inspect the Media Buyer vs. Guardrail Auditor loop.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 text-xs">
            {draftPlan && (
              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/70 p-3">
                <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  1. Media Buyer Initial Draft
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  Proposed <strong>${draftAllocTotal.toLocaleString()}</strong> across{" "}
                  <strong>{(draftPlan.allocations || []).length}</strong> slices (Reserve:{" "}
                  <strong>${Number(draftPlan.unallocated_budget || 0).toLocaleString()}</strong>)
                </div>
              </div>
            )}

            {auditorCritiques.map((c, idx) => (
              <div
                key={idx}
                className={`rounded-lg border p-3 ${
                  c.approved
                    ? "bg-emerald-500/10 border-emerald-500/25"
                    : "bg-rose-500/10 border-rose-500/25"
                }`}
              >
                <div className="font-semibold text-slate-800 dark:text-slate-100 mb-1">
                  {idx + 2}. Guardrail Auditor Critique (Round {c.round || idx + 1}) —{" "}
                  {c.approved ? "APPROVED" : "REJECTED"}
                </div>
                {c.violations?.length > 0 ? (
                  <ul className="list-disc list-inside space-y-0.5 text-rose-700 dark:text-rose-200">
                    {c.violations.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-emerald-700 dark:text-emerald-300">
                    No guardrail, saturation, confidence, or attribution-lag violations found.
                  </div>
                )}
                {c.required_adjustments?.length > 0 && (
                  <div className="mt-1.5 text-slate-600 dark:text-slate-300">
                    <strong>Adjustments:</strong> {c.required_adjustments.join(" ")}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Expandable Tool-Call Trace */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Wrench className="w-4 h-4 text-sky-500" />
            Deterministic Tool Execution Trace ({toolCalls.length})
          </div>
        </div>

        <div className="space-y-2">
          {toolCalls.map((tc, idx) => {
            const isOpen = !!openSteps[idx];
            return (
              <div
                key={`${tc.tool_name}-${idx}`}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 overflow-hidden"
              >
                <button
                  onClick={() => toggleStep(idx)}
                  className="w-full flex items-center justify-between px-3 py-2.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="text-xs font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                      Step {tc.step}: {tc.tool_name}
                    </span>
                  </div>
                  {tc.output_summary && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 truncate ml-2">
                      {tc.output_summary}
                    </span>
                  )}
                </button>

                {isOpen && (
                  <div className="px-3 pb-3 pt-1 border-t border-slate-200 dark:border-slate-700/60 space-y-2 text-xs">
                    <div>
                      <div className="font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        Arguments
                      </div>
                      <pre className="p-2 rounded bg-slate-900 text-slate-200 overflow-x-auto text-[11px]">
                        {JSON.stringify(tc.arguments, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <div className="font-semibold text-slate-500 dark:text-slate-400 mb-1">
                        Output
                      </div>
                      <pre className="p-2 rounded bg-slate-900 text-emerald-200 overflow-x-auto max-h-56 text-[11px]">
                        {JSON.stringify(tc.output, null, 2)}
                      </pre>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {toolCalls.length === 0 && (
            <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
              No tool calls recorded yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
