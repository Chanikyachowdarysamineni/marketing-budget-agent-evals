import React from "react";
import { X, History, CheckCircle2, XCircle } from "lucide-react";

export default function HistoryPanel({
  isOpen,
  onClose,
  runs = [],
  selectedRunId,
  onSelectRun,
  title = "Past Conversations & Runs",
}) {
  if (!isOpen) return null;

  return (
    <aside className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col h-full">
      <div className="h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
          <History className="w-3.5 h-3.5 text-slate-500" />
          {title} ({runs.length})
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-500"
          title="Close history"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {runs.length === 0 ? (
          <div className="text-xs text-slate-500 py-8 text-center px-3">
            No saved runs yet. Ask the assistant to analyze a campaign to save its session here.
          </div>
        ) : (
          runs.map((r) => {
            const active = r.run_id === selectedRunId;
            const isWeb = r.triggered_by === "web_ui";
            return (
              <button
                key={r.run_id}
                onClick={() => onSelectRun(r.run_id)}
                className={`w-full text-left rounded-xl border p-3 text-xs transition ${
                  active
                    ? "border-emerald-500/60 bg-emerald-500/10"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {r.client_name ? `${r.client_name} · ${r.campaign_id}` : r.campaign_id}
                  </span>
                  {r.auditor_approved ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  )}
                </div>

                <div className="mt-1.5 text-[11px] text-slate-700 dark:text-slate-300 tabular-nums flex items-center justify-between">
                  <span>Allocated ${Number(r.allocated_spend).toLocaleString()}</span>
                  <span className="text-slate-500">Reserve ${Number(r.unallocated_budget).toLocaleString()}</span>
                </div>

                <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900">
                    {isWeb ? "Chat UI" : `API: ${r.triggered_by}`}
                  </span>
                  <span className="font-mono">{r.created_at}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
