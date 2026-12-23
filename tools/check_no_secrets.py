#!/usr/bin/env python3
"""No secrets in the repository (Phase 1).

Looks through every text file for things that must live in GitHub or Supabase secrets, never in the code:
service-role keys, Google / Meta / Resend / GitHub / Supabase / AWS / Slack keys, private keys, and committed
.env or signing files. Public keys (the Supabase anon key, a Meta app id) are fine and are not flagged.

A line that must hold a fake value for a test can end with:  # secret-scan: ignore   (or // secret-scan: ignore)
"""
import base64
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "node_modules", "build", ".dart_tool", ".gradle", ".idea", "Pods"}
SKIP_SUFFIX = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".ttf", ".otf", ".woff", ".woff2", ".zip", ".jar", ".pdf", ".lock"}
FORBIDDEN_NAMES = [
    (re.compile(r"^\.env(\..+)?$"), {".env.example", ".env.sample"}),
    (re.compile(r"^key\.properties$"), set()),
    (re.compile(r".*\.(jks|keystore|p12|pfx)$"), set()),
]

PATTERNS = [
    ("Google API key", re.compile(r"AIza[0-9A-Za-z_\-]{35}")),
    ("Meta access token", re.compile(r"\bEAA[A-Za-z0-9]{60,}")),
    ("Resend key", re.compile(r"\bre_[A-Za-z0-9]{24,}")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}")),
    ("Supabase access token", re.compile(r"\bsbp_[0-9a-f]{40}")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("Private key", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY")),
    ("OpenAI-style key", re.compile(r"\bsk-[A-Za-z0-9]{32,}")),
]
JWT = re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}")


def files():
    try:
        out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
        listed = [ROOT / p for p in out if p]
        if listed:
            return listed
    except Exception:
        pass
    return [p for p in ROOT.rglob("*") if p.is_file() and not (set(p.relative_to(ROOT).parts) & SKIP_DIRS)]


def is_service_role(jwt_payload: str) -> bool:
    try:
        padded = jwt_payload + "=" * (-len(jwt_payload) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded))
        return data.get("role") == "service_role"
    except Exception:
        return False


def main() -> int:
    problems = []
    for path in files():
        rel = path.relative_to(ROOT)
        if set(rel.parts) & SKIP_DIRS or path.suffix.lower() in SKIP_SUFFIX:
            continue
        for pattern, allowed in FORBIDDEN_NAMES:
            if pattern.match(path.name) and path.name not in allowed:
                problems.append(f"{rel}: a file like this must not be committed")
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for number, line in enumerate(text.split("\n"), 1):
            if "secret-scan: ignore" in line:
                continue
            for label, pattern in PATTERNS:
                if pattern.search(line):
                    problems.append(f"{rel}:{number}: looks like a {label}")
            for m in JWT.finditer(line):
                if is_service_role(m.group(1)):
                    problems.append(f"{rel}:{number}: a service-role key")
    for p in problems:
        print("FAIL", p)
    print(f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
