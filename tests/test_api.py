"""API tests covering FastAPI routes, SSE streaming, What-If simulator, history, and X-API-Key auth."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from api.server import app

client = TestClient(app)
UI_HDR = {"X-Internal-UI": "true"}


def test_campaigns_and_details_endpoints() -> None:
    resp = client.get("/api/campaigns")
    assert resp.status_code == 200
    assert len(resp.json()["campaigns"]) == 30

    det = client.get("/api/campaigns/CAMP_013/details")
    assert det.status_code == 200
    body = det.json()
    assert body["brief"]["campaign_id"] == "CAMP_013"
    assert any(not p["is_mature"] for p in body["performance"])


def test_sse_stream_run_and_history_persistence() -> None:
    # Missing auth header rejected
    unauth = client.post("/api/campaigns/CAMP_002/run?provider=fallback")
    assert unauth.status_code == 401

    resp = client.post("/api/campaigns/CAMP_002/run?provider=fallback", headers=UI_HDR)
    assert resp.status_code == 200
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

    hist = client.get("/api/campaigns/CAMP_002/history").json()
    assert len(hist["runs"]) >= 1
    run_id = hist["runs"][0]["run_id"]
    snap = client.get(f"/api/runs/{run_id}")
    assert snap.status_code == 200
    assert snap.json()["run"]["campaign_id"] == "CAMP_002"
    assert snap.json()["run"]["final_plan"]["campaign_id"] == "CAMP_002"


def test_what_if_chat_and_message_persistence() -> None:
    r1 = client.post(
        "/api/campaigns/CAMP_013/chat",
        headers=UI_HDR,
        json={"message": "Simulate Market 3 maturing at $21 CPA"},
    )
    assert r1.status_code == 200
    assert r1.json()["updated_plan"]["unallocated_budget"] == 0.0

    hist = client.get("/api/campaigns/CAMP_013/history").json()
    assert any(m["role"] == "user" and "Market 3" in m["content"] for m in hist["chat_messages"])
    assert any(m["role"] == "assistant" and m["updated_allocation"] is not None for m in hist["chat_messages"])

    r2 = client.post("/api/campaigns/CAMP_001/chat", headers=UI_HDR, json={"message": "Re-simulate with +20% budget"})
    assert r2.status_code == 200
    assert "Budget Scaling Simulation" in r2.json()["reply"]

    r3 = client.post("/api/campaigns/CAMP_007/chat", headers=UI_HDR, json={"message": "Force a $2,000 test on Ad 3"})
    assert r3.status_code == 200
    assert r3.json()["simulation"]["is_valid"] is False


def test_unified_interact_sse_endpoint() -> None:
    r_run = client.post(
        "/api/campaigns/CAMP_002/interact?provider=fallback",
        headers=UI_HDR,
        json={"message": "Run full budget allocation and guardrail audit"},
    )
    assert r_run.status_code == 200
    assert "event: auditor_critique" in r_run.text
    assert "event: final_plan" in r_run.text

    r_whatif = client.post(
        "/api/campaigns/CAMP_013/interact?provider=fallback",
        headers=UI_HDR,
        json={"message": "What happens if Market 3 finishes maturing at a $22 CPA?"},
    )
    assert r_whatif.status_code == 200
    assert "event: assistant_reply" in r_whatif.text


def test_api_key_lifecycle_and_v1_allocate_auth() -> None:
    # 1. Missing and invalid keys return 401
    assert client.post("/api/v1/campaigns/CAMP_001/allocate").status_code == 401
    assert (
        client.post("/api/v1/campaigns/CAMP_001/allocate", headers={"X-API-Key": "mba_live_invalid"}).status_code
        == 401
    )

    # 2. Create API key
    created = client.post(
        "/api/keys",
        json={"key_name": "Pytest Webhook", "scopes": ["run:read", "agent:execute"]},
    )
    assert created.status_code == 200
    key_data = created.json()
    raw_key = key_data["raw_key"]
    key_id = key_data["key_id"]
    assert raw_key.startswith("mba_live_")

    # Ensure raw_key and key_hash are never returned by GET /api/keys
    listed = client.get("/api/keys").json()["keys"]
    match = next(k for k in listed if k["key_id"] == key_id)
    assert "raw_key" not in match and "key_hash" not in match
    assert match["request_count"] == 0

    # 3. Call v1 allocate with valid X-API-Key
    alloc = client.post(
        "/api/v1/campaigns/CAMP_001/allocate?provider=fallback",
        headers={"X-API-Key": raw_key},
    )
    assert alloc.status_code == 200
    body = alloc.json()
    assert body["campaign_id"] == "CAMP_001"
    assert body["triggered_by"] == "Pytest Webhook"
    assert body["auditor_approved"] is True

    # Confirm request_count incremented & last_used_at populated
    listed_after = client.get("/api/keys").json()["keys"]
    match_after = next(k for k in listed_after if k["key_id"] == key_id)
    assert match_after["request_count"] == 1
    assert match_after["last_used_at"] is not None

    # 4. Revoke key and verify immediate 401
    rev = client.delete(f"/api/keys/{key_id}")
    assert rev.status_code == 200 and rev.json()["revoked"] is True
    assert (
        client.post("/api/v1/campaigns/CAMP_001/allocate?provider=fallback", headers={"X-API-Key": raw_key}).status_code
        == 401
    )


def _parse_sse(raw_text: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        evt_name = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                evt_name = line.split(":", 1)[1].strip()
            elif line.startswith("data:"):
                data_lines.append(line.split(":", 1)[1].strip())
        if data_lines:
            events.append((evt_name, json.loads("\n".join(data_lines))))
    return events


def test_bootstrap_and_command_stream_auto_switching() -> None:
    boot = client.get("/api/bootstrap")
    assert boot.status_code == 200
    bdata = boot.json()
    assert bdata["portfolio"]["total_campaigns"] == 30
    assert bdata["active_campaign_id"].startswith("CAMP_")
    assert "brief" in bdata["active_details"]

    # 1. Explicit ID match from fresh New Chat (current_campaign_id=None)
    r1 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={"prompt": "Analyze CAMP_007", "current_campaign_id": None},
    )
    assert r1.status_code == 200
    ev1 = _parse_sse(r1.text)
    assert ev1[0][0] == "campaign_switched"
    assert ev1[0][1]["campaign_id"] == "CAMP_007"
    fp1 = next(payload for name, payload in ev1 if name == "final_plan")
    assert "summary_markdown" in fp1 and "AuraSkin Labs" in fp1["summary_markdown"]

    runs_resp = client.get("/api/runs")
    assert runs_resp.status_code == 200
    assert len(runs_resp.json()["runs"]) >= 1

    # 2. Mid-conversation semantic switch from CAMP_007 to a SaaS campaign
    r2 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={"prompt": "Now check the SaaS download campaign", "current_campaign_id": "CAMP_007"},
    )
    assert r2.status_code == 200
    ev2 = _parse_sse(r2.text)
    assert ev2[0][0] == "campaign_switched"
    switched_id = ev2[0][1]["campaign_id"]
    assert switched_id != "CAMP_007"
    assert ev2[0][1]["industry"] == "b2b_saas"

    # 3. Return-rate spike ecommerce scenario
    r3 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={"prompt": "Audit the e-commerce campaign with a return-rate spike", "current_campaign_id": switched_id},
    )
    assert r3.status_code == 200
    ev3 = _parse_sse(r3.text)
    assert ev3[0][1]["industry"] == "ecommerce"

    # 4. Zero-valid-ad scenario holds full reserve
    r4 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={"prompt": "Find a campaign with zero valid ads and hold reserve", "current_campaign_id": "CAMP_007"},
    )
    assert r4.status_code == 200
    ev4 = _parse_sse(r4.text)
    assert ev4[0][1]["campaign_id"] in {"CAMP_021", "CAMP_022"}
    final_evt = next(payload for name, payload in ev4 if name == "final_plan")
    assert len(final_evt["final_plan"]["allocations"]) == 0
    assert final_evt["final_plan"]["unallocated_budget"] > 0

    # 5. What-if simulation preserves current immature-market campaign and emits chat_reply
    r5 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={
            "prompt": "What if the lagging market matures at a $20 CPA?",
            "current_campaign_id": "CAMP_013",
        },
    )
    assert r5.status_code == 200
    ev5 = _parse_sse(r5.text)
    assert ev5[0][1]["campaign_id"] == "CAMP_013"
    assert ev5[0][1]["intent_type"] == "what_if_simulation"
    assert any(name == "chat_reply" for name, _ in ev5)


def test_frontend_has_no_select_dropdowns() -> None:
    frontend_src = ROOT / "frontend" / "src"
    for jsx_file in frontend_src.rglob("*.jsx"):
        content = jsx_file.read_text(encoding="utf-8")
        assert "<select" not in content.lower(), f"Unexpected <select> found in {jsx_file}"


def test_three_step_auto_switching_command_flow() -> None:
    # Step 1: Entity switch by scenario (from fresh chat)
    s1 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={"prompt": "Audit the e-commerce campaign with a return-rate spike", "current_campaign_id": None},
    )
    assert s1.status_code == 200
    ev1 = _parse_sse(s1.text)
    sw1 = ev1[0][1]
    cid1 = sw1["campaign_id"]
    assert sw1["industry"] == "ecommerce"
    assert sw1["switched"] is True
    fp1 = next(p["final_plan"] for n, p in ev1 if n == "final_plan")
    assert fp1["unallocated_budget"] > 0

    # Step 2: Follow-up within active context stays on same campaign and updates allocation split
    s2 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={
            "prompt": "What if the lagging market matures at a $21 CPA?",
            "current_campaign_id": cid1,
            "current_plan": fp1,
        },
    )
    assert s2.status_code == 200
    ev2 = _parse_sse(s2.text)
    sw2 = ev2[0][1]
    assert sw2["campaign_id"] == cid1
    assert sw2["switched"] is False
    cr2 = next(p for n, p in ev2 if n == "chat_reply")
    assert cr2["updated_plan"] is not None
    assert cr2["updated_plan"]["unallocated_budget"] == 0.0
    assert len(cr2["updated_plan"]["allocations"]) > len(fp1["allocations"])

    # Step 3: Context switch by ID to CAMP_015
    s3 = client.post(
        "/api/command/stream?provider=fallback",
        headers=UI_HDR,
        json={
            "prompt": "Now review CAMP_015",
            "current_campaign_id": cid1,
            "current_plan": cr2["updated_plan"],
        },
    )
    assert s3.status_code == 200
    ev3 = _parse_sse(s3.text)
    sw3 = ev3[0][1]
    assert sw3["campaign_id"] == "CAMP_015"
    assert sw3["switched"] is True
    assert any(n == "final_plan" for n, _ in ev3)
