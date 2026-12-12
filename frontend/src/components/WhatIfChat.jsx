import React, { useState } from "react";
import { Send, MessageSquare, RotateCcw } from "lucide-react";

const QUICK_PROMPTS = [
  "Simulate Market 3 maturing at $21 CPA",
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
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const sendMessage = async (text) => {
    const query = (text ?? input).trim();
    if (!query || !campaignId || loading) return;

    setMessages((prev) => [...prev, { role: "user", content: query }]);
    setInput("");
    setLoading(true);

    try {
      const resp = await fetch(`/api/campaigns/${campaignId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: query, current_plan: currentPlan }),
      });
      const data = await resp.json();
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.reply || "No response.",
          hasPreview: !!data.updated_plan,
        },
      ]);
      if (data.updated_plan && onApplyUpdatedPlan) {
        onApplyUpdatedPlan(data.updated_plan, data.simulation);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: `Error running simulation: ${err.message}` },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <MessageSquare className="w-4 h-4 text-indigo-500" />
          Interactive What-If Studio
        </div>
        {onResetPlan && (
          <button
            onClick={() => {
              setMessages([]);
              onResetPlan();
            }}
            className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Simulation
          </button>
        )}
      </div>

      {/* Quick Chips */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp}
            onClick={() => sendMessage(qp)}
            disabled={loading}
            className="text-xs px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/15 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition"
          >
            {qp}
          </button>
        ))}
      </div>

      {/* Conversation History */}
      {messages.length > 0 && (
        <div className="max-h-60 overflow-y-auto space-y-2 mb-3 pr-1">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`rounded-lg p-2.5 text-xs whitespace-pre-line ${
                m.role === "user"
                  ? "bg-indigo-600 text-white ml-8"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 mr-4"
              }`}
            >
              {m.content}
            </div>
          ))}
        </div>
      )}

      {/* Input Bar */}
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
          placeholder="Ask a what-if question (e.g., 'Force a $2,000 test on Ad 2')..."
          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 transition"
        >
          <Send className="w-3.5 h-3.5" />
          Simulate
        </button>
      </form>
    </div>
  );
}
