"""App settings writes shared by the UI route and any future capability.

Only whitelisted keys can be written; the language list is passed in by the
caller so this module stays free of server-level constants.
"""
from __future__ import annotations

from services.tasks import utc_now

LANGUAGE_KEY = "language"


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