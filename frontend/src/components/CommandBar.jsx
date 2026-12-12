import React, { useEffect, useRef } from "react";
import { ArrowUp, Loader2, Sparkles } from "lucide-react";

export const WELCOME_STARTERS = [
  {
    title: "Catch a guardrail breach",
    prompt: "Audit the e-commerce campaign with a return-rate spike",
  },
  {
    title: "Handle attribution lag",
    prompt: "Allocate budget for Bramble & Oak and check attribution lag",
  },
  {
    title: "Hold reserve on weak ads",
    prompt: "Find a campaign with zero valid ads and hold reserve",
  },
  {
    title: "Portfolio overview",
    prompt: "Summarize all 30 campaigns across the portfolio",
  },
];

const FOLLOWUP_CHIPS = [
  "What if the lagging market matures at a $20 CPA?",
  "Why wasn't the highest-click ad funded?",
  "Re-simulate with +20% budget",
];

export default function CommandBar({
  prompt,
  setPrompt,
  onSubmit,
  isStreaming,
  centered = false,
  hasActiveCampaign = false,
}) {
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (!prompt.trim() || isStreaming) return;
    onSubmit(prompt.trim());
    setPrompt("");
  };

  return (
    <div className="space-y-3 w-full">
      {!centered && hasActiveCampaign && (
        <div className="flex flex-wrap items-center gap-1.5">
          {FOLLOWUP_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={isStreaming}
              onClick={() => onSubmit(chip)}
              className="text-xs px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-emerald-500/50 text-slate-600 dark:text-slate-300 disabled:opacity-40 transition"
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={handleFormSubmit}
        className={`relative flex items-center gap-2.5 rounded-2xl border border-slate-300/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-4 shadow-sm focus-within:border-emerald-500/70 focus-within:ring-2 focus-within:ring-emerald-500/15 transition ${
          centered ? "py-3.5 shadow-lg shadow-slate-950/10" : "py-2.5"
        }`}
      >
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={
            hasActiveCampaign
              ? 'Ask a follow-up (e.g. "What if Market 3 matures at $20?") or switch campaigns...'
              : 'Ask about any campaign, guardrail check, or budget question...'
          }
          className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
        />
        <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-500">
          ⌘K
        </kbd>
        <button
          type="submit"
          disabled={!prompt.trim() || isStreaming}
          title="Send message"
          className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 disabled:opacity-35 transition shrink-0"
        >
          {isStreaming ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUp className="w-4 h-4" />}
        </button>
      </form>

      {centered && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
          {WELCOME_STARTERS.map((item) => (
            <button
              key={item.prompt}
              type="button"
              disabled={isStreaming}
              onClick={() => onSubmit(item.prompt)}
              className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 hover:border-emerald-500/50 hover:bg-slate-50 dark:hover:bg-slate-900 p-3.5 transition group"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                {item.title}
              </div>
              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{item.prompt}</div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
