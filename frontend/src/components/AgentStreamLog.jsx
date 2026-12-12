import React, { useState } from "react";
import { ChevronDown, ChevronRight, Terminal } from "lucide-react";

export default function AgentStreamLog({
  streamLog = [],
  toolCalls = [],
  draftPlan = null,
  finalPlan = null,
  auditorCritiques = [],
  performance = [],
  simulation = null,
  isStreaming = false,
}) {
  const [openSteps, setOpenSteps] = useState({});
  const toggleStep = (idx) => setOpenSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));

  const immatureMarkets = [...new Set(performance.filter((r) => !r.is_mature).map((r) => r.market))];
  const breachedAds = [...new Set(performance.filter((r) => r.is_mature && !r.guardrail_compliant).map((r) => r.ad_id))];

  const draftTotal = (draftPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const finalTotal = (finalPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const hasRevision = auditorCritiques.some((c) => !c.approved);

  return (
    <div className="space-y-4">
      {/* Signal Strip */}
      {(immatureMarkets.length > 0 || breachedAds.length > 0 || simulation?.saturation_warning) && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-[11px] uppercase tracking-wider text-amber-600 dark:text-amber-400 font-semibold">
            Flags:
          </span>
          {immatureMarkets.length > 0 && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-200">
              IMMATURE_MARKET:{immatureMarkets.join(",")}
            </span>
          )}
          {breachedAds.length > 0 && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-200">
              GUARDRAIL_BLOCKED:{breachedAds.join(",")}
            </span>
          )}
          {simulation?.saturation_warning && (
            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-200">
              SATURATION_ALPHA_0.18
            </span>
          )}
        </div>
      )}

      {/* Live Execution Console */}
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/60">
          <div className="flex items-center gap-2 text-xs font-mono font-semibold text-zinc-800 dark:text-zinc-200">
            <Terminal className="w-3.5 h-3.5 text-zinc-500" />
            AGENT EXECUTION STREAM
          </div>
          <span className="font-mono text-[11px] text-zinc-500">
            {isStreaming ? "LIVE SSE" : `${toolCalls.length} tool calls`}
          </span>
        </div>

        {/* Chronological Event Feed */}
        {streamLog.length > 0 && (
          <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-zinc-300 font-mono text-[11px] space-y-1 max-h-44 overflow-y-auto">
            {streamLog.map((ev, i) => (
              <div key={i} className="flex items-start gap-2 leading-relaxed">
                <span className="text-zinc-500 tabular-nums shrink-0 w-14">
                  +{ev.elapsed_ms != null ? `${ev.elapsed_ms.toFixed(0)}ms` : "0ms"}
                </span>
                <span
                  className={`shrink-0 uppercase px-1 rounded text-[10px] ${
                    ev.kind === "auditor"
                      ? ev.ok
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-rose-500/20 text-rose-300"
                      : ev.kind === "tool"
                      ? "bg-zinc-800 text-zinc-200"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {ev.tag}
                </span>
                <span className="text-zinc-200 break-words">{ev.text}</span>
              </div>
            ))}
          </div>
        )}

        {/* Collapsible Tool Payload Inspector */}
        <div className="divide-y divide-zinc-100 dark:divide-zinc-900">
          {toolCalls.map((tc, idx) => {
            const isOpen = !!openSteps[idx];
            return (
              <div key={`${tc.tool_name}-${idx}`}>
                <button
                  onClick={() => toggleStep(idx)}
                  className="w-full flex items-center justify-between px-3.5 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    )}
                    <span className="font-mono text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {tc.step}. {tc.tool_name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 ml-2 shrink-0">
                    {tc.output_summary && (
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate max-w-[200px]">
                        {tc.output_summary}
                      </span>
                    )}
                    {tc.duration_ms != null && (
                      <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                        {tc.duration_ms}ms
                      </span>
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-3.5 pb-3 pt-1 bg-zinc-50 dark:bg-zinc-900/30 space-y-2">
                    <pre className="p-2 rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-950 text-zinc-300 overflow-x-auto text-[11px] font-mono">
                      {JSON.stringify({ arguments: tc.arguments, output: tc.output }, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
          {toolCalls.length === 0 && (
            <div className="px-3.5 py-4 text-xs text-zinc-500">
              Run the agent to stream live SQL tool invocations and timings.
            </div>
          )}
        </div>
      </div>

      {/* Critic Loop Verification Panel */}
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between bg-zinc-50 dark:bg-zinc-900/60">
          <span className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            CRITIC VERIFICATION (MEDIA BUYER &harr; AUDITOR)
          </span>
          {auditorCritiques.length > 0 && (
            <span
              className={`font-mono text-[11px] px-2 py-0.5 rounded ${
                auditorCritiques[auditorCritiques.length - 1].approved
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                  : "bg-rose-500/15 text-rose-600 dark:text-rose-300"
              }`}
            >
              {auditorCritiques[auditorCritiques.length - 1].approved ? "APPROVED" : "REJECTED"}
            </span>
          )}
        </div>

        <div className="p-3.5 space-y-2.5 text-xs">
          {draftPlan ? (
            <>
              <div className="flex items-center justify-between font-mono text-[11px] text-zinc-600 dark:text-zinc-300 pb-2 border-b border-zinc-100 dark:border-zinc-900">
                <span>
                  DRAFT: <strong>${draftTotal.toLocaleString()}</strong> ({(draftPlan.allocations || []).length} slices)
                </span>
                <span>&rarr;</span>
                <span>
                  FINAL: <strong>${finalTotal.toLocaleString()}</strong> ({hasRevision ? "revised" : "unchanged"})
                </span>
              </div>

              {auditorCritiques.map((c, idx) => (
                <div
                  key={idx}
                  className={`rounded border p-2.5 ${
                    c.approved
                      ? "border-emerald-500/25 bg-emerald-500/5"
                      : "border-rose-500/30 bg-rose-500/5"
                  }`}
                >
                  <div className="font-mono text-[11px] font-semibold mb-1 text-zinc-800 dark:text-zinc-100">
                    Round {c.round || idx + 1}: {c.approved ? "PASSED" : "VIOLATIONS DETECTED"}
                  </div>
                  {c.violations?.length > 0 ? (
                    <ul className="list-disc list-inside space-y-0.5 text-rose-700 dark:text-rose-300">
                      {c.violations.map((v, i) => (
                        <li key={i}>{v}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-emerald-700 dark:text-emerald-300">
                      Budget conservation, guardrails, confidence tiers, and saturation limits verified.
                    </p>
                  )}
                  {c.required_adjustments?.length > 0 && (
                    <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                      <span className="font-mono font-semibold">Action:</span> {c.required_adjustments.join(" ")}
                    </p>
                  )}
                </div>
              ))}
            </>
          ) : (
            <p className="text-zinc-500">Waiting for Media Buyer draft and Auditor critique.</p>
          )}
        </div>
      </div>
    </div>
  );
}
