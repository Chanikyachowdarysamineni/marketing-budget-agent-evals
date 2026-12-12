import React from "react";
import { Play, FolderOpen, ShieldCheck, Clock, DollarSign, Target, Loader2 } from "lucide-react";

export default function CampaignHeader({
  brief,
  scenarios = [],
  onRunAgent,
  onLoadSavedTrace,
  isStreaming,
  hasSavedTrace,
}) {
  if (!brief) return null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/25">
              {brief.campaign_id}
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 capitalize">
              {brief.industry.replace("_", " ")}
            </span>
            {scenarios.map((sc) => (
              <span
                key={sc}
                className="text-xs px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25"
              >
                {sc.replaceAll("_", " ")}
              </span>
            ))}
          </div>
          <h2 className="mt-2 text-xl font-semibold text-slate-900 dark:text-white">
            {brief.client_name}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Target Markets: {(brief.target_markets || []).join(", ")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onLoadSavedTrace}
            disabled={!hasSavedTrace || isStreaming}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 transition"
          >
            <FolderOpen className="w-4 h-4" />
            Load Saved Trace
          </button>
          <button
            onClick={onRunAgent}
            disabled={isStreaming}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm disabled:opacity-60 transition"
          >
            {isStreaming ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4" />
            )}
            {isStreaming ? "Streaming Critic Loop..." : "Run Live Agent"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <DollarSign className="w-3.5 h-3.5 text-emerald-500" />
            Total Budget
          </div>
          <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
            ${Number(brief.total_budget).toLocaleString()}
          </div>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Target className="w-3.5 h-3.5 text-indigo-500" />
            Primary KPI Target
          </div>
          <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white truncate">
            {brief.primary_kpi} &le; ${Number(brief.primary_target).toFixed(2)}
          </div>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-3.5 h-3.5 text-rose-500" />
            Guardrail Cap
          </div>
          <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">
            {brief.guardrail_metric} &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%
          </div>
        </div>

        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/60 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <Clock className="w-3.5 h-3.5 text-amber-500" />
            Attribution Lag Window
          </div>
          <div className="mt-1 text-lg font-bold text-slate-900 dark:text-white">
            {brief.attribution_lag_days} days
          </div>
        </div>
      </div>
    </div>
  );
}
