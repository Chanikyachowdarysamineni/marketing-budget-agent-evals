import React from "react";
import { X, History, CheckCircle2, XCircle } from "lucide-react";

export default function HistoryPanel({
  isOpen,
  onClose,
  runs = [],
  selectedRunId,
  onSelectRun,
}) {
  if (!isOpen) return null;

  return (
    <aside className="w-80 shrink-0 border-l border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-col h-full">
      <div className="h-12 px-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100">
          <History className="w-3.5 h-3.5 text-zinc-500" />
          RUN HISTORY ({runs.length})
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-500"
          title="Close history"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {runs.length === 0 ? (
          <div className="text-xs text-zinc-500 py-6 text-center">
            No persisted runs yet for this campaign. Run the agent or trigger via API key.
          </div>
        ) : (
          runs.map((r) => {
            const active = r.run_id === selectedRunId;
            const isWeb = r.triggered_by === "web_ui";
            return (
              <button
                key={r.run_id}
                onClick={() => onSelectRun(r.run_id)}
                className={`w-full text-left rounded-lg border p-3 text-xs transition ${
                  active
                    ? "border-zinc-900 dark:border-zinc-400 bg-zinc-100 dark:bg-zinc-900"
                    : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                      isWeb
                        ? "border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
                        : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {isWeb ? "Web UI" : `API Key: ${r.triggered_by}`}
                  </span>
                  {r.auditor_approved ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  )}
                </div>

                <div className="mt-2 font-mono text-[11px] text-zinc-900 dark:text-zinc-100 tabular-nums flex items-center justify-between">
                  <span>Alloc ${Number(r.allocated_spend).toLocaleString()}</span>
                  <span className="text-zinc-500">Res ${Number(r.unallocated_budget).toLocaleString()}</span>
                </div>

                <div className="mt-1 font-mono text-[10px] text-zinc-500 flex items-center justify-between">
                  <span>{r.run_id.slice(0, 8)}</span>
                  <span>{r.created_at}</span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
}
