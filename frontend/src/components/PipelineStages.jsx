import React, { useState } from "react";
import { ChevronDown, ChevronRight, Check, Loader2, ShieldAlert, CheckCircle2 } from "lucide-react";

const STAGES = [
  { id: 1, label: "Intent & Brief Lock" },
  { id: 2, label: "Deterministic SQL/Math Tools" },
  { id: 3, label: "Media Buyer vs. Guardrail Auditor" },
  { id: 4, label: "Validated Plan" },
];

export default function PipelineStages({
  activeStage = 0,
  completedStages = [],
  isStreaming = false,
  phaseMessage = null,
  elapsedMs = null,
  toolCalls = [],
  draftPlan = null,
  finalPlan = null,
  auditorCritiques = [],
  messages = [],
}) {
  const [openTool, setOpenTool] = useState({});
  const toggle = (i) => setOpenTool((prev) => ({ ...prev, [i]: !prev[i] }));

  const draftTotal = (draftPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const finalTotal = (finalPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const lastCritique = auditorCritiques.length > 0 ? auditorCritiques[auditorCritiques.length - 1] : null;

  return (
    <div className="space-y-4">
      {/* 4-Stage Horizontal Pipeline Stepper */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Live Multi-Agent Pipeline
          </span>
          <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums">
            {isStreaming && phaseMessage && (
              <span className="text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" />
                {phaseMessage}
              </span>
            )}
            {elapsedMs != null && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                {elapsedMs.toFixed(0)}ms
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {STAGES.map((st) => {
            const done = completedStages.includes(st.id);
            const active = isStreaming && activeStage === st.id;
            return (
              <div
                key={st.id}
                className={`rounded-lg border px-3 py-2 text-xs transition-all ${
                  active
                    ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : done
                    ? "border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100"
                    : "border-slate-200 dark:border-slate-800/80 text-slate-400 dark:text-slate-600"
                }`}
              >
                <div className="flex items-center gap-1.5 font-mono text-[10px] mb-0.5">
                  {active ? (
                    <Loader2 className="w-3 h-3 animate-spin text-emerald-500" />
                  ) : done ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500/40" />
                  )}
                  STAGE {st.id}
                </div>
                <div className="font-medium leading-snug">{st.label}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Media Buyer vs. Guardrail Auditor Critic Card */}
      {(draftPlan || auditorCritiques.length > 0) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Media Buyer &harr; Guardrail Auditor Debate
            </span>
            {lastCritique && (
              <span
                className={`inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded-full ${
                  lastCritique.approved
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                    : "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                }`}
              >
                {lastCritique.approved ? <CheckCircle2 className="w-3 h-3" /> : <ShieldAlert className="w-3 h-3" />}
                {lastCritique.approved ? "APPROVED" : "REVISING"}
              </span>
            )}
          </div>

          {draftPlan && (
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-600 dark:text-slate-300 pb-2 border-b border-slate-100 dark:border-slate-800 tabular-nums">
              <span>
                Draft: <strong>${draftTotal.toLocaleString()}</strong> ({(draftPlan.allocations || []).length} slices)
              </span>
              <span>&rarr;</span>
              <span>
                Final: <strong>${finalTotal.toLocaleString()}</strong>
              </span>
            </div>
          )}

          {auditorCritiques.map((c, idx) => (
            <div
              key={idx}
              className={`rounded-lg border p-2.5 text-xs ${
                c.approved
                  ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200"
                  : "border-amber-500/30 bg-amber-500/5 text-amber-800 dark:text-amber-200"
              }`}
            >
              <div className="font-mono text-[11px] font-semibold">
                Round {c.round || idx + 1}: {c.approved ? "PASSED" : "VIOLATIONS FLAGGED"}
              </div>
              {c.violations?.length > 0 ? (
                <ul className="mt-1 list-disc list-inside space-y-0.5 text-[11px]">
                  {c.violations.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              ) : (
                <div className="mt-0.5 text-[11px]">
                  Budget conservation, guardrails, saturation, and sample-size confidence verified.
                </div>
              )}
              {c.required_adjustments?.length > 0 && (
                <div className="mt-1 text-[11px] opacity-90">
                  <strong>Adjustment:</strong> {c.required_adjustments.join(" ")}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Conversational Interaction Log */}
      {messages.length > 0 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-2.5">
          <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Command &amp; What-If Transcript
          </div>
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`rounded-lg px-3 py-2 text-xs whitespace-pre-line ${
                  m.role === "user"
                    ? "bg-slate-900 text-white dark:bg-slate-800 ml-6"
                    : "bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 mr-4"
                }`}
              >
                <span className="font-mono text-[10px] uppercase opacity-60 block mb-0.5">{m.role}</span>
                {m.content}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Expandable Raw SQL/JSON Tool Trace */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-900">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Deterministic Tool Trace ({toolCalls.length})
          </span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {toolCalls.map((tc, idx) => {
            const isOpen = !!openTool[idx];
            return (
              <div key={`${tc.tool_name}-${idx}`}>
                <button
                  onClick={() => toggle(idx)}
                  className="w-full flex items-center justify-between px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {tc.step}. {tc.tool_name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 ml-2 shrink-0">
                    {tc.output_summary && (
                      <span className="text-[11px] text-slate-500 truncate max-w-[180px]">
                        {tc.output_summary}
                      </span>
                    )}
                    {tc.duration_ms != null && (
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {tc.duration_ms}ms
                      </span>
                    )}
                  </div>
                </button>
                {isOpen && (
                  <div className="px-4 pb-3 pt-1">
                    <pre className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-300 text-[11px] font-mono overflow-x-auto max-h-56">
                      {JSON.stringify({ arguments: tc.arguments, output: tc.output }, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
          {toolCalls.length === 0 && (
            <div className="px-4 py-4 text-xs text-slate-500">
              Issue a command above to stream live SQL/Python tool invocations.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
