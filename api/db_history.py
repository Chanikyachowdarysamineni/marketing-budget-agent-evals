"""SQLite persistence helpers for agent_runs, chat_messages, and api_keys inside campaigns.db."""

from __future__ import annotations

import json
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from agent.tools import get_db_path
from data.generate_dataset import generate_dataset


def _connect() -> sqlite3.Connection:
    db_path: Path = get_db_path()
    if not db_path.exists():
        generate_dataset(db_path=db_path)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def init_history_tables() -> None:
    """Create persistent history and API key tables idempotently inside campaigns.db."""
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS agent_runs (
                run_id TEXT PRIMARY KEY,
                campaign_id TEXT NOT NULL,
                triggered_by TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                draft_plan_json TEXT,
                auditor_critique_json TEXT,
                final_plan_json TEXT NOT NULL,
                tool_trace_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS chat_messages (
                message_id TEXT PRIMARY KEY,
                campaign_id TEXT NOT NULL,
                run_id TEXT,
                role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
                content TEXT NOT NULL,
                updated_allocation_json TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS api_keys (
                key_id TEXT PRIMARY KEY,
                key_name TEXT NOT NULL,
                key_prefix TEXT NOT NULL,
                key_hash TEXT NOT NULL UNIQUE,
                scopes TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                last_used_at TIMESTAMP,
                request_count INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1
            );

            CREATE INDEX IF NOT EXISTS idx_agent_runs_campaign ON agent_runs (campaign_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_chat_messages_campaign ON chat_messages (campaign_id, created_at ASC);
            """
        )
        conn.commit()


def save_agent_run(
    campaign_id: str,
    triggered_by: str,
    draft_plan: dict[str, Any] | None,
    auditor_critique: dict[str, Any] | None,
    final_plan: dict[str, Any],
    tool_trace: list[dict[str, Any]],
) -> dict[str, Any]:
    """Persist a completed agent run snapshot and return metadata."""
    init_history_tables()
    run_id = str(uuid.uuid4())
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO agent_runs (
                run_id, campaign_id, triggered_by,
                draft_plan_json, auditor_critique_json, final_plan_json, tool_trace_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run_id,
                campaign_id,
                triggered_by,
                json.dumps(draft_plan) if draft_plan is not None else None,
                json.dumps(auditor_critique) if auditor_critique is not None else None,
                json.dumps(final_plan),
                json.dumps(tool_trace),
            ),
        )
        row = conn.execute(
            "SELECT run_id, campaign_id, triggered_by, created_at FROM agent_runs WHERE run_id = ?",
            (run_id,),
        ).fetchone()
        conn.commit()
    return dict(row)


def save_chat_message(
    campaign_id: str,
    role: str,
    content: str,
    run_id: str | None = None,
    updated_allocation: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Persist a single user or assistant chat message."""
    init_history_tables()
    message_id = str(uuid.uuid4())
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO chat_messages (
                message_id, campaign_id, run_id, role, content, updated_allocation_json
            ) VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                message_id,
                campaign_id,
                run_id,
                role,
                content,
                json.dumps(updated_allocation) if updated_allocation is not None else None,
            ),
        )
        row = conn.execute(
            "SELECT * FROM chat_messages WHERE message_id = ?",
            (message_id,),
        ).fetchone()
        conn.commit()
    item = dict(row)
    item["updated_allocation"] = (
        json.loads(item["updated_allocation_json"]) if item["updated_allocation_json"] else None
    )
    return item


def list_campaign_history(campaign_id: str) -> dict[str, Any]:
    """Return past runs (with summary metrics) and persisted chat messages for a campaign."""
    init_history_tables()
    with _connect() as conn:
        run_rows = conn.execute(
            """
            SELECT * FROM agent_runs
            WHERE campaign_id = ?
            ORDER BY created_at DESC, rowid DESC
            """,
            (campaign_id,),
        ).fetchall()
        msg_rows = conn.execute(
            """
            SELECT * FROM chat_messages
            WHERE campaign_id = ?
            ORDER BY created_at ASC, rowid ASC
            """,
            (campaign_id,),
        ).fetchall()

    runs: list[dict[str, Any]] = []
    for r in run_rows:
        final_plan = json.loads(r["final_plan_json"])
        critique = json.loads(r["auditor_critique_json"]) if r["auditor_critique_json"] else None
        alloc_sum = round(sum(float(a.get("amount", 0.0)) for a in final_plan.get("allocations", [])), 2)
        runs.append(
            {
                "run_id": r["run_id"],
                "campaign_id": r["campaign_id"],
                "triggered_by": r["triggered_by"],
                "created_at": r["created_at"],
                "allocated_spend": alloc_sum,
                "unallocated_budget": float(final_plan.get("unallocated_budget", 0.0)),
                "auditor_approved": bool(critique.get("approved")) if critique else None,
            }
        )

    messages: list[dict[str, Any]] = []
    for m in msg_rows:
        messages.append(
            {
                "message_id": m["message_id"],
                "campaign_id": m["campaign_id"],
                "run_id": m["run_id"],
                "role": m["role"],
                "content": m["content"],
                "updated_allocation": (
                    json.loads(m["updated_allocation_json"]) if m["updated_allocation_json"] else None
                ),
                "created_at": m["created_at"],
            }
        )

    return {"campaign_id": campaign_id, "runs": runs, "chat_messages": messages}


def get_latest_active_campaign() -> str | None:
    """Return the most recently executed campaign_id from agent_runs, if any."""
    init_history_tables()
    with _connect() as conn:
        row = conn.execute(
            "SELECT campaign_id FROM agent_runs ORDER BY created_at DESC, rowid DESC LIMIT 1"
        ).fetchone()
    return row["campaign_id"] if row else None


def list_recent_runs(limit: int = 30) -> list[dict[str, Any]]:
    """Return recent runs across all campaigns (most recent first)."""
    init_history_tables()
    with _connect() as conn:
        run_rows = conn.execute(
            """
            SELECT r.*, b.client_name
            FROM agent_runs r
            LEFT JOIN client_briefs b ON b.campaign_id = r.campaign_id
            ORDER BY r.created_at DESC, r.rowid DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    runs: list[dict[str, Any]] = []
    for r in run_rows:
        final_plan = json.loads(r["final_plan_json"])
        critique = json.loads(r["auditor_critique_json"]) if r["auditor_critique_json"] else None
        alloc_sum = round(sum(float(a.get("amount", 0.0)) for a in final_plan.get("allocations", [])), 2)
        runs.append(
            {
                "run_id": r["run_id"],
                "campaign_id": r["campaign_id"],
                "client_name": r["client_name"] or r["campaign_id"],
                "triggered_by": r["triggered_by"],
                "created_at": r["created_at"],
                "allocated_spend": alloc_sum,
                "unallocated_budget": float(final_plan.get("unallocated_budget", 0.0)),
                "auditor_approved": bool(critique.get("approved")) if critique else None,
            }
        )
    return runs


def get_run_by_id(run_id: str) -> dict[str, Any] | None:
    """Retrieve a full historical run snapshot by run_id."""
    init_history_tables()
    with _connect() as conn:
        row = conn.execute("SELECT * FROM agent_runs WHERE run_id = ?", (run_id,)).fetchone()
    if row is None:
        return None
    return {
        "run_id": row["run_id"],
        "campaign_id": row["campaign_id"],
        "triggered_by": row["triggered_by"],
        "created_at": row["created_at"],
        "draft_plan": json.loads(row["draft_plan_json"]) if row["draft_plan_json"] else None,
        "auditor_critique": json.loads(row["auditor_critique_json"]) if row["auditor_critique_json"] else None,
        "final_plan": json.loads(row["final_plan_json"]),
        "tool_trace": json.loads(row["tool_trace_json"]),
    }
