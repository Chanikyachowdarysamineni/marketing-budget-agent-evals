import React from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { Sparkles, FlaskConical, ShieldAlert, TrendingUp } from "lucide-react";

const COLORS = ["#6366f1", "#10b981", "#0ea5e9", "#8b5cf6", "#f59e0b"];

export default function AllocationView({ plan, simulation, brief }) {
  if (!plan) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
        Select a campaign and click <strong>Run Live Agent</strong> or <strong>Load Saved Trace</strong> to view the budget allocation plan.
      </div>
    );
  }

  const lineItemsByKey = {};
  (simulation?.line_items || []).forEach((li) => {
    lineItemsByKey[`${li.ad_id}_${li.version_id}_${li.market}`] = li;
  });

  const chartData = [
    ...(plan.allocations || []).map((a) => ({
      name: `${a.ad_id} (${a.market})`,
      amount: Number(a.amount),
      isReserve: false,
    })),
    ...(Number(plan.unallocated_budget) > 0
      ? [
          {
            name: "Unallocated Reserve",
            amount: Number(plan.unallocated_budget),
            isReserve: true,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {/* Budget Split Chart + Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <TrendingUp className="w-4 h-4 text-emerald-500" />
            Recommended Budget Allocation
          </div>
          {simulation && (
            <div className="flex items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                Blended CPA: <strong>${simulation.projected_blended_primary_kpi ?? "N/A"}</strong>
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                Blended {brief?.guardrail_metric}:{" "}
                <strong>{(Number(simulation.projected_blended_guardrail_rate || 0) * 100).toFixed(2)}%</strong>
              </span>
            </div>
          )}
        </div>

        {chartData.length > 0 && (
          <div className="h-48 w-full mb-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 20, right: 20 }}>
                <XAxis type="number" tick={{ fill: "#94a3b8", fontSize: 11 }} tickFormatter={(v) => `$${v}`} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fill: "#cbd5e1", fontSize: 11 }} />
                <Tooltip
                  formatter={(value) => [`$${Number(value).toLocaleString()}`, "Budget"]}
                  contentStyle={{ backgroundColor: "#0f172a", borderColor: "#334155", borderRadius: 8 }}
                />
                <Bar dataKey="amount" radius={[0, 6, 6, 0]}>
                  {chartData.map((entry, idx) => (
                    <Cell
                      key={entry.name}
                      fill={entry.isReserve ? "#64748b" : COLORS[idx % COLORS.length]}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {plan.allocations && plan.allocations.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Ad / Ver</th>
                  <th className="py-2 pr-3">Market</th>
                  <th className="py-2 pr-3">Spend</th>
                  <th className="py-2 pr-3">Proj. CPA</th>
                  <th className="py-2 pr-3">Guardrail</th>
                  <th className="py-2 pr-3">Conf.</th>
                  <th className="py-2">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {plan.allocations.map((a, idx) => {
                  const li = lineItemsByKey[`${a.ad_id}_${a.version_id}_${a.market}`];
                  return (
                    <tr key={`${a.ad_id}-${a.market}-${idx}`} className="align-top">
                      <td className="py-2.5 pr-3 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                        {a.ad_id} ({a.version_id})
                      </td>
                      <td className="py-2.5 pr-3 font-medium">{a.market}</td>
                      <td className="py-2.5 pr-3 font-semibold text-emerald-600 dark:text-emerald-400">
                        ${Number(a.amount).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-3">
                        {li?.projected_cpa ? `$${li.projected_cpa}` : "—"}
                        {li?.saturation_warning && (
                          <span className="ml-1 text-[10px] px-1 py-0.5 rounded bg-amber-500/20 text-amber-400">
                            +{li.cpa_inflation_pct}%
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        {li ? `${(li.historical_guardrail_rate * 100).toFixed(2)}%` : "—"}
                      </td>
                      <td className="py-2.5 pr-3">
                        {li?.confidence_tier && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 dark:bg-slate-800">
                            {li.confidence_tier}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-slate-600 dark:text-slate-300">{a.rationale}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-lg bg-slate-100 dark:bg-slate-800/70 p-3 text-xs text-slate-600 dark:text-slate-300">
            0% deployed — 100% of budget intentionally held in unallocated reserve.
          </div>
        )}
      </div>

      {/* Unallocated Reserve & Plan Change Triggers */}
      <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-indigo-700 dark:text-indigo-200">
            <ShieldAlert className="w-4 h-4" />
            Unallocated Reserve: ${Number(plan.unallocated_budget || 0).toLocaleString()}
          </div>
        </div>
        <p className="text-xs text-slate-700 dark:text-slate-200 mb-3">{plan.unallocated_reason}</p>

        <div className="text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-300 mb-1.5">
          Quantitative Plan Change Triggers
        </div>
        <ul className="list-disc list-inside space-y-1 text-xs text-slate-700 dark:text-slate-200">
          {(plan.plan_change_triggers || []).map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </div>

      {/* Creative & Test Recommendations */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
            <Sparkles className="w-4 h-4 text-amber-500" />
            Creative Recommendations
          </div>
          <div className="space-y-2.5 text-xs">
            {(plan.creative_recommendations || []).map((rec, i) => (
              <div key={i} className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-200/70 dark:border-slate-700/60">
                <div className="font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                  {rec.target_ad_id}
                </div>
                <div className="mt-1 text-slate-700 dark:text-slate-200">{rec.proposed_change}</div>
                <div className="mt-1 text-slate-500 dark:text-slate-400 italic">{rec.hypothesis}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
            <FlaskConical className="w-4 h-4 text-sky-500" />
            Next Controlled Tests
          </div>
          <div className="space-y-2.5 text-xs">
            {(plan.next_tests || []).map((t, i) => (
              <div key={i} className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-2.5 border border-slate-200/70 dark:border-slate-700/60">
                <div className="font-semibold text-sky-600 dark:text-sky-300">{t.market_or_ad}</div>
                <div className="mt-1 text-slate-700 dark:text-slate-200">{t.test_design}</div>
                <div className="mt-1 text-emerald-600 dark:text-emerald-400 font-medium">
                  Success: {t.success_metric}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
