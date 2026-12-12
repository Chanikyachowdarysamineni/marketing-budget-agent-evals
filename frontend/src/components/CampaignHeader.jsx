import React from "react";
import { Play, RotateCw, Radio } from "lucide-react";

const PHASES = [
  { key: "get_client_brief", label: "Brief" },
  { key: "query_performance", label: "Perf" },
  { key: "inspect_creative_details", label: "Creative" },
  { key: "validate_and_simulate_plan", label: "Simulate" },
  { key: "auditor", label: "Audit" },
  { key: "done", label: "Final" },
];

export default function CampaignHeader({
  brief,
  scenarios = [],
  onRunAgent,
  onLoadSavedTrace,
  isStreaming,
  hasSavedTrace,
  agentPhase,
  completedSteps = [],
  elapsedMs,
}) {
  if (!brief) return null;

  return (
    <div className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {brief.campaign_id}
            </span>
            <span className="text-zinc-400">/</span>
            <h1 className="text-base font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              {brief.client_name}
            </h1>
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400">
              {brief.industry}
            </span>
            {scenarios.map((sc) => (
              <span
                key={sc}
                className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20"
              >
                {sc}
              </span>
            ))}
          </div>

          {/* Inline Dense Spec Strip */}
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
            <span>
              BUDGET <strong className="text-zinc-900 dark:text-zinc-100">${Number(brief.total_budget).toLocaleString()}</strong>
            </span>
            <span>
              KPI <strong className="text-zinc-900 dark:text-zinc-100">{brief.primary_kpi} &le; ${Number(brief.primary_target).toFixed(2)}</strong>
            </span>
            <span>
              GUARDRAIL <strong className="text-zinc-900 dark:text-zinc-100">{brief.guardrail_metric} &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%</strong>
            </span>
            <span>
              LAG <strong className="text-zinc-900 dark:text-zinc-100">{brief.attribution_lag_days}d</strong>
            </span>
            <span>
              MARKETS <strong className="text-zinc-900 dark:text-zinc-100">{(brief.target_markets || []).join(",")}</strong>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onLoadSavedTrace}
            disabled={!hasSavedTrace || isStreaming}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 disabled:opacity-40 transition"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Reload Trace
          </button>
          <button
            onClick={onRunAgent}
            disabled={isStreaming}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-white disabled:opacity-60 transition"
          >
            {isStreaming ? (
              <Radio className="w-3.5 h-3.5 animate-pulse text-emerald-500" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            {isStreaming ? "Executing..." : "Run Agent"}
          </button>
        </div>
      </div>

      {/* Real-Time Pipeline Status Strip */}
      <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-900 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {PHASES.map((ph, idx) => {
            const done = completedSteps.includes(ph.key);
            const active = isStreaming && agentPhase?.activeStep === ph.key;
            return (
              <React.Fragment key={ph.key}>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-mono border transition ${
                    active
                      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300"
                      : done
                      ? "border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                      : "border-zinc-200 dark:border-zinc-800/80 text-zinc-400 dark:text-zinc-600"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      active ? "bg-emerald-400 animate-ping" : done ? "bg-emerald-500" : "bg-zinc-500/40"
                    }`}
                  />
                  {ph.label}
                </span>
                {idx < PHASES.length - 1 && <span className="text-zinc-400 dark:text-zinc-700 text-xs">&rarr;</span>}
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
          {agentPhase?.message && (
            <span className="truncate max-w-md text-zinc-600 dark:text-zinc-300">
              {agentPhase.message}
            </span>
          )}
          {elapsedMs != null && (
            <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              {elapsedMs.toFixed(0)}ms
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
