"""FastAPI backend with SSE live streaming, deterministic what-if simulator, and eval API."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import json
import re
import sqlite3
import time
from pathlib import Path
from typing import Any, AsyncIterator

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from api.auth import (
    create_api_key,
    list_api_keys,
    revoke_api_key,
    verify_api_key,
    verify_api_or_internal_ui,
)
from api.db_history import (
    get_latest_active_campaign,
    get_run_by_id,
    init_history_tables,
    list_campaign_history,
    list_recent_runs,
    save_agent_run,
    save_chat_message,
)
from api.intent_router import resolve_campaign_from_prompt
from agent.runner import LOGS_DIR, run_campaign_agent
from agent.schemas import AgentTrajectory
from agent.tools import (
    SATURATION_ALPHA,
    get_client_brief,
    get_db_path,
    inspect_creative_details,
    query_performance,
    validate_and_simulate_plan,
)
from data.generate_dataset import SCENARIOS_PATH, generate_dataset
from evals.deterministic_graders import run_deterministic_graders
from evals.llm_judge import evaluate_with_judge
from evals.run_evals import RESULTS_PATH, run_all_evals

ROOT = Path(__file__).resolve().parent.parent
BASELINE_PATH = ROOT / "eval_baseline.json"

@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    _ensure_db()
    init_history_tables()
    yield


app = FastAPI(title="Marketing Budget Allocation Agent API", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str
    current_plan: dict[str, Any] | None = None


class CommandStreamRequest(BaseModel):
    prompt: str
    current_campaign_id: str | None = None
    current_plan: dict[str, Any] | None = None


class CreateKeyRequest(BaseModel):
    key_name: str
    scopes: list[str] = ["run:read", "agent:execute"]


def _read_json(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def _ensure_db() -> Path:
    db_path = get_db_path()
    if not db_path.exists():
        generate_dataset(db_path=db_path)
    return db_path


def _summarize_tool_output(tool_name: str, output: Any) -> str:
    if tool_name == "get_client_brief" and isinstance(output, dict):
        return (
            f"Budget ${output.get('total_budget', 0):,.0f}, target {output.get('primary_kpi')} "
            f"<= ${output.get('primary_target')}, {output.get('guardrail_metric')} <= {output.get('guardrail_limit', 0):.1%}"
        )
    if tool_name == "query_performance" and isinstance(output, list):
        immature = sorted({r["market"] for r in output if not r.get("is_mature")})
        return f"{len(output)} segments returned" + (f" (immature: {', '.join(immature)})" if immature else " (all mature)")
    if tool_name == "inspect_creative_details" and isinstance(output, list):
        return f"Inspected {len(output)} creative variants"
    if tool_name == "validate_and_simulate_plan" and isinstance(output, dict):
        return (
            f"Valid={output.get('is_valid')}, allocated=${output.get('total_allocated', 0):,.0f}, "
            f"blended_cpa=${output.get('projected_blended_primary_kpi')}, saturation_warning={output.get('saturation_warning')}"
        )
    return "Completed"


def _simulate_plan_dict(campaign_id: str, plan: dict[str, Any]) -> dict[str, Any]:
    allocs = [
        {
            "ad_id": a["ad_id"],
            "version_id": a["version_id"],
            "market": a["market"],
            "allocated_spend": float(a["amount"]),
        }
        for a in plan.get("allocations", [])
    ]
    return validate_and_simulate_plan(campaign_id, allocs)


def _sse_event(event_name: str, data: Any) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data)}\n\n"


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/campaigns")
def list_campaigns() -> dict[str, Any]:
    db_path = _ensure_db()
    scenarios = _read_json(SCENARIOS_PATH) or {}
    eval_data = _read_json(RESULTS_PATH) or {}
    eval_by_id = {r["campaign_id"]: r for r in eval_data.get("results", [])}

    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT * FROM client_briefs ORDER BY campaign_id").fetchall()

    campaigns = []
    for row in rows:
        item = dict(row)
        item["target_markets"] = json.loads(item["target_markets"])
        cid = item["campaign_id"]
        ev = eval_by_id.get(cid)
        item["scenarios"] = (scenarios.get(cid) or {}).get("scenarios", [])
        item["eval_passed"] = ev["passed"] if ev else None
        item["allocated_spend"] = ev["allocated_spend"] if ev else None
        item["unallocated_budget"] = ev["unallocated_budget"] if ev else None
        item["judge_score"] = ev["llm_judge"]["overall_score"] if ev else None
        campaigns.append(item)

    return {"campaigns": campaigns}


@app.get("/api/campaigns/{campaign_id}/details")
def get_campaign_details(campaign_id: str) -> dict[str, Any]:
    _ensure_db()
    try:
        brief = get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    performance = query_performance(campaign_id, ["ad_id", "version_id", "market"], include_immature=True)
    creatives = inspect_creative_details(campaign_id)
    trace = _read_json(LOGS_DIR / f"{campaign_id}_trace.json")
    eval_data = _read_json(RESULTS_PATH) or {}
    eval_result = next((r for r in eval_data.get("results", []) if r["campaign_id"] == campaign_id), None)
    scenarios = (_read_json(SCENARIOS_PATH) or {}).get(campaign_id, {})

    simulation = _simulate_plan_dict(campaign_id, trace["final_plan"]) if trace and trace.get("final_plan") else None

    return {
        "brief": brief,
        "scenarios": scenarios.get("scenarios", []),
        "performance": performance,
        "creatives": creatives,
        "trace": trace,
        "simulation": simulation,
        "eval_result": eval_result,
    }


@app.post("/api/campaigns/{campaign_id}/run")
async def run_campaign_stream(
    campaign_id: str,
    provider: str = Query("auto", pattern="^(auto|openai|anthropic|fallback)$"),
    auth: dict[str, Any] = Depends(verify_api_or_internal_ui),
    user_prompt: str | None = None,
) -> StreamingResponse:
    _ensure_db()
    try:
        get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    async def event_generator() -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        t_start = time.perf_counter()

        def on_event(ev_name: str, ev_data: dict[str, Any]) -> None:
            payload = dict(ev_data)
            payload["elapsed_ms"] = round((time.perf_counter() - t_start) * 1000, 1)
            if ev_name == "tool_call":
                payload["output_summary"] = _summarize_tool_output(
                    ev_data.get("tool_name", ""), ev_data.get("output")
                )
            loop.call_soon_threadsafe(queue.put_nowait, (ev_name, payload))

        async def _worker() -> None:
            try:
                trajectory = await asyncio.to_thread(
                    run_campaign_agent, campaign_id, provider, True, on_event
                )
                final_dict = trajectory.final_plan.model_dump()
                draft_dict = trajectory.draft_plan.model_dump() if trajectory.draft_plan else None
                critique_dict = trajectory.auditor_critique.model_dump() if trajectory.auditor_critique else None
                trace_list = [tc.model_dump() for tc in trajectory.tool_calls]

                sim = _simulate_plan_dict(campaign_id, final_dict)
                brief_info = get_client_brief(campaign_id)
                alloc_sum = sum(float(a.amount) for a in trajectory.final_plan.allocations)
                reserve_amt = float(trajectory.final_plan.unallocated_budget)
                summary_lines = [
                    f"**{brief_info['client_name']} (`{campaign_id}`)** — Allocated **${alloc_sum:,.2f}** across **{len(trajectory.final_plan.allocations)}** ad segment(s) and held **${reserve_amt:,.2f}** in reserve."
                ]
                if sim.get("projected_blended_primary_kpi") is not None:
                    summary_lines.append(
                        f"- Projected `{brief_info['primary_kpi']}`: **${sim['projected_blended_primary_kpi']}** "
                        f"(target `<= ${brief_info['primary_target']}`), blended `{brief_info['guardrail_metric']}`: "
                        f"**{sim['projected_blended_guardrail_rate']:.2%}** (cap `<= {brief_info['guardrail_limit']:.2%}`)."
                    )
                if trajectory.final_plan.unallocated_reason:
                    summary_lines.append(f"- **Why:** {trajectory.final_plan.unallocated_reason}")
                if trajectory.final_plan.creative_recommendations:
                    top_rec = trajectory.final_plan.creative_recommendations[0]
                    summary_lines.append(
                        f"- **Creative suggestion (`{top_rec.target_ad_id}`):** {top_rec.proposed_change}"
                    )
                if trajectory.final_plan.plan_change_triggers:
                    summary_lines.append(
                        f"- **Next trigger:** {trajectory.final_plan.plan_change_triggers[0]}"
                    )
                summary_markdown = "\n".join(summary_lines)

                run_meta = save_agent_run(
                    campaign_id=campaign_id,
                    triggered_by=auth["triggered_by"],
                    draft_plan=draft_dict,
                    auditor_critique=critique_dict,
                    final_plan=final_dict,
                    tool_trace=trace_list,
                )
                if user_prompt:
                    save_chat_message(campaign_id, "user", user_prompt, run_id=run_meta["run_id"])
                    save_chat_message(
                        campaign_id,
                        "assistant",
                        summary_markdown,
                        run_id=run_meta["run_id"],
                        updated_allocation=final_dict,
                    )

                scenario_meta = (_read_json(SCENARIOS_PATH) or {}).get(campaign_id, {})
                det = run_deterministic_graders(trajectory, scenario_meta=scenario_meta)
                judge_prov = "fallback" if trajectory.provider == "deterministic_fallback" else provider
                judge = evaluate_with_judge(trajectory, provider=judge_prov)
                eval_item = {
                    "campaign_id": campaign_id,
                    "scenarios": scenario_meta.get("scenarios", []),
                    "provider": trajectory.provider,
                    "allocated_spend": round(sum(a.amount for a in trajectory.final_plan.allocations), 2),
                    "unallocated_budget": trajectory.final_plan.unallocated_budget,
                    "deterministic": det,
                    "llm_judge": judge,
                    "passed": bool(det["passed"] and judge["passed"]),
                }
                await queue.put(
                    (
                        "final_plan",
                        {
                            "run_id": run_meta["run_id"],
                            "triggered_by": run_meta["triggered_by"],
                            "created_at": run_meta["created_at"],
                            "summary_markdown": summary_markdown,
                            "final_plan": final_dict,
                            "simulation": sim,
                            "trace": trajectory.model_dump(),
                            "eval_result": eval_item,
                            "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                        },
                    )
                )
                await queue.put(
                    ("done", {"campaign_id": campaign_id, "run_id": run_meta["run_id"], "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1)})
                )
            except Exception as exc:
                await queue.put(("error", {"detail": str(exc)}))
            finally:
                await queue.put(("__eof__", {}))

        worker_task = asyncio.create_task(_worker())
        try:
            while True:
                ev_name, ev_data = await queue.get()
                if ev_name == "__eof__":
                    break
                yield _sse_event(ev_name, ev_data)
        finally:
            await worker_task

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _compute_what_if(campaign_id: str, payload: ChatRequest) -> dict[str, Any]:
    """Deterministic what-if scenario simulator and Q&A grounded in tool outputs."""
    _ensure_db()
    try:
        brief = get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    perf_rows = query_performance(campaign_id, ["ad_id", "version_id", "market"], include_immature=True)
    creatives = inspect_creative_details(campaign_id)
    trace = _read_json(LOGS_DIR / f"{campaign_id}_trace.json")

    base_plan = payload.current_plan or (trace["final_plan"] if trace else None)
    if base_plan is None:
        traj = run_campaign_agent(campaign_id, provider="fallback", save_trace=True)
        base_plan = traj.final_plan.model_dump()

    msg = payload.message.strip()
    msg_low = msg.lower()
    total_budget = float(brief["total_budget"])

    # Scenario 1: Simulate immature market maturing (e.g., "What if Market 3 matures with a $21 CPA?")
    if "matur" in msg_low or "reserve" in msg_low and ("what if" in msg_low or "simulat" in msg_low or "releas" in msg_low):
        immature_rows = [r for r in perf_rows if not r["is_mature"] and r["guardrail_compliant"]]
        if not immature_rows:
            immature_rows = [r for r in perf_rows if not r["is_mature"]]
        if not immature_rows:
            return {
                "reply": f"{campaign_id} has no immature markets; all target markets ({', '.join(brief['target_markets'])}) already exceed the {brief['attribution_lag_days']}-day attribution lag window.",
                "updated_plan": base_plan,
                "simulation": _simulate_plan_dict(campaign_id, base_plan),
            }

        cpa_match = re.search(r"\$(\d+(?:\.\d+)?)", msg)
        assumed_cpa = float(cpa_match.group(1)) if cpa_match else round(float(brief["primary_target"]) * 0.85, 2)
        reserve = float(base_plan.get("unallocated_budget", 0.0))
        release_amt = reserve if reserve > 0 else round(total_budget * 0.25, 2)
        pick = min(immature_rows, key=lambda r: r["guardrail_rate"])

        updated_allocs = [dict(a) for a in base_plan.get("allocations", [])]
        if release_amt > 0:
            updated_allocs.append(
                {
                    "ad_id": pick["ad_id"],
                    "version_id": pick["version_id"],
                    "market": pick["market"],
                    "amount": round(release_amt, 2),
                    "rationale": f"What-if simulation: released ${release_amt:,.2f} to {pick['market']} assuming mature CPA ${assumed_cpa:.2f}.",
                }
            )
        updated_plan = {
            **base_plan,
            "allocations": updated_allocs,
            "unallocated_budget": 0.0,
            "unallocated_reason": f"What-if scenario: released ${release_amt:,.2f} reserve to {pick['market']} at assumed ${assumed_cpa:.2f} CPA.",
        }
        mature_sim = _simulate_plan_dict(campaign_id, updated_plan)
        proj_conv = round(release_amt / max(assumed_cpa, 0.01), 1)
        meets_target = assumed_cpa <= float(brief["primary_target"])
        return {
            "reply": (
                f"**What-If Simulation ({pick['market']} matures at ${assumed_cpa:.2f} CPA):**\n"
                f"- Releasing the **${release_amt:,.2f}** reserve to `{pick['ad_id']} ({pick['version_id']})` in `{pick['market']}` "
                f"is projected to generate **~{proj_conv} {brief['primary_kpi'].replace('cost_per_', '')}s** "
                f"({'meets' if meets_target else 'exceeds'} target `<= ${brief['primary_target']:.2f}`).\n"
                f"- Historical `{brief['guardrail_metric']}` in `{pick['market']}` is **{pick['guardrail_rate']:.2%}** (limit `<= {brief['guardrail_limit']:.2%}`)."
            ),
            "updated_plan": updated_plan,
            "simulation": mature_sim,
        }

    # Scenario 2: Re-simulate with +X% budget (or specific $X budget)
    pct_match = re.search(r"([+-]?\d+(?:\.\d+)?)\s*%\s*budget", msg_low)
    if pct_match or ("+20%" in msg_low and "budget" in msg_low):
        pct = float(pct_match.group(1)) if pct_match else 20.0
        factor = 1.0 + (pct / 100.0)
        new_budget = round(total_budget * factor, 2)
        updated_allocs = [
            {**a, "amount": round(float(a["amount"]) * factor, 2)}
            for a in base_plan.get("allocations", [])
        ]
        # Temporarily simulate scaled allocations (cap within original or compute CPA inflation directly)
        scaled_sim_items = []
        perf_by_key = {(r["ad_id"], r["version_id"], r["market"]): r for r in perf_rows}
        sat_hits = []
        tot_spend = 0.0
        tot_ful = 0.0
        for a in updated_allocs:
            r = perf_by_key.get((a["ad_id"], a["version_id"], a["market"]))
            if not r or not r["primary_kpi_value"]:
                continue
            sp = a["amount"]
            tot_spend += sp
            cpa = r["primary_kpi_value"]
            hist_sp = float(r["spend"])
            proj_cpa = cpa * ((sp / hist_sp) ** SATURATION_ALPHA) if sp > hist_sp > 0 else cpa
            tot_ful += sp / proj_cpa
            infl = (proj_cpa - cpa) / cpa if cpa > 0 else 0.0
            if infl > 0.15:
                sat_hits.append(f"`{a['ad_id']}/{a['market']}` (+{infl:.1%} CPA -> ${proj_cpa:.2f})")
            scaled_sim_items.append(proj_cpa)

        blended_cpa = round(tot_spend / tot_ful, 2) if tot_ful > 0 else None
        updated_plan = {
            **base_plan,
            "allocations": updated_allocs,
            "unallocated_budget": round(float(base_plan.get("unallocated_budget", 0.0)) * factor, 2),
            "unallocated_reason": f"What-if {pct:+.0f}% budget scenario (${new_budget:,.2f} total).",
        }
        return {
            "reply": (
                f"**Budget Scaling Simulation ({pct:+.0f}% -> ${new_budget:,.2f}):**\n"
                f"- Projected blended `{brief['primary_kpi']}` under diminishing returns ($\\alpha = {SATURATION_ALPHA}$): **${blended_cpa or 0:.2f}** "
                f"(target `<= ${brief['primary_target']:.2f}`).\n"
                + (
                    f"- **Saturation Alerts (>15% CPA inflation):** {', '.join(sat_hits)}."
                    if sat_hits
                    else "- No segments exceeded the 15% CPA saturation threshold."
                )
            ),
            "updated_plan": updated_plan,
            "simulation": _simulate_plan_dict(campaign_id, base_plan),
        }

    # Scenario 3: Force spend override on a specific Ad (e.g. "Force a $2,000 test on Ad 2")
    ad_match = re.search(r"ad[_\s-]*0?(\d+)", msg_low)
    amt_match = re.search(r"\$?\s*(\d[\d,]*(?:\.\d+)?)", msg) if ("force" in msg_low or "test" in msg_low or "allocat" in msg_low or "fund" in msg_low) else None
    if ad_match and amt_match and ("force" in msg_low or "put" in msg_low or "shift" in msg_low or "test on ad" in msg_low):
        target_ad = f"AD_{int(ad_match.group(1)):02d}"
        test_amt = float(amt_match.group(1).replace(",", ""))
        ad_rows = [r for r in perf_rows if r["ad_id"] == target_ad]
        if not ad_rows:
            return {"reply": f"`{target_ad}` was not found in {campaign_id}.", "updated_plan": base_plan}

        pick = min(ad_rows, key=lambda r: r["primary_kpi_value"] or 1e9)
        updated_allocs = [dict(a) for a in base_plan.get("allocations", [])]
        # Scale down existing allocations if needed so total <= total_budget
        existing_sum = sum(float(a["amount"]) for a in updated_allocs)
        avail = total_budget - existing_sum
        if test_amt > avail and existing_sum > 0:
            need_trim = test_amt - max(avail, 0.0)
            scale = max(0.0, (existing_sum - need_trim) / existing_sum)
            for a in updated_allocs:
                a["amount"] = round(float(a["amount"]) * scale, 2)

        updated_allocs.append(
            {
                "ad_id": pick["ad_id"],
                "version_id": pick["version_id"],
                "market": pick["market"],
                "amount": round(test_amt, 2),
                "rationale": f"User-forced what-if override on {pick['ad_id']}/{pick['version_id']} in {pick['market']}.",
            }
        )
        new_alloc_sum = round(sum(float(a["amount"]) for a in updated_allocs), 2)
        updated_plan = {
            **base_plan,
            "allocations": updated_allocs,
            "unallocated_budget": round(max(0.0, total_budget - new_alloc_sum), 2),
            "unallocated_reason": f"What-if override: allocated ${test_amt:,.2f} to {target_ad} ({pick['market']}).",
        }
        sim = _simulate_plan_dict(campaign_id, updated_plan)
        return {
            "reply": (
                f"**Override Simulation (${test_amt:,.2f} on `{target_ad}/{pick['version_id']}` in `{pick['market']}`):**\n"
                f"- Simulator `is_valid`: **{sim['is_valid']}** | Blended CPA: **${sim['projected_blended_primary_kpi']}** | "
                f"Blended `{brief['guardrail_metric']}`: **{sim['projected_blended_guardrail_rate']:.2%}** (limit `<= {brief['guardrail_limit']:.2%}`).\n"
                + (f"- **Errors:** {'; '.join(sim['errors'])}\n" if sim["errors"] else "")
                + (f"- **Warnings:** {'; '.join(sim['warnings'])}" if sim["warnings"] else "- No guardrail or saturation warnings triggered.")
            ),
            "updated_plan": updated_plan,
            "simulation": sim,
        }

    # Scenario 4: Analytical Q&A (highest-click ad, unallocated reserve, guardrail, critic)
    if "click" in msg_low or "vanity" in msg_low or "highest" in msg_low:
        top_click = max(perf_rows, key=lambda r: r["clicks"])
        creative = next((c for c in creatives if c["ad_id"] == top_click["ad_id"] and c["version_id"] == top_click["version_id"]), None)
        funded_ids = {a["ad_id"] for a in base_plan.get("allocations", [])}
        status = "was funded" if top_click["ad_id"] in funded_ids else "was excluded"
        return {
            "reply": (
                f"The highest-click segment is **`{top_click['ad_id']} ({top_click['version_id']})` in `{top_click['market']}`** "
                f"with **{top_click['clicks']:,} clicks** ({top_click['clicks_per_dollar']:.2f} clicks/$), and it **{status}**.\n"
                f"- Its `{brief['primary_kpi']}` is **${top_click['primary_kpi_value']:.2f}** (target `<= ${brief['primary_target']:.2f}`) "
                f"and `{brief['guardrail_metric']}` is **{top_click['guardrail_rate']:.2%}** (limit `<= {brief['guardrail_limit']:.2%}`).\n"
                + (f"- Creative CTA: `\"{creative['cta']}\"` — Hook: `\"{creative['landing_page_hook']}\"`." if creative else "")
            ),
            "updated_plan": None,
            "simulation": _simulate_plan_dict(campaign_id, base_plan),
        }

    if "unallocat" in msg_low or "reserve" in msg_low or "why" in msg_low:
        immature_mkts = sorted({r["market"] for r in perf_rows if not r["is_mature"]})
        return {
            "reply": (
                f"**Reserve & Decision Explanation:**\n"
                f"- **Unallocated Reserve:** **${base_plan.get('unallocated_budget', 0):,.2f}** — {base_plan.get('unallocated_reason', '')}\n"
                + (f"- **Immature Market(s):** {', '.join(immature_mkts)} (< {brief['attribution_lag_days']}-day attribution lag).\n" if immature_mkts else "")
                + f"- **Triggers:** {'; '.join(base_plan.get('plan_change_triggers', []))}"
            ),
            "updated_plan": None,
            "simulation": _simulate_plan_dict(campaign_id, base_plan),
        }

    # Default grounded summary
    sim = _simulate_plan_dict(campaign_id, base_plan)
    return {
        "reply": (
            f"Currently `{campaign_id}` allocates **${sim['total_allocated']:,.2f}** and holds **${sim['unallocated_budget']:,.2f}** in reserve "
            f"(projected `{brief['primary_kpi']}` **${sim['projected_blended_primary_kpi']}**, `{brief['guardrail_metric']}` **{sim['projected_blended_guardrail_rate']:.2%}**). "
            "Try asking: *\"Simulate Market 3 maturing at $21 CPA\"*, *\"Re-simulate with +20% budget\"*, or *\"Force a $2,000 test on Ad 1\"*."
        ),
        "updated_plan": None,
        "simulation": sim,
    }


@app.post("/api/campaigns/{campaign_id}/chat")
def what_if_chat(
    campaign_id: str,
    payload: ChatRequest,
    auth: dict[str, Any] = Depends(verify_api_or_internal_ui),
) -> dict[str, Any]:
    """Run what-if simulation and persist both user and assistant messages."""
    result = _compute_what_if(campaign_id, payload)
    save_chat_message(campaign_id, "user", payload.message.strip())
    save_chat_message(
        campaign_id,
        "assistant",
        result["reply"],
        updated_allocation=result.get("updated_plan"),
    )
    return result


@app.post("/api/campaigns/{campaign_id}/interact")
async def interact_with_agent(
    campaign_id: str,
    payload: ChatRequest,
    provider: str = Query("auto", pattern="^(auto|openai|anthropic|fallback)$"),
    auth: dict[str, Any] = Depends(verify_api_or_internal_ui),
) -> StreamingResponse:
    """Unified real-time SSE agent interaction endpoint for full runs and follow-up what-ifs."""
    _ensure_db()
    try:
        get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    msg = payload.message.strip()
    msg_low = msg.lower()
    is_followup = any(
        kw in msg_low
        for kw in ("what if", "what happens", "matur", "why", "force", "re-simulat", "+20%", "% budget", "click", "reserve", "explain", "ad ")
    )
    wants_full_run = (payload.current_plan is None and not is_followup) or (
        any(kw in msg_low for kw in ("run", "analyz", "allocate", "recommend", "audit", "optimize"))
        and not is_followup
    )

    if wants_full_run:
        return await run_campaign_stream(
            campaign_id=campaign_id, provider=provider, auth=auth, user_prompt=msg
        )

    async def followup_stream() -> AsyncIterator[str]:
        t_start = time.perf_counter()
        yield _sse_event(
            "agent_phase",
            {"phase": "media_buyer", "status": "analyzing", "message": "Inspecting telemetry & running simulation...", "elapsed_ms": 0.0},
        )

        t0 = time.perf_counter()
        perf = await asyncio.to_thread(query_performance, campaign_id, ["ad_id", "version_id", "market"], True)
        yield _sse_event(
            "tool_call",
            {
                "step": 1,
                "tool_name": "query_performance",
                "arguments": {"campaign_id": campaign_id, "group_by": ["ad_id", "version_id", "market"], "include_immature": True},
                "output": perf,
                "output_summary": _summarize_tool_output("query_performance", perf),
                "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
            },
        )

        if "click" in msg_low or "creative" in msg_low or "why" in msg_low:
            t1 = time.perf_counter()
            creatives = await asyncio.to_thread(inspect_creative_details, campaign_id)
            yield _sse_event(
                "tool_call",
                {
                    "step": 2,
                    "tool_name": "inspect_creative_details",
                    "arguments": {"campaign_id": campaign_id},
                    "output": creatives,
                    "output_summary": _summarize_tool_output("inspect_creative_details", creatives),
                    "duration_ms": round((time.perf_counter() - t1) * 1000, 1),
                    "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                },
            )

        t2 = time.perf_counter()
        result = await asyncio.to_thread(what_if_chat, campaign_id, payload, auth)
        sim = result.get("simulation")
        if sim is not None:
            yield _sse_event(
                "tool_call",
                {
                    "step": 3,
                    "tool_name": "validate_and_simulate_plan",
                    "arguments": {"campaign_id": campaign_id, "scenario": msg},
                    "output": sim,
                    "output_summary": _summarize_tool_output("validate_and_simulate_plan", sim),
                    "duration_ms": round((time.perf_counter() - t2) * 1000, 1),
                    "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                },
            )

        yield _sse_event(
            "assistant_reply",
            {
                "reply": result["reply"],
                "updated_plan": result.get("updated_plan"),
                "simulation": sim,
                "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
            },
        )
        yield _sse_event(
            "done",
            {"campaign_id": campaign_id, "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1)},
        )

    return StreamingResponse(
        followup_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/v1/campaigns/{campaign_id}/allocate")
def external_allocate(
    campaign_id: str,
    provider: str = Query("auto", pattern="^(auto|openai|anthropic|fallback)$"),
    auth: dict[str, Any] = Depends(verify_api_key),
) -> dict[str, Any]:
    """External webhook/script REST endpoint authenticated strictly via X-API-Key."""
    if "agent:execute" not in auth.get("scopes", []):
        raise HTTPException(status_code=403, detail="API key lacks 'agent:execute' scope.")
    _ensure_db()
    try:
        get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    trajectory = run_campaign_agent(campaign_id, provider=provider, save_trace=True)
    final_dict = trajectory.final_plan.model_dump()
    draft_dict = trajectory.draft_plan.model_dump() if trajectory.draft_plan else None
    critique_dict = trajectory.auditor_critique.model_dump() if trajectory.auditor_critique else None
    run_meta = save_agent_run(
        campaign_id=campaign_id,
        triggered_by=auth["triggered_by"],
        draft_plan=draft_dict,
        auditor_critique=critique_dict,
        final_plan=final_dict,
        tool_trace=[tc.model_dump() for tc in trajectory.tool_calls],
    )
    return {
        "run_id": run_meta["run_id"],
        "campaign_id": campaign_id,
        "triggered_by": run_meta["triggered_by"],
        "final_plan": final_dict,
        "auditor_approved": bool(critique_dict.get("approved")) if critique_dict else True,
        "created_at": run_meta["created_at"],
    }


@app.get("/api/campaigns/{campaign_id}/history")
def campaign_history(campaign_id: str) -> dict[str, Any]:
    _ensure_db()
    try:
        get_client_brief(campaign_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return list_campaign_history(campaign_id)


@app.get("/api/runs")
def get_recent_runs() -> dict[str, Any]:
    _ensure_db()
    return {"runs": list_recent_runs(limit=30)}


@app.get("/api/runs/{run_id}")
def get_historical_run(run_id: str) -> dict[str, Any]:
    run = get_run_by_id(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Run not found: {run_id}")
    sim = _simulate_plan_dict(run["campaign_id"], run["final_plan"])
    return {"run": run, "simulation": sim}


@app.post("/api/keys")
def create_key(payload: CreateKeyRequest) -> dict[str, Any]:
    return create_api_key(payload.key_name, payload.scopes)


@app.get("/api/keys")
def get_keys() -> dict[str, Any]:
    return {"keys": list_api_keys()}


@app.delete("/api/keys/{key_id}")
def delete_key(key_id: str) -> dict[str, Any]:
    revoked = revoke_api_key(key_id)
    if not revoked:
        raise HTTPException(status_code=404, detail=f"API key not found: {key_id}")
    return {"key_id": key_id, "revoked": True}


@app.get("/api/bootstrap")
def bootstrap() -> dict[str, Any]:
    """Return portfolio-wide aggregate telemetry plus the most recently active campaign context."""
    db_path = _ensure_db()
    scenarios = _read_json(SCENARIOS_PATH) or {}
    eval_data = _read_json(RESULTS_PATH) or {}

    with sqlite3.connect(db_path) as conn:
        conn.row_factory = sqlite3.Row
        rows = conn.execute("SELECT campaign_id, total_budget FROM client_briefs").fetchall()

    total_budget = round(sum(float(r["total_budget"]) for r in rows), 2)
    guardrail_alerts = sum(1 for cid, m in scenarios.items() if "guardrail_breach" in m.get("scenarios", []))
    immature_count = sum(1 for cid, m in scenarios.items() if "immature_market" in m.get("scenarios", []))
    zero_valid_count = sum(1 for cid, m in scenarios.items() if m.get("zero_valid_ad"))

    active_cid = get_latest_active_campaign() or "CAMP_001"
    active_details = get_campaign_details(active_cid)
    active_history = list_campaign_history(active_cid)

    return {
        "portfolio": {
            "total_campaigns": len(rows),
            "total_managed_budget": total_budget,
            "guardrail_alert_campaigns": guardrail_alerts,
            "immature_market_campaigns": immature_count,
            "zero_valid_campaigns": zero_valid_count,
            "eval_pass_rate": eval_data.get("pass_rate"),
            "eval_passed": eval_data.get("passed_campaigns"),
            "eval_total": eval_data.get("total_campaigns"),
        },
        "active_campaign_id": active_cid,
        "active_details": active_details,
        "active_history": active_history,
    }


@app.post("/api/command/stream")
async def command_stream(
    payload: CommandStreamRequest,
    provider: str = Query("auto", pattern="^(auto|openai|anthropic|fallback)$"),
    auth: dict[str, Any] = Depends(verify_api_or_internal_ui),
) -> StreamingResponse:
    """Resolve natural-language intent -> switch campaign context -> stream real-time SSE events."""
    _ensure_db()
    resolution = resolve_campaign_from_prompt(payload.prompt, payload.current_campaign_id)
    target_cid = resolution["target_campaign_id"]
    intent_type = resolution["intent_type"]
    details = get_campaign_details(target_cid)
    history = list_campaign_history(target_cid)
    switched = target_cid != payload.current_campaign_id

    async def stream() -> AsyncIterator[str]:
        t_start = time.perf_counter()
        yield _sse_event(
            "campaign_switched",
            {
                "campaign_id": target_cid,
                "client_name": details["brief"]["client_name"],
                "industry": details["brief"]["industry"],
                "switch_reason": resolution["reasoning"],
                "intent_type": intent_type,
                "confidence": resolution["confidence"],
                "switched": switched,
                "details": details,
                "history": history,
                "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
            },
        )

        if intent_type == "global_summary":
            yield _sse_event(
                "agent_phase",
                {"phase": "media_buyer", "status": "summarizing", "message": "Aggregating 30-campaign portfolio telemetry...", "elapsed_ms": 1.0},
            )
            boot = bootstrap()["portfolio"]
            reply = (
                f"**30-Campaign Portfolio Summary:**\n"
                f"- Total Managed Budget: **${boot['total_managed_budget']:,.2f}** across **{boot['total_campaigns']}** campaigns.\n"
                f"- Guardrail Breach Scenarios: **{boot['guardrail_alert_campaigns']}** | "
                f"Immature Attribution Windows: **{boot['immature_market_campaigns']}** | "
                f"Zero-Valid-Ad Reserves: **{boot['zero_valid_campaigns']}**.\n"
                + (
                    f"- Latest Eval Pass Rate: **{boot['eval_passed']}/{boot['eval_total']} ({boot['eval_pass_rate'] * 100:.1f}%)**."
                    if boot.get("eval_total")
                    else ""
                )
            )
            save_chat_message(target_cid, "user", payload.prompt)
            save_chat_message(target_cid, "assistant", reply)
            yield _sse_event(
                "chat_reply",
                {
                    "reply": reply,
                    "updated_plan": None,
                    "simulation": details.get("simulation"),
                    "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                },
            )
            yield _sse_event("done", {"campaign_id": target_cid, "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1)})
            return

        if intent_type == "what_if_simulation":
            base_plan = (
                payload.current_plan
                if (not switched and payload.current_plan is not None)
                else (details["trace"]["final_plan"] if details.get("trace") else None)
            )
            chat_req = ChatRequest(message=payload.prompt, current_plan=base_plan)

            yield _sse_event(
                "agent_phase",
                {"phase": "media_buyer", "status": "analyzing", "message": f"Running deterministic simulator on {target_cid}...", "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1)},
            )
            t0 = time.perf_counter()
            perf = await asyncio.to_thread(query_performance, target_cid, ["ad_id", "version_id", "market"], True)
            yield _sse_event(
                "tool_call",
                {
                    "step": 1,
                    "tool_name": "query_performance",
                    "arguments": {"campaign_id": target_cid, "group_by": ["ad_id", "version_id", "market"], "include_immature": True},
                    "output": perf,
                    "output_summary": _summarize_tool_output("query_performance", perf),
                    "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                },
            )
            t1 = time.perf_counter()
            result = await asyncio.to_thread(what_if_chat, target_cid, chat_req, auth)
            sim = result.get("simulation")
            if sim is not None:
                yield _sse_event(
                    "tool_call",
                    {
                        "step": 2,
                        "tool_name": "validate_and_simulate_plan",
                        "arguments": {"campaign_id": target_cid, "scenario": payload.prompt},
                        "output": sim,
                        "output_summary": _summarize_tool_output("validate_and_simulate_plan", sim),
                        "duration_ms": round((time.perf_counter() - t1) * 1000, 1),
                        "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                    },
                )
            yield _sse_event(
                "chat_reply",
                {
                    "reply": result["reply"],
                    "updated_plan": result.get("updated_plan"),
                    "simulation": sim,
                    "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1),
                },
            )
            yield _sse_event("done", {"campaign_id": target_cid, "elapsed_ms": round((time.perf_counter() - t_start) * 1000, 1)})
            return

        # Default: run_new or inspect_existing -> stream live Media Buyer + Guardrail Auditor Critic loop
        inner_resp = await run_campaign_stream(
            campaign_id=target_cid,
            provider=provider,
            auth=auth,
            user_prompt=payload.prompt,
        )
        async for chunk in inner_resp.body_iterator:
            yield chunk if isinstance(chunk, str) else chunk.decode("utf-8")

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/evals")
def get_evals() -> dict[str, Any]:
    eval_data = _read_json(RESULTS_PATH)
    if eval_data is None:
        eval_data = run_all_evals(provider="fallback", output_path=RESULTS_PATH)
    baseline_data = _read_json(BASELINE_PATH)
    return {"evals": eval_data, "baseline": baseline_data}


@app.post("/api/evals/run")
def trigger_evals(provider: str = Query("auto", pattern="^(auto|openai|anthropic|fallback)$")) -> dict[str, Any]:
    summary = run_all_evals(provider=provider, output_path=RESULTS_PATH)
    baseline_data = _read_json(BASELINE_PATH)
    return {"evals": summary, "baseline": baseline_data}
