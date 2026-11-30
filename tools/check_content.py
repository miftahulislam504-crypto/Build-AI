#!/usr/bin/env python3
"""Checks the Content Generator's database promises (Phase 9).

1. Every content table has row level security switched on.
2. The two server-only tables (content_seasons, content_chips) give the app's roles nothing: access
   revoked, no policy.
3. content_usage and content_history are read by the owner only; the history can be deleted, never
   edited by the app (select and delete are the only grants).
4. Every content_* function is revoked from public, anon and authenticated.
5. The season calendar seeded in the migration is the one the tests use (supabase/functions/_shared/
   content/testing/fixtures.ts): same keys, kinds, dates, lengths.
6. The migration never mentions the cost-price table.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATION = ROOT / "supabase" / "migrations" / "20261126000000_content.sql"
FIXTURES = ROOT / "supabase" / "functions" / "_shared" / "content" / "testing" / "fixtures.ts"

problems: list[str] = []


def fail(message: str) -> None:
    problems.append(message)


sql = MIGRATION.read_text(encoding="utf-8")
tables = re.findall(r"create table public\.(content_\w+)", sql)
if sorted(tables) != ["content_chips", "content_history", "content_seasons", "content_usage"]:
    fail(f"expected four content tables, found {tables}")

for table in tables:
    if not re.search(rf"alter table public\.{table} enable row level security", sql):
        fail(f"{table}: row level security is not enabled")
    if not re.search(rf"revoke all on public\.{table} from anon, authenticated", sql):
        fail(f"{table}: access is not revoked from anon and authenticated")

for table in ("content_seasons", "content_chips"):
    if re.search(rf"create policy[^;]*on public\.{table}\b", sql) or re.search(rf"grant [^;]*on public\.{table}\b", sql):
        fail(f"{table}: is server-only and must have no policy and no grant")

for table, allowed in (("content_usage", {"select"}), ("content_history", {"select", "delete"})):
    for grant in re.findall(rf"grant ([a-z, ]+) on public\.{table} to authenticated", sql):
        given = {g.strip() for g in grant.split(",")}
        if given - allowed:
            fail(f"{table}: the app may only {sorted(allowed)}, but was granted {sorted(given)}")
    for policy in re.findall(rf"create policy \"[^\"]*\"\s+on public\.{table} for (\w+)", sql):
        if policy not in allowed:
            fail(f"{table}: policy for {policy} is not allowed")

functions = re.findall(r"create function public\.(content_\w+)\(([^)]*)\)", sql)
for name, args in functions:
    types = ", ".join(re.sub(r"^\w+\s+", "", a.strip()).split(" default")[0] for a in args.split(",") if a.strip())
    pattern = rf"revoke execute on function public\.{name}\([^)]*\) from public, anon, authenticated"
    if not re.search(pattern, sql):
        fail(f"{name}({types}): execute is not revoked from public, anon and authenticated")
    if re.search(rf"grant execute on function public\.{name}\([^)]*\) to [^;]*\b(anon|authenticated|public)\b", sql):
        fail(f"{name}: must not be granted to the app's roles")

if re.search(r"items_private|cost_price", sql, re.IGNORECASE):
    fail("the content migration must not mention cost prices")

# Season calendar: the seed and the tests must agree.
seed = {}
seed_block = sql[sql.index("insert into public.content_seasons"):]
seed_block = seed_block[: seed_block.index(";")]
for m in re.finditer(
    r"\('(\w+)',\s*'[^']*',\s*'[^']*',\s*'(\w+)',\s*(\d+),\s*(\d+),\s*(null|\d+),\s*(null|\d+),\s*(\d+),\s*(\d+),", seed_block
):
    key, kind, month, day, end_month, end_day, duration, lead = m.groups()
    seed[key] = (kind, int(month), int(day), None if end_month == "null" else int(end_month), None if end_day == "null" else int(end_day), int(duration), int(lead))

fixtures = FIXTURES.read_text(encoding="utf-8")
fixture = {}
for m in re.finditer(r'season\("(\w+)",\s*\{([^}]*)\}\)', fixtures):
    key, body = m.groups()
    def num(name: str, default=None):
        found = re.search(rf"\b{name}:\s*(\d+)", body)
        return int(found.group(1)) if found else default
    kind = re.search(r'kind:\s*"(\w+)"', body)
    fixture[key] = (kind.group(1) if kind else "", num("month"), num("day"), num("endMonth"), num("endDay"), num("durationDays", 1), num("leadDays", 7))

if not seed:
    fail("could not read the season seed from the migration")
if seed != fixture:
    only_sql = sorted(set(seed) - set(fixture))
    only_ts = sorted(set(fixture) - set(seed))
    differing = sorted(k for k in set(seed) & set(fixture) if seed[k] != fixture[k])
    fail(f"the season seed and the test fixtures differ (only in SQL: {only_sql}, only in tests: {only_ts}, different: {differing})")

if problems:
    print("Content check failed:")
    for p in problems:
        print(f"  - {p}")
    sys.exit(1)

print(f"Content check passed ({len(tables)} tables, {len(functions)} functions, {len(seed)} seasons match the tests).")
