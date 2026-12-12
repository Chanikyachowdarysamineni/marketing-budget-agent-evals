import React, { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from "recharts";

const COLORS = ["#10b981", "#3b82f6", "#14b8a6", "#64748b", "#a1a1aa"];

export default function AllocationView({ plan, simulation, brief, performance = [] }) {
  const [subTab, setSubTab] = useState("plan");

  if (!plan) {
    return null;
  }

  const lineItemsByKey = {};
  (simulation?.line_items || []).forEach((li) => {
    lineItemsByKey[`${li.ad_id}_${li.version_id}_${li.market}`] = li;
  });

  const allocatedTotal = (plan.allocations || []).reduce((s, a) => s + Number(a.amount || 0), 0);
  const reserveTotal = Number(plan.unallocated_budget || 0);

  const chartData = [
    ...(plan.allocations || []).map((a) => ({
      name: `${a.ad_id} · ${a.market}`,
      amount: Number(a.amount),
      isReserve: false,
    })),
    ...(reserveTotal > 0 ? [{ name: "Reserve", amount: reserveTotal, isReserve: true }] : []),
  ];

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden shadow-sm">
      {/* Header + Sub-tabs */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setSubTab("plan")}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
              subTab === "plan"
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
                : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            }`}
          >
            Budget Plan
          </button>
          <button
            onClick={() => setSubTab("telemetry")}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition ${
              subTab === "telemetry"
                ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950"
                : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
            }`}
          >
            Ad Performance ({performance.length})
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
          <span>
            Allocated <strong className="text-emerald-600 dark:text-emerald-400">${allocatedTotal.toLocaleString()}</strong>
          </span>
          <span>
            Reserve <strong>${reserveTotal.toLocaleString()}</strong>
          </span>
          {simulation?.projected_blended_primary_kpi != null && (
            <span className="hidden sm:inline">
              Est. CPA <strong>${simulation.projected_blended_primary_kpi}</strong>
            </span>
          )}
        </div>
      </div>

      {subTab === "plan" ? (
        <div className="p-4 space-y-4">
          {/* Brief summary pills */}
          {brief && (
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500">Total Budget</div>
                <div className="font-semibold tabular-nums mt-0.5">${Number(brief.total_budget).toLocaleString()}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500">Target CPA</div>
                <div className="font-semibold tabular-nums mt-0.5">&le; ${Number(brief.primary_target).toFixed(2)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 truncate">{brief.guardrail_metric.replaceAll("_", " ")}</div>
                <div className="font-semibold tabular-nums mt-0.5">
                  &le; {(Number(brief.guardrail_limit) * 100).toFixed(1)}%
                  {simulation && (
                    <span className="ml-1 text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
                      ({(Number(simulation.projected_blended_guardrail_rate || 0) * 100).toFixed(1)}%)
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Chart */}
          {chartData.length > 0 && (
            <div className="h-36 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ left: 6, right: 16 }}>
                  <XAxis type="number" tick={{ fill: "#71717a", fontSize: 11 }} tickFormatter={(v) => `$${v}`} />
                  <YAxis type="category" dataKey="name" width={115} tick={{ fill: "#a1a1aa", fontSize: 11 }} />
                  <Tooltip
                    formatter={(value) => [`$${Number(value).toLocaleString()}`, "Budget"]}
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#1e293b",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={entry.isReserve ? "#64748b" : COLORS[idx % COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Allocations Table */}
          {plan.allocations && plan.allocations.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Ad</th>
                    <th className="py-2 pr-3 font-medium">Market</th>
                    <th className="py-2 pr-3 font-medium">Spend</th>
                    <th className="py-2 pr-3 font-medium">Est. CPA</th>
                    <th className="py-2 pr-3 font-medium">Guardrail</th>
                    <th className="py-2 font-medium">Why</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {plan.allocations.map((a, idx) => {
                    const li = lineItemsByKey[`${a.ad_id}_${a.version_id}_${a.market}`];
                    return (
                      <tr key={`${a.ad_id}-${a.market}-${idx}`} className="align-top">
                        <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {a.ad_id}/{a.version_id}
                        </td>
                        <td className="py-2 pr-3">{a.market}</td>
                        <td className="py-2 pr-3 tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          ${Number(a.amount).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 tabular-nums whitespace-nowrap">
                          {li?.projected_cpa ? `$${li.projected_cpa}` : "—"}
                          {li?.saturation_warning && (
                            <span className="ml-1 text-[10px] px-1 rounded bg-amber-500/15 text-amber-500">
                              +{li.cpa_inflation_pct}%
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 tabular-nums">
                          {li ? `${(li.historical_guardrail_rate * 100).toFixed(1)}%` : "—"}
                        </td>
                        <td className="py-2 text-slate-600 dark:text-slate-300">{a.rationale}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 text-xs text-slate-600 dark:text-slate-300">
              $0 deployed — 100% of capital held in reserve until creative or market metrics improve.
            </div>
          )}

          {/* Reserve + Triggers */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 p-3.5 text-xs space-y-2">
            <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
              <span>Unallocated Reserve</span>
              <span className="tabular-nums">${reserveTotal.toLocaleString()}</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">{plan.unallocated_reason}</p>
            {plan.plan_change_triggers?.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 mb-1">When to adjust this plan</div>
                <ul className="list-disc list-inside space-y-0.5 text-slate-700 dark:text-slate-300">
                  {plan.plan_change_triggers.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Creative & Test Proposals */}
          <div className="grid grid-cols-1 gap-3 text-xs">
            {plan.creative_recommendations?.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  Creative Recommendations
                </div>
                {plan.creative_recommendations.map((rec, i) => (
                  <div key={i} className="pb-2 last:pb-0 border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{rec.target_ad_id}</div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5">{rec.proposed_change}</div>
                  </div>
                ))}
              </div>
            )}
            {plan.next_tests?.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2">
                <div className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                  Next Experiments
                </div>
                {plan.next_tests.map((t, i) => (
                  <div key={i} className="pb-2 last:pb-0 border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{t.market_or_ad}</div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5">{t.test_design}</div>
                    <div className="text-emerald-600 dark:text-emerald-400 text-[11px] mt-0.5">{t.success_metric}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Raw Telemetry Table */
        <div className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3 font-medium">Ad</th>
                <th className="py-2 pr-3 font-medium">Market</th>
                <th className="py-2 pr-3 font-medium">Age</th>
                <th className="py-2 pr-3 font-medium">Spend</th>
                <th className="py-2 pr-3 font-medium">Clicks</th>
                <th className="py-2 pr-3 font-medium">Conv</th>
                <th className="py-2 pr-3 font-medium">CPA</th>
                <th className="py-2 pr-3 font-medium">Guardrail</th>
                <th className="py-2 font-medium">Conf</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {performance.map((r, i) => (
                <tr key={i} className={!r.guardrail_compliant ? "text-rose-500" : !r.is_mature ? "text-amber-500" : ""}>
                  <td className="py-1.5 pr-3 font-mono">{r.ad_id}/{r.version_id}</td>
                  <td className="py-1.5 pr-3">{r.market}</td>
                  <td className="py-1.5 pr-3">{r.max_days_since_launch}d {!r.is_mature && "(lag)"}</td>
                  <td className="py-1.5 pr-3">${r.spend}</td>
                  <td className="py-1.5 pr-3">{r.clicks}</td>
                  <td className="py-1.5 pr-3">{r.fulfilled_or_qualified}</td>
                  <td className="py-1.5 pr-3">${r.primary_kpi_value}</td>
                  <td className="py-1.5 pr-3">{(r.guardrail_rate * 100).toFixed(1)}%</td>
                  <td className="py-1.5">{r.confidence_tier}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
