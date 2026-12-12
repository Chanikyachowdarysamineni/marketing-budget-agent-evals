import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldCheck,
  ShieldAlert,
  User,
} from "lucide-react";

const TOOL_LABELS = {
  get_client_brief: "Checked campaign brief & limits",
  query_performance: "Reviewed ad performance & attribution windows",
  inspect_creative_details: "Inspected ad copy & landing page hooks",
  validate_and_simulate_plan: "Simulated spend & diminishing returns",
};

function renderInlineFormatting(text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[12px] text-slate-800 dark:text-slate-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedMessage({ content }) {
  const lines = String(content || "").split("\n");
  return (
    <div className="space-y-1.5 text-[14px] leading-relaxed text-slate-800 dark:text-slate-200">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith("- ") || trimmed.startsWith("• ")) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="mt-2 w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span>{renderInlineFormatting(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineFormatting(trimmed)}</p>;
      })}
    </div>
  );
}

function AgentChecksDrawer({ toolCalls = [], auditorCritiques = [], draftPlan = null, finalPlan = null }) {
  const [open, setOpen] = useState(false);
  const [openRawIdx, setOpenRawIdx] = useState({});

  if (!toolCalls.length && !auditorCritiques.length) return null;

  const lastCritique = auditorCritiques.length ? auditorCritiques[auditorCritiques.length - 1] : null;
  const draftTotal = (draftPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const finalTotal = (finalPlan?.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);

  return (
    <div className="mt-2.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition"
      >
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        <span>
          {toolCalls.length} check{toolCalls.length === 1 ? "" : "s"} completed
          {lastCritique ? (lastCritique.approved ? " · Guardrail Auditor approved" : " · Auditor reviewed") : ""}
        </span>
      </button>

      {open && (
        <div className="mt-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-3 space-y-2.5 text-xs">
          {toolCalls.map((tc, idx) => {
            const rawOpen = !!openRawIdx[idx];
            return (
              <div key={`${tc.tool_name}-${idx}`} className="space-y-1">
                <button
                  type="button"
                  onClick={() => setOpenRawIdx((p) => ({ ...p, [idx]: !p[idx] }))}
                  className="w-full flex items-center justify-between gap-2 text-left hover:text-slate-950 dark:hover:text-white"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {TOOL_LABELS[tc.tool_name] || tc.tool_name}
                    </span>
                    {tc.output_summary && (
                      <span className="text-slate-500 truncate hidden sm:inline">— {tc.output_summary}</span>
                    )}
                  </span>
                  {tc.duration_ms != null && (
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                      {tc.duration_ms}ms
                    </span>
                  )}
                </button>
                {rawOpen && (
                  <pre className="p-2 rounded-lg bg-slate-950 text-slate-300 text-[11px] font-mono overflow-x-auto max-h-44">
                    {JSON.stringify({ arguments: tc.arguments, output: tc.output }, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}

          {lastCritique && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-start gap-2">
              {lastCritique.approved ? (
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              )}
              <div className="text-slate-600 dark:text-slate-300 space-y-0.5">
                <div className="font-medium text-slate-800 dark:text-slate-100">
                  Guardrail Auditor: {lastCritique.approved ? "Approved" : "Requested revisions"}
                  {draftPlan && finalPlan ? ` (Draft $${draftTotal.toLocaleString()} → Final $${finalTotal.toLocaleString()})` : ""}
                </div>
                {lastCritique.violations?.length > 0 ? (
                  <ul className="list-disc list-inside text-[11px] text-amber-600 dark:text-amber-300">
                    {lastCritique.violations.map((v, i) => (
                      <li key={i}>{v}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Verified budget limits, return/churn guardrails, diminishing-returns curve, and sample-size confidence.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AgentChatStream({
  messages = [],
  isStreaming = false,
  phaseMessage = null,
  liveToolCalls = [],
  liveAuditorCritiques = [],
  liveDraftPlan = null,
  livePlan = null,
}) {
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, isStreaming, liveToolCalls.length, phaseMessage]);

  return (
    <div className="space-y-6 pb-4">
      {messages.map((m, idx) => {
        const isUser = m.role === "user";
        const isLastAssistant = !isUser && idx === messages.length - 1;
        const turnTools = m.toolCalls || (isLastAssistant && !isStreaming ? liveToolCalls : []);
        const turnCritiques =
          m.auditorCritiques || (isLastAssistant && !isStreaming ? liveAuditorCritiques : []);
        const turnDraft = m.draftPlan || (isLastAssistant && !isStreaming ? liveDraftPlan : null);
        const turnFinal = m.updated_allocation || (isLastAssistant && !isStreaming ? livePlan : null);

        if (isUser) {
          return (
            <div key={m.message_id || idx} className="flex justify-end items-start gap-2.5">
              <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-slate-900 text-white dark:bg-slate-800 px-4 py-2.5 text-[14px] leading-relaxed shadow-sm">
                {m.content}
              </div>
              <div className="w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              </div>
            </div>
          );
        }

        return (
          <div key={m.message_id || idx} className="flex items-start gap-3">
            <div className="w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
              <Bot className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            </div>
            <div className="flex-1 min-w-0">
              <FormattedMessage content={m.content} />
              <AgentChecksDrawer
                toolCalls={turnTools}
                auditorCritiques={turnCritiques}
                draftPlan={turnDraft}
                finalPlan={turnFinal}
              />
            </div>
          </div>
        );
      })}

      {/* Live Real-Time Streaming Assistant Turn */}
      {isStreaming && (
        <div className="flex items-start gap-3">
          <div className="w-7 h-7 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 mt-0.5">
            <Loader2 className="w-3.5 h-3.5 text-emerald-500 animate-spin" />
          </div>
          <div className="flex-1 min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-4 py-3 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-800 dark:text-slate-100">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              {phaseMessage || "Thinking..."}
            </div>

            {liveToolCalls.length > 0 && (
              <div className="space-y-1 pt-1">
                {liveToolCalls.map((tc, i) => (
                  <div
                    key={`${tc.tool_name}-${i}`}
                    className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate">
                      <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      <span>{TOOL_LABELS[tc.tool_name] || tc.tool_name}</span>
                      {tc.output_summary && (
                        <span className="text-slate-400 dark:text-slate-500 truncate">— {tc.output_summary}</span>
                      )}
                    </span>
                    {tc.duration_ms != null && (
                      <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                        {tc.duration_ms}ms
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {liveAuditorCritiques.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 pt-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  Guardrail Auditor:{" "}
                  {liveAuditorCritiques[liveAuditorCritiques.length - 1].approved
                    ? "Verified & approved"
                    : "Reviewing adjustments..."}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
}
