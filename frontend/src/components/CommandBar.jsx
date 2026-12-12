import React, { useEffect, useRef } from "react";
import { Command, ArrowRight, Loader2, Sparkles } from "lucide-react";

const INTENT_CHIPS = [
  "Audit the e-commerce campaign with a return-rate spike",
  "Allocate budget for Bramble & Oak and check attribution lag",
  "Find a campaign with zero valid ads and hold reserve",
  "What if the lagging market matures at a $20 CPA?",
];

export default function CommandBar({
  prompt,
  setPrompt,
  onSubmit,
  isStreaming,
  switchToast,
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
  };

  return (
    <div className="space-y-2.5">
      <form
        onSubmit={handleFormSubmit}
        className="relative flex items-center gap-3 rounded-xl border border-slate-300/80 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/75 backdrop-blur-md px-4 py-2.5 shadow-lg shadow-slate-950/10 focus-within:border-emerald-500/60 transition"
      >
        <Command className="w-4 h-4 text-slate-400 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder='Ask naturally — e.g. "Review budget for CAMP_004", "Now check the SaaS download campaign", or "What if Market 3 matures at $21 CPA?"'
          className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
        />
        <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-500">
          ⌘K
        </kbd>
        <button
          type="submit"
          disabled={!prompt.trim() || isStreaming}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white disabled:opacity-40 transition shrink-0"
        >
          {isStreaming ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
          {isStreaming ? "Running" : "Execute"}
        </button>
      </form>

      {/* 4 Smart One-Click Intent Chips */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 mr-1">
          <Sparkles className="w-3 h-3 text-emerald-500" />
          INTENTS:
        </span>
        {INTENT_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => {
              setPrompt(chip);
              onSubmit(chip);
            }}
            disabled={isStreaming}
            className="text-xs px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-emerald-500/50 text-slate-700 dark:text-slate-300 disabled:opacity-40 transition"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Smooth Context-Switch Notification */}
      {switchToast && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2 transition-all">
          <span>
            Switched context to <strong>{switchToast.client_name}</strong> (
            <span className="font-mono">{switchToast.campaign_id}</span>) — {switchToast.switch_reason}
          </span>
          <span className="font-mono text-[10px] uppercase px-1.5 py-0.5 rounded bg-emerald-500/20">
            {switchToast.intent_type.replaceAll("_", " ")}
          </span>
        </div>
      )}
    </div>
  );
}
