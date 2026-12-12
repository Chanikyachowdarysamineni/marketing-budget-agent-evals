"""Natural-language campaign intent resolver (deterministic + optional LLM fallback)."""

from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path
from typing import Any

from agent.runner import _UNAVAILABLE_PROVIDERS, _extract_json_block
from agent.tools import get_db_path
from data.generate_dataset import SCENARIOS_PATH, generate_dataset


def _load_catalog() -> list[dict[str, Any]]:
    db_path = get_db_path()
    if not db_path.exists():
        generate_dataset(db_path=db_path)
    scenarios = (
        json.loads(Path(SCENARIOS_PATH).read_text(encoding="utf-8"))
        if Path(SCENARIOS_PATH).exists()
        else {}
    )
    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT campaign_id, client_name, industry, total_budget, primary_kpi, guardrail_metric, target_markets "
            "FROM client_briefs ORDER BY campaign_id"
        ).fetchall()

    catalog = []
    for r in rows:
        item = dict(r)
        item["target_markets"] = json.loads(item["target_markets"])
        item["scenarios"] = (scenarios.get(item["campaign_id"]) or {}).get("scenarios", [])
        catalog.append(item)
    return catalog


def _classify_intent(prompt_low: str) -> str:
    if any(k in prompt_low for k in ("all 30", "entire portfolio", "portfolio summary", "global summary", "overall pass")):
        return "global_summary"
    if any(
        k in prompt_low
        for k in (
            "what if",
            "what happens",
            "matur",
            "force ",
            "re-simulat",
            "+20%",
            "% budget",
            "why wasn't",
            "why was",
            "highest-click",
        )
    ):
        return "what_if_simulation"
    if any(k in prompt_low for k in ("show saved", "load trace", "inspect existing", "last run")):
        return "inspect_existing"
    return "run_new"


def _try_llm_resolve(prompt: str, catalog: list[dict[str, Any]], current_campaign_id: str | None) -> dict[str, Any] | None:
    """Optional lightweight LLM structured-output resolver when live API key is available."""
    if not os.getenv("OPENAI_API_KEY") or "openai" in _UNAVAILABLE_PROVIDERS:
        return None
    try:
        from openai import OpenAI

        client = OpenAI()
        model = os.getenv("OPENAI_INTENT_MODEL", "gpt-4o-mini")
        compact_catalog = [
            {
                "id": c["campaign_id"],
                "client": c["client_name"],
                "industry": c["industry"],
                "kpi": c["primary_kpi"],
                "guardrail": c["guardrail_metric"],
                "markets": c["target_markets"],
                "traps": c["scenarios"],
            }
            for c in catalog
        ]
        resp = client.chat.completions.create(
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "Route the user's marketing prompt to the best campaign from the catalog. "
                        "Return ONLY JSON: {\"target_campaign_id\": \"CAMP_XXX\"|null, "
                        "\"intent_type\": \"run_new\"|\"inspect_existing\"|\"what_if_simulation\"|\"global_summary\", "
                        "\"confidence\": 0.0-1.0, \"reasoning\": \"short reason\"}."
                    ),
                },
                {
                    "role": "user",
                    "content": json.dumps(
                        {"prompt": prompt, "current_campaign_id": current_campaign_id, "catalog": compact_catalog}
                    ),
                },
            ],
            temperature=0.0,
            max_tokens=200,
        )
        parsed = _extract_json_block(resp.choices[0].message.content or "{}")
        if parsed.get("target_campaign_id") in {c["campaign_id"] for c in catalog}:
            return parsed
    except Exception:
        _UNAVAILABLE_PROVIDERS.add("openai")
    return None


def resolve_campaign_from_prompt(prompt: str, current_campaign_id: str | None = None) -> dict[str, Any]:
    """Resolve target campaign_id and intent_type from natural language."""
    catalog = _load_catalog()
    by_id = {c["campaign_id"]: c for c in catalog}
    prompt_low = prompt.lower().strip()
    intent_type = _classify_intent(prompt_low)

    # 1. Explicit campaign ID (e.g. CAMP_007, camp 7)
    id_m = re.search(r"\bcamp[_\s-]*0*(\d{1,2})\b", prompt_low)
    if id_m:
        num = int(id_m.group(1))
        cid = f"CAMP_{num:03d}"
        if cid in by_id:
            return {
                "target_campaign_id": cid,
                "intent_type": intent_type,
                "confidence": 1.0,
                "reasoning": f"Matched explicit campaign ID {cid}",
            }

    # 2. Exact or partial client_name match
    for c in catalog:
        full_name = c["client_name"].lower()
        first_word = full_name.split()[0]
        if full_name in prompt_low or (len(first_word) >= 4 and re.search(rf"\b{re.escape(first_word)}\b", prompt_low)):
            return {
                "target_campaign_id": c["campaign_id"],
                "intent_type": intent_type,
                "confidence": 0.98,
                "reasoning": f"Matched client name '{c['client_name']}'",
            }

    # 3. Relative navigation ("next campaign")
    if "next campaign" in prompt_low and current_campaign_id in by_id:
        idx = int(current_campaign_id.split("_")[1])
        next_cid = f"CAMP_{(idx % len(catalog)) + 1:03d}"
        return {
            "target_campaign_id": next_cid,
            "intent_type": "run_new",
            "confidence": 0.95,
            "reasoning": f"Advanced from {current_campaign_id} to {next_cid}",
        }

    # 4. Optional LLM semantic resolution when live key is active
    llm_pick = _try_llm_resolve(prompt, catalog, current_campaign_id)
    if llm_pick:
        return llm_pick

    # 5. Deterministic semantic scoring fallback
    # If this is a what-if on the current campaign without new entity cues, check compatibility
    has_new_entity_cue = any(
        w in prompt_low
        for w in ("ecommerce", "e-commerce", "saas", "b2b", "mobile", "app", "zero valid", "no valid", "return-rate", "return rate", "guardrail breach", "find a campaign", "now check")
    )
    if intent_type == "what_if_simulation" and current_campaign_id in by_id and not has_new_entity_cue:
        curr = by_id[current_campaign_id]
        # If asking about lagging/maturing market and current campaign has no immature market, auto-switch to one that does
        if ("lag" in prompt_low or "matur" in prompt_low) and "immature_market" not in curr["scenarios"]:
            imm_cand = next((c for c in catalog if "immature_market" in c["scenarios"]), None)
            if imm_cand:
                return {
                    "target_campaign_id": imm_cand["campaign_id"],
                    "intent_type": intent_type,
                    "confidence": 0.88,
                    "reasoning": f"Switched to {imm_cand['client_name']} ({imm_cand['campaign_id']}) for immature-market simulation",
                }
        return {
            "target_campaign_id": current_campaign_id,
            "intent_type": intent_type,
            "confidence": 0.92,
            "reasoning": f"Follow-up on active campaign {current_campaign_id}",
        }

    best_score = -1
    best_camp = by_id.get(current_campaign_id or "CAMP_001", catalog[0])
    best_reasons: list[str] = []

    for c in catalog:
        score = 0
        reasons: list[str] = []
        sc_set = set(c["scenarios"])

        if ("ecommerce" in prompt_low or "e-commerce" in prompt_low or "retail" in prompt_low) and c["industry"] == "ecommerce":
            score += 5
            reasons.append("e-commerce industry")
        if ("saas" in prompt_low or "b2b" in prompt_low) and c["industry"] == "b2b_saas":
            score += 6
            reasons.append("B2B SaaS industry")
        if ("mobile" in prompt_low or "app " in prompt_low or " app" in prompt_low) and c["industry"] == "mobile_app":
            score += 5
            reasons.append("mobile app industry")
        if "download" in prompt_low and "download" in c["primary_kpi"]:
            score += 3
            reasons.append("qualified download KPI")

        if any(k in prompt_low for k in ("zero valid", "no valid", "100% reserve", "hold reserve")) and "zero_valid_ad" in sc_set:
            score += 7
            reasons.append("zero-valid-ad scenario")
        if any(k in prompt_low for k in ("return-rate", "return rate", "guardrail", "breach", "spike")):
            if "guardrail_breach" in sc_set:
                score += 5
                reasons.append("guardrail breach scenario")
                if "immature_market" in sc_set:
                    score += 1
            if "return" in prompt_low and c["guardrail_metric"] == "return_rate":
                score += 3
                reasons.append("return_rate guardrail")
        if any(k in prompt_low for k in ("vanity", "highest-click", "high ctr")) and "vanity_trap" in sc_set:
            score += 5
            reasons.append("vanity click trap")
        if any(k in prompt_low for k in ("lag", "immatur", "matur")) and "immature_market" in sc_set:
            score += 5
            reasons.append("attribution lag scenario")

        for mkt in c["target_markets"]:
            if re.search(rf"\b{re.escape(mkt.lower())}\b", prompt_low):
                score += 3
                reasons.append(f"market {mkt}")

        # Prefer non-current campaign slightly if user says "now check ..." or "find a ..."
        if c["campaign_id"] != current_campaign_id and any(k in prompt_low for k in ("now ", "find ", "switch", "another")):
            score += 1

        if score > best_score:
            best_score = score
            best_camp = c
            best_reasons = reasons

    if best_score >= 3:
        return {
            "target_campaign_id": best_camp["campaign_id"],
            "intent_type": intent_type,
            "confidence": min(0.95, 0.65 + best_score * 0.04),
            "reasoning": f"Matched {', '.join(best_reasons)}",
        }

    fallback_cid = current_campaign_id if current_campaign_id in by_id else "CAMP_001"
    return {
        "target_campaign_id": fallback_cid,
        "intent_type": intent_type,
        "confidence": 0.6,
        "reasoning": f"Retained active context {fallback_cid}",
    }
