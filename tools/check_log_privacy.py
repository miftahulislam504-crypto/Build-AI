#!/usr/bin/env python3
"""Logs hold no tokens, phone numbers, addresses, customer text or raw errors (Phase 1).

Every console.log / console.error / console.warn / console.info call in supabase/functions is read.
  1. An error value (error, e, err) may be logged only through safeError(...), which hides numbers, e-mails and keys.
  2. A call may not pass a name that carries private data: token, secret, password, api key, authorization, phone,
     address, transcript, a customer's message text, or a request body.
Words inside quoted text are ignored (a message may say "TOKEN_ENCRYPTION_KEY is not set"); only code counts.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "supabase" / "functions"
CALL = re.compile(r"console\.(?:log|error|warn|info)\s*\(")
SENSITIVE = re.compile(
    r"\b(token|accessToken|secret|password|passwd|apiKey|api_key|authorization|phone|address|transcript|"
    r"customerText|customerMessage|messageText|bodyText|rawBody|body)\b",
    re.I,
)
ERROR_VALUE = re.compile(r"\b(error|err|e)\b")


def strip_strings(code: str) -> str:
    """Remove quoted text, keep the code inside template-literal ${...} parts."""
    out, i, n = [], 0, len(code)
    while i < n:
        ch = code[i]
        if ch in "\"'":
            j = i + 1
            while j < n and code[j] != ch:
                j += 2 if code[j] == "\\" else 1
            out.append('""')
            i = j + 1
        elif ch == "`":
            j = i + 1
            out.append('""')
            while j < n and code[j] != "`":
                if code[j] == "\\":
                    j += 2
                elif code.startswith("${", j):
                    depth, k = 1, j + 2
                    while k < n and depth:
                        depth += {"{": 1, "}": -1}.get(code[k], 0)
                        k += 1
                    out.append(" " + code[j + 2 : k - 1] + " ")
                    j = k
                else:
                    j += 1
            i = j + 1
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def call_text(source: str, start: int) -> str:
    depth, i = 0, start
    while i < len(source):
        ch = source[i]
        if ch in "\"'`":
            quote, i = ch, i + 1
            while i < len(source) and source[i] != quote:
                i += 2 if source[i] == "\\" else 1
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return source[start : i + 1]
        i += 1
    return source[start:]


def main() -> int:
    problems = []
    for path in sorted(ROOT.rglob("*.ts")):
        if path.name.endswith(".test.ts") or "testing" in path.parts:
            continue
        source = path.read_text(encoding="utf-8")
        for m in CALL.finditer(source):
            text = call_text(source, m.end() - 1)
            code = strip_strings(text)
            line = source.count("\n", 0, m.start()) + 1
            where = f"{path.relative_to(ROOT)}:{line}"
            if SENSITIVE.search(code):
                problems.append(f"{where}: logs a name that may carry private data: {SENSITIVE.search(code).group(0)}")
            if ERROR_VALUE.search(code) and "safeError(" not in code:
                problems.append(f"{where}: logs an error without safeError(...)")
    for p in problems:
        print("FAIL", p)
    print(f"{len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
