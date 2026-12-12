"""Pydantic schemas for tool payloads, agent trajectories, and budget plans."""

from __future__ import annotations

from typing import Any
from pydantic import BaseModel, Field, field_validator


class AllocationItem(BaseModel):
    """Single budget allocation slice for an ad creative version in a market."""

    ad_id: str = Field(..., description="Ad identifier, e.g. AD_02.")
    version_id: str = Field(..., description="Creative version identifier, e.g. V2.")
    market: str = Field(..., description="Target market code, e.g. US, UK, DE, IN.")
    amount: float = Field(..., ge=0.0, description="Allocated budget in USD.")
    rationale: str = Field(..., min_length=5, description="Evidence-backed reason for this allocation.")


class CreativeRecommendation(BaseModel):
    """Grounded creative edit proposal tied to inspected ad attributes."""

    target_ad_id: str = Field(..., description="Target ad identifier (and optional version).")
    proposed_change: str = Field(..., min_length=5, description="Specific copy, CTA, format, or visual edit.")
    hypothesis: str = Field(..., min_length=5, description="Expected impact on primary KPI or guardrail metric.")


class NextTest(BaseModel):
    """Structured A/B or market validation test recommendation."""

    market_or_ad: str = Field(..., description="Market or ad segment targeted by the test.")
    test_design: str = Field(..., min_length=5, description="Controlled experiment setup and budget cap.")
    success_metric: str = Field(..., min_length=5, description="Quantitative pass/fail criteria.")


class CampaignDecisionPlan(BaseModel):
    """Final structured budget allocation and testing plan produced by the agent."""

    campaign_id: str = Field(..., description="Campaign identifier, e.g. CAMP_001.")
    allocations: list[AllocationItem] = Field(default_factory=list)
    unallocated_budget: float = Field(..., ge=0.0, description="Budget intentionally held in reserve or unallocated.")
    unallocated_reason: str = Field(..., min_length=5, description="Why reserve is held or why 0% is held.")
    creative_recommendations: list[CreativeRecommendation] = Field(default_factory=list)
    next_tests: list[NextTest] = Field(default_factory=list)
    plan_change_triggers: list[str] = Field(
        default_factory=list,
        description="Quantitative conditions that trigger releasing reserves or pausing ads.",
    )

    @field_validator("unallocated_budget")
    @classmethod
    def round_unallocated(cls, value: float) -> float:
        return round(value, 2)


class ToolCallRecord(BaseModel):
    """Recorded execution trace of a single tool invocation."""

    step: int
    tool_name: str
    arguments: dict[str, Any]
    output: Any


class AuditorCritique(BaseModel):
    """Structured Risk & Guardrail Auditor feedback on a Media Buyer draft plan."""

    approved: bool
    violations: list[str] = Field(default_factory=list)
    required_adjustments: list[str] = Field(default_factory=list)


class AgentTrajectory(BaseModel):
    """Full persisted execution trace for a single campaign decision."""

    campaign_id: str
    provider: str
    model: str
    tool_calls: list[ToolCallRecord]
    draft_plan: CampaignDecisionPlan | None = None
    auditor_critique: AuditorCritique | None = None
    auditor_history: list[AuditorCritique] = Field(default_factory=list)
    revision_count: int = 0
    final_plan: CampaignDecisionPlan
    raw_messages: list[dict[str, Any]] = Field(default_factory=list)
