#!/usr/bin/env python3
"""Fails the build if emoji appear in project source (plan section 5: no emoji).

Usage: python3 tools/check_no_emoji.py [extra paths...]
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SCAN = [
    "lib", "test", "tools", "docs", "web", "platform_overrides", ".github",
    "supabase", "vercel", "android/app/src", "README.md", "progress.md", "pubspec.yaml",
]
TEXT_EXT = {
    ".dart", ".md", ".yaml", ".yml", ".json", ".html", ".xml", ".kt", ".kts",
    ".gradle", ".txt", ".sql", ".toml", ".py", ".sh", ".js", ".ts", ".css",
}

# Written with escapes so this file itself contains no emoji.
EMOJI = re.compile(
    "["
    "\U0001F000-\U0001FAFF"   # pictographs, emoticons, transport, symbols, flags
    "\u2600-\u27BF"           # misc symbols and dingbats (includes check marks)
    "\u2B50\u2B55\u2B1B\u2B1C"
    "\u231A\u231B\u23E9-\u23F3\u23F8-\u23FA"
    "\u2934\u2935\u3030\u303D\u3297\u3299"
    "\uFE0F\u200D\u20E3"      # variation selector, zero width joiner, keycap
    "]"
)


def files(paths):
    for rel in paths:
        p = (ROOT / rel) if not Path(rel).is_absolute() else Path(rel)
        if p.is_file():
            yield p
        elif p.is_dir():
            for f in sorted(p.rglob("*")):
                if f.is_file() and f.suffix.lower() in TEXT_EXT:
                    yield f


def main(argv):
    targets = argv[1:] or SCAN
    bad = 0
    for f in files(targets):
        try:
            text = f.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for lineno, line in enumerate(text.splitlines(), 1):
            for m in EMOJI.finditer(line):
                bad += 1
                print(f"{f.relative_to(ROOT) if f.is_relative_to(ROOT) else f}:{lineno}:{m.start() + 1}: "
                      f"emoji U+{ord(m.group()):04X}")
    if bad:
        print(f"\nFound {bad} emoji character(s). Remove them (the UI must not use emoji).")
        return 1
    print("No emoji found.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
