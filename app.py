"""Streamlit visual dashboard for the Marketing Budget Agent & 3-Layer Evals."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

import pandas as pd
import streamlit as st

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "data" / "campaigns.db"
LOGS_DIR = ROOT / "logs"
EVAL_RESULTS_PATH = ROOT / "eval_results.json"
EVAL_BASELINE_PATH = ROOT / "eval_baseline.json"
EVAL_IMPROVED_PATH = ROOT / "eval_improved.json"

st.set_page_config(page_title="Marketing Budget Agent & Evals", layout="wide")
st.title("Autonomous Marketing Budget Agent & Evaluation Dashboard")


def _load_json(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


eval_results = _load_json(EVAL_RESULTS_PATH) or _load_json(EVAL_IMPROVED_PATH)
baseline_results = _load_json(EVAL_BASELINE_PATH)

if not DB_PATH.exists():
    st.warning("Database not found. Run `python data/generate_dataset.py` first.")
    st.stop()

with sqlite3.connect(DB_PATH) as conn:
    briefs_df = pd.read_sql_query("SELECT * FROM client_briefs ORDER BY campaign_id", conn)
    perf_df = pd.read_sql_query("SELECT * FROM performance_logs", conn)

# Top-level Eval Metrics
st.subheader("Evaluation Overview")
col1, col2, col3, col4 = st.columns(4)
if eval_results:
    passed = eval_results["passed_campaigns"]
    total = eval_results["total_campaigns"]
    rate = eval_results["pass_rate"] * 100
    delta_txt = None
    if baseline_results:
        b_rate = baseline_results["pass_rate"] * 100
        delta_txt = f"+{rate - b_rate:.1f}% vs baseline ({baseline_results['passed_campaigns']}/{baseline_results['total_campaigns']})"
    col1.metric("Improved Agent Pass Rate", f"{passed}/{total} ({rate:.1f}%)", delta=delta_txt)
else:
    col1.metric("Improved Agent Pass Rate", "Run evals.run_evals")

if baseline_results:
    col2.metric(
        "Naive Baseline Pass Rate",
        f"{baseline_results['passed_campaigns']}/{baseline_results['total_campaigns']} ({baseline_results['pass_rate'] * 100:.1f}%)",
    )
else:
    col2.metric("Naive Baseline Pass Rate", "Not captured")

col3.metric("Total Campaigns", str(len(briefs_df)))
col4.metric("Traces Recorded", str(len(list(LOGS_DIR.glob("*_trace.json"))) if LOGS_DIR.exists() else 0))

# Campaign Table + Selector
if eval_results:
    summary_rows = []
    for item in eval_results["results"]:
        checks = item["deterministic"]["checks"]
        summary_rows.append(
            {
                "Campaign": item["campaign_id"],
                "Scenarios": ", ".join(item["scenarios"]),
                "Allocated ($)": item["allocated_spend"],
                "Reserve ($)": item["unallocated_budget"],
                "Tools": "PASS" if checks["evidence_retrieval"]["passed"] else "FAIL",
                "Math": "PASS" if checks["budget_math"]["passed"] else "FAIL",
                "Guardrail": "PASS" if checks["guardrail_compliance"]["passed"] else "FAIL",
                "Immature": "PASS" if checks["immature_market_handling"]["passed"] else "FAIL",
                "Saturation": "PASS" if checks.get("saturation_awareness", {}).get("passed", True) else "FAIL",
                "Auditor": "PASS" if checks.get("auditor_trace", {}).get("passed", True) else "FAIL",
                "Traps": "PASS" if checks["counterfactual_traps"]["passed"] else "FAIL",
                "Judge": item["llm_judge"]["overall_score"],
                "Overall": "PASS" if item["passed"] else "FAIL",
            }
        )
    st.dataframe(pd.DataFrame(summary_rows), width="stretch", hide_index=True)

selected_id = st.sidebar.selectbox("Select Campaign", briefs_df["campaign_id"].tolist())
brief_row = briefs_df[briefs_df["campaign_id"] == selected_id].iloc[0]

trace_path = LOGS_DIR / f"{selected_id}_trace.json"
trace = _load_json(trace_path)

left, right = st.columns(2)

with left:
    st.subheader(f"Client Brief — {brief_row['client_name']} ({selected_id})")
    st.json(
        {
            "industry": brief_row["industry"],
            "total_budget": float(brief_row["total_budget"]),
            "primary_kpi": brief_row["primary_kpi"],
            "primary_target": float(brief_row["primary_target"]),
            "guardrail_metric": brief_row["guardrail_metric"],
            "guardrail_limit": float(brief_row["guardrail_limit"]),
            "attribution_lag_days": int(brief_row["attribution_lag_days"]),
            "target_markets": json.loads(brief_row["target_markets"]),
        }
    )

    st.subheader("Raw Historical Segments")
    c_perf = perf_df[perf_df["campaign_id"] == selected_id].copy()
    c_perf["cpa"] = (c_perf["spend"] / c_perf["fulfilled_or_qualified"].clip(lower=1)).round(2)
    c_perf["guardrail_rate"] = (c_perf["guardrail_events"] / c_perf["orders_or_downloads"].clip(lower=1)).round(4)
    st.dataframe(
        c_perf[["ad_id", "version_id", "market", "days_since_launch", "is_mature", "spend", "clicks", "fulfilled_or_qualified", "cpa", "guardrail_rate"]],
        width="stretch",
        hide_index=True,
    )

with right:
    st.subheader("Agent Decision & Budget Split")
    if trace:
        plan = trace["final_plan"]
        alloc_df = pd.DataFrame(plan["allocations"])
        funded = sum(a["amount"] for a in plan["allocations"])
        c1, c2 = st.columns(2)
        c1.metric("Funded Spend", f"${funded:,.2f}")
        c2.metric("Unallocated Reserve", f"${plan['unallocated_budget']:,.2f}")
        st.caption(f"**Reserve Reason:** {plan['unallocated_reason']}")

        if not alloc_df.empty:
            st.dataframe(alloc_df, width="stretch", hide_index=True)
        else:
            st.info("100% of budget held unallocated.")

        if eval_results:
            match = next((r for r in eval_results["results"] if r["campaign_id"] == selected_id), None)
            if match:
                st.subheader("Eval Verdicts (Layer 1, 2 & 3)")
                badge_cols = st.columns(3)
                badge_cols[0].success("Layer 1 & 3: PASS" if match["deterministic"]["passed"] else "Layer 1 & 3: FAIL")
                badge_cols[1].success(f"Layer 2 Judge: {match['llm_judge']['overall_score']:.2f}")
                badge_cols[2].success("Overall: PASS" if match["passed"] else "Overall: FAIL")

        st.subheader("Creative Edits & Re-evaluation Triggers")
        for rec in plan["creative_recommendations"]:
            st.markdown(f"- **{rec['target_ad_id']}**: {rec['proposed_change']} *(Hypothesis: {rec['hypothesis']})*")
        for trig in plan["plan_change_triggers"]:
            st.markdown(f"- **Trigger**: {trig}")

        with st.expander("🔍 Auditor Critique & Revision History"):
            rev_count = trace.get("revision_count", 0)
            critique = trace.get("auditor_critique")
            draft = trace.get("draft_plan")
            aud_hist = trace.get("auditor_history", [])
            st.write(f"**Revision Rounds:** `{rev_count}`")
            if critique:
                st.write(f"**Final Auditor Status:** `{'APPROVED' if critique.get('approved') else 'REJECTED'}`")
            if aud_hist:
                st.json({"auditor_history": aud_hist})
            if draft:
                st.caption("Media Buyer Initial Draft Allocations vs. Final Plan")
                st.json({"draft_allocations": draft.get("allocations", []), "final_allocations": plan.get("allocations", [])})

        with st.expander("Tool-Call Execution Trace"):
            for tc in trace["tool_calls"]:
                st.markdown(f"**Step {tc['step']} — `{tc['tool_name']}`**")
                st.json({"arguments": tc["arguments"], "output_preview": tc["output"][:2] if isinstance(tc["output"], list) else tc["output"]})
    else:
        st.info(f"No trace found at {trace_path}. Run `python -m agent.runner --campaign_id {selected_id}`.")
