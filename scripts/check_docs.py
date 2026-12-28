#!/usr/bin/env python3
"""Validate internal Markdown links in this repository (stdlib only).

Checks every relative link in tracked *.md files: the target file must
exist, and if the link has a #anchor, a heading slug must match (GitHub
slug rules, approximated). Also verifies the M4 required-document set exists.
Exit non-zero on any failure. No third-party dependencies.
"""
import re
import subprocess
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent

REQUIRED = [
    "PRODUCT.md", "DOMAIN_MODEL.md", "SECURITY_AND_PRIVACY.md",
    "AUTHENTICATION_AND_SESSIONS.md", "API_CONTRACT.md", "OFFLINE_AND_SYNC.md",
    "AI_ARCHITECTURE.md", "INTEGRATIONS.md", "DATA_GOVERNANCE.md",
    "DEPLOYMENT_AND_OPERATIONS.md", "DESIGN.md", "TESTING_STRATEGY.md",
    "ROADMAP.md", "REFERENCES.md", "DECISIONS.md", "README.md", "AGENTS.md",
    "ARCHITECTURE.md", "docs/SPECIFICATION_REVIEW.md",
]

LINK_RE = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
# Explicit HTML anchors (<a name="..."> / <a id="...">) also resolve on
# GitHub; the heading-slug-only scan missed them (e.g. GOAL.md's
# #workout-date-edge).
HTML_ANCHOR_RE = re.compile(r"<a\s+(?:name|id)=[\"']([^\"']+)[\"']", re.IGNORECASE)


def tracked_md_files() -> list:
    """The tracked *.md files, via git ls-files.

    The module docstring promises tracked files; the old rglob scan also
    walked the gitignored speediance/ scratch area, failing the gate on
    vendored copies that are not part of the repository."""
    try:
        out = subprocess.run(
            ["git", "-C", str(ROOT), "ls-files", "--", "*.md"],
            capture_output=True, text=True, check=True, timeout=30,
        ).stdout
        files = [ROOT / line for line in out.splitlines() if line.strip()]
        if files:
            return sorted(files)
    except (OSError, subprocess.SubprocessError):
        pass
    return sorted(p for p in ROOT.rglob("*.md")
                  if ".git" not in p.parts and "node_modules" not in p.parts)


def slugify(heading: str) -> str:
    text = heading.strip().lower()
    text = "".join(
        ch for ch in text
        if ch.isalnum() or ch in " -_" or unicodedata.category(ch).startswith("L")
    )
    return text.replace(" ", "-")


def anchors_of(path: Path) -> set:
    out = set()
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return out
    for line in text.splitlines():
        m = re.match(r"^#{1,6}\s+(.*)$", line)
        if m:
            out.add(slugify(m.group(1).rstrip("#").strip()))
    for m in HTML_ANCHOR_RE.finditer(text):
        out.add(m.group(1).strip().lower())
    return out


def main() -> int:
    errors = []
    for req in REQUIRED:
        if not (ROOT / req).is_file():
            errors.append(f"missing required document: {req}")

    md_files = tracked_md_files()
    checked = 0
    anchor_cache = {}
    for path in md_files:
        rel = path.relative_to(ROOT)
        text = path.read_text(encoding="utf-8", errors="replace")
        for m in LINK_RE.finditer(text):
            target = m.group(1).strip()
            if not target or target.startswith(("http://", "https://", "mailto:", "tel:")):
                continue
            checked += 1
            file_part, _, anchor = target.partition("#")
            file_part = unquote(file_part)
            dest = path.parent / file_part if file_part else path
            if file_part and not dest.exists():
                errors.append(f"{rel}: broken link -> {target}")
                continue
            if anchor:
                key = str(dest.resolve())
                if key not in anchor_cache:
                    anchor_cache[key] = anchors_of(dest)
                if unquote(anchor).lower() not in anchor_cache[key]:
                    errors.append(f"{rel}: broken anchor -> {target}")

    if errors:
        print(f"FAIL: {len(errors)} documentation problem(s):")
        for e in errors:
            print(f"  - {e}")
        return 1
    print(f"OK: {checked} internal links checked across {len(md_files)} markdown files; "
          f"{len(REQUIRED)} required documents present.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
