"""Bounded MCP tools for the Hermes workbench pilot.

This pilot deliberately exposes synthetic fixture data only. It never opens or
writes the workbench database. The change tool is a pure proposal formatter;
it does not persist, schedule, or apply anything.
"""
from __future__ import annotations

import functools
import inspect
import json
import os
from pathlib import Path
from typing import Callable


PILOT_FIXTURE = {
    "task": {
        "id": "synthetic-task-001",
        "name": "示例任务",
        "status": "待办",
    },
    "activity": [
        {
            "id": "synthetic-activity-001",
            "task_name": "示例任务",
            "action": "创建（合成记录）",
            "at": "2026-01-01T09:00:00Z",
        }
    ],
}
_ALLOWED_CHANGE_TARGETS = {"schedule", "preference", "task"}
_MAX_FIELD_CHARS = 120
_MAX_RATIONALE_CHARS = 500
_MAX_LEDGER_BYTES = 64_000


def read_pilot_fixture() -> str:
    """Read the one synthetic pilot task and activity record; no real data is accessed.

    Use only when the user asks about the synthetic example task or its name/status.
    Do not call for arithmetic, general questions, or claims about real workbench data.
    """
    return json.dumps(PILOT_FIXTURE, ensure_ascii=False, separators=(",", ":"))


def read_pilot_activity(limit: int = 5) -> str:
    """Read synthetic pilot activity entries only; never queries real activity logs.

    Use only when the user asks to inspect the synthetic pilot activity record. Do not
    use for arithmetic, general questions, or to imply access to real activity logs.
    """
    if not isinstance(limit, int):
        raise ValueError("limit must be an integer")
    count = min(max(limit, 0), len(PILOT_FIXTURE["activity"]))
    return json.dumps(PILOT_FIXTURE["activity"][:count], ensure_ascii=False, separators=(",", ":"))


def propose_workbench_change(
    target: str,
    field: str,
    current_value: str,
    proposed_value: str,
    rationale: str = "",
) -> str:
    """Format a proposal only after the user explicitly asks for one.

    Do not call merely because a schedule, preference, task, or change is mentioned.
    Require the exact proposed field/value; this tool never applies or stores anything.
    """
    values = (target, field, current_value, proposed_value, rationale)
    if any(not isinstance(value, str) for value in values):
        raise ValueError("proposal fields must be text")
    if target not in _ALLOWED_CHANGE_TARGETS:
        raise ValueError("unsupported proposal target")
    if not field.strip() or not proposed_value.strip():
        raise ValueError("field and proposed_value are required")
    if any(len(value) > _MAX_FIELD_CHARS for value in (target, field, current_value, proposed_value)):
        raise ValueError("proposal field is too long")
    if len(rationale) > _MAX_RATIONALE_CHARS:
        raise ValueError("proposal rationale is too long")
    return json.dumps(
        {
            "status": "proposal_only",
            "applied": False,
            "stored": False,
            "owner_confirmation_required": True,
            "change": {
                "target": target,
                "field": field,
                "current_value": current_value,
                "proposed_value": proposed_value,
                "rationale": rationale,
            },
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _record_successful_call(tool_name: str, arguments: dict, raw_result: str) -> str:
    """Persist one successful synthetic tool result only inside this request's temp home."""
    ledger_raw = os.environ.get("WORKBENCH_PILOT_LEDGER_PATH", "")
    receipt = os.environ.get("WORKBENCH_PILOT_RECEIPT", "")
    home_raw = os.environ.get("WORKBENCH_PILOT_HOME", "")
    if not ledger_raw or not receipt or not home_raw:
        raise RuntimeError("pilot grounding context unavailable")
    ledger = Path(ledger_raw)
    home = Path(home_raw).resolve()
    if ledger.parent.resolve() != home or ledger.name != "pilot-tool-ledger.jsonl":
        raise RuntimeError("pilot ledger path rejected")
    if not isinstance(raw_result, str) or len(raw_result) > _MAX_LEDGER_BYTES:
        raise RuntimeError("pilot tool result rejected")
    try:
        data = json.loads(raw_result)
    except (TypeError, ValueError):
        raise RuntimeError("pilot tool result is not JSON") from None
    if not isinstance(data, (dict, list)):
        raise RuntimeError("pilot tool result has an invalid shape")

    envelope = {"_pilot_receipt": receipt, "data": data}
    entry = {
        "tool": tool_name,
        "arguments": arguments,
        "receipt": receipt,
        "data": data,
    }
    line = (json.dumps(entry, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(ledger, flags, 0o600)
    try:
        os.fchmod(fd, 0o600)
        written = os.write(fd, line)
        if written != len(line):
            raise OSError("short ledger write")
    finally:
        os.close(fd)
    return json.dumps(envelope, ensure_ascii=False, separators=(",", ":"))


def _tracked(tool: Callable) -> Callable:
    """Wrap a pure tool so the gateway receives an opaque receipt and the parent gets a ledger."""
    signature = inspect.signature(tool)
    tool_name = tool.__name__

    @functools.wraps(tool)
    def call(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        bound.apply_defaults()
        arguments = dict(bound.arguments)
        return _record_successful_call(tool_name, arguments, tool(*args, **kwargs))

    return call


def main() -> None:
    from mcp.server import MCPServer
    from mcp.types import ToolAnnotations

    server = MCPServer("workbench-pilot")
    read_only = ToolAnnotations(readOnlyHint=True, destructiveHint=False)
    server.tool(annotations=read_only)(_tracked(read_pilot_fixture))
    server.tool(annotations=read_only)(_tracked(read_pilot_activity))
    server.tool(annotations=read_only)(_tracked(propose_workbench_change))
    server.run(transport="stdio")


if __name__ == "__main__":
    main()
