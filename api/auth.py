"""API key generation, SHA-256 verification, and FastAPI authentication dependencies."""

from __future__ import annotations

import hashlib
import json
import secrets
import uuid
from typing import Any

from fastapi import Header, HTTPException, status

from api.db_history import _connect, init_history_tables


def hash_api_key(raw_key: str) -> str:
    """Compute SHA-256 hex digest of an API key."""
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def create_api_key(key_name: str, scopes: list[str]) -> dict[str, Any]:
    """Generate a prefixed secret key, persist its SHA-256 hash, and return raw_key once."""
    init_history_tables()
    clean_name = key_name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="key_name cannot be empty.")

    raw_key = f"mba_live_{secrets.token_urlsafe(32)}"
    key_prefix = raw_key[:10]
    key_hash = hash_api_key(raw_key)
    key_id = str(uuid.uuid4())
    clean_scopes = scopes or ["run:read", "agent:execute"]

    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO api_keys (key_id, key_name, key_prefix, key_hash, scopes, is_active)
            VALUES (?, ?, ?, ?, ?, 1)
            """,
            (key_id, clean_name, key_prefix, key_hash, json.dumps(clean_scopes)),
        )
        row = conn.execute(
            "SELECT key_id, key_name, key_prefix, scopes, created_at FROM api_keys WHERE key_id = ?",
            (key_id,),
        ).fetchone()
        conn.commit()

    return {
        "key_id": row["key_id"],
        "key_name": row["key_name"],
        "raw_key": raw_key,
        "key_prefix": row["key_prefix"],
        "scopes": json.loads(row["scopes"]),
        "created_at": row["created_at"],
    }


def list_api_keys() -> list[dict[str, Any]]:
    """List non-secret metadata for all generated API keys."""
    init_history_tables()
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT key_id, key_name, key_prefix, scopes, created_at, last_used_at, request_count, is_active
            FROM api_keys
            ORDER BY created_at DESC, rowid DESC
            """
        ).fetchall()
    return [
        {
            "key_id": r["key_id"],
            "key_name": r["key_name"],
            "key_prefix": r["key_prefix"],
            "scopes": json.loads(r["scopes"]),
            "created_at": r["created_at"],
            "last_used_at": r["last_used_at"],
            "request_count": r["request_count"],
            "is_active": bool(r["is_active"]),
        }
        for r in rows
    ]


def revoke_api_key(key_id: str) -> bool:
    """Revoke an API key immediately (is_active = 0)."""
    init_history_tables()
    with _connect() as conn:
        cur = conn.execute("UPDATE api_keys SET is_active = 0 WHERE key_id = ?", (key_id,))
        conn.commit()
        return cur.rowcount > 0


def _validate_and_track_key(raw_key: str) -> dict[str, Any]:
    init_history_tables()
    digest = hash_api_key(raw_key)
    with _connect() as conn:
        row = conn.execute(
            "SELECT key_id, key_name, key_prefix, scopes, is_active FROM api_keys WHERE key_hash = ?",
            (digest,),
        ).fetchone()
        if row is None or not bool(row["is_active"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or revoked X-API-Key.",
            )
        conn.execute(
            """
            UPDATE api_keys
            SET request_count = request_count + 1,
                last_used_at = CURRENT_TIMESTAMP
            WHERE key_id = ?
            """,
            (row["key_id"],),
        )
        conn.commit()

    return {
        "auth_type": "api_key",
        "key_id": row["key_id"],
        "key_name": row["key_name"],
        "triggered_by": row["key_name"],
        "scopes": json.loads(row["scopes"]),
    }


def verify_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> dict[str, Any]:
    """Strict external API key dependency returning key metadata or raising 401."""
    if not x_api_key:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-API-Key header.",
        )
    return _validate_and_track_key(x_api_key)


def verify_api_or_internal_ui(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    x_internal_ui: str | None = Header(default=None, alias="X-Internal-UI"),
) -> dict[str, Any]:
    """Allow either a valid X-API-Key or X-Internal-UI: true from the React UI."""
    if x_api_key:
        return _validate_and_track_key(x_api_key)
    if x_internal_ui and x_internal_ui.lower() == "true":
        return {"auth_type": "internal_ui", "triggered_by": "web_ui", "scopes": ["run:read", "agent:execute"]}
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required: provide X-API-Key or X-Internal-UI: true.",
    )
