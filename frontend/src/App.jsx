import React, { useEffect, useState, useCallback } from "react";
import {
  Sun,
  Moon,
  History,
  Key,
  BarChart3,
  MessageSquare,
  SquarePen,
  PanelRightOpen,
  PanelRightClose,
  ShieldCheck,
} from "lucide-react";
import CommandBar from "./components/CommandBar.jsx";
import AgentChatStream from "./components/AgentChatStream.jsx";
import AllocationView from "./components/AllocationView.jsx";
import HistoryPanel from "./components/HistoryPanel.jsx";
import ApiKeysTab from "./components/ApiKeysTab.jsx";
import EvalDashboard from "./components/EvalDashboard.jsx";

const INTERNAL_HEADERS = { "X-Internal-UI": "true" };

const PHASE_LABELS = {
  media_buyer: "Checking campaign data & guardrails...",
  auditor: "Verifying rules with Guardrail Auditor...",
};

function formatToolPhase(toolName, summary) {
  const map = {
    get_client_brief: "Reading client brief & budget caps",
    query_performance: "Reviewing ad performance & attribution windows",
    inspect_creative_details: "Inspecting ad copy & creative hooks",
    validate_and_simulate_plan: "Simulating allocation & diminishing returns",
  };
  return summary ? `${map[toolName] || toolName}: ${summary}` : map[toolName] || `Running ${toolName}...`;
}

export default function App() {
  const [dark, setDark] = useState(true);
  const [viewMode, setViewMode] = useState("studio"); // "studio" | "evals" | "api_keys"
  const [historyOpen, setHistoryOpen] = useState(false);
  const [showPlanPanel, setShowPlanPanel] = useState(true);

  const [portfolio, setPortfolio] = useState(null);
  const [activeCampaignId, setActiveCampaignId] = useState(null);
  const [details, setDetails] = useState(null);
  const [runs, setRuns] = useState([]);
  const [messages, setMessages] = useState([]);

  const [prompt, setPrompt] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [phaseMessage, setPhaseMessage] = useState(null);
  const [switchNotice, setSwitchNotice] = useState(null);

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

  const loadRecentRuns = useCallback(async () => {
    const resp = await fetch("/api/runs", { headers: INTERNAL_HEADERS });
    if (resp.ok) {
      const data = await resp.json();
      setRuns(data.runs || []);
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
        setPortfolio(data.portfolio || null);
      });
    loadRecentRuns();
    fetchEvals();
  }, [loadRecentRuns, fetchEvals]);

  const handleNewChat = useCallback(() => {
    if (isStreaming) return;
    setViewMode("studio");
    setActiveCampaignId(null);
    setDetails(null);
    setMessages([]);
    setPrompt("");
    setPhaseMessage(null);
    setSwitchNotice(null);
    setToolCalls([]);
    setDraftPlan(null);
    setAuditorCritiques([]);
    setActivePlan(null);
    setActiveSimulation(null);
    setSnapshotRun(null);
    setShowPlanPanel(true);
    loadRecentRuns();
  }, [isStreaming, loadRecentRuns]);

  const executeCommand = async (promptText) => {
    const cleanPrompt = promptText.trim();
    if (!cleanPrompt || isStreaming) return;

    setViewMode("studio");
    setSnapshotRun(null);
    setIsStreaming(true);
    setPhaseMessage("Understanding your request...");
    setToolCalls([]);
    setDraftPlan(null);
    setAuditorCritiques([]);

    let targetCid = activeCampaignId;
    const runTools = [];
    const runCritiques = [];
    let runDraft = null;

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

          if (eventName === "campaign_switched") {
            targetCid = parsed.campaign_id;
            setActiveCampaignId(parsed.campaign_id);
            setDetails(parsed.details);
            if (parsed.switched) {
              setSwitchNotice({
                campaign_id: parsed.campaign_id,
                client_name: parsed.client_name,
                switch_reason: parsed.switch_reason,
              });
              if (parsed.intent_type !== "global_summary") {
                setPhaseMessage(`Focused on ${parsed.client_name} (${parsed.campaign_id})...`);
              }
              // Keep existing chat thread when user switches mid-conversation; load campaign runs for drawer
              if (parsed.history?.runs) {
                setRuns(parsed.history.runs);
              }
            } else {
              setSwitchNotice(null);
            }
            if (parsed.intent_type === "run_new") {
              setActivePlan(null);
              setActiveSimulation(null);
            }
          } else if (eventName === "agent_phase") {
            setPhaseMessage(parsed.message || PHASE_LABELS[parsed.phase] || "Analyzing...");
          } else if (eventName === "tool_call") {
            runTools.push(parsed);
            setToolCalls([...runTools]);
            setPhaseMessage(formatToolPhase(parsed.tool_name, parsed.output_summary));
          } else if (eventName === "draft_plan") {
            runDraft = parsed;
            setDraftPlan(parsed);
          } else if (eventName === "auditor_critique") {
            runCritiques.push(parsed);
            setAuditorCritiques([...runCritiques]);
          } else if (eventName === "final_plan") {
            setActivePlan(parsed.final_plan);
            setActiveSimulation(parsed.simulation);
            setShowPlanPanel(true);
            const allocTotal = (parsed.final_plan.allocations || []).reduce(
              (s, a) => s + Number(a.amount || 0),
              0
            );
            const fallbackSummary = `Allocated **$${allocTotal.toLocaleString()}** and held **$${Number(
              parsed.final_plan.unallocated_budget || 0
            ).toLocaleString()}** in reserve. ${parsed.final_plan.unallocated_reason || ""}`;

            setMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: parsed.summary_markdown || fallbackSummary,
                toolCalls: [...runTools],
                auditorCritiques: [...runCritiques],
                draftPlan: runDraft,
                updated_allocation: parsed.final_plan,
              },
            ]);

            if (targetCid) {
              fetch(`/api/campaigns/${targetCid}/history`, { headers: INTERNAL_HEADERS })
                .then((r) => r.json())
                .then((h) => setRuns(h.runs || []));
            }
          } else if (eventName === "chat_reply") {
            if (parsed.updated_plan) {
              setActivePlan(parsed.updated_plan);
              setShowPlanPanel(true);
            }
            if (parsed.simulation) setActiveSimulation(parsed.simulation);
            setMessages((prev) => [
              ...prev,
              {
                role: "assistant",
                content: parsed.reply,
                toolCalls: [...runTools],
                auditorCritiques: [...runCritiques],
                updated_allocation: parsed.updated_plan || null,
              },
            ]);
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
    const cid = data.run.campaign_id;
    const [detResp, histResp] = await Promise.all([
      fetch(`/api/campaigns/${cid}/details`, { headers: INTERNAL_HEADERS }),
      fetch(`/api/campaigns/${cid}/history`, { headers: INTERNAL_HEADERS }),
    ]);
    const det = await detResp.json();
    const hist = await histResp.json();

    setActiveCampaignId(cid);
    setDetails(det);
    setRuns(hist.runs || []);
    setSnapshotRun(data.run);
    setToolCalls(data.run.tool_trace || []);
    setDraftPlan(data.run.draft_plan || null);
    setAuditorCritiques(data.run.auditor_critique ? [data.run.auditor_critique] : []);
    setActivePlan(data.run.final_plan);
    setActiveSimulation(data.simulation);
    setMessages(
      hist.chat_messages?.length
        ? hist.chat_messages
        : [
            {
              role: "assistant",
              content: `Loaded saved run for **${det.brief.client_name} (${cid})** from ${data.run.created_at}.`,
              toolCalls: data.run.tool_trace || [],
              auditorCritiques: data.run.auditor_critique ? [data.run.auditor_critique] : [],
              draftPlan: data.run.draft_plan || null,
              updated_allocation: data.run.final_plan,
            },
          ]
    );
    setShowPlanPanel(true);
    setViewMode("studio");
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
  const performance = details?.performance || [];
  const isFreshChat =
    messages.length === 0 && !isStreaming && !activePlan && !snapshotRun;

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Clean Minimal Top Bar */}
      <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur flex items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white shrink-0">
            AdSpend Assistant
          </span>

          <button
            type="button"
            onClick={handleNewChat}
            disabled={isStreaming}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 disabled:opacity-40 transition shrink-0"
            title="Start a fresh conversation"
          >
            <SquarePen className="w-3.5 h-3.5 text-emerald-500" />
            New Chat
          </button>

          {viewMode === "studio" && brief && !isFreshChat && (
            <div className="hidden lg:flex items-center gap-2 px-3 py-1 rounded-full border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 text-xs truncate">
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{brief.client_name}</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-[11px] text-slate-500">{brief.campaign_id}</span>
              <span className="text-slate-400">·</span>
              <span className="inline-flex items-center gap-1 text-slate-500">
                <ShieldCheck className="w-3 h-3 text-emerald-500" />
                &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%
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
            <MessageSquare className="w-3.5 h-3.5" />
            Chat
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
            Benchmarks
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
            API Keys
          </button>

          {viewMode === "studio" && activePlan && (
            <button
              onClick={() => setShowPlanPanel((p) => !p)}
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition"
              title={showPlanPanel ? "Hide budget breakdown" : "Show budget breakdown"}
            >
              {showPlanPanel ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
              Plan
            </button>
          )}

          {viewMode === "studio" && (
            <button
              onClick={() => {
                if (!historyOpen && !activeCampaignId) loadRecentRuns();
                setHistoryOpen((o) => !o);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition ${
                historyOpen
                  ? "border-slate-900 dark:border-slate-400 text-slate-900 dark:text-white"
                  : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              History ({runs.length})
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
        <div className="flex-1 overflow-y-auto">
          <ApiKeysTab selectedCampaignId={activeCampaignId || "CAMP_001"} />
        </div>
      ) : viewMode === "evals" ? (
        <div className="flex-1 overflow-y-auto p-6 max-w-[1440px] w-full mx-auto">
          <EvalDashboard
            evalData={evalData}
            baselineData={baselineData}
            onSelectCampaign={(cid) => executeCommand(`Analyze ${cid}`)}
            onRunAllEvals={handleRunAllEvals}
            isRunningEvals={isRunningEvals}
          />
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {isFreshChat ? (
            /* Clean Empty New Chat Welcome */
            <div className="flex-1 flex flex-col items-center justify-center px-6 py-10 overflow-y-auto">
              <div className="w-full max-w-2xl space-y-6">
                <div className="text-center space-y-2">
                  <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">
                    How can I help with your ad budgets today?
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
                    {portfolio
                      ? `Ask in plain English across ${portfolio.total_campaigns} campaigns ($${(
                          portfolio.total_managed_budget / 1000
                        ).toFixed(0)}k managed). I check attribution lag, enforce guardrails, and simulate spend before recommending changes.`
                      : "Ask in plain English about any campaign, guardrail rule, or what-if scenario."}
                  </p>
                </div>

                <CommandBar
                  prompt={prompt}
                  setPrompt={setPrompt}
                  onSubmit={executeCommand}
                  isStreaming={isStreaming}
                  centered={true}
                  hasActiveCampaign={false}
                />
              </div>
            </div>
          ) : (
            /* Active Real-Time Conversational Workspace */
            <div className="flex-1 flex min-h-0 max-w-[1520px] w-full mx-auto">
              {/* Left / Primary Chat Column */}
              <div className="flex-1 flex flex-col min-w-0 min-h-0">
                {switchNotice && (
                  <div className="mx-6 mt-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2 shrink-0">
                    <span>
                      Switched to <strong>{switchNotice.client_name}</strong> ({switchNotice.campaign_id}) —{" "}
                      {switchNotice.switch_reason}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSwitchNotice(null)}
                      className="text-[11px] opacity-70 hover:opacity-100"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {snapshotRun && (
                  <div className="mx-6 mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 flex items-center justify-between text-xs shrink-0">
                    <span className="text-amber-700 dark:text-amber-300">
                      Viewing saved snapshot from {snapshotRun.created_at} ({snapshotRun.campaign_id})
                    </span>
                    <button
                      onClick={() => executeCommand(`Analyze ${snapshotRun.campaign_id}`)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 font-medium"
                    >
                      Run Fresh Analysis
                    </button>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto px-6 py-5">
                  <div className="max-w-3xl mx-auto">
                    <AgentChatStream
                      messages={messages}
                      isStreaming={isStreaming}
                      phaseMessage={phaseMessage}
                      liveToolCalls={toolCalls}
                      liveAuditorCritiques={auditorCritiques}
                      liveDraftPlan={draftPlan}
                      livePlan={activePlan}
                    />
                  </div>
                </div>

                {/* Docked Chat Input */}
                <div className="px-6 pb-4 pt-2 border-t border-slate-200/70 dark:border-slate-800/70 bg-slate-50/90 dark:bg-slate-950/90 shrink-0">
                  <div className="max-w-3xl mx-auto">
                    <CommandBar
                      prompt={prompt}
                      setPrompt={setPrompt}
                      onSubmit={executeCommand}
                      isStreaming={isStreaming}
                      centered={false}
                      hasActiveCampaign={Boolean(activeCampaignId)}
                    />
                  </div>
                </div>
              </div>

              {/* Right Budget Plan Breakdown (only shown once a plan is produced) */}
              {activePlan && showPlanPanel && (
                <div className="hidden xl:block w-[500px] shrink-0 border-l border-slate-200 dark:border-slate-800 overflow-y-auto p-5 bg-slate-100/40 dark:bg-slate-950/40">
                  <AllocationView
                    plan={activePlan}
                    simulation={activeSimulation}
                    brief={brief}
                    performance={performance}
                  />
                </div>
              )}
            </div>
          )}

          <HistoryPanel
            isOpen={historyOpen}
            onClose={() => setHistoryOpen(false)}
            runs={runs}
            selectedRunId={snapshotRun?.run_id}
            onSelectRun={handleSelectHistoricalRun}
            title={activeCampaignId ? `${activeCampaignId} History` : "Recent Runs"}
          />
        </div>
      )}
    </div>
  );
}
