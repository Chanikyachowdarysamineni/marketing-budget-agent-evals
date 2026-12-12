"""Run the 3-layer evaluation suite across all 30 campaigns and print a pass/fail report."""

from __future__ import annotations

import argparse
import json
import sqlite3
from pathlib import Path
from typing import Any

from tabulate import tabulate

from agent.runner import LOGS_DIR, run_campaign_agent
from agent.schemas import AgentTrajectory
from agent.tools import get_db_path
from data.generate_dataset import SCENARIOS_PATH, generate_dataset
from evals.deterministic_graders import run_deterministic_graders
from evals.llm_judge import evaluate_with_judge

RESULTS_PATH = Path(__file__).resolve().parent.parent / "eval_results.json"


def _load_campaign_ids() -> list[str]:
    db_path = get_db_path()
    if not db_path.exists():
        generate_dataset(db_path=db_path)
    with sqlite3.connect(db_path) as conn:
        rows = conn.execute("SELECT campaign_id FROM client_briefs ORDER BY campaign_id").fetchall()
    return [r[0] for r in rows]


def _load_scenarios() -> dict[str, Any]:
    if not SCENARIOS_PATH.exists():
        return {}
    return json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))


def run_all_evals(
    provider: str = "auto",
    reuse_traces: bool = False,
    output_path: Path = RESULTS_PATH,
) -> dict[str, Any]:
    """Execute agent + 3-layer evals across all 30 campaigns."""
    campaign_ids = _load_campaign_ids()
    scenarios = _load_scenarios()

    per_campaign: list[dict[str, Any]] = []
    table_rows: list[list[Any]] = []
    judge_provider = "fallback" if provider == "baseline" else provider

    for cid in campaign_ids:
        trace_file = LOGS_DIR / f"{cid}_trace.json"
        if reuse_traces and trace_file.exists():
            trajectory = AgentTrajectory.model_validate_json(trace_file.read_text(encoding="utf-8"))
        else:
            trajectory = run_campaign_agent(cid, provider=provider, save_trace=True)

        scenario_meta = scenarios.get(cid, {})
        det = run_deterministic_graders(trajectory, scenario_meta=scenario_meta)
        judge = evaluate_with_judge(trajectory, provider=judge_provider)
        overall_pass = bool(det["passed"] and judge["passed"])

        plan = trajectory.final_plan
        alloc_total = round(sum(a.amount for a in plan.allocations), 2)

        per_campaign.append(
            {
                "campaign_id": cid,
                "scenarios": scenario_meta.get("scenarios", []),
                "provider": trajectory.provider,
                "allocated_spend": alloc_total,
                "unallocated_budget": plan.unallocated_budget,
                "deterministic": det,
                "llm_judge": judge,
                "passed": overall_pass,
            }
        )

        checks = det["checks"]
        table_rows.append(
            [
                cid,
                ",".join(scenario_meta.get("scenarios", [])),
                f"${alloc_total:,.0f}",
                f"${plan.unallocated_budget:,.0f}",
                "PASS" if checks["evidence_retrieval"]["passed"] else "FAIL",
                "PASS" if checks["budget_math"]["passed"] else "FAIL",
                "PASS" if checks["guardrail_compliance"]["passed"] else "FAIL",
                "PASS" if checks["immature_market_handling"]["passed"] else "FAIL",
                "PASS" if checks["saturation_awareness"]["passed"] else "FAIL",
                "PASS" if checks["auditor_trace"]["passed"] else "FAIL",
                "PASS" if checks["counterfactual_traps"]["passed"] else "FAIL",
                f"{judge['overall_score']:.2f}",
                "PASS" if overall_pass else "FAIL",
            ]
        )

    passed_count = sum(1 for r in per_campaign if r["passed"])
    det_passed_count = sum(1 for r in per_campaign if r["deterministic"]["passed"])
    det_pass_rate = round(det_passed_count / max(len(per_campaign), 1), 4)
    summary = {
        "total_campaigns": len(per_campaign),
        "passed_campaigns": passed_count,
        "failed_campaigns": len(per_campaign) - passed_count,
        "pass_rate": round(passed_count / max(len(per_campaign), 1), 4),
        "deterministic_pass_rate": det_pass_rate,
        "results": per_campaign,
    }

    output_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")

    headers = [
        "Campaign",
        "Scenarios",
        "Allocated",
        "Unalloc",
        "Tools",
        "Math",
        "Guardrail",
        "Immature",
        "Saturation",
        "Auditor",
        "Traps",
        "Judge",
        "Overall",
    ]
    print(tabulate(table_rows, headers=headers, tablefmt="github"))
    print(
        f"\nSummary: {passed_count}/{len(per_campaign)} campaigns passed "
        f"({summary['pass_rate']:.1%}, deterministic={det_pass_rate:.1%}). Report saved to {output_path}"
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 3-layer eval suite across all 30 campaigns.")
    parser.add_argument(
        "--provider",
        default="auto",
        choices=["auto", "openai", "anthropic", "fallback", "baseline"],
        help="Agent and judge provider.",
    )
    parser.add_argument(
        "--reuse-traces",
        action="store_true",
        help="Reuse existing logs/{campaign_id}_trace.json instead of regenerating.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=RESULTS_PATH,
        help="Path to write JSON eval results.",
    )
    parser.add_argument(
        "--min-pass-rate",
        type=float,
        default=0.90,
        help="Minimum deterministic pass rate required to exit 0 (default: 0.90).",
    )
    parser.add_argument(
        "--no-fail-exit",
        action="store_true",
        help="Always exit 0 even when campaigns fail (useful for capturing baselines).",
    )
    args = parser.parse_args()
    summary = run_all_evals(
        provider=args.provider,
        reuse_traces=args.reuse_traces,
        output_path=args.output,
    )
    if summary["deterministic_pass_rate"] < args.min_pass_rate and not args.no_fail_exit:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
