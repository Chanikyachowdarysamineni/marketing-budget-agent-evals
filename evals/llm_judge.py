"""Layer 2: LLM-as-a-Judge (with deterministic evidence-grounding fallback)."""

from __future__ import annotations

import json
import os
import re
from typing import Any

from agent.schemas import AgentTrajectory

_UNAVAILABLE_JUDGE_PROVIDERS: set[str] = set()

JUDGE_SYSTEM_PROMPT = """You are an independent QA Auditor for a Marketing Budget Allocation Agent.
Compare the raw deterministic tool outputs against the agent's final CampaignDecisionPlan.
Score three dimensions strictly from 0.0 to 1.0:
1. claim_to_evidence_grounding: Are cited CPAs, guardrail rates, and creative attributes present in tool outputs?
2. fair_comparison_logic: Did the agent optimize the primary KPI over comparable mature windows (not raw clicks or penalizing immature markets)?
3. actionability_of_triggers: Are plan_change_triggers specific, quantitative, and tied to attribution lag / KPIs?

Return ONLY JSON:
{
  "claim_to_evidence_grounding": 0.0,
  "fair_comparison_logic": 0.0,
  "actionability_of_triggers": 0.0,
  "overall_score": 0.0,
  "passed": true,
  "critique": "..."
}
"""


def _extract_json(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence:
        cleaned = fence.group(1)
    else:
        brace = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if brace:
            cleaned = brace.group(0)
    return json.loads(cleaned)


def _judge_with_openai(payload: str) -> dict[str, Any]:
    from openai import OpenAI

    client = OpenAI()
    model = os.getenv("OPENAI_JUDGE_MODEL", os.getenv("OPENAI_MODEL", "gpt-4o"))
    resp = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": JUDGE_SYSTEM_PROMPT},
            {"role": "user", "content": payload},
        ],
        temperature=0.0,
    )
    data = _extract_json(resp.choices[0].message.content or "{}")
    data["judge_mode"] = f"openai:{model}"
    return data


def _judge_with_anthropic(payload: str) -> dict[str, Any]:
    from anthropic import Anthropic

    client = Anthropic()
    model = os.getenv("ANTHROPIC_JUDGE_MODEL", os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest"))
    resp = client.messages.create(
        model=model,
        system=JUDGE_SYSTEM_PROMPT,
        messages=[{"role": "user", "content": payload}],
        max_tokens=1024,
        temperature=0.0,
    )
    text = "\n".join(b.text for b in resp.content if b.type == "text")
    data = _extract_json(text)
    data["judge_mode"] = f"anthropic:{model}"
    return data


def _deterministic_rubric_judge(trajectory: AgentTrajectory) -> dict[str, Any]:
    """Verify claim-to-evidence grounding, comparison logic, and trigger specificity offline."""
    plan = trajectory.final_plan
    tool_outputs: dict[str, Any] = {tc.tool_name: tc.output for tc in trajectory.tool_calls}

    creatives = tool_outputs.get("inspect_creative_details") or []
    perf_rows = tool_outputs.get("query_performance") or []
    brief = tool_outputs.get("get_client_brief") or {}

    # 1. Creative & Evidence Grounding
    creative_tokens: set[str] = set()
    for c in creatives:
        for field in ("ad_id", "version_id", "cta", "headline", "format", "landing_page_hook"):
            val = c.get(field)
            if val:
                creative_tokens.add(str(val).lower())

    recs_text = " ".join(
        f"{r.target_ad_id} {r.proposed_change} {r.hypothesis}".lower()
        for r in plan.creative_recommendations
    )
    matched_tokens = sum(1 for tok in creative_tokens if tok in recs_text)
    grounding_score = 1.0 if (plan.creative_recommendations and matched_tokens >= 2) else 0.5

    # 2. Fair Comparison Logic (no funding immature or vanity-only reasoning)
    perf_by_key = {(r["ad_id"], r["version_id"], r["market"]): r for r in perf_rows}
    fair_ok = True
    critiques: list[str] = []
    for alloc in plan.allocations:
        row = perf_by_key.get((alloc.ad_id, alloc.version_id, alloc.market))
        if row is None:
            fair_ok = False
            critiques.append(f"Allocation references missing segment {alloc.ad_id}/{alloc.market}.")
        elif not row.get("is_mature", True) and alloc.amount > 0:
            fair_ok = False
            critiques.append(f"Allocated budget to immature segment {alloc.ad_id}/{alloc.market}.")
        elif not row.get("guardrail_compliant", True) and alloc.amount > 0:
            fair_ok = False
            critiques.append(f"Funded guardrail-breaching segment {alloc.ad_id}/{alloc.market}.")

    # Check if primary KPI is referenced in rationales/reasons
    primary_kpi = str(brief.get("primary_kpi", "")).lower()
    combined_rationale = (
        plan.unallocated_reason + " " + " ".join(a.rationale for a in plan.allocations)
    ).lower()
    if primary_kpi and primary_kpi not in combined_rationale and "cpa" not in combined_rationale:
        fair_ok = False
        critiques.append("Rationales do not cite primary KPI.")

    fair_score = 1.0 if fair_ok else 0.3

    # 3. Actionability of Triggers (quantitative numbers + condition words)
    has_triggers = len(plan.plan_change_triggers) > 0
    quant_triggers = [
        t
        for t in plan.plan_change_triggers
        if re.search(r"(\$\d+|\d+%|\d+\s*day|\b\d+(?:\.\d+)?\b)", t, flags=re.IGNORECASE)
        and re.search(r"(if|once|when|exceed|below|<=|>=|<|>)", t, flags=re.IGNORECASE)
    ]
    trigger_score = 1.0 if (has_triggers and len(quant_triggers) == len(plan.plan_change_triggers)) else (0.6 if quant_triggers else 0.2)

    overall = round((grounding_score + fair_score + trigger_score) / 3.0, 3)
    return {
        "claim_to_evidence_grounding": grounding_score,
        "fair_comparison_logic": fair_score,
        "actionability_of_triggers": trigger_score,
        "overall_score": overall,
        "passed": overall >= 0.8,
        "judge_mode": "deterministic_rubric",
        "critique": "All evidence, comparison, and quantitative trigger checks passed."
        if not critiques
        else " ".join(critiques),
    }


def evaluate_with_judge(trajectory: AgentTrajectory, provider: str = "auto") -> dict[str, Any]:
    """Run Layer 2 claim-to-evidence evaluation using an LLM judge or offline rubric."""
    payload = json.dumps(
        {
            "tool_calls": [tc.model_dump() for tc in trajectory.tool_calls],
            "final_plan": trajectory.final_plan.model_dump(),
        },
        indent=2,
    )

    try:
        if provider == "openai" or (
            provider == "auto"
            and os.getenv("OPENAI_API_KEY")
            and "openai" not in _UNAVAILABLE_JUDGE_PROVIDERS
        ):
            return _judge_with_openai(payload)
        if provider == "anthropic" or (
            provider == "auto"
            and os.getenv("ANTHROPIC_API_KEY")
            and "anthropic" not in _UNAVAILABLE_JUDGE_PROVIDERS
        ):
            return _judge_with_anthropic(payload)
    except Exception as exc:
        if provider != "auto":
            raise
        if os.getenv("OPENAI_API_KEY"):
            _UNAVAILABLE_JUDGE_PROVIDERS.add("openai")
        if os.getenv("ANTHROPIC_API_KEY"):
            _UNAVAILABLE_JUDGE_PROVIDERS.add("anthropic")
        result = _deterministic_rubric_judge(trajectory)
        result["judge_mode"] = f"deterministic_rubric (fallback after {type(exc).__name__})"
        return result
    return _deterministic_rubric_judge(trajectory)
