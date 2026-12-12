"""ReAct / function-calling agent runner with OpenAI, Anthropic, and deterministic fallback."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any, Callable

from dotenv import load_dotenv

from agent.prompts import AUDITOR_SYSTEM_PROMPT, SYSTEM_PROMPT
from agent.schemas import (
    AgentTrajectory,
    AllocationItem,
    AuditorCritique,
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


def _audit_plan_deterministic(
    plan: CampaignDecisionPlan,
    brief: dict[str, Any],
    perf_rows: list[dict[str, Any]],
    sim_result: dict[str, Any],
) -> AuditorCritique:
    """Risk & Guardrail Auditor evaluating math, guardrails, saturation, confidence, and triggers."""
    violations: list[str] = []
    adjustments: list[str] = []
    total_budget = float(brief["total_budget"])

    if not sim_result["is_valid"]:
        violations.extend(sim_result["errors"])
        adjustments.append("Remove guardrail-breaching allocations and reconcile total spend within budget.")

    alloc_sum = round(sum(a.amount for a in plan.allocations), 2)
    if abs((alloc_sum + plan.unallocated_budget) - total_budget) > 0.01:
        violations.append(
            f"Budget mismatch: alloc=${alloc_sum:.2f} + unalloc=${plan.unallocated_budget:.2f} != ${total_budget:.2f}."
        )
        adjustments.append("Adjust allocations or unallocated_budget so sum equals total_budget.")

    immature_markets = {r["market"] for r in perf_rows if not r["is_mature"]}
    if immature_markets:
        immature_spend = sum(a.amount for a in plan.allocations if a.market in immature_markets)
        if immature_spend > 0:
            violations.append(f"Allocated ${immature_spend:.2f} directly to immature market(s) {sorted(immature_markets)}.")
            adjustments.append("Move immature market spend into unallocated_budget reserve.")
        if plan.unallocated_budget < 0.10 * total_budget:
            violations.append("Insufficient attribution-lag reserve (<10% of total_budget) for immature market(s).")
            adjustments.append("Hold at least 20-25% of total_budget in unallocated_budget.")

    valid_mature_ads = {
        r["ad_id"]
        for r in perf_rows
        if r["is_mature"]
        and r["guardrail_compliant"]
        and r["primary_kpi_value"] is not None
        and r["primary_kpi_value"] <= float(brief["primary_target"]) * 1.05
    }
    ad_spend_totals: dict[str, float] = {}
    for a in plan.allocations:
        ad_spend_totals[a.ad_id] = ad_spend_totals.get(a.ad_id, 0.0) + a.amount

    if len(valid_mature_ads) >= 2 and sim_result.get("saturation_warning"):
        for ad_id, ad_amt in ad_spend_totals.items():
            if total_budget > 0 and ad_amt > 0.80 * total_budget:
                violations.append(
                    f"Concentration & saturation risk: {ad_id} receives ${ad_amt:,.2f} "
                    f"({ad_amt / total_budget:.1%} > 80%) while triggering diminishing-returns saturation."
                )
                adjustments.append(
                    f"Diversify across >=2 valid ads ({sorted(valid_mature_ads)}) so no single ad exceeds 80% of budget."
                )

    has_non_low = any(
        r["confidence_tier"] in ("MEDIUM", "HIGH")
        for r in perf_rows
        if r["ad_id"] in valid_mature_ads
    )
    if has_non_low:
        for item in sim_result.get("line_items", []):
            if item["confidence_tier"] == "LOW" and total_budget > 0 and item["allocated_spend"] > 0.20 * total_budget:
                violations.append(
                    f"Over-allocated ${item['allocated_spend']:.2f} to LOW-confidence segment "
                    f"{item['ad_id']}/{item['version_id']}/{item['market']}."
                )
                adjustments.append("Cap LOW-confidence segment spend at <= 15% of total_budget.")

    if not plan.plan_change_triggers:
        violations.append("Missing quantitative plan_change_triggers.")
        adjustments.append("Add quantitative CPA, guardrail, and attribution-lag triggers.")

    return AuditorCritique(
        approved=len(violations) == 0,
        violations=violations,
        required_adjustments=adjustments,
    )


def _log_critic_loop(
    campaign_id: str,
    draft_plan: CampaignDecisionPlan,
    critique: AuditorCritique,
    final_plan: CampaignDecisionPlan,
    revision_count: int,
) -> None:
    draft_alloc = sum(a.amount for a in draft_plan.allocations)
    final_alloc = sum(a.amount for a in final_plan.allocations)
    status = "APPROVED" if critique.approved else f"REVISED ({revision_count}x)"
    print(
        f"[{campaign_id}] [Media Buyer Draft: ${draft_alloc:,.0f} across {len(draft_plan.allocations)} slices] -> "
        f"[Guardrail Auditor Critique: {status}] -> "
        f"[Final Plan: ${final_alloc:,.0f} allocated / ${final_plan.unallocated_budget:,.0f} reserve]",
        file=sys.stderr,
    )


def _emit(on_event: Callable[[str, dict[str, Any]], None] | None, event: str, data: dict[str, Any]) -> None:
    if on_event is not None:
        on_event(event, data)


def _run_openai_react(
    campaign_id: str,
    max_steps: int = 8,
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> AgentTrajectory:
    """Execute Propose -> Critique -> Finalize loop via OpenAI Chat Completions."""
    from openai import OpenAI

    client = OpenAI()
    model = os.getenv("OPENAI_MODEL", "gpt-4o")
    _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "started", "message": f"Media Buyer started ({model})"})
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

    def _next_plan() -> CampaignDecisionPlan:
        for step in range(len(tool_calls_log) + 1, len(tool_calls_log) + max_steps + 1):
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
                    t0 = time.perf_counter()
                    output = execute_tool(tc.function.name, args)
                    dur_ms = round((time.perf_counter() - t0) * 1000, 1)
                    tool_calls_log.append(
                        ToolCallRecord(step=step, tool_name=tc.function.name, arguments=args, output=output)
                    )
                    _emit(on_event, "tool_call", {"step": step, "tool_name": tc.function.name, "arguments": args, "output": output, "duration_ms": dur_ms})
                    messages.append({"role": "tool", "tool_call_id": tc.id, "content": json.dumps(output)})
                continue
            messages.append(assistant_msg)
            return CampaignDecisionPlan.model_validate(_extract_json_block(msg.content or "{}"))
        raise RuntimeError(f"OpenAI agent exceeded {max_steps} steps without a final plan for {campaign_id}.")

    draft_plan = _next_plan()
    _emit(on_event, "draft_plan", draft_plan.model_dump())
    current_plan = draft_plan
    auditor_history: list[AuditorCritique] = []
    revision_count = 0

    for round_idx in range(3):
        _emit(on_event, "agent_phase", {"phase": "auditor", "status": "reviewing", "message": f"Guardrail Auditor reviewing round {round_idx + 1}"})
        sim_payload = [
            {"ad_id": a.ad_id, "version_id": a.version_id, "market": a.market, "allocated_spend": a.amount}
            for a in current_plan.allocations
        ]
        sim_out = execute_tool("validate_and_simulate_plan", {"campaign_id": campaign_id, "allocations": sim_payload})
        auditor_resp = client.chat.completions.create(
            model=model,
            messages=[
                {"role": "system", "content": AUDITOR_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "tool_outputs": [tc.model_dump() for tc in tool_calls_log],
                            "simulation": sim_out,
                            "draft_plan": current_plan.model_dump(),
                        }
                    ),
                },
            ],
            temperature=0.0,
        )
        critique = AuditorCritique.model_validate(_extract_json_block(auditor_resp.choices[0].message.content or "{}"))
        auditor_history.append(critique)
        _emit(on_event, "auditor_critique", {"round": round_idx + 1, "revision_count": revision_count, **critique.model_dump()})
        if critique.approved or round_idx == 2:
            break
        revision_count += 1
        _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "revising", "message": f"Media Buyer revising plan (round {revision_count})"})
        messages.append(
            {
                "role": "user",
                "content": (
                    f"Guardrail Auditor rejected your draft plan with violations: {critique.violations}. "
                    f"Required adjustments: {critique.required_adjustments}. "
                    "Revise allocations, re-run validate_and_simulate_plan, and return updated CampaignDecisionPlan JSON."
                ),
            }
        )
        current_plan = _next_plan()

    final_critique = auditor_history[-1]
    _log_critic_loop(campaign_id, draft_plan, final_critique, current_plan, revision_count)
    return AgentTrajectory(
        campaign_id=campaign_id,
        provider="openai",
        model=model,
        tool_calls=tool_calls_log,
        draft_plan=draft_plan,
        auditor_critique=final_critique,
        auditor_history=auditor_history,
        revision_count=revision_count,
        final_plan=current_plan,
        raw_messages=messages,
    )


def _run_anthropic_react(
    campaign_id: str,
    max_steps: int = 8,
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> AgentTrajectory:
    """Execute Propose -> Critique -> Finalize loop via Anthropic Messages API."""
    from anthropic import Anthropic

    client = Anthropic()
    model = os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest")
    _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "started", "message": f"Media Buyer started ({model})"})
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

    def _next_plan() -> CampaignDecisionPlan:
        for step in range(len(tool_calls_log) + 1, len(tool_calls_log) + max_steps + 1):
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
                    t0 = time.perf_counter()
                    output = execute_tool(tu.name, args)
                    dur_ms = round((time.perf_counter() - t0) * 1000, 1)
                    tool_calls_log.append(
                        ToolCallRecord(step=step, tool_name=tu.name, arguments=args, output=output)
                    )
                    _emit(on_event, "tool_call", {"step": step, "tool_name": tu.name, "arguments": args, "output": output, "duration_ms": dur_ms})
                    tool_results.append({"type": "tool_result", "tool_use_id": tu.id, "content": json.dumps(output)})
                messages.append({"role": "user", "content": tool_results})
                continue
            text_parts = [b.text for b in response.content if b.type == "text"]
            return CampaignDecisionPlan.model_validate(_extract_json_block("\n".join(text_parts)))
        raise RuntimeError(f"Anthropic agent exceeded {max_steps} steps without a final plan for {campaign_id}.")

    draft_plan = _next_plan()
    _emit(on_event, "draft_plan", draft_plan.model_dump())
    current_plan = draft_plan
    auditor_history: list[AuditorCritique] = []
    revision_count = 0

    for round_idx in range(3):
        _emit(on_event, "agent_phase", {"phase": "auditor", "status": "reviewing", "message": f"Guardrail Auditor reviewing round {round_idx + 1}"})
        sim_payload = [
            {"ad_id": a.ad_id, "version_id": a.version_id, "market": a.market, "allocated_spend": a.amount}
            for a in current_plan.allocations
        ]
        sim_out = execute_tool("validate_and_simulate_plan", {"campaign_id": campaign_id, "allocations": sim_payload})
        auditor_resp = client.messages.create(
            model=model,
            system=AUDITOR_SYSTEM_PROMPT,
            messages=[
                {
                    "role": "user",
                    "content": json.dumps(
                        {
                            "tool_outputs": [tc.model_dump() for tc in tool_calls_log],
                            "simulation": sim_out,
                            "draft_plan": current_plan.model_dump(),
                        }
                    ),
                }
            ],
            max_tokens=1024,
            temperature=0.0,
        )
        crit_text = "\n".join(b.text for b in auditor_resp.content if b.type == "text")
        critique = AuditorCritique.model_validate(_extract_json_block(crit_text))
        auditor_history.append(critique)
        _emit(on_event, "auditor_critique", {"round": round_idx + 1, "revision_count": revision_count, **critique.model_dump()})
        if critique.approved or round_idx == 2:
            break
        revision_count += 1
        _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "revising", "message": f"Media Buyer revising plan (round {revision_count})"})
        messages.append(
            {
                "role": "user",
                "content": (
                    f"Guardrail Auditor rejected your draft plan with violations: {critique.violations}. "
                    f"Required adjustments: {critique.required_adjustments}. "
                    "Revise allocations, re-run validate_and_simulate_plan, and return updated CampaignDecisionPlan JSON."
                ),
            }
        )
        current_plan = _next_plan()

    final_critique = auditor_history[-1]
    _log_critic_loop(campaign_id, draft_plan, final_critique, current_plan, revision_count)
    return AgentTrajectory(
        campaign_id=campaign_id,
        provider="anthropic",
        model=model,
        tool_calls=tool_calls_log,
        draft_plan=draft_plan,
        auditor_critique=final_critique,
        auditor_history=auditor_history,
        revision_count=revision_count,
        final_plan=current_plan,
        raw_messages=messages,
    )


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


def _build_diversified_slices(
    eligible: list[dict[str, Any]],
    deployable: float,
    total_budget: float,
    brief: dict[str, Any],
    diversify_ads: bool,
) -> tuple[list[dict[str, Any]], list[AllocationItem]]:
    """Allocate deployable budget across eligible slices with optional ad-saturation diversification."""
    lag_days = int(brief["attribution_lag_days"])
    primary_target = float(brief["primary_target"])
    guardrail_limit = float(brief["guardrail_limit"])

    ranked_all = sorted(eligible, key=lambda r: r["primary_kpi_value"])
    if diversify_ads:
        # Ensure at least one slice per distinct valid ad_id, capping any single ad_id at <= 70% of total_budget.
        selected: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, str, str]] = set()
        distinct_ads = []
        for r in ranked_all:
            if r["ad_id"] not in distinct_ads:
                distinct_ads.append(r["ad_id"])
                k = (r["ad_id"], r["version_id"], r["market"])
                seen_keys.add(k)
                selected.append(r)
        for r in ranked_all:
            if len(selected) >= 5:
                break
            k = (r["ad_id"], r["version_id"], r["market"])
            if k not in seen_keys:
                seen_keys.add(k)
                selected.append(r)
    else:
        selected = ranked_all[:4]

    # Weight inversely by CPA, penalizing LOW confidence segments when diversifying
    raw_weights = []
    for r in selected:
        w = 1.0 / max(r["primary_kpi_value"], 0.01)
        if diversify_ads and r.get("confidence_tier") == "LOW":
            w *= 0.35
        raw_weights.append(w)
    weight_sum = sum(raw_weights)
    amounts = [round(deployable * (w / weight_sum), 2) for w in raw_weights]

    if diversify_ads and len({r["ad_id"] for r in selected}) >= 2:
        max_per_ad = round(0.70 * total_budget, 2)
        ad_totals: dict[str, float] = {}
        for r, amt in zip(selected, amounts):
            ad_totals[r["ad_id"]] = ad_totals.get(r["ad_id"], 0.0) + amt

        excess = 0.0
        for ad_id, ad_tot in ad_totals.items():
            if ad_tot > max_per_ad:
                scale = max_per_ad / ad_tot
                for i, r in enumerate(selected):
                    if r["ad_id"] == ad_id:
                        new_amt = round(amounts[i] * scale, 2)
                        excess += amounts[i] - new_amt
                        amounts[i] = new_amt

        if excess > 0:
            other_indices = [i for i, r in enumerate(selected) if ad_totals[r["ad_id"]] <= max_per_ad]
            if other_indices:
                other_w = sum(raw_weights[i] for i in other_indices)
                for i in other_indices:
                    amounts[i] = round(amounts[i] + excess * (raw_weights[i] / other_w), 2)

    # Reconcile rounding to exact deployable sum
    if amounts:
        amounts[-1] = round(amounts[-1] + (deployable - sum(amounts)), 2)

    payload: list[dict[str, Any]] = []
    items: list[AllocationItem] = []
    for row, amount in zip(selected, amounts):
        if amount <= 0:
            continue
        payload.append(
            {
                "ad_id": row["ad_id"],
                "version_id": row["version_id"],
                "market": row["market"],
                "allocated_spend": amount,
            }
        )
        items.append(
            AllocationItem(
                ad_id=row["ad_id"],
                version_id=row["version_id"],
                market=row["market"],
                amount=amount,
                rationale=(
                    f"Mature {row['confidence_tier']}-confidence segment ({row['max_days_since_launch']}d >= {lag_days}d lag) "
                    f"with {brief['primary_kpi']} ${row['primary_kpi_value']:.2f} (target <= ${primary_target:.2f}) "
                    f"and {brief['guardrail_metric']} {row['guardrail_rate']:.2%} (limit <= {guardrail_limit:.2%})."
                ),
            )
        )
    return payload, items


def _run_fallback_react(
    campaign_id: str,
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> AgentTrajectory:
    """Two-agent deterministic Propose -> Critique -> Finalize loop."""
    tool_calls_log: list[ToolCallRecord] = []
    _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "started", "message": "Media Buyer retrieving campaign brief & telemetry"})

    def call_logged(step: int, name: str, args: dict[str, Any]) -> Any:
        t0 = time.perf_counter()
        out = execute_tool(name, args)
        dur_ms = round((time.perf_counter() - t0) * 1000, 1)
        tool_calls_log.append(ToolCallRecord(step=step, tool_name=name, arguments=args, output=out))
        _emit(on_event, "tool_call", {"step": step, "tool_name": name, "arguments": args, "output": out, "duration_ms": dur_ms})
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

    eligible = [
        r
        for r in mature_rows
        if r["guardrail_compliant"]
        and r["primary_kpi_value"] is not None
        and r["primary_kpi_value"] <= primary_target * 1.05
    ]

    creative_recs = _build_grounded_creative_recommendations(perf_rows, creatives, brief)

    next_tests: list[NextTest] = []
    if immature_markets:
        reserve_preview = round(total_budget * (1.0 if not eligible else 0.25), 2)
        for m in immature_markets:
            next_tests.append(
                NextTest(
                    market_or_ad=f"Market {m}",
                    test_design=(
                        f"Hold ${reserve_preview:,.2f} reserve and observe existing spend in {m} "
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

    def _assemble_plan(diversify_ads: bool, step_num: int) -> tuple[CampaignDecisionPlan, dict[str, Any]]:
        if not eligible:
            alloc_payload: list[dict[str, Any]] = []
            alloc_items: list[AllocationItem] = []
            unalloc = round(total_budget, 2)
            unalloc_reason = (
                f"100% of ${total_budget:,.2f} held unallocated: zero mature ad segments satisfy both "
                f"{brief['primary_kpi']} <= ${primary_target:.2f} and {brief['guardrail_metric']} <= {guardrail_limit:.2%}."
            )
        else:
            reserve_ratio = 0.25 if immature_markets else 0.0
            deployable = round(total_budget - round(total_budget * reserve_ratio, 2), 2)
            alloc_payload, alloc_items = _build_diversified_slices(
                eligible, deployable, total_budget, brief, diversify_ads=diversify_ads
            )
            unalloc = round(total_budget - sum(a.amount for a in alloc_items), 2)
            if immature_markets:
                unalloc_reason = (
                    f"Held ${unalloc:,.2f} ({reserve_ratio:.0%}) reserve because market(s) "
                    f"{', '.join(immature_markets)} are within the {lag_days}-day attribution lag window."
                )
            elif diversify_ads:
                unalloc_reason = (
                    "All mature markets have completed attribution; budget diversified across valid ads to avoid saturation."
                )
            else:
                unalloc_reason = (
                    "All mature markets have completed attribution; full budget deployed to compliant winners."
                )

        sim = call_logged(
            step_num,
            "validate_and_simulate_plan",
            {"campaign_id": campaign_id, "allocations": alloc_payload},
        )
        if not sim["is_valid"]:
            raise RuntimeError(f"Fallback simulation failed validation: {sim['errors']}")

        triggers: list[str] = []
        if immature_markets:
            triggers.append(
                f"Release ${unalloc:,.2f} reserve to {', '.join(immature_markets)} once "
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

        plan_obj = CampaignDecisionPlan(
            campaign_id=campaign_id,
            allocations=alloc_items,
            unallocated_budget=unalloc,
            unallocated_reason=unalloc_reason,
            creative_recommendations=creative_recs,
            next_tests=next_tests,
            plan_change_triggers=triggers,
        )
        return plan_obj, sim

    # Step 1: Media Buyer Draft
    draft_plan, draft_sim = _assemble_plan(diversify_ads=False, step_num=4)
    _emit(on_event, "draft_plan", draft_plan.model_dump())

    # Step 2: Guardrail Auditor Critique
    _emit(on_event, "agent_phase", {"phase": "auditor", "status": "reviewing", "message": "Guardrail Auditor verifying constraints, saturation & sample confidence"})
    critique = _audit_plan_deterministic(draft_plan, brief, perf_rows, draft_sim)
    auditor_history = [critique]
    _emit(on_event, "auditor_critique", {"round": 1, "revision_count": 0, **critique.model_dump()})
    final_plan = draft_plan
    revision_count = 0

    # Step 3: Revision loop (max 2 rounds) if Auditor rejects draft
    if not critique.approved:
        revision_count = 1
        _emit(on_event, "agent_phase", {"phase": "media_buyer", "status": "revising", "message": "Media Buyer revising plan per Auditor critique"})
        final_plan, revised_sim = _assemble_plan(diversify_ads=True, step_num=5)
        _emit(on_event, "agent_phase", {"phase": "auditor", "status": "reviewing", "message": "Guardrail Auditor verifying revised allocation"})
        critique = _audit_plan_deterministic(final_plan, brief, perf_rows, revised_sim)
        auditor_history.append(critique)
        _emit(on_event, "auditor_critique", {"round": 2, "revision_count": revision_count, **critique.model_dump()})

    _log_critic_loop(campaign_id, draft_plan, critique, final_plan, revision_count)
    return AgentTrajectory(
        campaign_id=campaign_id,
        provider="deterministic_fallback",
        model="policy-react-v2",
        tool_calls=tool_calls_log,
        draft_plan=draft_plan,
        auditor_critique=critique,
        auditor_history=auditor_history,
        revision_count=revision_count,
        final_plan=final_plan,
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
    on_event: Callable[[str, dict[str, Any]], None] | None = None,
) -> AgentTrajectory:
    """Run the budget allocation agent on one campaign and persist its trajectory."""
    chosen = _select_provider(provider)
    try:
        if chosen == "openai":
            trajectory = _run_openai_react(campaign_id, on_event=on_event)
        elif chosen == "anthropic":
            trajectory = _run_anthropic_react(campaign_id, on_event=on_event)
        elif chosen == "baseline":
            trajectory = _run_baseline_react(campaign_id)
        else:
            trajectory = _run_fallback_react(campaign_id, on_event=on_event)
    except Exception as exc:
        if provider != "auto":
            raise
        _UNAVAILABLE_PROVIDERS.add(chosen)
        print(
            f"[WARN] {chosen} unavailable ({type(exc).__name__}); falling back to deterministic policy.",
            file=sys.stderr,
        )
        _emit(on_event, "agent_phase", {"phase": "system", "status": "fallback", "message": f"{chosen} unavailable ({type(exc).__name__}); switched to deterministic policy"})
        trajectory = _run_fallback_react(campaign_id, on_event=on_event)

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
