"""App settings writes shared by the UI route and any future capability.

Only whitelisted keys can be written; the language list is passed in by the
caller so this module stays free of server-level constants.
"""
from __future__ import annotations

import json

from services.tasks import utc_now

LANGUAGE_KEY = "language"
IDENTITY_ORDER_KEY = "identity_order"


def read(conn) -> dict:
    rows = conn.execute("SELECT key,value FROM app_settings").fetchall()
    return {row["key"]: row["value"] for row in rows}


def clean(data: dict, *, languages) -> dict:
    updates: dict = {}
    if "language" in data:
        language = str(data.get("language", ""))
        if language not in languages:
            raise ValueError("Unsupported language.")
        updates[LANGUAGE_KEY] = language
    if "identity_order" in data:
        raw = data.get("identity_order")
        if not isinstance(raw, list) or len(raw) > 500:
            raise ValueError("Identity order must be a list.")
        order = []
        seen = set()
        for value in raw:
            if isinstance(value, bool):
                raise ValueError("Identity order must contain integer ids.")
            try:
                identity_id = int(value)
            except (TypeError, ValueError):
                raise ValueError("Identity order must contain integer ids.") from None
            if identity_id <= 0 or identity_id in seen:
                raise ValueError("Identity order must contain unique positive ids.")
            seen.add(identity_id)
            order.append(identity_id)
        updates[IDENTITY_ORDER_KEY] = json.dumps(order, separators=(",", ":"))
    if not updates:
        raise ValueError("No settings supplied.")
    return updates


def apply(conn, data: dict, *, languages) -> dict:
    updates = clean(data, languages=languages)
    for key, value in updates.items():
        conn.execute(
            "INSERT INTO app_settings(key,value) VALUES(?,?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, value),
        )
    return updates