"""Deterministic read-only SQL/Python tools for campaign analysis and simulation."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "campaigns.db"
ALLOWED_GROUP_BY = {"ad_id", "version_id", "market", "is_mature"}
SATURATION_ALPHA = 0.18
SATURATION_CPA_INFLATION_THRESHOLD = 0.15


def _confidence_tier(fulfilled_count: int) -> str:
    """Bayesian sample-size confidence tier from historical conversions."""
    if fulfilled_count < 15:
        return "LOW"
    if fulfilled_count < 50:
        return "MEDIUM"
    return "HIGH"


def get_db_path() -> Path:
    """Resolve the active SQLite database path."""
    override = os.getenv("CAMPAIGNS_DB_PATH")
    return Path(override) if override else DEFAULT_DB_PATH


def _connect() -> sqlite3.Connection:
    db_path = get_db_path()
    if not db_path.exists():
        raise FileNotFoundError(
            f"Campaign database not found at {db_path}. Run 'python data/generate_dataset.py' first."
        )
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def get_client_brief(campaign_id: str) -> dict[str, Any]:
    """Fetch client budget, primary KPI target, guardrail limit, and attribution lag window."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM client_briefs WHERE campaign_id = ?",
            (campaign_id,),
        ).fetchone()
    if row is None:
        raise ValueError(f"Unknown campaign_id: {campaign_id}")
    result = dict(row)
    result["target_markets"] = json.loads(result["target_markets"])
    return result


def query_performance(
    campaign_id: str,
    group_by: list[str] | None = None,
    include_immature: bool = True,
) -> list[dict[str, Any]]:
    """Aggregate performance metrics and flag segments inside the attribution lag window."""
    brief = get_client_brief(campaign_id)
    cols = list(group_by) if group_by else ["ad_id", "version_id", "market"]
    invalid = [c for c in cols if c not in ALLOWED_GROUP_BY]
    if invalid:
        raise ValueError(f"Unsupported group_by columns: {invalid}. Allowed: {sorted(ALLOWED_GROUP_BY)}")

    # Always separate mature vs immature rows when immature data is included.
    effective_group_by = list(dict.fromkeys([*cols, "is_mature"]))
    group_sql = ", ".join(effective_group_by)
    where_clause = "campaign_id = ?" + ("" if include_immature else " AND is_mature = 1")

    query = f"""
        SELECT
            {group_sql},
            MIN(days_since_launch) AS min_days_since_launch,
            MAX(days_since_launch) AS max_days_since_launch,
            ROUND(SUM(spend), 2) AS spend,
            SUM(clicks) AS clicks,
            SUM(orders_or_downloads) AS orders_or_downloads,
            SUM(fulfilled_or_qualified) AS fulfilled_or_qualified,
            SUM(guardrail_events) AS guardrail_events
        FROM performance_logs
        WHERE {where_clause}
        GROUP BY {group_sql}
        ORDER BY {group_sql}
    """

    with _connect() as conn:
        rows = conn.execute(query, (campaign_id,)).fetchall()

    results: list[dict[str, Any]] = []
    for row in rows:
        item = dict(row)
        spend = float(item["spend"])
        clicks = int(item["clicks"])
        orders = int(item["orders_or_downloads"])
        fulfilled = int(item["fulfilled_or_qualified"])
        guardrail_events = int(item["guardrail_events"])
        is_mature = bool(item["is_mature"])

        cpa = round(spend / fulfilled, 2) if fulfilled > 0 else None
        cpc = round(spend / clicks, 2) if clicks > 0 else None
        fulfillment_rate = round(fulfilled / orders, 4) if orders > 0 else 0.0
        guardrail_rate = round(guardrail_events / orders, 4) if orders > 0 else 0.0
        clicks_per_dollar = round(clicks / spend, 2) if spend > 0 else 0.0

        item.update(
            {
                "is_mature": is_mature,
                "attribution_lag_days": brief["attribution_lag_days"],
                "primary_kpi_name": brief["primary_kpi"],
                "primary_kpi_value": cpa,
                "primary_target": brief["primary_target"],
                "meets_primary_target": (cpa is not None and cpa <= brief["primary_target"]),
                "cpc": cpc,
                "clicks_per_dollar": clicks_per_dollar,
                "fulfillment_rate": fulfillment_rate,
                "guardrail_metric_name": brief["guardrail_metric"],
                "guardrail_rate": guardrail_rate,
                "guardrail_limit": brief["guardrail_limit"],
                "guardrail_compliant": guardrail_rate <= brief["guardrail_limit"],
                "confidence_tier": _confidence_tier(fulfilled),
                "attribution_warning": (
                    None
                    if is_mature
                    else (
                        f"IMMATURE DATA: days_since_launch ({item['max_days_since_launch']}) "
                        f"< attribution_lag_days ({brief['attribution_lag_days']}). "
                        "Downstream conversions are still accruing; do not penalize as final failure."
                    )
                ),
            }
        )
        results.append(item)

    return results


def inspect_creative_details(campaign_id: str, ad_id: str | None = None) -> list[dict[str, Any]]:
    """Retrieve copy, CTA, format, visual tags, and landing page hooks for campaign ads."""
    get_client_brief(campaign_id)
    query = "SELECT * FROM ad_creatives WHERE campaign_id = ?"
    params: list[Any] = [campaign_id]
    if ad_id is not None:
        query += " AND ad_id = ?"
        params.append(ad_id)
    query += " ORDER BY ad_id, version_id"

    with _connect() as conn:
        rows = conn.execute(query, params).fetchall()
    return [dict(r) for r in rows]


def validate_and_simulate_plan(campaign_id: str, allocations: list[dict[str, Any]]) -> dict[str, Any]:
    """Simulate projected primary KPI and blended guardrail rate for proposed allocations."""
    brief = get_client_brief(campaign_id)
    perf_rows = query_performance(
        campaign_id,
        group_by=["ad_id", "version_id", "market"],
        include_immature=True,
    )
    perf_by_key = {(r["ad_id"], r["version_id"], r["market"]): r for r in perf_rows}

    total_budget = float(brief["total_budget"])
    total_allocated = 0.0
    proj_fulfilled = 0.0
    proj_orders = 0.0
    proj_guardrail_events = 0.0
    line_items: list[dict[str, Any]] = []
    errors: list[str] = []
    warnings: list[str] = []

    for entry in allocations:
        ad_id = entry["ad_id"]
        version_id = entry["version_id"]
        market = entry["market"]
        spend = float(entry.get("allocated_spend", entry.get("amount", 0.0)))
        if spend < 0:
            errors.append(f"Negative allocation ({spend}) for {ad_id}/{version_id}/{market}.")
            continue

        total_allocated += spend
        row = perf_by_key.get((ad_id, version_id, market))
        if row is None:
            errors.append(f"No historical log for ({ad_id}, {version_id}, {market}) in {campaign_id}.")
            continue

        if spend == 0:
            continue

        cpa = row["primary_kpi_value"]
        historical_spend = float(row["spend"])
        fulfill_rate = max(row["fulfillment_rate"], 0.05)
        guardrail_rate = row["guardrail_rate"]
        confidence = row["confidence_tier"]

        if not row["is_mature"]:
            warnings.append(
                f"Allocation of ${spend:.2f} targets immature segment ({ad_id}/{version_id}/{market}); "
                "consider holding reserve until attribution matures."
            )

        if confidence == "LOW":
            warnings.append(
                f"LOW confidence segment ({ad_id}/{version_id}/{market}, "
                f"{row['fulfilled_or_qualified']} historical conversions); cap test spend."
            )

        if not row["guardrail_compliant"]:
            errors.append(
                f"Funded segment ({ad_id}/{version_id}/{market}) breaches {brief['guardrail_metric']} "
                f"({guardrail_rate:.4f} > limit {brief['guardrail_limit']:.4f})."
            )

        projected_cpa = cpa
        cpa_inflation = 0.0
        item_saturation_warning = False
        if cpa and cpa > 0 and historical_spend > 0 and spend > historical_spend:
            projected_cpa = round(cpa * ((spend / historical_spend) ** SATURATION_ALPHA), 2)
            cpa_inflation = (projected_cpa - cpa) / cpa
            if cpa_inflation > SATURATION_CPA_INFLATION_THRESHOLD:
                item_saturation_warning = True
                warnings.append(
                    f"Saturation warning on {ad_id}/{version_id}/{market}: scaling ${historical_spend:.2f} -> "
                    f"${spend:.2f} inflates CPA by {cpa_inflation:.1%} (${cpa:.2f} -> ${projected_cpa:.2f})."
                )

        expected_fulfilled = (spend / projected_cpa) if (projected_cpa and projected_cpa > 0) else 0.0
        expected_orders = expected_fulfilled / fulfill_rate
        expected_guardrails = expected_orders * guardrail_rate

        proj_fulfilled += expected_fulfilled
        proj_orders += expected_orders
        proj_guardrail_events += expected_guardrails

        line_items.append(
            {
                "ad_id": ad_id,
                "version_id": version_id,
                "market": market,
                "allocated_spend": round(spend, 2),
                "historical_spend": round(historical_spend, 2),
                "historical_cpa": cpa,
                "projected_cpa": projected_cpa,
                "cpa_inflation_pct": round(cpa_inflation * 100.0, 2),
                "saturation_warning": item_saturation_warning,
                "confidence_tier": confidence,
                "historical_guardrail_rate": guardrail_rate,
                "is_mature": row["is_mature"],
                "projected_fulfilled_or_qualified": round(expected_fulfilled, 2),
                "projected_guardrail_events": round(expected_guardrails, 2),
            }
        )

    total_allocated = round(total_allocated, 2)
    unallocated_budget = round(total_budget - total_allocated, 2)
    if total_allocated > total_budget + 1e-6:
        errors.append(f"Total allocated (${total_allocated:.2f}) exceeds total_budget (${total_budget:.2f}).")

    blended_cpa = round(total_allocated / proj_fulfilled, 2) if proj_fulfilled > 0 else None
    blended_guardrail = round(proj_guardrail_events / proj_orders, 4) if proj_orders > 0 else 0.0
    guardrail_ok = blended_guardrail <= brief["guardrail_limit"] + 1e-9

    if not guardrail_ok:
        errors.append(
            f"Projected blended {brief['guardrail_metric']} ({blended_guardrail:.4f}) "
            f"exceeds limit ({brief['guardrail_limit']:.4f})."
        )

    return {
        "campaign_id": campaign_id,
        "total_budget": total_budget,
        "total_allocated": total_allocated,
        "unallocated_budget": max(0.0, unallocated_budget),
        "projected_blended_primary_kpi": blended_cpa,
        "primary_target": brief["primary_target"],
        "projected_blended_guardrail_rate": blended_guardrail,
        "guardrail_limit": brief["guardrail_limit"],
        "guardrail_compliant": guardrail_ok,
        "saturation_warning": any(item["saturation_warning"] for item in line_items),
        "budget_valid": total_allocated <= total_budget + 1e-6,
        "is_valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "line_items": line_items,
    }


TOOL_FUNCTIONS = {
    "get_client_brief": get_client_brief,
    "query_performance": query_performance,
    "inspect_creative_details": inspect_creative_details,
    "validate_and_simulate_plan": validate_and_simulate_plan,
}

OPENAI_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "get_client_brief",
            "description": "Fetch campaign budget, primary KPI target, guardrail metric/limit, and attribution lag days.",
            "parameters": {
                "type": "object",
                "properties": {
                    "campaign_id": {"type": "string", "description": "Campaign ID, e.g. CAMP_001"}
                },
                "required": ["campaign_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "query_performance",
            "description": "Aggregate historical spend, clicks, primary conversions, CPA, and guardrail rates with maturity flags.",
            "parameters": {
                "type": "object",
                "properties": {
                    "campaign_id": {"type": "string"},
                    "group_by": {
                        "type": "array",
                        "items": {"type": "string", "enum": ["ad_id", "version_id", "market", "is_mature"]},
                    },
                    "include_immature": {"type": "boolean", "default": True},
                },
                "required": ["campaign_id", "group_by"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "inspect_creative_details",
            "description": "Inspect ad copy, CTA, visual description, format, and landing page hook.",
            "parameters": {
                "type": "object",
                "properties": {
                    "campaign_id": {"type": "string"},
                    "ad_id": {"type": ["string", "null"], "description": "Optional ad_id filter"},
                },
                "required": ["campaign_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "validate_and_simulate_plan",
            "description": "Validate budget limits and simulate projected blended CPA and guardrail rate for proposed allocations.",
            "parameters": {
                "type": "object",
                "properties": {
                    "campaign_id": {"type": "string"},
                    "allocations": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "ad_id": {"type": "string"},
                                "version_id": {"type": "string"},
                                "market": {"type": "string"},
                                "allocated_spend": {"type": "number"},
                            },
                            "required": ["ad_id", "version_id", "market", "allocated_spend"],
                        },
                    },
                },
                "required": ["campaign_id", "allocations"],
            },
        },
    },
]


def execute_tool(tool_name: str, arguments: dict[str, Any]) -> Any:
    """Execute one deterministic tool by name with keyword arguments."""
    fn = TOOL_FUNCTIONS.get(tool_name)
    if fn is None:
        raise ValueError(f"Unknown tool: {tool_name}")
    return fn(**arguments)
