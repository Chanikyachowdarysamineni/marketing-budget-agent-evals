"""Unit and integration tests for the 30-campaign synthetic Marketing Budget Agent."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from agent.runner import run_campaign_agent
from agent.tools import get_client_brief, inspect_creative_details, query_performance, validate_and_simulate_plan
from evals.deterministic_graders import run_deterministic_graders
from evals.llm_judge import evaluate_with_judge

SCENARIOS = json.loads((ROOT / "data" / "campaign_scenarios.json").read_text(encoding="utf-8"))


def test_tools_and_maturity_splitting() -> None:
    brief = get_client_brief("CAMP_013")
    assert brief["campaign_id"] == "CAMP_013"
    perf = query_performance("CAMP_013", ["ad_id", "version_id", "market"], include_immature=True)
    assert any(not row["is_mature"] for row in perf)
    assert all(row["confidence_tier"] in ("LOW", "MEDIUM", "HIGH") for row in perf)
    creatives = inspect_creative_details("CAMP_013")
    assert len(creatives) >= 3


def test_diminishing_returns_saturation_curve() -> None:
    brief = get_client_brief("CAMP_001")
    perf = query_performance("CAMP_001", ["ad_id", "version_id", "market"], include_immature=False)
    ad2_de = next(r for r in perf if r["ad_id"] == "AD_02" and r["version_id"] == "V2" and r["market"] == "DE")
    sim = validate_and_simulate_plan(
        "CAMP_001",
        [{"ad_id": "AD_02", "version_id": "V2", "market": "DE", "allocated_spend": brief["total_budget"]}],
    )
    item = sim["line_items"][0]
    assert item["projected_cpa"] > ad2_de["primary_kpi_value"]
    assert sim["saturation_warning"] is True
    assert item["saturation_warning"] is True


def test_simulation_rejects_overspend_and_guardrail_breach() -> None:
    brief = get_client_brief("CAMP_007")
    sim = validate_and_simulate_plan(
        "CAMP_007",
        [{"ad_id": "AD_03", "version_id": "V1", "market": "US", "allocated_spend": brief["total_budget"] + 100}],
    )
    assert not sim["is_valid"]
    assert not sim["budget_valid"]
    assert not sim["guardrail_compliant"]


def test_critic_loop_and_all_eval_layers() -> None:
    for cid in ("CAMP_001", "CAMP_007", "CAMP_013", "CAMP_021"):
        traj = run_campaign_agent(cid, provider="fallback", save_trace=False)
        assert traj.draft_plan is not None
        assert traj.auditor_critique is not None
        assert traj.auditor_critique.approved is True
        det = run_deterministic_graders(traj, scenario_meta=SCENARIOS[cid])
        judge = evaluate_with_judge(traj, provider="fallback")
        assert det["passed"], f"{cid} deterministic failed: {det}"
        assert judge["passed"], f"{cid} judge failed: {judge}"


def test_zero_valid_ad_holds_100_percent_unallocated() -> None:
    traj = run_campaign_agent("CAMP_021", provider="fallback", save_trace=False)
    brief = get_client_brief("CAMP_021")
    assert traj.final_plan.allocations == []
    assert traj.final_plan.unallocated_budget == brief["total_budget"]
    assert len(traj.final_plan.next_tests) >= 1
