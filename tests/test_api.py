"""API tests covering FastAPI routes, SSE streaming, and What-If simulator endpoints."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.server import app

client = TestClient(app)


def test_campaigns_and_details_endpoints() -> None:
    resp = client.get("/api/campaigns")
    assert resp.status_code == 200
    data = resp.json()["campaigns"]
    assert len(data) == 30

    det = client.get("/api/campaigns/CAMP_013/details")
    assert det.status_code == 200
    body = det.json()
    assert body["brief"]["campaign_id"] == "CAMP_013"
    assert any(not p["is_mature"] for p in body["performance"])


def test_sse_stream_run_endpoint() -> None:
    resp = client.post("/api/campaigns/CAMP_002/run?provider=fallback")
    assert resp.status_code == 200
    assert "text/event-stream" in resp.headers["content-type"]
    text = resp.text
    for event_name in (
        "event: agent_phase",
        "event: tool_call",
        "event: draft_plan",
        "event: auditor_critique",
        "event: final_plan",
        "event: done",
    ):
        assert event_name in text
    assert "duration_ms" in text
    assert "elapsed_ms" in text


def test_what_if_chat_simulations() -> None:
    r1 = client.post("/api/campaigns/CAMP_013/chat", json={"message": "Simulate Market 3 maturing at $21 CPA"})
    assert r1.status_code == 200
    assert r1.json()["updated_plan"]["unallocated_budget"] == 0.0

    r2 = client.post("/api/campaigns/CAMP_001/chat", json={"message": "Re-simulate with +20% budget"})
    assert r2.status_code == 200
    assert "Budget Scaling Simulation" in r2.json()["reply"]

    r3 = client.post("/api/campaigns/CAMP_007/chat", json={"message": "Force a $2,000 test on Ad 3"})
    assert r3.status_code == 200
    assert r3.json()["simulation"]["is_valid"] is False

    r4 = client.post("/api/campaigns/CAMP_001/chat", json={"message": "Why wasn't the highest-click ad funded?"})
    assert r4.status_code == 200
    assert "AD_01" in r4.json()["reply"]


def test_evals_endpoint() -> None:
    resp = client.get("/api/evals")
    assert resp.status_code == 200
    assert resp.json()["evals"]["total_campaigns"] == 30


def test_unified_interact_sse_endpoint() -> None:
    r_run = client.post(
        "/api/campaigns/CAMP_002/interact?provider=fallback",
        json={"message": "Run full budget allocation and guardrail audit"},
    )
    assert r_run.status_code == 200
    assert "event: auditor_critique" in r_run.text
    assert "event: final_plan" in r_run.text

    r_whatif = client.post(
        "/api/campaigns/CAMP_013/interact?provider=fallback",
        json={"message": "What happens if Market 3 finishes maturing at a $22 CPA?"},
    )
    assert r_whatif.status_code == 200
    assert "event: tool_call" in r_whatif.text
    assert "event: assistant_reply" in r_whatif.text
    assert "event: done" in r_whatif.text
