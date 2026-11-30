#!/usr/bin/env python3
"""Fails if the AI code can read cost prices.

The cost price lives in items_private. The AI worker and its tools must never read it: the data
layer is the first of two protections (the output guard is the second). This script scans the AI
code for the table name and the column name. Tests and the eval folder are skipped, because their
fixtures need cost prices in order to prove that none leaks.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TARGETS = [
    ROOT / "supabase" / "functions" / "_shared" / "ai",
    ROOT / "supabase" / "functions" / "_shared" / "media",
    ROOT / "supabase" / "functions" / "_shared" / "whatsapp",
    ROOT / "supabase" / "functions" / "ai-playground",
    ROOT / "supabase" / "functions" / "owner-answer",
    # Phase 9: the writer reads an item's name, category, description, price and variant names only.
    ROOT / "supabase" / "functions" / "_shared" / "content",
    ROOT / "supabase" / "functions" / "content",
    ROOT / "supabase" / "functions" / "content-worker",
    # Phase 10: the ad plan reads the same item fields and nothing else.
    ROOT / "supabase" / "functions" / "_shared" / "adplan",
    ROOT / "supabase" / "functions" / "ad-plan",
]
FORBIDDEN = re.compile(r"items_private|cost_price|costPrice|cost-price", re.IGNORECASE)
SKIP_PARTS = {"eval", "testing"}


def main() -> int:
    problems = []
    for target in TARGETS:
        for path in sorted(target.rglob("*.ts")):
            if path.name.endswith(".test.ts") or SKIP_PARTS & set(path.relative_to(target).parts[:-1]):
                continue
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
                if FORBIDDEN.search(line):
                    problems.append(f"{path.relative_to(ROOT)}:{number}: {line.strip()}")
    if problems:
        print("The AI code must not touch cost prices (items_private / cost_price):")
        print("\n".join(problems))
        return 1
    print("OK: the AI code never references cost prices.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
