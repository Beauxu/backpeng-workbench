#!/usr/bin/env python3
"""Point OpenList at the shared workbench SQLite file, preserving old x_ tables."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from sqlite_migration import migrate_sqlite_tables


def _existing_database_path(db_file: str, config_path: Path, data_dir: Path) -> Path | None:
    raw = db_file.strip().replace("\\", "/")
    if not raw:
        return None
    candidate = Path(raw).expanduser()
    if candidate.is_absolute():
        return candidate.resolve()
    candidates = [
        (Path.cwd() / candidate).resolve(),
        (data_dir / candidate).resolve(),
        (config_path.parent / candidate).resolve(),
    ]
    for item in dict.fromkeys(candidates):
        if item.is_file():
            return item
    return candidates[0]


def _tables(path: Path) -> set[str]:
    if not path.is_file():
        return set()
    try:
        with sqlite3.connect(f"file:{path.resolve()}?mode=ro", uri=True, timeout=10) as conn:
            return {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master "
                    "WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                )
            }
    except sqlite3.Error as exc:
        raise RuntimeError(f"Cannot inspect existing OpenList database {path}: {exc}") from exc


def configure_openlist(config_path: Path, data_dir: Path, database_path: Path) -> bool:
    config_path = config_path.expanduser().resolve()
    data_dir = data_dir.expanduser().resolve()
    database_path = database_path.expanduser().resolve()
    config_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    database_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)

    if config_path.exists():
        try:
            config = json.loads(config_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise RuntimeError(f"Cannot read OpenList config {config_path}: {exc}") from exc
        if not isinstance(config, dict):
            raise RuntimeError(f"OpenList config must contain a JSON object: {config_path}")
    else:
        config = {}

    database = config.get("database") or {}
    if not isinstance(database, dict):
        raise RuntimeError("OpenList config 'database' setting must be an object")
    db_type = str(database.get("type", "sqlite3")).lower()
    if db_type != "sqlite3":
        raise RuntimeError(
            f"OpenList currently uses database type {db_type!r}; refusing to switch it silently to SQLite"
        )

    prefix = str(database.get("table_prefix") or "x_")
    old_db_file = str(database.get("db_file") or "")
    old_path = _existing_database_path(old_db_file, config_path, data_dir) if old_db_file else None
    imported = False
    if old_path and old_path != database_path and old_path.is_file():
        old_tables = _tables(old_path)
        selected = {name for name in old_tables if name.startswith(prefix)}
        if old_tables and not selected:
            raise RuntimeError(
                f"Existing OpenList database {old_path} contains tables but none use configured prefix {prefix!r}; "
                "refusing to leave that data behind."
            )
        if selected:
            imported = migrate_sqlite_tables(
                old_path,
                database_path,
                lambda table_name: table_name.startswith(prefix),
            )
            if imported:
                print(f"Imported {len(selected)} OpenList table(s) from {old_path}.", flush=True)

    database["type"] = "sqlite3"
    database["db_file"] = str(database_path)
    database["table_prefix"] = prefix
    config["database"] = database
    scheme = config.get("scheme") or {}
    if not isinstance(scheme, dict):
        raise RuntimeError("OpenList config 'scheme' setting must be an object")
    scheme["address"] = "127.0.0.1"
    config["scheme"] = scheme
    # Keep assets, APIs and SPA routes in the authenticated gateway using
    # OpenList's official subdirectory support, not rewritten JS bundles.
    config["site_url"] = "/openlist"
    config["force"] = True

    fd, temporary_name = tempfile.mkstemp(prefix=".config-", suffix=".json", dir=config_path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(config, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary_name, 0o600)
        os.replace(temporary_name, config_path)
        try:
            os.chmod(config_path, 0o600)
        except OSError:
            pass
    finally:
        Path(temporary_name).unlink(missing_ok=True)
    print(f"OpenList SQLite database configured: {database_path}", flush=True)
    return imported


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True, type=Path, help="OpenList config.json path")
    parser.add_argument("--data-dir", required=True, type=Path, help="OpenList data directory")
    parser.add_argument("--database", required=True, type=Path, help="Shared workbench.db path")
    args = parser.parse_args()
    configure_openlist(args.config, args.data_dir, args.database)


if __name__ == "__main__":
    main()
