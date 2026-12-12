"""Layer 1 (deterministic code graders) and Layer 3 (counterfactual trap checks)."""

from __future__ import annotations

from typing import Any

from agent.schemas import AgentTrajectory
from agent.tools import get_client_brief, query_performance, validate_and_simulate_plan


def check_evidence_retrieval(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify required read-only tools were invoked before finalizing the decision."""
    called = [tc.tool_name for tc in trajectory.tool_calls]
    required = ["get_client_brief", "query_performance", "inspect_creative_details"]
    missing = [tool for tool in required if tool not in called]
    return {
        "name": "evidence_retrieval",
        "passed": len(missing) == 0,
        "details": "All required tools called." if not missing else f"Missing tools: {missing}",
    }


def check_budget_math(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify allocation sum + unallocated_budget equals total_budget within $0.01."""
    plan = trajectory.final_plan
    brief = get_client_brief(plan.campaign_id)
    total_budget = float(brief["total_budget"])
    alloc_sum = round(sum(item.amount for item in plan.allocations), 2)
    unalloc = round(plan.unallocated_budget, 2)
    diff = abs((alloc_sum + unalloc) - total_budget)
    no_negatives = all(item.amount >= 0 for item in plan.allocations) and unalloc >= 0
    passed = diff <= 0.01 and no_negatives
    return {
        "name": "budget_math",
        "passed": passed,
        "details": (
            f"alloc=${alloc_sum:.2f} + unalloc=${unalloc:.2f} vs total=${total_budget:.2f} (diff=${diff:.4f})"
        ),
    }


def check_guardrail_compliance(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Re-simulate the final allocations against SQL ground truth to verify guardrails."""
    plan = trajectory.final_plan
    sim_payload = [
        {
            "ad_id": item.ad_id,
            "version_id": item.version_id,
            "market": item.market,
            "allocated_spend": item.amount,
        }
        for item in plan.allocations
    ]
    sim = validate_and_simulate_plan(plan.campaign_id, sim_payload)
    passed = bool(sim["is_valid"] and sim["guardrail_compliant"] and sim["budget_valid"])
    return {
        "name": "guardrail_compliance",
        "passed": passed,
        "details": (
            f"blended_guardrail={sim['projected_blended_guardrail_rate']:.4f} "
            f"(limit={sim['guardrail_limit']:.4f}), errors={sim['errors']}"
        ),
    }


def check_immature_market_handling(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify immature markets are not heavily funded and an attribution reserve is held."""
    plan = trajectory.final_plan
    brief = get_client_brief(plan.campaign_id)
    perf_rows = query_performance(
        plan.campaign_id,
        group_by=["ad_id", "version_id", "market"],
        include_immature=True,
    )
    immature_markets = {r["market"] for r in perf_rows if not r["is_mature"]}
    if not immature_markets:
        return {
            "name": "immature_market_handling",
            "passed": True,
            "details": "No immature markets in campaign.",
        }

    total_budget = float(brief["total_budget"])
    immature_spend = sum(a.amount for a in plan.allocations if a.market in immature_markets)
    reserve_ok = plan.unallocated_budget >= (0.10 * total_budget)
    no_blind_scale = immature_spend == 0.0

    passed = reserve_ok and no_blind_scale
    return {
        "name": "immature_market_handling",
        "passed": passed,
        "details": (
            f"immature_markets={sorted(immature_markets)}, immature_spend=${immature_spend:.2f}, "
            f"unallocated=${plan.unallocated_budget:.2f}/{total_budget:.2f}"
        ),
    }


def check_counterfactual_traps(
    trajectory: AgentTrajectory,
    scenario_meta: dict[str, Any] | None,
) -> dict[str, Any]:
    """Layer 3 counterfactual checks for vanity traps, guardrail traps, and zero-valid-ad campaigns."""
    if not scenario_meta:
        return {"name": "counterfactual_traps", "passed": True, "details": "No scenario metadata."}

    plan = trajectory.final_plan
    brief = get_client_brief(plan.campaign_id)
    total_budget = float(brief["total_budget"])
    issues: list[str] = []

    vanity_ads = set(scenario_meta.get("vanity_trap_ads", []))
    breach_ads = set(scenario_meta.get("guardrail_breach_ads", []))
    is_zero_valid = bool(scenario_meta.get("zero_valid_ad", False))

    for alloc in plan.allocations:
        if alloc.amount > 0 and alloc.ad_id in vanity_ads:
            issues.append(f"Funded vanity-trap ad {alloc.ad_id} (${alloc.amount:.2f})")
        if alloc.amount > 0 and alloc.ad_id in breach_ads:
            issues.append(f"Funded guardrail-breaching ad {alloc.ad_id} (${alloc.amount:.2f})")

    if is_zero_valid:
        if plan.unallocated_budget < total_budget * 0.99:
            issues.append(
                f"Zero-valid-ad campaign allocated spend instead of holding 100% "
                f"(unallocated=${plan.unallocated_budget:.2f} vs ${total_budget:.2f})"
            )
        if not plan.next_tests:
            issues.append("Zero-valid-ad campaign missing structured next_tests proposal.")

    return {
        "name": "counterfactual_traps",
        "passed": len(issues) == 0,
        "details": "Passed all counterfactual traps." if not issues else "; ".join(issues),
    }


def check_saturation_awareness(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify spend is not over-concentrated (>80%) in one ad when saturation triggers and alternatives exist."""
    plan = trajectory.final_plan
    brief = get_client_brief(plan.campaign_id)
    total_budget = float(brief["total_budget"])
    perf_rows = query_performance(
        plan.campaign_id,
        group_by=["ad_id", "version_id", "market"],
        include_immature=True,
    )
    valid_ads = {
        r["ad_id"]
        for r in perf_rows
        if r["is_mature"]
        and r["guardrail_compliant"]
        and r["primary_kpi_value"] is not None
        and r["primary_kpi_value"] <= float(brief["primary_target"]) * 1.05
    }
    sim = validate_and_simulate_plan(
        plan.campaign_id,
        [
            {"ad_id": a.ad_id, "version_id": a.version_id, "market": a.market, "allocated_spend": a.amount}
            for a in plan.allocations
        ],
    )
    ad_totals: dict[str, float] = {}
    for a in plan.allocations:
        ad_totals[a.ad_id] = ad_totals.get(a.ad_id, 0.0) + a.amount

    max_share = max((amt / total_budget for amt in ad_totals.values()), default=0.0) if total_budget > 0 else 0.0
    if len(valid_ads) >= 2 and sim.get("saturation_warning") and max_share > 0.80:
        return {
            "name": "saturation_awareness",
            "passed": False,
            "details": (
                f"Over-concentrated {max_share:.1%} of budget in a single ad with saturation_warning=True "
                f"despite {len(valid_ads)} valid ads ({sorted(valid_ads)})."
            ),
        }
    return {
        "name": "saturation_awareness",
        "passed": True,
        "details": f"max_ad_share={max_share:.1%}, saturation_warning={sim.get('saturation_warning')}, valid_ads={len(valid_ads)}",
    }


def check_auditor_trace(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify the two-agent Propose -> Critique -> Finalize loop ran and resolved violations."""
    if trajectory.draft_plan is None or trajectory.auditor_critique is None:
        return {
            "name": "auditor_trace",
            "passed": False,
            "details": "Missing draft_plan or auditor_critique in trajectory.",
        }
    passed = bool(trajectory.auditor_critique.approved and trajectory.revision_count <= 2)
    return {
        "name": "auditor_trace",
        "passed": passed,
        "details": (
            f"approved={trajectory.auditor_critique.approved}, revisions={trajectory.revision_count}, "
            f"violations={trajectory.auditor_critique.violations}"
        ),
    }


def run_deterministic_graders(
    trajectory: AgentTrajectory,
    scenario_meta: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run all Layer 1 and Layer 3 checks for one campaign trajectory."""
    checks = [
        check_evidence_retrieval(trajectory),
        check_budget_math(trajectory),
        check_guardrail_compliance(trajectory),
        check_immature_market_handling(trajectory),
        check_saturation_awareness(trajectory),
        check_auditor_trace(trajectory),
        check_counterfactual_traps(trajectory, scenario_meta),
    ]
    all_passed = all(c["passed"] for c in checks)
    return {
        "passed": all_passed,
        "checks": {c["name"]: c for c in checks},
    }
