import React, { useEffect, useState, useCallback } from "react";
import { Sun, Moon, History, Key, ShieldCheck, AlertTriangle, BarChart3, Layers } from "lucide-react";
import CommandBar from "./components/CommandBar.jsx";
import PipelineStages from "./components/PipelineStages.jsx";
import AllocationView from "./components/AllocationView.jsx";
import HistoryPanel from "./components/HistoryPanel.jsx";
import ApiKeysTab from "./components/ApiKeysTab.jsx";
import EvalDashboard from "./components/EvalDashboard.jsx";

const INTERNAL_HEADERS = { "X-Internal-UI": "true" };

export default function App() {
  const [dark, setDark] = useState(true);
  const [viewMode, setViewMode] = useState("studio"); // "studio" | "evals" | "api_keys"
  const [historyOpen, setHistoryOpen] = useState(false);

  const [portfolio, setPortfolio] = useState(null);
  const [activeCampaignId, setActiveCampaignId] = useState("CAMP_001");
  const [details, setDetails] = useState(null);
  const [runs, setRuns] = useState([]);
  const [messages, setMessages] = useState([]);

  const [prompt, setPrompt] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [switchToast, setSwitchToast] = useState(null);

  const [activeStage, setActiveStage] = useState(0);
  const [completedStages, setCompletedStages] = useState([]);
  const [phaseMessage, setPhaseMessage] = useState(null);
  const [elapsedMs, setElapsedMs] = useState(null);

  const [toolCalls, setToolCalls] = useState([]);
  const [draftPlan, setDraftPlan] = useState(null);
  const [auditorCritiques, setAuditorCritiques] = useState([]);
  const [activePlan, setActivePlan] = useState(null);
  const [activeSimulation, setActiveSimulation] = useState(null);
  const [snapshotRun, setSnapshotRun] = useState(null);

  const [evalData, setEvalData] = useState(null);
  const [baselineData, setBaselineData] = useState(null);
  const [isRunningEvals, setIsRunningEvals] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const applyCampaignContext = useCallback((cid, det, hist) => {
    setActiveCampaignId(cid);
    setDetails(det);
    setRuns(hist?.runs || []);
    setMessages(hist?.chat_messages || []);
    setSnapshotRun(null);

    if (det?.trace) {
      setToolCalls(det.trace.tool_calls || []);
      setDraftPlan(det.trace.draft_plan || null);
      setAuditorCritiques(
        det.trace.auditor_history?.length
          ? det.trace.auditor_history
          : det.trace.auditor_critique
          ? [det.trace.auditor_critique]
          : []
      );
      setActivePlan(det.trace.final_plan || null);
      setActiveSimulation(det.simulation || null);
      setCompletedStages([1, 2, 3, 4]);
    } else {
      setToolCalls([]);
      setDraftPlan(null);
      setAuditorCritiques([]);
      setActivePlan(null);
      setActiveSimulation(null);
      setCompletedStages([]);
    }
  }, []);

  const fetchEvals = useCallback(async () => {
    const resp = await fetch("/api/evals", { headers: INTERNAL_HEADERS });
    const data = await resp.json();
    setEvalData(data.evals || null);
    setBaselineData(data.baseline || null);
  }, []);

  useEffect(() => {
    fetch("/api/bootstrap", { headers: INTERNAL_HEADERS })
      .then((r) => r.json())
      .then((data) => {
        setPortfolio(data.portfolio);
        applyCampaignContext(data.active_campaign_id, data.active_details, data.active_history);
      });
    fetchEvals();
  }, [applyCampaignContext, fetchEvals]);

  const executeCommand = async (promptText) => {
    const cleanPrompt = promptText.trim();
    if (!cleanPrompt || isStreaming) return;

    setViewMode("studio");
    setSnapshotRun(null);
    setIsStreaming(true);
    setActiveStage(1);
    setCompletedStages([]);
    setPhaseMessage("Resolving intent...");
    setElapsedMs(0);

    let targetCid = activeCampaignId;
    setMessages((prev) => [...prev, { role: "user", content: cleanPrompt }]);

    try {
      const resp = await fetch("/api/command/stream", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERNAL_HEADERS,
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          current_campaign_id: activeCampaignId,
          current_plan: activePlan,
        }),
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
          if (parsed.elapsed_ms != null) setElapsedMs(parsed.elapsed_ms);

          if (eventName === "campaign_switched") {
            targetCid = parsed.campaign_id;
            setCompletedStages([1]);
            setActiveStage(2);
            if (parsed.switched) {
              applyCampaignContext(parsed.campaign_id, parsed.details, parsed.history);
              setMessages([...(parsed.history?.chat_messages || []), { role: "user", content: cleanPrompt }]);
              setSwitchToast({
                campaign_id: parsed.campaign_id,
                client_name: parsed.client_name,
                switch_reason: parsed.switch_reason,
                intent_type: parsed.intent_type,
              });
            }
            if (parsed.intent_type === "run_new") {
              setToolCalls([]);
              setDraftPlan(null);
              setAuditorCritiques([]);
            }
          } else if (eventName === "agent_phase") {
            setPhaseMessage(parsed.message);
            if (parsed.phase === "auditor") {
              setCompletedStages((p) => [...new Set([...p, 1, 2])]);
              setActiveStage(3);
            }
          } else if (eventName === "tool_call") {
            setToolCalls((prev) => [...prev, parsed]);
            setCompletedStages((p) => [...new Set([...p, 1])]);
            setActiveStage(2);
          } else if (eventName === "draft_plan") {
            setDraftPlan(parsed);
            setCompletedStages((p) => [...new Set([...p, 1, 2])]);
            setActiveStage(3);
          } else if (eventName === "auditor_critique") {
            setAuditorCritiques((prev) => [...prev, parsed]);
            setCompletedStages((p) => [...new Set([...p, 1, 2, 3])]);
          } else if (eventName === "final_plan") {
            setActivePlan(parsed.final_plan);
            setActiveSimulation(parsed.simulation);
            setCompletedStages([1, 2, 3, 4]);
            setActiveStage(4);
            const allocTotal = (parsed.final_plan.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
            setMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: `Finalized ${targetCid}: allocated $${allocTotal.toLocaleString()}, reserve $${Number(parsed.final_plan.unallocated_budget || 0).toLocaleString()}.`,
              },
            ]);
            fetch(`/api/campaigns/${targetCid}/history`, { headers: INTERNAL_HEADERS })
              .then((r) => r.json())
              .then((h) => setRuns(h.runs || []));
          } else if (eventName === "chat_reply") {
            if (parsed.updated_plan) setActivePlan(parsed.updated_plan);
            if (parsed.simulation) setActiveSimulation(parsed.simulation);
            setCompletedStages([1, 2, 3, 4]);
            setActiveStage(4);
            setMessages((prev) => [...prev, { role: "assistant", content: parsed.reply }]);
          } else if (eventName === "done") {
            setPhaseMessage(null);
          }
        }
      }
    } finally {
      setIsStreaming(false);
    }
  };

  const handleSelectHistoricalRun = async (runId) => {
    const resp = await fetch(`/api/runs/${runId}`, { headers: INTERNAL_HEADERS });
    const data = await resp.json();
    setSnapshotRun(data.run);
    setToolCalls(data.run.tool_trace || []);
    setDraftPlan(data.run.draft_plan || null);
    setAuditorCritiques(data.run.auditor_critique ? [data.run.auditor_critique] : []);
    setActivePlan(data.run.final_plan);
    setActiveSimulation(data.simulation);
    setCompletedStages([1, 2, 3, 4]);
    setViewMode("studio");
  };

  const handleReturnToLive = async () => {
    const [detResp, histResp] = await Promise.all([
      fetch(`/api/campaigns/${activeCampaignId}/details`, { headers: INTERNAL_HEADERS }),
      fetch(`/api/campaigns/${activeCampaignId}/history`, { headers: INTERNAL_HEADERS }),
    ]);
    applyCampaignContext(activeCampaignId, await detResp.json(), await histResp.json());
  };

  const handleRunAllEvals = async () => {
    setIsRunningEvals(true);
    try {
      const resp = await fetch("/api/evals/run", { method: "POST", headers: INTERNAL_HEADERS });
      const data = await resp.json();
      setEvalData(data.evals);
      setBaselineData(data.baseline);
    } finally {
      setIsRunningEvals(false);
    }
  };

  const brief = details?.brief;
  const scenarios = details?.scenarios || [];
  const performance = details?.performance || [];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Sleek Full-Width Top Navigation Bar (Zero Dropdowns) */}
      <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur flex items-center justify-between gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs font-bold tracking-tight text-slate-900 dark:text-white shrink-0">
            ADSPEND // COMMAND CENTER
          </span>
          {brief && (
            <div className="hidden md:flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900 text-xs truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="text-slate-500 dark:text-slate-400">Active Context:</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {brief.campaign_id}
              </span>
              <span className="text-slate-400">&bull;</span>
              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{brief.client_name}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                Auto-Detected
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setViewMode("studio")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              viewMode === "studio"
                ? "bg-slate-900 text-white dark:bg-slate-800"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Decision Studio
          </button>
          <button
            onClick={() => setViewMode("evals")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              viewMode === "evals"
                ? "bg-slate-900 text-white dark:bg-slate-800"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900"
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            Eval Benchmark (30 Campaigns)
          </button>
          <button
            onClick={() => setViewMode("api_keys")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              viewMode === "api_keys"
                ? "bg-slate-900 text-white dark:bg-slate-800"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900"
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            Developer API
          </button>
          {viewMode === "studio" && (
            <button
              onClick={() => setHistoryOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition ${
                historyOpen
                  ? "border-slate-900 dark:border-slate-400 text-slate-900 dark:text-white"
                  : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Run History ({runs.length})
            </button>
          )}
          <button
            onClick={() => setDark((d) => !d)}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900"
            title="Toggle theme"
          >
            {dark ? <Sun className="w-3.5 h-3.5 text-slate-400" /> : <Moon className="w-3.5 h-3.5 text-slate-700" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      {viewMode === "api_keys" ? (
        <ApiKeysTab selectedCampaignId={activeCampaignId} />
      ) : viewMode === "evals" ? (
        <div className="p-6 max-w-[1440px] w-full mx-auto">
          <EvalDashboard
            evalData={evalData}
            baselineData={baselineData}
            onSelectCampaign={(cid) => executeCommand(`Analyze ${cid}`)}
            onRunAllEvals={handleRunAllEvals}
            isRunningEvals={isRunningEvals}
          />
        </div>
      ) : (
        <div className="flex-1 flex min-h-0">
          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5 max-w-[1520px] w-full mx-auto">
            {/* Hero Command Bar */}
            <CommandBar
              prompt={prompt}
              setPrompt={setPrompt}
              onSubmit={executeCommand}
              isStreaming={isStreaming}
              switchToast={switchToast}
            />

            {/* Snapshot Banner */}
            {snapshotRun && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 flex items-center justify-between text-xs">
                <span className="font-mono text-amber-700 dark:text-amber-300">
                  Viewing Historical Snapshot · {snapshotRun.run_id.slice(0, 8)} · Triggered by{" "}
                  <strong>{snapshotRun.triggered_by}</strong> ({snapshotRun.created_at})
                </span>
                <button
                  onClick={handleReturnToLive}
                  className="px-2.5 py-1 rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 font-semibold"
                >
                  Return to Live Run
                </button>
              </div>
            )}

            {/* Instant Telemetry & Active Brief KPI Strip */}
            {brief && (
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
                  <div className="font-mono text-[10px] text-slate-500 uppercase">Active Client</div>
                  <div className="mt-1 text-sm font-semibold truncate">{brief.client_name}</div>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    <span className="font-mono text-[10px] text-slate-500">{brief.industry}</span>
                    {scenarios.map((s) => (
                      <span key={s} className="font-mono text-[10px] px-1 rounded bg-amber-500/15 text-amber-500">
                        {s}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
                  <div className="font-mono text-[10px] text-slate-500 uppercase">Campaign Budget</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums">
                    ${Number(brief.total_budget).toLocaleString()}
                  </div>
                  {portfolio && (
                    <div className="font-mono text-[10px] text-slate-500">
                      Portfolio: ${(portfolio.total_managed_budget / 1000).toFixed(0)}k / 30 camps
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
                  <div className="font-mono text-[10px] text-slate-500 uppercase">Primary KPI Target</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums">
                    &le; ${Number(brief.primary_target).toFixed(2)}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 truncate">{brief.primary_kpi}</div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
                  <div className="font-mono text-[10px] text-slate-500 uppercase">Guardrail Cap</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 truncate">{brief.guardrail_metric}</div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
                  <div className="font-mono text-[10px] text-slate-500 uppercase">Attribution Lag</div>
                  <div className="mt-1 font-mono text-lg font-bold tabular-nums flex items-center gap-1.5">
                    {brief.attribution_lag_days}d
                    {performance.some((r) => !r.is_mature) && (
                      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 font-normal">
                        <AlertTriangle className="w-3 h-3" /> Lag Active
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    Markets: {(brief.target_markets || []).join(", ")}
                  </div>
                </div>
              </div>
            )}

            {/* Split-Pane Studio Body */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              <div className="xl:col-span-5">
                <PipelineStages
                  activeStage={activeStage}
                  completedStages={completedStages}
                  isStreaming={isStreaming}
                  phaseMessage={phaseMessage}
                  elapsedMs={elapsedMs}
                  toolCalls={toolCalls}
                  draftPlan={draftPlan}
                  finalPlan={activePlan}
                  auditorCritiques={auditorCritiques}
                  messages={messages}
                />
              </div>

              <div className="xl:col-span-7">
                <AllocationView
                  plan={activePlan}
                  simulation={activeSimulation}
                  brief={brief}
                  performance={performance}
                />
              </div>
            </div>
          </div>

          <HistoryPanel
            isOpen={historyOpen}
            onClose={() => setHistoryOpen(false)}
            runs={runs}
            selectedRunId={snapshotRun?.run_id}
            onSelectRun={handleSelectHistoricalRun}
          />
        </div>
      )}
    </div>
  );
}
