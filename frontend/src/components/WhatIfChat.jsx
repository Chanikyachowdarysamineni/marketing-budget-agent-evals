import React, { useState } from "react";
import { CornerDownLeft, RotateCcw } from "lucide-react";

const QUICK_PROMPTS = [
  "What happens if Market 3 finishes maturing at a $22 CPA?",
  "Why wasn't the highest-click ad funded?",
  "Re-simulate with +20% budget",
  "Force a $2,000 test on Ad 1",
];

export default function WhatIfChat({
  campaignId,
  currentPlan,
  onApplyUpdatedPlan,
  onResetPlan,
}) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);

  const sendMessage = async (text) => {
    const query = (text ?? input).trim();
    if (!query || !campaignId || loading) return;
    setInput("");
    setLoading(true);

    try {
      const resp = await fetch(`/api/campaigns/${campaignId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: query, current_plan: currentPlan }),
      });
      const data = await resp.json();
      setHistory((prev) => [
        ...prev,
        {
          query,
          reply: data.reply || "No response.",
          simulation: data.simulation,
          modified: !!data.updated_plan,
        },
      ]);
      if (data.updated_plan && onApplyUpdatedPlan) {
        onApplyUpdatedPlan(data.updated_plan, data.simulation);
      }
    } catch (err) {
      setHistory((prev) => [...prev, { query, reply: `Error: ${err.message}`, modified: false }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
      <div className="px-3.5 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between">
        <span className="font-mono text-xs font-semibold text-zinc-800 dark:text-zinc-200">
          WHAT-IF SIMULATOR &amp; OVERRIDE CONSOLE
        </span>
        {onResetPlan && (
          <button
            onClick={() => {
              setHistory([]);
              onResetPlan();
            }}
            className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        )}
      </div>

      <div className="p-3.5 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp}
              onClick={() => sendMessage(qp)}
              disabled={loading}
              className="font-mono text-[11px] px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:border-zinc-400 dark:hover:border-zinc-600 text-zinc-700 dark:text-zinc-300 transition"
            >
              {qp}
            </button>
          ))}
        </div>

        {history.length > 0 && (
          <div className="space-y-2 max-h-52 overflow-y-auto">
            {history.map((item, idx) => (
              <div
                key={idx}
                className="rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/40 p-2.5 text-xs space-y-1"
              >
                <div className="font-mono text-[11px] text-zinc-500">&gt; {item.query}</div>
                <div className="text-zinc-800 dark:text-zinc-200 whitespace-pre-line">{item.reply}</div>
              </div>
            ))}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Run a deterministic override or ask about an ad..."
            className="flex-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-40 transition"
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
            Simulate
          </button>
        </form>
      </div>
    </div>
  );
}
