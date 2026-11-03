"""Safe, repeatable table-level migration between SQLite database files."""
from __future__ import annotations

import os
import sqlite3
import tempfile
from pathlib import Path
from typing import Callable
from urllib.parse import quote


def _quote_identifier(value: str) -> str:
    return '"' + value.replace('"', '""') + '"'


def _snapshot(source: Path, directory: Path) -> Path:
    """Take a consistent SQLite snapshot, including committed WAL content."""
    fd, raw_path = tempfile.mkstemp(prefix=".sqlite-migration-", suffix=".db", dir=directory)
    os.close(fd)
    snapshot = Path(raw_path)
    source_uri = f"file:{quote(source.resolve().as_posix(), safe='/')}?mode=ro"
    src = dst = None
    try:
        src = sqlite3.connect(source_uri, uri=True, timeout=30)
        dst = sqlite3.connect(snapshot, timeout=30)
        src.backup(dst)
        result = dst.execute("PRAGMA integrity_check").fetchone()[0]
        if result != "ok":
            raise RuntimeError(f"SQLite source failed integrity_check: {result}")
        return snapshot
    except Exception:
        snapshot.unlink(missing_ok=True)
        snapshot.with_name(snapshot.name + "-wal").unlink(missing_ok=True)
        snapshot.with_name(snapshot.name + "-shm").unlink(missing_ok=True)
        raise
    finally:
        if dst is not None:
            dst.close()
        if src is not None:
            src.close()


def _user_tables(conn: sqlite3.Connection, schema: str = "main") -> list[tuple[str, str]]:
    return conn.execute(
        f"SELECT name, sql FROM {schema}.sqlite_master "
        "WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).fetchall()


def migrate_sqlite_tables(
    source: str | Path,
    destination: str | Path,
    include_table: Callable[[str], bool],
) -> bool:
    """Copy selected tables and their indexes/triggers from source to destination.

    The source is never modified or removed. Existing target tables are treated as
    already migrated only when every selected source table is present; partial
    overlaps abort rather than risking duplicate or incomplete data.
    """
    source = Path(source).expanduser().resolve()
    destination = Path(destination).expanduser().resolve()
    if source == destination or not source.is_file():
        return False

    destination.parent.mkdir(parents=True, exist_ok=True)
    snapshot = _snapshot(source, destination.parent)
    try:
        source_conn = sqlite3.connect(snapshot, timeout=30)
        try:
            source_tables = _user_tables(source_conn)
        finally:
            source_conn.close()
        selected = [(name, sql) for name, sql in source_tables if include_table(name)]
        if not selected:
            return False

        # If every user table is selected, a complete snapshot can be moved into
        # a new/empty target without reconstructing its schema.
        if len(selected) == len(source_tables):
            if not destination.exists():
                os.replace(snapshot, destination)
                try:
                    os.chmod(destination, 0o600)
                except OSError:
                    pass
                return True
            target_probe = sqlite3.connect(destination, timeout=30)
            try:
                target_is_empty = not _user_tables(target_probe)
            finally:
                target_probe.close()
            sidecars_are_clear = all(
                not Path(str(destination) + suffix).exists()
                or Path(str(destination) + suffix).stat().st_size == 0
                for suffix in ("-wal", "-shm")
            )
            if target_is_empty and sidecars_are_clear:
                os.replace(snapshot, destination)
                try:
                    os.chmod(destination, 0o600)
                except OSError:
                    pass
                return True

        if not destination.exists():
            empty_target = sqlite3.connect(destination, timeout=30)
            empty_target.close()

        target = sqlite3.connect(destination, timeout=30)
        try:
            target.execute("PRAGMA foreign_keys=OFF")
            target.execute("ATTACH DATABASE ? AS legacy", (str(snapshot),))
            target_tables = {name for name, _ in _user_tables(target, "main")}
            selected_names = {name for name, _ in selected}
            overlap = selected_names & target_tables
            if overlap:
                if selected_names <= target_tables:
                    return False
                raise RuntimeError(
                    "Partial SQLite migration overlap; refusing to merge: "
                    + ", ".join(sorted(overlap))
                )

            source_objects = target.execute(
                "SELECT type, name, tbl_name, sql FROM legacy.sqlite_master "
                "WHERE sql IS NOT NULL AND type IN ('table','index','trigger','view') "
                "ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 "
                "WHEN 'trigger' THEN 2 ELSE 3 END, name"
            ).fetchall()
            selected_objects = [
                row for row in source_objects
                if (row[0] == "table" and row[1] in selected_names)
                or (row[0] in ("index", "trigger") and row[2] in selected_names)
                or (row[0] == "view" and row[1] in selected_names)
            ]
            destination_objects = {
                row[0] for row in target.execute(
                    "SELECT name FROM main.sqlite_master WHERE name NOT LIKE 'sqlite_%'"
                )
            }
            collisions = {row[1] for row in selected_objects} & destination_objects
            if collisions:
                raise RuntimeError(
                    "SQLite object-name collision during migration: "
                    + ", ".join(sorted(collisions))
                )

            target.execute("BEGIN IMMEDIATE")
            for name, sql in selected:
                if not sql:
                    raise RuntimeError(f"Cannot migrate SQLite table without schema: {name}")
                target.execute(sql)
            for name, _ in selected:
                quoted = _quote_identifier(name)
                target.execute(f"INSERT INTO main.{quoted} SELECT * FROM legacy.{quoted}")

            # Preserve AUTOINCREMENT high-water marks, including deleted IDs.
            legacy_sequence = target.execute(
                "SELECT 1 FROM legacy.sqlite_master WHERE type='table' AND name='sqlite_sequence'"
            ).fetchone()
            if legacy_sequence:
                for name, sequence in target.execute(
                    "SELECT name, seq FROM legacy.sqlite_sequence"
                ).fetchall():
                    if name in selected_names:
                        current = target.execute(
                            "SELECT seq FROM main.sqlite_sequence WHERE name=?", (name,)
                        ).fetchone()
                        if current:
                            target.execute(
                                "UPDATE main.sqlite_sequence SET seq=? WHERE name=?",
                                (max(current[0], sequence), name),
                            )
                        else:
                            target.execute(
                                "INSERT INTO main.sqlite_sequence(name,seq) VALUES(?,?)",
                                (name, sequence),
                            )

            for object_type, _, _, sql in selected_objects:
                if object_type != "table":
                    target.execute(sql)

            violations = target.execute("PRAGMA main.foreign_key_check").fetchall()
            if violations:
                raise RuntimeError(
                    f"Foreign-key violations after SQLite migration: {len(violations)}"
                )
            integrity = target.execute("PRAGMA main.integrity_check").fetchone()[0]
            if integrity != "ok":
                raise RuntimeError(f"SQLite target failed integrity_check: {integrity}")
            target.commit()
            try:
                os.chmod(destination, 0o600)
            except OSError:
                pass
            return True
        except Exception:
            if target.in_transaction:
                target.rollback()
            raise
        finally:
            try:
                target.execute("DETACH DATABASE legacy")
            except sqlite3.Error:
                pass
            target.close()
    finally:
        snapshot.unlink(missing_ok=True)
        snapshot.with_name(snapshot.name + "-wal").unlink(missing_ok=True)
        snapshot.with_name(snapshot.name + "-shm").unlink(missing_ok=True)
