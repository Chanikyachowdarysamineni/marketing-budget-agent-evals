import React, { useEffect, useState, useCallback } from "react";
import { Search, Sun, Moon, Layers, BarChart3, Activity } from "lucide-react";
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
  const [toolCalls, setToolCalls] = useState([]);
  const [draftPlan, setDraftPlan] = useState(null);
  const [auditorCritiques, setAuditorCritiques] = useState([]);
  const [activePlan, setActivePlan] = useState(null);
  const [activeSimulation, setActiveSimulation] = useState(null);
  const [isStreaming, setIsStreaming] = useState(false);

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
    if (data.trace) {
      setToolCalls(data.trace.tool_calls || []);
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
    } else {
      setToolCalls([]);
      setDraftPlan(null);
      setAuditorCritiques([]);
      setActivePlan(null);
      setActiveSimulation(null);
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
    setToolCalls([]);
    setDraftPlan(null);
    setAuditorCritiques([]);
    setActivePlan(null);
    setActiveSimulation(null);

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

          if (eventName === "tool_call") {
            setToolCalls((prev) => [...prev, parsed]);
          } else if (eventName === "draft_plan") {
            setDraftPlan(parsed);
          } else if (eventName === "auditor_critique") {
            setAuditorCritiques((prev) => [...prev, parsed]);
          } else if (eventName === "final_plan") {
            setActivePlan(parsed.final_plan);
            setActiveSimulation(parsed.simulation);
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
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Sidebar: 30 Campaigns */}
      <aside className="w-72 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-screen sticky top-0">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 font-bold text-sm text-indigo-600 dark:text-indigo-400">
            <Activity className="w-4 h-4" />
            Budget Agent Studio
          </div>
          <div className="mt-3 relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search 30 campaigns..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredCampaigns.map((c) => {
            const isSelected = c.campaign_id === selectedId && activeTab === "studio";
            const dotColor =
              c.eval_passed === true
                ? "bg-emerald-500"
                : c.eval_passed === false
                ? "bg-rose-500"
                : "bg-slate-400";
            return (
              <button
                key={c.campaign_id}
                onClick={() => {
                  setSelectedId(c.campaign_id);
                  setActiveTab("studio");
                }}
                className={`w-full text-left px-3 py-2 rounded-lg border transition flex items-center justify-between ${
                  isSelected
                    ? "bg-indigo-600/10 border-indigo-500/40 text-indigo-700 dark:text-indigo-200"
                    : "border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/70"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-semibold">{c.campaign_id}</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                      {c.industry}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                    {c.client_name}
                  </div>
                </div>
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`} />
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top Nav Tabs + Theme Toggle */}
        <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur flex items-center justify-between sticky top-0 z-10">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab("studio")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === "studio"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Agent Decision Studio
            </button>
            <button
              onClick={() => setActiveTab("evals")}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === "evals"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              30-Campaign Eval Benchmark
            </button>
          </div>

          <button
            onClick={() => setDark((d) => !d)}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
            title="Toggle dark/light theme"
          >
            {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
          </button>
        </header>

        <div className="p-6 space-y-5 max-w-[1600px] w-full mx-auto">
          {activeTab === "studio" ? (
            <>
              <CampaignHeader
                brief={details?.brief}
                scenarios={details?.scenarios || []}
                onRunAgent={handleRunAgentStream}
                onLoadSavedTrace={() => loadCampaignDetails(selectedId)}
                isStreaming={isStreaming}
                hasSavedTrace={!!details?.trace}
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                <div className="xl:col-span-5">
                  <AgentStreamLog
                    toolCalls={toolCalls}
                    draftPlan={draftPlan}
                    auditorCritiques={auditorCritiques}
                    performance={details?.performance || []}
                    simulation={activeSimulation}
                    isStreaming={isStreaming}
                  />
                </div>

                <div className="xl:col-span-7 space-y-5">
                  <AllocationView
                    plan={activePlan}
                    simulation={activeSimulation}
                    brief={details?.brief}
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
          )}
        </div>
      </main>
    </div>
  );
}
