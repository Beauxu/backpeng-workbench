"""App settings writes shared by the UI route and any future capability.

Only whitelisted keys can be written; the language list is passed in by the
caller so this module stays free of server-level constants.
"""
from __future__ import annotations

from services.tasks import utc_now

APP_NAME_MAX = 48
LANGUAGE_KEY = "language"
APP_NAME_KEY = "app_name"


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
    if "app_name" in data:
        app_name = str(data.get("app_name", "")).strip()
        if not app_name or len(app_name) > APP_NAME_MAX:
            raise ValueError(f"Workbench name must be 1–{APP_NAME_MAX} characters.")
        updates[APP_NAME_KEY] = app_name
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