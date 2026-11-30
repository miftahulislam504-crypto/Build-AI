#!/usr/bin/env python3
"""Checks that the order status flow in the app matches the one in the database.

The database function order_transition_allowed() decides what is allowed. The app only decides
which buttons to show (OrderStatus.actions). If the two drift apart, an owner sees a button the
server refuses, or misses one it would accept. This reads both and compares them.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SQL = ROOT / "supabase" / "migrations"
DART = ROOT / "lib" / "features" / "orders" / "domain" / "order.dart"


def sql_flow() -> dict[str, set[str]]:
    # The last migration that defines the function wins.
    text = None
    for path in sorted(SQL.glob("*.sql")):
        body = path.read_text(encoding="utf-8")
        if "function public.order_transition_allowed" in body:
            text = body
    if text is None:
        sys.exit("order_transition_allowed was not found in any migration")
    start = text.index("function public.order_transition_allowed")
    block = text[start : text.index("$$;", text.index("select case", start))]
    flow: dict[str, set[str]] = {}
    for status, targets in re.findall(r"when '(\w+)'\s+then p_to in \(([^)]*)\)", block):
        flow[status] = set(re.findall(r"'(\w+)'", targets))
    return flow


def dart_flow() -> dict[str, set[str]]:
    text = DART.read_text(encoding="utf-8")
    consts = dict(re.findall(r"static const String (\w+) = '(\w+)';", text))
    start = text.index("static List<StatusAction> actions(String status)")
    block = text[start : text.index("static String? stockNote", start)]
    flow: dict[str, set[str]] = {}
    for case in re.finditer(r"case (\w+):\s*return const <StatusAction>\[(.*?)\];", block, re.S):
        status = consts[case.group(1)]
        targets = {consts[t] for t in re.findall(r"StatusAction\(status: (\w+),", case.group(2))}
        flow[status] = targets
    return flow


def main() -> int:
    sql, dart = sql_flow(), dart_flow()
    problems = []
    for status in sorted(set(sql) | set(dart)):
        a, b = sql.get(status, set()), dart.get(status, set())
        # "needs_review -> pending" etc: the database may allow more than the app offers as a button,
        # but never less.
        if not b <= a:
            problems.append(f"{status}: the app offers {sorted(b - a)} but the database refuses it")
        if a - b:
            problems.append(f"{status}: the database allows {sorted(a - b)} but the app has no button for it")
    if problems:
        print("Order flow mismatch:")
        for p in problems:
            print("  -", p)
        return 1
    print(f"OK: the order flow matches ({len(sql)} statuses with moves).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
