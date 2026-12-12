import React, { useState } from "react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from "recharts";

const COLORS = ["#10b981", "#3b82f6", "#14b8a6", "#64748b", "#a1a1aa"];

export default function AllocationView({ plan, simulation, brief, performance = [] }) {
  const [subTab, setSubTab] = useState("plan");

  if (!plan) {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 text-xs text-zinc-500">
        No decision plan loaded. Click <strong>Run Agent</strong> to execute live.
      </div>
    );
  }

  const lineItemsByKey = {};
  (simulation?.line_items || []).forEach((li) => {
    lineItemsByKey[`${li.ad_id}_${li.version_id}_${li.market}`] = li;
  });

  const chartData = [
    ...(plan.allocations || []).map((a) => ({
      name: `${a.ad_id} · ${a.market}`,
      amount: Number(a.amount),
      isReserve: false,
    })),
    ...(Number(plan.unallocated_budget) > 0
      ? [{ name: "Unallocated Reserve", amount: Number(plan.unallocated_budget), isReserve: true }]
      : []),
  ];

  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
      {/* Header + Sub-tabs */}
      <div className="px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setSubTab("plan")}
            className={`px-2.5 py-1 rounded text-xs font-medium transition ${
              subTab === "plan"
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            Decision Plan
          </button>
          <button
            onClick={() => setSubTab("telemetry")}
            className={`px-2.5 py-1 rounded text-xs font-medium transition ${
              subTab === "telemetry"
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                : "text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            Raw Telemetry ({performance.length})
          </button>
        </div>

        {simulation && (
          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums text-zinc-600 dark:text-zinc-300">
            <span>
              BLENDED CPA <strong>${simulation.projected_blended_primary_kpi ?? "—"}</strong>
            </span>
            <span>
              {brief?.guardrail_metric}{" "}
              <strong>{(Number(simulation.projected_blended_guardrail_rate || 0) * 100).toFixed(2)}%</strong>
            </span>
          </div>
        )}
      </div>

      {subTab === "plan" ? (
        <div className="p-4 space-y-4">
          {/* Chart */}
          {chartData.length > 0 && (
            <div className="h-40 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 16 }}>
                  <XAxis type="number" tick={{ fill: "#71717a", fontSize: 11 }} tickFormatter={(v) => `$${v}`} />
                  <YAxis type="category" dataKey="name" width={130} tick={{ fill: "#a1a1aa", fontSize: 11 }} />
                  <Tooltip
                    formatter={(value) => [`$${Number(value).toLocaleString()}`, "USD"]}
                    contentStyle={{
                      backgroundColor: "#09090b",
                      borderColor: "#27272a",
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Bar dataKey="amount" radius={[0, 4, 4, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={entry.isReserve ? "#52525b" : COLORS[idx % COLORS.length]} />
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
                <thead className="font-mono text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="py-2 pr-3">AD</th>
                    <th className="py-2 pr-3">MKT</th>
                    <th className="py-2 pr-3">SPEND</th>
                    <th className="py-2 pr-3">PROJ CPA</th>
                    <th className="py-2 pr-3">GUARDRAIL</th>
                    <th className="py-2 pr-3">CONF</th>
                    <th className="py-2">RATIONALE</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
                  {plan.allocations.map((a, idx) => {
                    const li = lineItemsByKey[`${a.ad_id}_${a.version_id}_${a.market}`];
                    return (
                      <tr key={`${a.ad_id}-${a.market}-${idx}`} className="align-top">
                        <td className="py-2 pr-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {a.ad_id}/{a.version_id}
                        </td>
                        <td className="py-2 pr-3 font-mono">{a.market}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                          ${Number(a.amount).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {li?.projected_cpa ? `$${li.projected_cpa}` : "—"}
                          {li?.saturation_warning && (
                            <span className="ml-1 text-[10px] px-1 rounded bg-amber-500/15 text-amber-500">
                              +{li.cpa_inflation_pct}%
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums">
                          {li ? `${(li.historical_guardrail_rate * 100).toFixed(2)}%` : "—"}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{li?.confidence_tier ?? "—"}</td>
                        <td className="py-2 text-zinc-600 dark:text-zinc-300">{a.rationale}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3 font-mono text-xs text-zinc-600 dark:text-zinc-300">
              $0 deployed — 100% of capital held in unallocated reserve.
            </div>
          )}

          {/* Unallocated Reserve + Triggers */}
          <div className="rounded border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/40 p-3.5 text-xs space-y-2">
            <div className="flex items-center justify-between font-mono font-semibold text-zinc-900 dark:text-zinc-100">
              <span>UNALLOCATED RESERVE</span>
              <span className="tabular-nums">${Number(plan.unallocated_budget || 0).toLocaleString()}</span>
            </div>
            <p className="text-zinc-600 dark:text-zinc-300">{plan.unallocated_reason}</p>
            <div className="pt-1 border-t border-zinc-200 dark:border-zinc-800">
              <div className="font-mono text-[11px] text-zinc-500 mb-1">RELEASE / PAUSE TRIGGERS</div>
              <ul className="list-disc list-inside space-y-0.5 text-zinc-700 dark:text-zinc-300">
                {(plan.plan_change_triggers || []).map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Creative & Test Proposals */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="rounded border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
              <div className="font-mono text-[11px] font-semibold text-zinc-500">CREATIVE PROPOSALS</div>
              {(plan.creative_recommendations || []).map((rec, i) => (
                <div key={i} className="pb-2 last:pb-0 border-b last:border-b-0 border-zinc-100 dark:border-zinc-900">
                  <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">{rec.target_ad_id}</div>
                  <div className="text-zinc-600 dark:text-zinc-300 mt-0.5">{rec.proposed_change}</div>
                </div>
              ))}
            </div>
            <div className="rounded border border-zinc-200 dark:border-zinc-800 p-3 space-y-2">
              <div className="font-mono text-[11px] font-semibold text-zinc-500">NEXT EXPERIMENTS</div>
              {(plan.next_tests || []).map((t, i) => (
                <div key={i} className="pb-2 last:pb-0 border-b last:border-b-0 border-zinc-100 dark:border-zinc-900">
                  <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">{t.market_or_ad}</div>
                  <div className="text-zinc-600 dark:text-zinc-300 mt-0.5">{t.test_design}</div>
                  <div className="text-emerald-600 dark:text-emerald-400 font-mono text-[11px] mt-0.5">
                    {t.success_metric}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* Raw Telemetry Table */
        <div className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left font-mono tabular-nums">
            <thead className="text-[11px] text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
              <tr>
                <th className="py-2 pr-3">AD/VER</th>
                <th className="py-2 pr-3">MKT</th>
                <th className="py-2 pr-3">AGE</th>
                <th className="py-2 pr-3">SPEND</th>
                <th className="py-2 pr-3">CLICKS</th>
                <th className="py-2 pr-3">CONV</th>
                <th className="py-2 pr-3">CPA</th>
                <th className="py-2 pr-3">GUARDRAIL</th>
                <th className="py-2">CONF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {performance.map((r, i) => (
                <tr key={i} className={!r.guardrail_compliant ? "text-rose-500" : !r.is_mature ? "text-amber-500" : ""}>
                  <td className="py-1.5 pr-3">{r.ad_id}/{r.version_id}</td>
                  <td className="py-1.5 pr-3">{r.market}</td>
                  <td className="py-1.5 pr-3">{r.max_days_since_launch}d {!r.is_mature && "(lag)"}</td>
                  <td className="py-1.5 pr-3">${r.spend}</td>
                  <td className="py-1.5 pr-3">{r.clicks}</td>
                  <td className="py-1.5 pr-3">{r.fulfilled_or_qualified}</td>
                  <td className="py-1.5 pr-3">${r.primary_kpi_value}</td>
                  <td className="py-1.5 pr-3">{(r.guardrail_rate * 100).toFixed(2)}%</td>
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
