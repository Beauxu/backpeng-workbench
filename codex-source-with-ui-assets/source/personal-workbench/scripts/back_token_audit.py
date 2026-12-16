#!/usr/bin/env python3
"""BACK 协议阶段 0：样式 token 盘点。只读，不修改任何文件。"""
import re, sys, json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGETS = [ROOT / "static" / name for name in ("app.css", "base.css", "modules.css", "mobile.css", "module-shell.css", "notifications.css", "trusted-login.css")] + sorted((ROOT / "modules").glob("*/module.css")) + sorted((ROOT / "modules").glob("*/module.js"))
HEX = re.compile(r"#[0-9a-fA-F]{3,8}\b")
RGB = re.compile(r"rgba?\([^)]*\)")
VARS = re.compile(r"--back-[a-z0-9-]+")
VAR_USE = re.compile(r"var\(--[a-z0-9-]+\)")
RADIUS = re.compile(r"border-radius\s*:\s*[^;}]+")
SHADOW = re.compile(r"box-shadow\s*:\s*[^;}]+")
FONTSIZE = re.compile(r"font-size\s*:\s*[^;}]+")
FONT_FAMILY = re.compile(r"font-family\s*:\s*[^;}]+")
MOTION = re.compile(r"transition\s*:\s*[^;}]+|animation\s*:\s*[^;}]+")

def is_literal(decl):
    if "var(" in decl:
        return False
    value = decl.split(":", 1)[1].strip() if ":" in decl else ""
    value = re.sub(r"\s*!important\s*$", "", value).strip()
    return value not in {"none", "0", "inherit", "initial", "unset"}


def scan(path):
    try:
        t = path.read_text(encoding="utf-8")
    except Exception:
        return None
    rel = str(path.relative_to(ROOT))
    out = {
        "file": rel,
        "hex": len(HEX.findall(t)),
        "rgb": len(RGB.findall(t)),
        "back_vars_defined": len(VARS.findall(t)),
        "var_uses": len(VAR_USE.findall(t)),
        "literal_radius": len([m for m in RADIUS.findall(t) if is_literal(m)]),
        "literal_shadow": len([m for m in SHADOW.findall(t) if is_literal(m)]),
        "literal_font_size": len([m for m in FONTSIZE.findall(t) if is_literal(m)]),
        "literal_font_family": len([m for m in FONT_FAMILY.findall(t) if is_literal(m)]),
        "literal_motion": len([m for m in MOTION.findall(t) if is_literal(m)]),
    }
    return out

def main():
    rows = [r for p in TARGETS if (r := scan(p))]
    totals = {k: sum(r[k] for r in rows) for k in rows[0] if k != "file"}
    print(f"scanned files: {len(rows)}")
    print(json.dumps(totals, ensure_ascii=False, indent=2))
    print("\nworst 8 by hardcoded color:")
    for r in sorted(rows, key=lambda x: x["hex"] + x["rgb"], reverse=True)[:8]:
        print(f"  {r['file']}: hex={r['hex']} rgb={r['rgb']} radius={r['literal_radius']} shadow={r['literal_shadow']} fs={r['literal_font_size']}")
    gate_keys = ("literal_radius", "literal_shadow", "literal_font_size", "literal_font_family", "literal_motion")
    bad = {k: totals[k] for k in gate_keys if totals[k]}
    print("\nliteral token gate:", "PASS" if not bad else f"FAIL {bad}")
    return 0 if not bad else 1

if __name__ == "__main__":
    sys.exit(main())
