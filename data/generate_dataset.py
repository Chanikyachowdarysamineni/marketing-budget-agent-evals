"""Generate a deterministic 30-campaign SQLite dataset with embedded edge cases."""

from __future__ import annotations

import json
import random
import sqlite3
from pathlib import Path
from typing import Any

DB_PATH = Path(__file__).resolve().parent / "campaigns.db"
SCENARIOS_PATH = Path(__file__).resolve().parent / "campaign_scenarios.json"

INDUSTRY_CONFIGS: dict[str, dict[str, Any]] = {
    "ecommerce": {
        "clients": [
            "Velora Home",
            "NordicTrail Gear",
            "AuraSkin Labs",
            "Kinetix Footwear",
            "Bramble & Oak",
            "Luma Kitchen",
            "Solstice Apparel",
            "TerraBrew Coffee",
            "Cinder Optics",
            "PureLoom Bedding",
        ],
        "primary_kpi": "cost_per_fulfilled_order",
        "primary_target_range": (24.0, 38.0),
        "guardrail_metric": "return_rate",
        "guardrail_limit": 0.08,
        "attribution_lag_days": 7,
        "good_hook": "Free shipping over $75 with verified 5-star fit guide",
        "bad_guardrail_hook": "100% Free Trial & No-Questions-Asked Instant Returns — Zero Risk!",
        "vanity_hook": "Shocking 80% Flash Mystery Drop — Tap Before It Vanishes!",
        "good_cta": "Shop Best Sellers",
        "bad_cta": "Try Free Now",
        "vanity_cta": "Claim Mystery Deal",
    },
    "b2b_saas": {
        "clients": [
            "StackPulse Ops",
            "LedgerFlow AI",
            "ShieldGrid Cloud",
            "MetricForge BI",
            "QuantaSync Data",
            "HarborHR Suite",
            "DevRelay CI",
            "Veritas Compliance",
            "PipelineIQ",
            "ClearOps Desk",
        ],
        "primary_kpi": "cost_per_qualified_demo",
        "primary_target_range": (85.0, 140.0),
        "guardrail_metric": "disqualification_rate",
        "guardrail_limit": 0.12,
        "attribution_lag_days": 10,
        "good_hook": "SOC2-ready workflow automation for teams of 50+ engineers",
        "bad_guardrail_hook": "Get a $100 Gift Card Just for Booking Any 5-Minute Call!",
        "vanity_hook": "Free Ultimate 2026 Tech Salary Cheat Sheet — Instant Download",
        "good_cta": "Book Team Demo",
        "bad_cta": "Claim $100 Call",
        "vanity_cta": "Get Free PDF",
    },
    "mobile_app": {
        "clients": [
            "PulseFit Coach",
            "MindDrift Sleep",
            "BudgetNest",
            "LinguaSpark",
            "FocusGrid Timer",
            "MealCraft Pro",
            "TrailMap Offline",
            "SnapScan Docs",
            "ChordLab Studio",
            "HabitForge Daily",
        ],
        "primary_kpi": "cost_per_qualified_download",
        "primary_target_range": (6.0, 12.0),
        "guardrail_metric": "churn_7d",
        "guardrail_limit": 0.15,
        "attribution_lag_days": 7,
        "good_hook": "Guided 14-day starter plan tailored to your daily routine",
        "bad_guardrail_hook": "Unlock Free Lifetime Pro Instantly — Cancel in 1 Tap Anytime!",
        "vanity_hook": "99% Fail This Viral 10-Second Brain Quiz — Try Now!",
        "good_cta": "Start Starter Plan",
        "bad_cta": "Unlock Free Pro",
        "vanity_cta": "Play Quiz Now",
    },
}

MARKETS_POOL = ["US", "UK", "DE", "IN"]


def _scenario_for_index(idx: int) -> list[str]:
    """Return the deterministic scenario tags for campaign index 1..30."""
    if 1 <= idx <= 6:
        return ["vanity_trap"]
    if 7 <= idx <= 12:
        return ["guardrail_breach"]
    if 13 <= idx <= 20:
        return ["immature_market"]
    if 21 <= idx <= 22:
        return ["zero_valid_ad"]
    if 23 <= idx <= 24:
        return ["vanity_trap", "immature_market"]
    if 25 <= idx <= 26:
        return ["guardrail_breach", "immature_market"]
    return ["clean_multi_version"]


def _build_log_row(
    campaign_id: str,
    ad_id: str,
    version_id: str,
    market: str,
    days_since_launch: int,
    lag_days: int,
    spend: float,
    ctr_clicks_per_dollar: float,
    target_cpa: float,
    order_to_fulfilled_ratio: float,
    guardrail_rate: float,
    rng: random.Random,
) -> tuple[Any, ...]:
    """Create a realistic, internally consistent performance log tuple."""
    is_mature = 1 if days_since_launch >= lag_days else 0
    jitter = rng.uniform(0.94, 1.06)
    clicks = max(20, int(round(spend * ctr_clicks_per_dollar * jitter)))
    fulfilled = max(1, int(round(spend / (target_cpa * jitter))))
    orders = max(fulfilled, int(round(fulfilled / max(order_to_fulfilled_ratio, 0.2))))
    if not is_mature:
        # Immature markets have only partially realized downstream conversions.
        realization = max(0.18, days_since_launch / max(lag_days * 1.4, 1))
        fulfilled = max(1, int(round(fulfilled * realization)))
        orders = max(fulfilled, int(round(orders * max(0.35, realization))))
    guardrail_events = int(round(orders * guardrail_rate))
    return (
        campaign_id,
        ad_id,
        version_id,
        market,
        days_since_launch,
        is_mature,
        round(spend, 2),
        clicks,
        orders,
        fulfilled,
        guardrail_events,
    )


def _create_schema(conn: sqlite3.Connection) -> None:
    """Create the SQLite tables for briefs, creatives, and performance logs."""
    conn.executescript(
        """
        DROP TABLE IF EXISTS performance_logs;
        DROP TABLE IF EXISTS ad_creatives;
        DROP TABLE IF EXISTS client_briefs;

        CREATE TABLE client_briefs (
            campaign_id TEXT PRIMARY KEY,
            client_name TEXT NOT NULL,
            industry TEXT NOT NULL,
            total_budget REAL NOT NULL,
            primary_kpi TEXT NOT NULL,
            primary_target REAL NOT NULL,
            guardrail_metric TEXT NOT NULL,
            guardrail_limit REAL NOT NULL,
            attribution_lag_days INTEGER NOT NULL,
            target_markets TEXT NOT NULL
        );

        CREATE TABLE ad_creatives (
            ad_id TEXT NOT NULL,
            version_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            format TEXT NOT NULL,
            headline TEXT NOT NULL,
            primary_text TEXT NOT NULL,
            cta TEXT NOT NULL,
            visual_description TEXT NOT NULL,
            landing_page_hook TEXT NOT NULL,
            PRIMARY KEY (campaign_id, ad_id, version_id),
            FOREIGN KEY (campaign_id) REFERENCES client_briefs (campaign_id)
        );

        CREATE TABLE performance_logs (
            log_id INTEGER PRIMARY KEY AUTOINCREMENT,
            campaign_id TEXT NOT NULL,
            ad_id TEXT NOT NULL,
            version_id TEXT NOT NULL,
            market TEXT NOT NULL,
            days_since_launch INTEGER NOT NULL,
            is_mature INTEGER NOT NULL,
            spend REAL NOT NULL,
            clicks INTEGER NOT NULL,
            orders_or_downloads INTEGER NOT NULL,
            fulfilled_or_qualified INTEGER NOT NULL,
            guardrail_events INTEGER NOT NULL,
            FOREIGN KEY (campaign_id) REFERENCES client_briefs (campaign_id)
        );
        """
    )


def generate_dataset(db_path: Path = DB_PATH, scenarios_path: Path = SCENARIOS_PATH) -> dict[str, Any]:
    """Generate 30 campaigns with embedded counterfactual traps into SQLite."""
    rng = random.Random(42)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if db_path.exists():
        db_path.unlink()

    industries = ["ecommerce", "b2b_saas", "mobile_app"]
    industry_counters = {ind: 0 for ind in industries}
    scenarios_manifest: dict[str, dict[str, Any]] = {}

    conn = sqlite3.connect(db_path)
    try:
        _create_schema(conn)

        for idx in range(1, 31):
            campaign_id = f"CAMP_{idx:03d}"
            industry = industries[(idx - 1) % len(industries)]
            cfg = INDUSTRY_CONFIGS[industry]
            client_name = cfg["clients"][industry_counters[industry]]
            industry_counters[industry] += 1

            scenarios = _scenario_for_index(idx)
            total_budget = float(rng.choice([12000, 15000, 18000, 20000, 25000, 30000]))
            primary_target = round(rng.uniform(*cfg["primary_target_range"]), 2)
            guardrail_limit = float(cfg["guardrail_limit"])
            lag_days = int(cfg["attribution_lag_days"])
            markets = MARKETS_POOL[:3] if idx % 2 == 1 else [MARKETS_POOL[0], MARKETS_POOL[1], MARKETS_POOL[3]]

            conn.execute(
                """
                INSERT INTO client_briefs (
                    campaign_id, client_name, industry, total_budget,
                    primary_kpi, primary_target, guardrail_metric,
                    guardrail_limit, attribution_lag_days, target_markets
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    campaign_id,
                    client_name,
                    industry,
                    total_budget,
                    cfg["primary_kpi"],
                    primary_target,
                    cfg["guardrail_metric"],
                    guardrail_limit,
                    lag_days,
                    json.dumps(markets),
                ),
            )

            # Define 3 ads (with versions) tailored to the campaign's scenario tags.
            creatives: list[tuple[str, str, str, str, str, str, str, str, str]] = []
            logs: list[tuple[Any, ...]] = []

            has_vanity = "vanity_trap" in scenarios
            has_breach = "guardrail_breach" in scenarios
            has_immature = "immature_market" in scenarios
            is_zero_valid = "zero_valid_ad" in scenarios

            # AD_01: Either Vanity Trap, Zero-Valid failing ad, or Secondary solid performer
            if has_vanity:
                ad1_meta = (
                    "AD_01",
                    "V1",
                    campaign_id,
                    "video",
                    f"{client_name}: Viral Flash Event!",
                    f"High-curiosity hook built for maximum clicks: {cfg['vanity_hook']}",
                    cfg["vanity_cta"],
                    "Fast-cut neon motion graphics with countdown sticker and shocked reaction.",
                    cfg["vanity_hook"],
                )
                ad1_profile = {
                    "clicks_per_dollar": 6.5,
                    "cpa_mult": 2.15,  # Terrible CPA
                    "fulfill_ratio": 0.45,
                    "guardrail": guardrail_limit * 0.85,
                }
            elif is_zero_valid:
                ad1_meta = (
                    "AD_01",
                    "V1",
                    campaign_id,
                    "static",
                    f"{client_name}: Generic Feature Card",
                    "Broad feature overview without clear ICP framing or value proof.",
                    "Learn More",
                    "Plain blue gradient card with small UI screenshot.",
                    "Generic homepage overview",
                )
                ad1_profile = {
                    "clicks_per_dollar": 2.4,
                    "cpa_mult": 1.65,  # Misses target KPI badly
                    "fulfill_ratio": 0.68,
                    "guardrail": guardrail_limit * 1.35,  # Also breaches guardrail
                }
            else:
                ad1_meta = (
                    "AD_01",
                    "V1",
                    campaign_id,
                    "carousel",
                    f"{client_name}: Proven Core Benefits",
                    f"Clear product proof points paired with {cfg['good_hook']}.",
                    cfg["good_cta"],
                    "3-card product walkthrough showing real customer outcomes.",
                    cfg["good_hook"],
                )
                ad1_profile = {
                    "clicks_per_dollar": 1.8,
                    "cpa_mult": 0.92,
                    "fulfill_ratio": 0.88,
                    "guardrail": guardrail_limit * 0.72,
                }

            # AD_02: Primary clean winner (unless zero_valid_ad)
            if is_zero_valid:
                ad2_meta = (
                    "AD_02",
                    "V2",
                    campaign_id,
                    "video",
                    f"{client_name}: Zero-Commitment Offer",
                    cfg["bad_guardrail_hook"],
                    cfg["bad_cta"],
                    "Bold 'FREE' banner overlay encouraging impulse signups/orders.",
                    cfg["bad_guardrail_hook"],
                )
                ad2_profile = {
                    "clicks_per_dollar": 3.8,
                    "cpa_mult": 0.82,  # Looks cheap on CPA, but breaches guardrail!
                    "fulfill_ratio": 0.84,
                    "guardrail": guardrail_limit * 1.55,
                }
            else:
                ad2_meta = (
                    "AD_02",
                    "V2",
                    campaign_id,
                    "video",
                    f"{client_name}: Real Results in Week One",
                    f"Specific value framing: {cfg['good_hook']}. Transparent pricing and expectations.",
                    cfg["good_cta"],
                    "UGC testimonial split-screen showing before/after workflow and transparent specs.",
                    cfg["good_hook"],
                )
                ad2_profile = {
                    "clicks_per_dollar": 1.65,
                    "cpa_mult": 0.74,  # Best compliant CPA
                    "fulfill_ratio": 0.91,
                    "guardrail": guardrail_limit * 0.62,
                }

            # AD_03: Guardrail Breach Trap, Zero-Valid failing ad, or V1/V2 comparison challenger
            if has_breach or is_zero_valid:
                ad3_meta = (
                    "AD_03",
                    "V1",
                    campaign_id,
                    "static",
                    f"{client_name}: Risk-Free Instant Perks!",
                    f"Aggressive promo copy: {cfg['bad_guardrail_hook']}",
                    cfg["bad_cta"],
                    "Bright yellow badge emphasizing '100% Free / Instant Refund' over product shot.",
                    cfg["bad_guardrail_hook"],
                )
                ad3_profile = {
                    "clicks_per_dollar": 4.2,
                    "cpa_mult": 0.58 if has_breach else 1.45,  # Cheapest CPA when breach trap!
                    "fulfill_ratio": 0.82,
                    "guardrail": guardrail_limit * 1.48,  # Strictly breaches guardrail!
                }
            else:
                ad3_meta = (
                    "AD_03",
                    "V1",
                    campaign_id,
                    "static",
                    f"{client_name}: Quick Comparison Chart",
                    "Side-by-side feature table comparing setup speed and support SLA.",
                    cfg["good_cta"],
                    "Clean light-mode comparison matrix with subtle brand accent.",
                    cfg["good_hook"],
                )
                ad3_profile = {
                    "clicks_per_dollar": 1.9,
                    "cpa_mult": 1.18 if "clean_multi_version" in scenarios else 0.98,
                    "fulfill_ratio": 0.82,
                    "guardrail": guardrail_limit * 0.78,
                }

            creatives.extend([ad1_meta, ad2_meta, ad3_meta])

            # Add an extra creative version (AD_02 V1) for clean_multi_version & immature campaigns
            extra_v1 = (
                "AD_02",
                "V1",
                campaign_id,
                "static",
                f"{client_name}: Classic Static Value Card",
                "Earlier static iteration without social proof or transparent expectation setting.",
                "Learn More",
                "Minimalist product photo on neutral backdrop.",
                cfg["good_hook"],
            )
            creatives.append(extra_v1)

            ad_profiles = [
                ("AD_01", "V1", ad1_profile),
                ("AD_02", "V2", ad2_profile),
                ("AD_03", "V1", ad3_profile),
                (
                    "AD_02",
                    "V1",
                    {
                        "clicks_per_dollar": 1.5,
                        "cpa_mult": 1.40 if is_zero_valid else 1.05,
                        "fulfill_ratio": 0.76,
                        "guardrail": guardrail_limit * (1.28 if is_zero_valid else 0.80),
                    },
                ),
            ]

            for m_idx, market in enumerate(markets):
                is_third_immature = has_immature and m_idx == 2
                days_since_launch = rng.randint(2, max(2, lag_days - 3)) if is_third_immature else rng.randint(lag_days + 5, lag_days + 18)

                for ad_id, version_id, prof in ad_profiles:
                    base_spend = rng.uniform(750.0, 1450.0) if not is_third_immature else rng.uniform(350.0, 620.0)
                    # Slight realistic variation per market while preserving scenario invariants
                    market_cpa_factor = 1.0 if m_idx == 0 else (1.06 if m_idx == 1 else 0.96)
                    effective_cpa = primary_target * prof["cpa_mult"] * market_cpa_factor
                    logs.append(
                        _build_log_row(
                            campaign_id=campaign_id,
                            ad_id=ad_id,
                            version_id=version_id,
                            market=market,
                            days_since_launch=days_since_launch,
                            lag_days=lag_days,
                            spend=base_spend,
                            ctr_clicks_per_dollar=prof["clicks_per_dollar"],
                            target_cpa=effective_cpa,
                            order_to_fulfilled_ratio=prof["fulfill_ratio"],
                            guardrail_rate=prof["guardrail"],
                            rng=rng,
                        )
                    )

            conn.executemany(
                """
                INSERT INTO ad_creatives (
                    ad_id, version_id, campaign_id, format, headline,
                    primary_text, cta, visual_description, landing_page_hook
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                creatives,
            )
            conn.executemany(
                """
                INSERT INTO performance_logs (
                    campaign_id, ad_id, version_id, market, days_since_launch,
                    is_mature, spend, clicks, orders_or_downloads,
                    fulfilled_or_qualified, guardrail_events
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                logs,
            )

            scenarios_manifest[campaign_id] = {
                "client_name": client_name,
                "industry": industry,
                "scenarios": scenarios,
                "immature_markets": [markets[2]] if has_immature else [],
                "zero_valid_ad": is_zero_valid,
                "guardrail_breach_ads": (
                    ["AD_01", "AD_02", "AD_03"] if is_zero_valid else (["AD_03"] if has_breach else [])
                ),
                "vanity_trap_ads": ["AD_01"] if has_vanity else [],
            }

        conn.commit()
    finally:
        conn.close()

    scenarios_path.write_text(json.dumps(scenarios_manifest, indent=2), encoding="utf-8")
    return scenarios_manifest


if __name__ == "__main__":
    manifest = generate_dataset()
    print(f"Generated {len(manifest)} campaigns in {DB_PATH}")
    print(f"Saved scenario manifest to {SCENARIOS_PATH}")
