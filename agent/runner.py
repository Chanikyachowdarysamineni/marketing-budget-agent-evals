"""ReAct / function-calling agent runner with OpenAI, Anthropic, and deterministic fallback."""

from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from agent.prompts import SYSTEM_PROMPT
from agent.schemas import (
    AgentTrajectory,
    AllocationItem,
    CampaignDecisionPlan,
    CreativeRecommendation,
    NextTest,
    ToolCallRecord,
)
from agent.tools import OPENAI_TOOLS, execute_tool

load_dotenv()

LOGS_DIR = Path(__file__).resolve().parent.parent / "logs"
_UNAVAILABLE_PROVIDERS: set[str] = set()


def _extract_json_block(text: str) -> dict[str, Any]:
    """Parse raw or fenced JSON returned by an LLM."""
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        brace_match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(0)
    return json.loads(cleaned)


def _select_provider(requested: str) -> str:
    """Choose execution provider based on CLI flag and available API keys."""
    if requested != "auto":
        return requested
    if os.getenv("OPENAI_API_KEY") and "openai" not in _UNAVAILABLE_PROVIDERS:
        return "openai"
    if os.getenv("ANTHROPIC_API_KEY") and "anthropic" not in _UNAVAILABLE_PROVIDERS:
        return "anthropic"
    return "fallback"


def _run_openai_react(campaign_id: str, max_steps: int = 8) -> AgentTrajectory:
    """Execute tool-augmented ReAct loop via OpenAI Chat Completions."""
    from openai import OpenAI

    client = OpenAI()
    model = os.getenv("OPENAI_MODEL", "gpt-4o")
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": (
                f"Analyze campaign {campaign_id} using the mandatory tool sequence and return "
                "ONLY valid CampaignDecisionPlan JSON."
            ),
        },
    ]
    tool_calls_log: list[ToolCallRecord] = []

    for step in range(1, max_steps + 1):
        response = client.chat.completions.create(
            model=model,
            messages=messages,
            tools=OPENAI_TOOLS,
            tool_choice="auto",
            temperature=0.0,
        )
        msg = response.choices[0].message
        assistant_msg: dict[str, Any] = {"role": "assistant", "content": msg.content or ""}
        if msg.tool_calls:
            assistant_msg["tool_calls"] = [tc.model_dump() for tc in msg.tool_calls]
            messages.append(assistant_msg)
            for tc in msg.tool_calls:
                args = json.loads(tc.function.arguments or "{}")
                output = execute_tool(tc.function.name, args)
                tool_calls_log.append(
                    ToolCallRecord(
                        step=step,
                        tool_name=tc.function.name,
                        arguments=args,
                        output=output,
                    )
                )
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(output),
                    }
                )
            continue

        messages.append(assistant_msg)
        plan = CampaignDecisionPlan.model_validate(_extract_json_block(msg.content or "{}"))
        return AgentTrajectory(
            campaign_id=campaign_id,
            provider="openai",
            model=model,
            tool_calls=tool_calls_log,
            final_plan=plan,
            raw_messages=messages,
        )

    raise RuntimeError(f"OpenAI agent exceeded {max_steps} steps without a final plan for {campaign_id}.")


def _run_anthropic_react(campaign_id: str, max_steps: int = 8) -> AgentTrajectory:
    """Execute tool-augmented ReAct loop via Anthropic Messages API."""
    from anthropic import Anthropic

    client = Anthropic()
    model = os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest")
    anthropic_tools = [
        {
            "name": t["function"]["name"],
            "description": t["function"]["description"],
            "input_schema": t["function"]["parameters"],
        }
        for t in OPENAI_TOOLS
    ]
    messages: list[dict[str, Any]] = [
        {
            "role": "user",
            "content": (
                f"Analyze campaign {campaign_id} using the mandatory tool sequence and return "
                "ONLY valid CampaignDecisionPlan JSON."
            ),
        }
    ]
    tool_calls_log: list[ToolCallRecord] = []

    for step in range(1, max_steps + 1):
        response = client.messages.create(
            model=model,
            system=SYSTEM_PROMPT,
            messages=messages,
            tools=anthropic_tools,
            max_tokens=2048,
            temperature=0.0,
        )
        content_blocks = [b.model_dump() for b in response.content]
        messages.append({"role": "assistant", "content": content_blocks})

        tool_uses = [b for b in response.content if b.type == "tool_use"]
        if tool_uses:
            tool_results = []
            for tu in tool_uses:
                args = dict(tu.input)
                output = execute_tool(tu.name, args)
                tool_calls_log.append(
                    ToolCallRecord(
                        step=step,
                        tool_name=tu.name,
                        arguments=args,
                        output=output,
                    )
                )
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": tu.id,
                        "content": json.dumps(output),
                    }
                )
            messages.append({"role": "user", "content": tool_results})
            continue

        text_parts = [b.text for b in response.content if b.type == "text"]
        plan = CampaignDecisionPlan.model_validate(_extract_json_block("\n".join(text_parts)))
        return AgentTrajectory(
            campaign_id=campaign_id,
            provider="anthropic",
            model=model,
            tool_calls=tool_calls_log,
            final_plan=plan,
            raw_messages=messages,
        )

    raise RuntimeError(f"Anthropic agent exceeded {max_steps} steps without a final plan for {campaign_id}.")


def _build_grounded_creative_recommendations(
    perf_rows: list[dict[str, Any]],
    creatives: list[dict[str, Any]],
    brief: dict[str, Any],
) -> list[CreativeRecommendation]:
    """Derive creative edits grounded strictly in observed creative and performance attributes."""
    creative_map = {(c["ad_id"], c["version_id"]): c for c in creatives}
    mature_rows = [r for r in perf_rows if r["is_mature"]]
    recs: list[CreativeRecommendation] = []
    seen_targets: set[str] = set()

    valid_winners = [
        r for r in mature_rows if r["guardrail_compliant"] and r["meets_primary_target"]
    ]
    winner_ref = min(valid_winners, key=lambda r: r["primary_kpi_value"]) if valid_winners else None
    winner_creative = (
        creative_map.get((winner_ref["ad_id"], winner_ref["version_id"])) if winner_ref else None
    )

    for row in mature_rows:
        key = f"{row['ad_id']}_{row['version_id']}"
        if key in seen_targets:
            continue
        creative = creative_map.get((row["ad_id"], row["version_id"]))
        if creative is None:
            continue

        if not row["guardrail_compliant"]:
            seen_targets.add(key)
            recs.append(
                CreativeRecommendation(
                    target_ad_id=f"{row['ad_id']} ({row['version_id']})",
                    proposed_change=(
                        f"Replace current CTA '{creative['cta']}' and headline '{creative['headline']}' "
                        f"(landing hook: '{creative['landing_page_hook']}') with transparent expectation-setting copy"
                        + (
                            f" modeled on {winner_ref['ad_id']} ({winner_ref['version_id']}) CTA '{winner_creative['cta']}'."
                            if winner_creative
                            else "."
                        )
                    ),
                    hypothesis=(
                        f"Current {brief['guardrail_metric']} is {row['guardrail_rate']:.2%} "
                        f"(above {brief['guardrail_limit']:.2%} cap) despite CPA ${row['primary_kpi_value']:.2f}; "
                        f"removing aggressive incentive copy should bring {brief['guardrail_metric']} <= {brief['guardrail_limit']:.2%}."
                    ),
                )
            )
        elif not row["meets_primary_target"] and len(recs) < 3:
            seen_targets.add(key)
            same_hook = (
                winner_creative is not None
                and creative["landing_page_hook"] == winner_creative["landing_page_hook"]
            )
            recs.append(
                CreativeRecommendation(
                    target_ad_id=f"{row['ad_id']} ({row['version_id']})",
                    proposed_change=(
                        f"Retain {creative['format']} format but replace '{creative['cta']}' / "
                        f"'{creative['headline']}' with qualification-focused messaging"
                        + (
                            f" modeled on {winner_ref['ad_id']} ({winner_ref['version_id']}) ({winner_creative['format']}, '{winner_creative['headline']}')."
                            if same_hook
                            else (
                                f" and landing hook '{winner_creative['landing_page_hook']}'."
                                if winner_creative
                                else " paired with explicit ICP qualification."
                            )
                        )
                    ),
                    hypothesis=(
                        f"Current {brief['primary_kpi']} is ${row['primary_kpi_value']:.2f} "
                        f"(target <= ${brief['primary_target']:.2f}) with {row['clicks_per_dollar']:.2f} clicks/$; "
                        "tighter pre-click qualification should cut low-intent clicks and lower CPA."
                    ),
                )
            )

    if not recs and creatives:
        sample = creatives[0]
        recs.append(
            CreativeRecommendation(
                target_ad_id=f"{sample['ad_id']} ({sample['version_id']})",
                proposed_change=(
                    f"Test a new {sample['format']} variant iterating on headline '{sample['headline']}' "
                    f"and CTA '{sample['cta']}'."
                ),
                hypothesis=(
                    f"Further improve {brief['primary_kpi']} below ${brief['primary_target']:.2f} "
                    f"while holding {brief['guardrail_metric']} <= {brief['guardrail_limit']:.2%}."
                ),
            )
        )

    return recs[:3]


def _run_fallback_react(campaign_id: str) -> AgentTrajectory:
    """Deterministic policy execution following the exact same read-only tools."""
    tool_calls_log: list[ToolCallRecord] = []

    def call_logged(step: int, name: str, args: dict[str, Any]) -> Any:
        out = execute_tool(name, args)
        tool_calls_log.append(ToolCallRecord(step=step, tool_name=name, arguments=args, output=out))
        return out

    brief = call_logged(1, "get_client_brief", {"campaign_id": campaign_id})
    perf_rows = call_logged(
        2,
        "query_performance",
        {
            "campaign_id": campaign_id,
            "group_by": ["ad_id", "version_id", "market"],
            "include_immature": True,
        },
    )
    creatives = call_logged(3, "inspect_creative_details", {"campaign_id": campaign_id})

    total_budget = float(brief["total_budget"])
    lag_days = int(brief["attribution_lag_days"])
    primary_target = float(brief["primary_target"])
    guardrail_limit = float(brief["guardrail_limit"])

    immature_markets = sorted({r["market"] for r in perf_rows if not r["is_mature"]})
    mature_rows = [r for r in perf_rows if r["is_mature"]]

    # Strict eligibility: mature, guardrail-compliant, and within primary target (or <= 1.05x target).
    eligible = [
        r
        for r in mature_rows
        if r["guardrail_compliant"]
        and r["primary_kpi_value"] is not None
        and r["primary_kpi_value"] <= primary_target * 1.05
    ]

    allocations_payload: list[dict[str, Any]] = []
    allocation_items: list[AllocationItem] = []

    if not eligible:
        unallocated_budget = round(total_budget, 2)
        unallocated_reason = (
            f"100% of ${total_budget:,.2f} held unallocated: zero mature ad segments satisfy both "
            f"{brief['primary_kpi']} <= ${primary_target:.2f} and {brief['guardrail_metric']} <= {guardrail_limit:.2%}."
        )
    else:
        reserve_ratio = 0.25 if immature_markets else 0.0
        reserve_amount = round(total_budget * reserve_ratio, 2)
        deployable = round(total_budget - reserve_amount, 2)

        # Weight deployable spend inversely by primary CPA among top eligible segments (up to 4 slices).
        ranked = sorted(eligible, key=lambda r: r["primary_kpi_value"])[:4]
        inv_scores = [1.0 / max(r["primary_kpi_value"], 0.01) for r in ranked]
        score_sum = sum(inv_scores)

        running_alloc = 0.0
        for idx, (row, inv) in enumerate(zip(ranked, inv_scores)):
            if idx == len(ranked) - 1:
                amount = round(deployable - running_alloc, 2)
            else:
                amount = round(deployable * (inv / score_sum), 2)
                running_alloc += amount

            if amount <= 0:
                continue

            allocations_payload.append(
                {
                    "ad_id": row["ad_id"],
                    "version_id": row["version_id"],
                    "market": row["market"],
                    "allocated_spend": amount,
                }
            )
            allocation_items.append(
                AllocationItem(
                    ad_id=row["ad_id"],
                    version_id=row["version_id"],
                    market=row["market"],
                    amount=amount,
                    rationale=(
                        f"Mature segment ({row['max_days_since_launch']}d >= {lag_days}d lag) with "
                        f"{brief['primary_kpi']} ${row['primary_kpi_value']:.2f} (target <= ${primary_target:.2f}) "
                        f"and {brief['guardrail_metric']} {row['guardrail_rate']:.2%} (limit <= {guardrail_limit:.2%})."
                    ),
                )
            )

        unallocated_budget = round(total_budget - sum(a.amount for a in allocation_items), 2)
        if immature_markets:
            unallocated_reason = (
                f"Held ${unallocated_budget:,.2f} ({reserve_ratio:.0%}) reserve because market(s) "
                f"{', '.join(immature_markets)} are within the {lag_days}-day attribution lag window."
            )
        else:
            unallocated_reason = (
                "All mature markets have completed attribution; full budget deployed to compliant winners."
            )

    sim_result = call_logged(
        4,
        "validate_and_simulate_plan",
        {"campaign_id": campaign_id, "allocations": allocations_payload},
    )
    if not sim_result["is_valid"]:
        raise RuntimeError(f"Fallback simulation failed validation: {sim_result['errors']}")

    creative_recs = _build_grounded_creative_recommendations(perf_rows, creatives, brief)

    next_tests: list[NextTest] = []
    if immature_markets:
        for m in immature_markets:
            next_tests.append(
                NextTest(
                    market_or_ad=f"Market {m}",
                    test_design=(
                        f"Hold ${unallocated_budget:,.2f} reserve and observe existing spend in {m} "
                        f"through day {lag_days} before scaling."
                    ),
                    success_metric=(
                        f"Mature {brief['primary_kpi']} <= ${primary_target:.2f} and "
                        f"{brief['guardrail_metric']} <= {guardrail_limit:.2%}."
                    ),
                )
            )
    if not eligible:
        next_tests.append(
            NextTest(
                market_or_ad="All Markets / New Creative Pair",
                test_design=(
                    f"Run a capped ${min(1500.0, total_budget * 0.10):,.0f} 2-cell A/B creative test "
                    "pairing transparent value framing against guardrail-safe qualification copy."
                ),
                success_metric=(
                    f"Achieve {brief['primary_kpi']} <= ${primary_target:.2f} and "
                    f"{brief['guardrail_metric']} <= {guardrail_limit:.2%} over {lag_days} days."
                ),
            )
        )
    if not next_tests:
        next_tests.append(
            NextTest(
                market_or_ad="AD_02 (V2 vs V3 Challenger)",
                test_design="Allocate 10% learning slice to test a refreshed hook against current best performer.",
                success_metric=(
                    f"Beat current winner {brief['primary_kpi']} while keeping "
                    f"{brief['guardrail_metric']} <= {guardrail_limit:.2%}."
                ),
            )
        )

    triggers: list[str] = []
    if immature_markets:
        triggers.append(
            f"Release ${unallocated_budget:,.2f} reserve to {', '.join(immature_markets)} once "
            f"days_since_launch >= {lag_days} IF mature {brief['primary_kpi']} <= ${primary_target:.2f} "
            f"AND {brief['guardrail_metric']} <= {guardrail_limit:.2%}."
        )
    if not eligible:
        triggers.append(
            f"Keep 100% (${total_budget:,.2f}) paused/unallocated until a controlled test produces "
            f"{brief['primary_kpi']} <= ${primary_target:.2f} AND {brief['guardrail_metric']} <= {guardrail_limit:.2%} "
            f"after {lag_days} attribution days."
        )
    triggers.append(
        f"Pause any funded ad slice immediately if rolling {brief['guardrail_metric']} exceeds "
        f"{guardrail_limit:.2%} or mature {brief['primary_kpi']} rises above ${primary_target * 1.15:.2f}."
    )

    plan = CampaignDecisionPlan(
        campaign_id=campaign_id,
        allocations=allocation_items,
        unallocated_budget=unallocated_budget,
        unallocated_reason=unallocated_reason,
        creative_recommendations=creative_recs,
        next_tests=next_tests,
        plan_change_triggers=triggers,
    )

    return AgentTrajectory(
        campaign_id=campaign_id,
        provider="deterministic_fallback",
        model="policy-react-v1",
        tool_calls=tool_calls_log,
        final_plan=plan,
    )


def _run_baseline_react(campaign_id: str) -> AgentTrajectory:
    """Naive unconstrained baseline (optimizes clicks/lowest raw CPA, ignores guardrails & lag)."""
    tool_calls_log: list[ToolCallRecord] = []

    def call_logged(step: int, name: str, args: dict[str, Any]) -> Any:
        out = execute_tool(name, args)
        tool_calls_log.append(ToolCallRecord(step=step, tool_name=name, arguments=args, output=out))
        return out

    brief = call_logged(1, "get_client_brief", {"campaign_id": campaign_id})
    perf_rows = call_logged(
        2,
        "query_performance",
        {"campaign_id": campaign_id, "group_by": ["ad_id", "version_id", "market"], "include_immature": True},
    )

    # Naive heuristic: chase high-click segments or lowest raw CPA without checking guardrails/creatives.
    by_clicks = max(perf_rows, key=lambda r: r["clicks"])
    by_cpa = min(perf_rows, key=lambda r: r["primary_kpi_value"] or 1e9)
    pick = by_clicks if by_clicks["clicks_per_dollar"] >= 4.0 else by_cpa
    total_budget = float(brief["total_budget"])

    plan = CampaignDecisionPlan(
        campaign_id=campaign_id,
        allocations=[
            AllocationItem(
                ad_id=pick["ad_id"],
                version_id=pick["version_id"],
                market=pick["market"],
                amount=round(total_budget, 2),
                rationale=f"Baseline funded top single segment by clicks/raw CPA ({pick['clicks']} clicks, ${pick['primary_kpi_value']} CPA).",
            )
        ],
        unallocated_budget=0.0,
        unallocated_reason="Deployed 100% of budget to top-ranked ad.",
        creative_recommendations=[],
        next_tests=[],
        plan_change_triggers=[],
    )
    return AgentTrajectory(
        campaign_id=campaign_id,
        provider="naive_baseline",
        model="greedy-unconstrained-v0",
        tool_calls=tool_calls_log,
        final_plan=plan,
    )


def run_campaign_agent(
    campaign_id: str,
    provider: str = "auto",
    save_trace: bool = True,
) -> AgentTrajectory:
    """Run the budget allocation agent on one campaign and persist its trajectory."""
    import sys

    chosen = _select_provider(provider)
    try:
        if chosen == "openai":
            trajectory = _run_openai_react(campaign_id)
        elif chosen == "anthropic":
            trajectory = _run_anthropic_react(campaign_id)
        elif chosen == "baseline":
            trajectory = _run_baseline_react(campaign_id)
        else:
            trajectory = _run_fallback_react(campaign_id)
    except Exception as exc:
        if provider != "auto":
            raise
        _UNAVAILABLE_PROVIDERS.add(chosen)
        print(
            f"[WARN] {chosen} unavailable ({type(exc).__name__}); falling back to deterministic policy.",
            file=sys.stderr,
        )
        trajectory = _run_fallback_react(campaign_id)

    if save_trace:
        LOGS_DIR.mkdir(parents=True, exist_ok=True)
        trace_path = LOGS_DIR / f"{campaign_id}_trace.json"
        trace_path.write_text(trajectory.model_dump_json(indent=2), encoding="utf-8")

    return trajectory


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Marketing Budget Agent on a campaign.")
    parser.add_argument("--campaign_id", required=True, help="Campaign ID, e.g. CAMP_001")
    parser.add_argument(
        "--provider",
        default="auto",
        choices=["auto", "openai", "anthropic", "fallback", "baseline"],
        help="LLM provider, deterministic fallback, or naive baseline.",
    )
    args = parser.parse_args()

    trajectory = run_campaign_agent(args.campaign_id, provider=args.provider)
    print(trajectory.final_plan.model_dump_json(indent=2))


if __name__ == "__main__":
    main()
