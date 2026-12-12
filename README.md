# Autonomous Marketing Budget Allocation Agent & 3-Layer Evaluation Suite

A production-structured AI decision-making agent and 3-layer evaluation harness for performance marketing budget allocation across **30 multi-market client campaigns** (`ecommerce`, `b2b_saas`, and `mobile_app`). Instead of chasing vanity metrics (like raw clicks), the agent retrieves client briefs, queries attribution-aware performance logs, inspects ad creatives, enforces secondary business guardrails, and holds unallocated reserves when market data is still maturing.

## Key Engineering Highlights

- **Separation of Math & Reasoning:** Deterministic Python/SQL tools handle all metric aggregations, attribution lag filtering, and guardrail simulations so the LLM never hallucinates financial math.
- **Edge-Case Resilience:** Built and tested against 4 real-world performance marketing traps (vanity clicks, guardrail breaches, attribution lag, and zero-valid-ad campaigns).
- **3-Layer Evaluation Pipeline (`evals/`):** Automated grading across deterministic code checks (budget conservation, guardrail compliance, tool coverage), LLM-as-a-Judge / rubric claim verification, and counterfactual stress tests.

## System Architecture

```mermaid
flowchart LR
    B["SQLite Campaign DB (data/campaigns.db)"] --> T["Deterministic Read-Only Tools (agent/tools.py)"]
    T --> R["ReAct Agent Runner (agent/runner.py)"]
    R --> P["CampaignDecisionPlan JSON + Trace (logs/)"]
    P --> E1["Layer 1 & 3: Deterministic & Trap Graders (evals/deterministic_graders.py)"]
    P --> E2["Layer 2: Claim-to-Evidence Judge (evals/llm_judge.py)"]
    E1 --> OUT["eval_results.json + Streamlit Dashboard (app.py)"]
    E2 --> OUT
```

## Project Structure

```text
├── app.py                       # Streamlit dashboard to inspect plans, traces & evals
├── data/
│   └── generate_dataset.py      # Deterministic generator for 30 campaigns & edge cases
├── agent/
│   ├── schemas.py               # Pydantic structured output models
│   ├── tools.py                 # Read-only brief, performance, creative & simulation tools
│   ├── prompts.py               # Guardrail-enforced system instructions
│   └── runner.py                # ReAct loop (OpenAI, Anthropic, fallback & baseline)
├── evals/
│   ├── deterministic_graders.py # Layer 1 & 3 constraint, math & trap checks
│   ├── llm_judge.py             # Layer 2 claim-to-evidence & comparison logic evaluator
│   └── run_evals.py             # Batch runner across all 30 campaigns
├── tests/
│   └── test_pipeline.py         # Pytest unit & integration tests
└── requirements.txt
```

## Four Counterfactual Edge-Case Traps Solved

1. **Vanity Click Trap (`CAMP_001`–`CAMP_006`, `CAMP_023`–`CAMP_024`)**: High-CTR/high-click ads with weak downstream fulfillment and high CPA are disqualified in favor of lower-click, target-beating winners.
2. **Guardrail Breach Trap (`CAMP_007`–`CAMP_012`, `CAMP_025`–`CAMP_026`)**: Cheapest-CPA ads that breach secondary limits (`return_rate <= 8%`, `disqualification_rate <= 12%`, `churn_7d <= 15%`) due to aggressive copy are blocked from funding, with grounded copy-edit proposals.
3. **Immature Market Lag Trap (`CAMP_013`–`CAMP_020`, `CAMP_023`–`CAMP_026`)**: Markets inside `attribution_lag_days` are never penalized as final failures; the agent holds a 25% reserve in `unallocated_budget` with quantitative re-evaluation triggers.
4. **Zero-Valid-Ad Campaign (`CAMP_021`–`CAMP_022`)**: When zero mature segments meet both target KPI and guardrail limits, 100% of the budget is left unallocated alongside a capped A/B creative test plan.

## Eval-Driven Iteration Results (`eval_baseline.json` vs. `eval_improved.json`)

| Evaluation Check | Naive Baseline (`--provider baseline`) | Guarded ReAct Agent (`eval_improved.json`) | Delta |
| --- | ---: | ---: | ---: |
| **Evidence Retrieval (Tool Coverage)** | 0 / 30 (0.0%) | **30 / 30 (100.0%)** | +30 |
| **Budget & Math Integrity** | 30 / 30 (100.0%) | **30 / 30 (100.0%)** | 0 |
| **Guardrail Compliance** | 19 / 30 (63.3%) | **30 / 30 (100.0%)** | +11 |
| **Immature Market Reserve Handling** | 18 / 30 (60.0%) | **30 / 30 (100.0%)** | +12 |
| **Counterfactual Trap Resistance** | 12 / 30 (40.0%) | **30 / 30 (100.0%)** | +18 |
| **Layer 2 Judge (`>= 0.80`)** | 0 / 30 (0.0%) | **30 / 30 (100.0%)** | +30 |
| **Overall Pass Rate** | **0 / 30 (0.0%)** | **30 / 30 (100.0%)** | **+100.0%** |

## Setup & Reproduction Commands

1. **Install dependencies & configure optional API key:**
   ```bash
   pip install -r requirements.txt
   cp .env.example .env   # optional: set OPENAI_API_KEY or ANTHROPIC_API_KEY
   ```

2. **Generate the 30-campaign SQLite database (`data/campaigns.db`):**
   ```bash
   python data/generate_dataset.py
   ```

3. **Run the agent on a single campaign (`logs/CAMP_001_trace.json`):**
   ```bash
   python -m agent.runner --campaign_id CAMP_001
   ```

4. **Capture the baseline & run the full 30-campaign evaluation suite:**
   ```bash
   python -m evals.run_evals --provider baseline --output eval_baseline.json --no-fail-exit
   python -m evals.run_evals --output eval_improved.json
   python -m evals.run_evals
   ```

5. **Run unit tests and launch the interactive Streamlit dashboard:**
   ```bash
   pytest -v tests/test_pipeline.py
   streamlit run app.py
   ```
