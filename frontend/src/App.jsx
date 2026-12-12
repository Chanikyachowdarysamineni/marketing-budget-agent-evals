import React, { useEffect, useState, useCallback, useRef } from "react";
import { Search, Sun, Moon, ArrowUp, RotateCcw, History, Key } from "lucide-react";
import AgentTurn from "./components/AgentTurn.jsx";
import HistoryPanel from "./components/HistoryPanel.jsx";
import ApiKeysTab from "./components/ApiKeysTab.jsx";

const STARTER_PROMPTS = [
  "Run full budget allocation and guardrail audit",
  "Why wasn't the highest-click ad funded?",
  "What happens if Market 3 finishes maturing at a $22 CPA?",
  "Re-simulate with +20% budget",
];

const INTERNAL_HEADERS = { "X-Internal-UI": "true" };

export default function App() {
  const [dark, setDark] = useState(true);
  const [viewMode, setViewMode] = useState("agent"); // "agent" | "api_keys"
  const [historyOpen, setHistoryOpen] = useState(false);

  const [campaigns, setCampaigns] = useState([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("CAMP_001");
  const [details, setDetails] = useState(null);

  // Per-campaign conversation threads & persisted runs
  const [threads, setThreads] = useState({});
  const [activePlans, setActivePlans] = useState({});
  const [runHistories, setRunHistories] = useState({});
  const [snapshotRun, setSnapshotRun] = useState(null);

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);

  const bottomRef = useRef(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    fetch("/api/campaigns", { headers: INTERNAL_HEADERS })
      .then((r) => r.json())
      .then((d) => setCampaigns(d.campaigns || []));
  }, []);

  const loadCampaignContext = useCallback(async (cid) => {
    const [detResp, histResp] = await Promise.all([
      fetch(`/api/campaigns/${cid}/details`, { headers: INTERNAL_HEADERS }),
      fetch(`/api/campaigns/${cid}/history`, { headers: INTERNAL_HEADERS }),
    ]);
    const detData = await detResp.json();
    const histData = await histResp.json();

    setDetails(detData);
    setRunHistories((prev) => ({ ...prev, [cid]: histData.runs || [] }));

    // Rehydrate persisted chat_messages on load/switch
    const hydrated = (histData.chat_messages || []).map((m) =>
      m.role === "user"
        ? { role: "user", text: m.content }
        : {
            role: "agent",
            streaming: false,
            phaseMessage: null,
            elapsedMs: null,
            toolCalls: [],
            draftPlan: null,
            auditorCritiques: [],
            finalPlan: null,
            updatedPlan: m.updated_allocation || null,
            simulation: null,
            reply: m.content,
          }
    );
    setThreads((prev) => ({ ...prev, [cid]: hydrated }));

    const latestAlloc = [...(histData.chat_messages || [])]
      .reverse()
      .find((m) => m.updated_allocation)?.updated_allocation;
    if (latestAlloc) {
      setActivePlans((prev) => ({ ...prev, [cid]: latestAlloc }));
    } else if (detData.trace?.final_plan) {
      setActivePlans((prev) => ({ ...prev, [cid]: detData.trace.final_plan }));
    }
  }, []);

  useEffect(() => {
    if (selectedId) {
      setSnapshotRun(null);
      loadCampaignContext(selectedId);
    }
  }, [selectedId, loadCampaignContext]);

  const currentThread = threads[selectedId] || [];
  const currentRuns = runHistories[selectedId] || [];

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [currentThread.length, isStreaming]);

  const updateLastAgentTurn = (cid, updater) => {
    setThreads((prev) => {
      const list = [...(prev[cid] || [])];
      const idx = list.length - 1;
      if (idx >= 0 && list[idx].role === "agent") {
        list[idx] = updater(list[idx]);
      }
      return { ...prev, [cid]: list };
    });
  };

  const handleSelectHistoricalRun = async (runId) => {
    const resp = await fetch(`/api/runs/${runId}`, { headers: INTERNAL_HEADERS });
    const data = await resp.json();
    setSnapshotRun({
      run: data.run,
      turn: {
        role: "agent",
        streaming: false,
        phaseMessage: null,
        elapsedMs: null,
        toolCalls: data.run.tool_trace || [],
        draftPlan: data.run.draft_plan || null,
        auditorCritiques: data.run.auditor_critique ? [data.run.auditor_critique] : [],
        finalPlan: data.run.final_plan,
        updatedPlan: null,
        simulation: data.simulation,
        reply: null,
      },
    });
    setViewMode("agent");
  };

  const handleSend = async (promptText) => {
    const message = (promptText ?? input).trim();
    if (!message || !selectedId || isStreaming) return;

    setSnapshotRun(null);
    const cid = selectedId;
    setInput("");
    setIsStreaming(true);

    const newAgentTurn = {
      role: "agent",
      streaming: true,
      phaseMessage: "Connecting to agent...",
      elapsedMs: 0,
      toolCalls: [],
      draftPlan: null,
      auditorCritiques: [],
      finalPlan: null,
      updatedPlan: null,
      simulation: null,
      reply: null,
    };

    setThreads((prev) => ({
      ...prev,
      [cid]: [...(prev[cid] || []), { role: "user", text: message }, newAgentTurn],
    }));

    try {
      const resp = await fetch(`/api/campaigns/${cid}/interact`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERNAL_HEADERS,
        },
        body: JSON.stringify({ message, current_plan: activePlans[cid] || null }),
      });

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() || "";

        for (const block of blocks) {
          let eventName = "message";
          let dataStr = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const parsed = JSON.parse(dataStr);

          if (eventName === "agent_phase") {
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              phaseMessage: parsed.message,
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          } else if (eventName === "tool_call") {
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              toolCalls: [...t.toolCalls, parsed],
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          } else if (eventName === "draft_plan") {
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              draftPlan: parsed,
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          } else if (eventName === "auditor_critique") {
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              auditorCritiques: [...t.auditorCritiques, parsed],
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          } else if (eventName === "final_plan") {
            setActivePlans((prev) => ({ ...prev, [cid]: parsed.final_plan }));
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              finalPlan: parsed.final_plan,
              simulation: parsed.simulation,
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
            // Refresh run history after persisted run
            fetch(`/api/campaigns/${cid}/history`, { headers: INTERNAL_HEADERS })
              .then((r) => r.json())
              .then((h) => setRunHistories((prev) => ({ ...prev, [cid]: h.runs || [] })));
          } else if (eventName === "assistant_reply") {
            if (parsed.updated_plan) {
              setActivePlans((prev) => ({ ...prev, [cid]: parsed.updated_plan }));
            }
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              reply: parsed.reply,
              updatedPlan: parsed.updated_plan,
              simulation: parsed.simulation,
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          } else if (eventName === "done") {
            updateLastAgentTurn(cid, (t) => ({
              ...t,
              streaming: false,
              phaseMessage: null,
              elapsedMs: parsed.elapsed_ms ?? t.elapsedMs,
            }));
          }
        }
      }
    } catch (err) {
      updateLastAgentTurn(cid, (t) => ({
        ...t,
        streaming: false,
        reply: `Request failed: ${err.message}`,
      }));
    } finally {
      updateLastAgentTurn(cid, (t) => ({ ...t, streaming: false }));
      setIsStreaming(false);
    }
  };

  const filteredCampaigns = campaigns.filter(
    (c) =>
      c.campaign_id.toLowerCase().includes(search.toLowerCase()) ||
      c.client_name.toLowerCase().includes(search.toLowerCase())
  );

  const brief = details?.brief;

  return (
    <div className="h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 overflow-hidden">
      {/* Compact Left Context Sidebar */}
      <aside className="w-60 shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-col">
        <div className="p-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="font-mono text-xs font-bold tracking-tight">BUDGET AGENT</div>
          <div className="mt-2 relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Switch campaign..."
              className="w-full pl-8 pr-2.5 py-1 rounded text-xs border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 focus:outline-none focus:border-zinc-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {filteredCampaigns.map((c) => {
            const active = c.campaign_id === selectedId && viewMode === "agent";
            return (
              <button
                key={c.campaign_id}
                onClick={() => {
                  setSelectedId(c.campaign_id);
                  setViewMode("agent");
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition flex items-center justify-between ${
                  active
                    ? "bg-zinc-900 text-white dark:bg-zinc-800"
                    : "hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <span className="truncate">
                  <span className="font-mono text-[11px] font-semibold mr-1.5">{c.campaign_id}</span>
                  <span className="text-[11px] opacity-75">{c.client_name}</span>
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Minimal Active Context & Navigation Strip */}
        <header className="h-12 px-5 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/80 backdrop-blur flex items-center justify-between gap-4 shrink-0">
          {brief ? (
            <div className="flex items-center gap-3 text-xs font-mono text-zinc-600 dark:text-zinc-400 truncate tabular-nums">
              <strong className="text-zinc-900 dark:text-zinc-100">{brief.campaign_id}</strong>
              <span className="font-sans font-medium text-zinc-800 dark:text-zinc-200">{brief.client_name}</span>
              <span>·</span>
              <span>${Number(brief.total_budget).toLocaleString()}</span>
              <span>·</span>
              <span>{brief.guardrail_metric} &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%</span>
              <span>·</span>
              <span>{brief.attribution_lag_days}d lag</span>
            </div>
          ) : (
            <div className="text-xs text-zinc-500">Loading campaign context...</div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => setViewMode("agent")}
              className={`px-2.5 py-1 rounded text-xs font-medium transition ${
                viewMode === "agent"
                  ? "bg-zinc-900 text-white dark:bg-zinc-800"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              Agent
            </button>
            <button
              onClick={() => setViewMode("api_keys")}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition ${
                viewMode === "api_keys"
                  ? "bg-zinc-900 text-white dark:bg-zinc-800"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              <Key className="w-3 h-3" />
              Developer API
            </button>
            {viewMode === "agent" && (
              <button
                onClick={() => setHistoryOpen((o) => !o)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border transition ${
                  historyOpen
                    ? "border-zinc-900 dark:border-zinc-400 text-zinc-900 dark:text-zinc-100"
                    : "border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                <History className="w-3 h-3" />
                Run History ({currentRuns.length})
              </button>
            )}
            <button
              onClick={() => {
                setSnapshotRun(null);
                setThreads((prev) => ({ ...prev, [selectedId]: [] }));
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              title="Clear current display thread"
            >
              <RotateCcw className="w-3 h-3" />
              New Chat
            </button>
            <button
              onClick={() => setDark((d) => !d)}
              className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900"
              title="Toggle theme"
            >
              {dark ? <Sun className="w-3.5 h-3.5 text-zinc-400" /> : <Moon className="w-3.5 h-3.5 text-zinc-700" />}
            </button>
          </div>
        </header>

        {viewMode === "api_keys" ? (
          <ApiKeysTab selectedCampaignId={selectedId} />
        ) : (
          <div className="flex-1 flex min-h-0">
            <div className="flex-1 flex flex-col min-w-0">
              {/* Historical Snapshot Banner */}
              {snapshotRun && (
                <div className="px-5 py-2 border-b border-amber-500/30 bg-amber-500/10 flex items-center justify-between text-xs">
                  <span className="font-mono text-amber-700 dark:text-amber-300">
                    Viewing Historical Snapshot · {snapshotRun.run.run_id.slice(0, 8)} · Triggered by{" "}
                    <strong>{snapshotRun.run.triggered_by}</strong> ({snapshotRun.run.created_at})
                  </span>
                  <button
                    onClick={() => setSnapshotRun(null)}
                    className="px-2.5 py-0.5 rounded bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-semibold"
                  >
                    Return to Live Thread
                  </button>
                </div>
              )}

              {/* Scrollable Thread */}
              <div className="flex-1 overflow-y-auto px-4 py-6">
                <div className="max-w-3xl mx-auto space-y-6">
                  {snapshotRun ? (
                    <AgentTurn turn={snapshotRun.turn} />
                  ) : currentThread.length === 0 ? (
                    <div className="pt-16 text-center space-y-5">
                      <div>
                        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                          {brief ? `${brief.client_name} (${brief.campaign_id})` : "Marketing Budget Agent"}
                        </h1>
                        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                          Ask the agent to allocate budget, inspect creative hooks, or run a what-if simulation.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-xl mx-auto text-left">
                        {STARTER_PROMPTS.map((sp) => (
                          <button
                            key={sp}
                            onClick={() => handleSend(sp)}
                            className="px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-400 dark:hover:border-zinc-600 text-xs text-zinc-700 dark:text-zinc-300 transition"
                          >
                            {sp}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    currentThread.map((item, idx) =>
                      item.role === "user" ? (
                        <div key={idx} className="flex justify-end">
                          <div className="max-w-[80%] rounded-2xl px-4 py-2 text-sm bg-zinc-900 text-white dark:bg-zinc-800">
                            {item.text}
                          </div>
                        </div>
                      ) : (
                        <AgentTurn key={idx} turn={item} />
                      )
                    )
                  )}
                  <div ref={bottomRef} />
                </div>
              </div>

              {/* Sticky Prompt Composer */}
              {!snapshotRun && (
                <div className="px-4 pb-5 pt-2 shrink-0">
                  <div className="max-w-3xl mx-auto">
                    {currentThread.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {STARTER_PROMPTS.slice(1).map((qp) => (
                          <button
                            key={qp}
                            onClick={() => handleSend(qp)}
                            disabled={isStreaming}
                            className="font-mono text-[11px] px-2.5 py-0.5 rounded-full border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 disabled:opacity-40"
                          >
                            {qp}
                          </button>
                        ))}
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleSend();
                      }}
                      className="flex items-center gap-2 rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3.5 py-2 shadow-sm focus-within:border-zinc-500"
                    >
                      <input
                        type="text"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={`Message Budget Agent for ${selectedId}...`}
                        className="flex-1 bg-transparent text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={isStreaming || !input.trim()}
                        className="p-2 rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 disabled:opacity-30 transition"
                        title="Send"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                    </form>
                  </div>
                </div>
              )}
            </div>

            <HistoryPanel
              isOpen={historyOpen}
              onClose={() => setHistoryOpen(false)}
              runs={currentRuns}
              selectedRunId={snapshotRun?.run?.run_id}
              onSelectRun={handleSelectHistoricalRun}
            />
          </div>
        )}
      </div>
    </div>
  );
}
