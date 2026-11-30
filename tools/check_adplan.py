#!/usr/bin/env python3
"""Checks the Ad Plan Generator's promises (Phase 10).

1. Every ad plan table has row level security switched on and nothing granted by default.
2. The three server-only tables (ad_benchmarks, ad_knowledge_pack, ad_plan_settings) give the app's
   roles nothing: no policy, no grant.
3. ad_plan_usage is read by the owner only; ad_plans can be read and deleted by the owner, never written
   by the app, and a plan that is still running cannot be deleted.
4. Every adplan_* function is revoked from public, anon and authenticated and not granted to them.
5. The benchmark ranges seeded in the migration are all labelled 'placeholder' (they are rough ranges,
   not measured data), and the seed matches the test fixtures; so do the settings.
6. The migration never mentions the cost-price table.
7. The numbers of a plan come from code: the service uses splitAmounts and expectationFor, and the
   prompt tells the model not to write benchmark numbers.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATION = ROOT / "supabase" / "migrations" / "20261128000000_ad_plans.sql"
ADPLAN = ROOT / "supabase" / "functions" / "_shared" / "adplan"

problems: list[str] = []


def fail(message: str) -> None:
    problems.append(message)


sql = MIGRATION.read_text(encoding="utf-8")
# Comments are not code: strip them before matching.
code = re.sub(r"--[^\n]*", "", sql)

tables = re.findall(r"create table public\.(ad_\w+)", code)
expected = ["ad_benchmarks", "ad_knowledge_pack", "ad_plan_settings", "ad_plan_usage", "ad_plans"]
if sorted(tables) != expected:
    fail(f"expected the tables {expected}, found {sorted(tables)}")

for table in tables:
    if not re.search(rf"alter table public\.{table} enable row level security", code):
        fail(f"{table}: row level security is not enabled")
    if not re.search(rf"revoke all on public\.{table} from anon, authenticated", code):
        fail(f"{table}: access is not revoked from anon and authenticated")

for table in ("ad_benchmarks", "ad_knowledge_pack", "ad_plan_settings"):
    if re.search(rf"create policy[^;]*on public\.{table}\b", code) or re.search(rf"grant [^;]*on public\.{table}\b", code):
        fail(f"{table}: is server-only and must have no policy and no grant")

for table, allowed in (("ad_plan_usage", {"select"}), ("ad_plans", {"select", "delete"})):
    for grant in re.findall(rf"grant ([a-z, ]+) on public\.{table} to authenticated", code):
        given = {g.strip() for g in grant.split(",")}
        if given - allowed:
            fail(f"{table}: the app may only {sorted(allowed)}, but was granted {sorted(given)}")
    for policy in re.findall(rf"create policy \"[^\"]*\"\s+on public\.{table} for (\w+)", code):
        if policy not in allowed:
            fail(f"{table}: policy for {policy} is not allowed")

delete_policy = re.search(r"create policy \"ad_plans: owner delete finished\"[^;]*;", code, re.S)
if not delete_policy or "status <> 'running'" not in delete_policy.group(0):
    fail("ad_plans: the delete policy must not let the owner delete a running plan")

functions = re.findall(r"create function public\.(adplan_\w+)\(", code)
if len(functions) < 6:
    fail(f"expected at least six adplan_ functions, found {functions}")
for name in functions:
    if not re.search(rf"revoke execute on function public\.{name}\([^)]*\) from public, anon, authenticated", code):
        fail(f"{name}: execute is not revoked from public, anon and authenticated")
    if re.search(rf"grant execute on function public\.{name}\([^)]*\) to [^;]*\b(anon|authenticated|public)\b", code):
        fail(f"{name}: must not be granted to the app's roles")

if re.search(r"items_private|cost_price", sql, re.IGNORECASE):
    fail("the ad plan migration must not mention cost prices")

# Benchmarks: seed = placeholders = fixtures.
seed_block = code[code.index("insert into public.ad_benchmarks"):]
seed_block = seed_block[: seed_block.index(");") + 2]
seed = {}
for m in re.finditer(r"\('(\w+)',\s*'(\w+)',\s*([\d.]+),\s*([\d.]+),\s*'(\w+)',\s*'(\w+)',", seed_block):
    metric, category, low, high, unit, basis = m.groups()
    seed[(metric, category)] = (float(low), float(high), unit)
    if basis != "placeholder":
        fail(f"benchmark {metric}/{category} is seeded as '{basis}': seeded ranges must be 'placeholder' until they are measured")
if len(seed) != 4:
    fail(f"expected four seeded benchmarks, found {len(seed)}")

fixtures = (ADPLAN / "testing" / "fixtures.ts").read_text(encoding="utf-8")
fixture = {}
for m in re.finditer(r'\{ metric: "(\w+)", category: "(\w+)", low: ([\d.]+), high: ([\d.]+), unit: "(\w+)"', fixtures):
    metric, category, low, high, unit = m.groups()
    fixture[(metric, category)] = (float(low), float(high), unit)
if seed != fixture:
    fail(f"the benchmark seed and the test fixtures differ (SQL: {seed}, tests: {fixture})")

# Settings: SQL defaults = fixture.
def sql_default(column: str) -> int | None:
    found = re.search(rf"\b{column}\s+integer not null default (\d+)", code)
    return int(found.group(1)) if found else None

def ts_value(name: str) -> int | None:
    found = re.search(rf"\b{name}:\s*([\d_]+)", fixtures)
    return int(found.group(1).replace("_", "")) if found else None

for column, name in (
    ("min_daily_budget_bdt", "minDailyBudgetBdt"),
    ("max_total_budget_bdt", "maxTotalBudgetBdt"),
    ("min_days", "minDays"),
    ("max_days", "maxDays"),
    ("replies_per_chat_low", "repliesPerChatLow"),
    ("replies_per_chat_high", "repliesPerChatHigh"),
):
    a, b = sql_default(column), ts_value(name)
    if a is None or a != b:
        fail(f"setting {column}: SQL default {a} and test fixture {b} differ")

# The numbers come from code.
service = (ADPLAN / "service.ts").read_text(encoding="utf-8")
for needle in ("splitAmounts(", "expectationFor(", "agentCheck(", "pickBenchmarks("):
    if needle not in service:
        fail(f"service.ts does not use {needle}: the numbers of a plan must come from code")
prompt = (ADPLAN / "prompt.ts").read_text(encoding="utf-8")
if "Do not write benchmark numbers" not in prompt:
    fail("prompt.ts no longer tells the model not to write benchmark numbers")

if problems:
    print("Ad plan check failed:")
    for p in problems:
        print(f"  - {p}")
    sys.exit(1)

print(f"Ad plan check passed ({len(tables)} tables, {len(functions)} functions, {len(seed)} placeholder benchmarks match the tests).")
