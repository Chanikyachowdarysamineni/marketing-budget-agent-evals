import React, { useEffect, useState, useCallback } from "react";
import { Search, Sun, Moon } from "lucide-react";
import CampaignHeader from "./components/CampaignHeader.jsx";
import AgentStreamLog from "./components/AgentStreamLog.jsx";
import AllocationView from "./components/AllocationView.jsx";
import WhatIfChat from "./components/WhatIfChat.jsx";
import EvalDashboard from "./components/EvalDashboard.jsx";

export default function App() {
  const [dark, setDark] = useState(true);
  const [activeTab, setActiveTab] = useState("studio");
  const [campaigns, setCampaigns] = useState([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("CAMP_001");

  const [details, setDetails] = useState(null);
  const [streamLog, setStreamLog] = useState([]);
  const [toolCalls, setToolCalls] = useState([]);
  const [draftPlan, setDraftPlan] = useState(null);
  const [auditorCritiques, setAuditorCritiques] = useState([]);
  const [activePlan, setActivePlan] = useState(null);
  const [activeSimulation, setActiveSimulation] = useState(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [agentPhase, setAgentPhase] = useState(null);
  const [completedSteps, setCompletedSteps] = useState([]);
  const [elapsedMs, setElapsedMs] = useState(null);

  const [evalData, setEvalData] = useState(null);
  const [baselineData, setBaselineData] = useState(null);
  const [isRunningEvals, setIsRunningEvals] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const fetchCampaigns = useCallback(async () => {
    const resp = await fetch("/api/campaigns");
    const data = await resp.json();
    setCampaigns(data.campaigns || []);
  }, []);

  const fetchEvals = useCallback(async () => {
    const resp = await fetch("/api/evals");
    const data = await resp.json();
    setEvalData(data.evals || null);
    setBaselineData(data.baseline || null);
  }, []);

  const loadCampaignDetails = useCallback(async (cid) => {
    const resp = await fetch(`/api/campaigns/${cid}/details`);
    const data = await resp.json();
    setDetails(data);
    setStreamLog([]);
    setAgentPhase(null);
    setElapsedMs(null);

    if (data.trace) {
      const tcs = data.trace.tool_calls || [];
      setToolCalls(tcs);
      setDraftPlan(data.trace.draft_plan || null);
      setAuditorCritiques(
        data.trace.auditor_history?.length
          ? data.trace.auditor_history
          : data.trace.auditor_critique
          ? [data.trace.auditor_critique]
          : []
      );
      setActivePlan(data.trace.final_plan || null);
      setActiveSimulation(data.simulation || null);
      setCompletedSteps([...tcs.map((t) => t.tool_name), "auditor", "done"]);
    } else {
      setToolCalls([]);
      setDraftPlan(null);
      setAuditorCritiques([]);
      setActivePlan(null);
      setActiveSimulation(null);
      setCompletedSteps([]);
    }
  }, []);

  useEffect(() => {
    fetchCampaigns();
    fetchEvals();
  }, [fetchCampaigns, fetchEvals]);

  useEffect(() => {
    if (selectedId) {
      loadCampaignDetails(selectedId);
    }
  }, [selectedId, loadCampaignDetails]);

  const handleRunAgentStream = async () => {
    if (!selectedId || isStreaming) return;
    setIsStreaming(true);
    setStreamLog([]);
    setToolCalls([]);
    setDraftPlan(null);
    setAuditorCritiques([]);
    setActivePlan(null);
    setActiveSimulation(null);
    setCompletedSteps([]);
    setElapsedMs(0);
    setAgentPhase({ activeStep: "get_client_brief", message: "Starting agent execution..." });

    try {
      const resp = await fetch(`/api/campaigns/${selectedId}/run`, { method: "POST" });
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
          if (parsed.elapsed_ms != null) setElapsedMs(parsed.elapsed_ms);

          if (eventName === "agent_phase") {
            setAgentPhase({
              activeStep: parsed.phase === "auditor" ? "auditor" : "get_client_brief",
              message: parsed.message,
            });
            setStreamLog((prev) => [
              ...prev,
              {
                elapsed_ms: parsed.elapsed_ms,
                kind: "phase",
                tag: parsed.phase,
                text: parsed.message,
              },
            ]);
          } else if (eventName === "tool_call") {
            setToolCalls((prev) => [...prev, parsed]);
            setCompletedSteps((prev) => [...new Set([...prev, parsed.tool_name])]);
            setAgentPhase({
              activeStep: parsed.tool_name,
              message: `${parsed.tool_name} (${parsed.duration_ms ?? 0}ms)`,
            });
            setStreamLog((prev) => [
              ...prev,
              {
                elapsed_ms: parsed.elapsed_ms,
                kind: "tool",
                tag: `tool:${parsed.step}`,
                text: `${parsed.tool_name} -> ${parsed.output_summary}`,
              },
            ]);
          } else if (eventName === "draft_plan") {
            setDraftPlan(parsed);
            setStreamLog((prev) => [
              ...prev,
              {
                elapsed_ms: parsed.elapsed_ms,
                kind: "phase",
                tag: "draft",
                text: `Media Buyer drafted ${(parsed.allocations || []).length} slices`,
              },
            ]);
          } else if (eventName === "auditor_critique") {
            setAuditorCritiques((prev) => [...prev, parsed]);
            setCompletedSteps((prev) => [...new Set([...prev, "auditor"])]);
            setStreamLog((prev) => [
              ...prev,
              {
                elapsed_ms: parsed.elapsed_ms,
                kind: "auditor",
                ok: parsed.approved,
                tag: `audit:r${parsed.round}`,
                text: parsed.approved
                  ? "Approved — all constraints satisfied"
                  : `Rejected — ${(parsed.violations || []).join("; ")}`,
              },
            ]);
          } else if (eventName === "final_plan") {
            setActivePlan(parsed.final_plan);
            setActiveSimulation(parsed.simulation);
            setCompletedSteps((prev) => [...new Set([...prev, "done"])]);
            setAgentPhase({ activeStep: "done", message: "Plan finalized and validated" });
            await fetchCampaigns();
          }
        }
      }
    } finally {
      setIsStreaming(false);
    }
  };

  const handleRunAllEvals = async () => {
    setIsRunningEvals(true);
    try {
      const resp = await fetch("/api/evals/run", { method: "POST" });
      const data = await resp.json();
      setEvalData(data.evals);
      setBaselineData(data.baseline);
      await fetchCampaigns();
    } finally {
      setIsRunningEvals(false);
    }
  };

  const filteredCampaigns = campaigns.filter(
    (c) =>
      c.campaign_id.toLowerCase().includes(search.toLowerCase()) ||
      c.client_name.toLowerCase().includes(search.toLowerCase()) ||
      c.industry.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen flex bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex flex-col h-screen sticky top-0">
        <div className="px-3.5 py-3 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold tracking-tight">ADSPEND // WORKBENCH</span>
            <span className="font-mono text-[10px] text-zinc-500">v2.0</span>
          </div>
          <div className="mt-2.5 relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter campaigns..."
              className="w-full pl-8 pr-2.5 py-1 rounded text-xs border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 focus:outline-none focus:border-zinc-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {filteredCampaigns.map((c) => {
            const isSelected = c.campaign_id === selectedId && activeTab === "studio";
            const dotColor =
              c.eval_passed === true
                ? "bg-emerald-500"
                : c.eval_passed === false
                ? "bg-rose-500"
                : "bg-zinc-500";
            return (
              <button
                key={c.campaign_id}
                onClick={() => {
                  setSelectedId(c.campaign_id);
                  setActiveTab("studio");
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition flex items-center justify-between ${
                  isSelected
                    ? "bg-zinc-900 text-white dark:bg-zinc-800 dark:text-white"
                    : "hover:bg-zinc-100 dark:hover:bg-zinc-900/70 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[11px]">{c.campaign_id}</span>
                    <span className="text-[10px] opacity-65 truncate">{c.client_name}</span>
                  </div>
                </div>
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Pane */}
      <main className="flex-1 min-w-0 flex flex-col">
        <header className="h-11 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setActiveTab("studio")}
              className={`px-3 py-1 rounded text-xs font-medium transition ${
                activeTab === "studio"
                  ? "bg-zinc-900 text-white dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              Decision Studio
            </button>
            <button
              onClick={() => setActiveTab("evals")}
              className={`px-3 py-1 rounded text-xs font-medium transition ${
                activeTab === "evals"
                  ? "bg-zinc-900 text-white dark:bg-zinc-800 dark:text-white"
                  : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              Eval Benchmark (30)
            </button>
          </div>

          <button
            onClick={() => setDark((d) => !d)}
            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition"
            title="Toggle theme"
          >
            {dark ? <Sun className="w-3.5 h-3.5 text-zinc-400" /> : <Moon className="w-3.5 h-3.5 text-zinc-700" />}
          </button>
        </header>

        {activeTab === "studio" ? (
          <>
            <CampaignHeader
              brief={details?.brief}
              scenarios={details?.scenarios || []}
              onRunAgent={handleRunAgentStream}
              onLoadSavedTrace={() => loadCampaignDetails(selectedId)}
              isStreaming={isStreaming}
              hasSavedTrace={!!details?.trace}
              agentPhase={agentPhase}
              completedSteps={completedSteps}
              elapsedMs={elapsedMs}
            />

            <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              <div className="xl:col-span-5">
                <AgentStreamLog
                  streamLog={streamLog}
                  toolCalls={toolCalls}
                  draftPlan={draftPlan}
                  finalPlan={activePlan}
                  auditorCritiques={auditorCritiques}
                  performance={details?.performance || []}
                  simulation={activeSimulation}
                  isStreaming={isStreaming}
                />
              </div>

              <div className="xl:col-span-7 space-y-4">
                <AllocationView
                  plan={activePlan}
                  simulation={activeSimulation}
                  brief={details?.brief}
                  performance={details?.performance || []}
                />
                <WhatIfChat
                  campaignId={selectedId}
                  currentPlan={activePlan}
                  onApplyUpdatedPlan={(updated, sim) => {
                    setActivePlan(updated);
                    if (sim) setActiveSimulation(sim);
                  }}
                  onResetPlan={() => loadCampaignDetails(selectedId)}
                />
              </div>
            </div>
          </>
        ) : (
          <div className="p-5">
            <EvalDashboard
              evalData={evalData}
              baselineData={baselineData}
              onSelectCampaign={(cid) => {
                setSelectedId(cid);
                setActiveTab("studio");
              }}
              onRunAllEvals={handleRunAllEvals}
              isRunningEvals={isRunningEvals}
            />
          </div>
        )}
      </main>
    </div>
  );
}
