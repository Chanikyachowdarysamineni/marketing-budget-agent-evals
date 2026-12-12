import React, { useState } from "react";
import { ChevronDown, ChevronRight, Check, Loader2, AlertTriangle } from "lucide-react";

export default function AgentTurn({ turn }) {
  const [openTool, setOpenTool] = useState({});
  const toggle = (i) => setOpenTool((prev) => ({ ...prev, [i]: !prev[i] }));

  const plan = turn.finalPlan || turn.updatedPlan;
  const sim = turn.simulation;
  const lineItemsByKey = {};
  (sim?.line_items || []).forEach((li) => {
    lineItemsByKey[`${li.ad_id}_${li.version_id}_${li.market}`] = li;
  });

  return (
    <div className="space-y-2.5">
      {/* Agent Header Line */}
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${
              turn.streaming ? "bg-emerald-400 animate-pulse" : "bg-zinc-400 dark:bg-zinc-600"
            }`}
          />
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            Budget Agent
          </span>
          {turn.streaming && turn.phaseMessage && (
            <span className="text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" />
              {turn.phaseMessage}
            </span>
          )}
        </div>
        {turn.elapsedMs != null && (
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {turn.elapsedMs.toFixed(0)}ms
          </span>
        )}
      </div>

      {/* Inline Tool Calls */}
      {turn.toolCalls.length > 0 && (
        <div className="border-l-2 border-zinc-200 dark:border-zinc-800 pl-3 space-y-1">
          {turn.toolCalls.map((tc, idx) => {
            const isOpen = !!openTool[idx];
            return (
              <div key={`${tc.tool_name}-${idx}`} className="text-xs">
                <button
                  onClick={() => toggle(idx)}
                  className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition text-left"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3 h-3 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3 h-3 shrink-0" />
                  )}
                  <Check className="w-3 h-3 text-emerald-500 shrink-0" />
                  <span className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                    {tc.tool_name}
                  </span>
                  {tc.output_summary && (
                    <span className="text-[11px] text-zinc-500 truncate max-w-md">
                      — {tc.output_summary}
                    </span>
                  )}
                  {tc.duration_ms != null && (
                    <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                      ({tc.duration_ms}ms)
                    </span>
                  )}
                </button>
                {isOpen && (
                  <pre className="mt-1 mb-2 p-2.5 rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-zinc-300 text-[11px] font-mono overflow-x-auto max-h-52">
                    {JSON.stringify({ args: tc.arguments, output: tc.output }, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Guardrail Auditor Review */}
      {turn.auditorCritiques.length > 0 && (
        <div className="border-l-2 border-zinc-200 dark:border-zinc-800 pl-3 space-y-1.5">
          {turn.auditorCritiques.map((c, idx) => (
            <div
              key={idx}
              className={`rounded border px-3 py-2 text-xs ${
                c.approved
                  ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200"
                  : "border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-200"
              }`}
            >
              <div className="font-mono text-[11px] font-semibold flex items-center gap-1.5">
                {!c.approved && <AlertTriangle className="w-3 h-3 text-amber-500" />}
                Guardrail Auditor (Round {c.round || idx + 1}): {c.approved ? "APPROVED" : "REVISION REQUESTED"}
              </div>
              {c.violations?.length > 0 && (
                <ul className="mt-1 list-disc list-inside text-[11px] space-y-0.5">
                  {c.violations.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              )}
              {c.required_adjustments?.length > 0 && (
                <div className="mt-1 text-[11px] opacity-85">
                  Adjustment: {c.required_adjustments.join(" ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Conversational Text Reply (for follow-up what-ifs) */}
      {turn.reply && (
        <div className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-line">
          {turn.reply}
        </div>
      )}

      {/* Inline Structured Decision Plan */}
      {plan && (
        <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 overflow-hidden text-xs">
          <div className="px-3.5 py-2 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 bg-zinc-50 dark:bg-zinc-900">
            <span className="font-mono text-[11px] font-semibold text-zinc-700 dark:text-zinc-200">
              {turn.updatedPlan ? "SIMULATED ALLOCATION PREVIEW" : "RECOMMENDED ALLOCATION PLAN"}
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
              {sim && (
                <>
                  <span>
                    CPA <strong className="text-zinc-900 dark:text-zinc-100">${sim.projected_blended_primary_kpi ?? "—"}</strong>
                  </span>
                  <span>
                    GUARDRAIL{" "}
                    <strong className={sim.guardrail_compliant ? "text-emerald-500" : "text-rose-500"}>
                      {(Number(sim.projected_blended_guardrail_rate || 0) * 100).toFixed(2)}%
                    </strong>
                  </span>
                </>
              )}
              <span>
                RESERVE{" "}
                <strong className="text-zinc-900 dark:text-zinc-100">
                  ${Number(plan.unallocated_budget || 0).toLocaleString()}
                </strong>
              </span>
            </div>
          </div>

          {plan.allocations && plan.allocations.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="font-mono text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-2 px-3">AD</th>
                    <th className="py-2 px-3">MKT</th>
                    <th className="py-2 px-3">SPEND</th>
                    <th className="py-2 px-3">PROJ CPA</th>
                    <th className="py-2 px-3">CONF</th>
                    <th className="py-2 px-3">RATIONALE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                  {plan.allocations.map((a, idx) => {
                    const li = lineItemsByKey[`${a.ad_id}_${a.version_id}_${a.market}`];
                    return (
                      <tr key={idx} className="align-top">
                        <td className="py-2 px-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {a.ad_id}/{a.version_id}
                        </td>
                        <td className="py-2 px-3 font-mono">{a.market}</td>
                        <td className="py-2 px-3 font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          ${Number(a.amount).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums">
                          {li?.projected_cpa ? `$${li.projected_cpa}` : "—"}
                          {li?.saturation_warning && (
                            <span className="ml-1 text-[10px] px-1 rounded bg-amber-500/15 text-amber-500">
                              +{li.cpa_inflation_pct}%
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono text-[11px]">{li?.confidence_tier ?? "—"}</td>
                        <td className="py-2 px-3 text-zinc-600 dark:text-zinc-300">{a.rationale}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="px-3.5 py-2.5 text-zinc-600 dark:text-zinc-300">
              $0 allocated — 100% of budget intentionally held in reserve.
            </div>
          )}

          <div className="px-3.5 py-2.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 space-y-1.5">
            <div className="text-zinc-700 dark:text-zinc-300">
              <span className="font-mono text-[11px] font-semibold text-zinc-500 mr-1.5">RESERVE:</span>
              {plan.unallocated_reason}
            </div>
            {plan.plan_change_triggers?.length > 0 && (
              <div className="text-zinc-700 dark:text-zinc-300">
                <span className="font-mono text-[11px] font-semibold text-zinc-500 mr-1.5">TRIGGERS:</span>
                {plan.plan_change_triggers.join(" | ")}
              </div>
            )}
            {plan.creative_recommendations?.length > 0 && !turn.updatedPlan && (
              <div className="text-zinc-600 dark:text-zinc-400">
                <span className="font-mono text-[11px] font-semibold text-zinc-500 mr-1.5">CREATIVE:</span>
                {plan.creative_recommendations[0].target_ad_id}: {plan.creative_recommendations[0].proposed_change}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
