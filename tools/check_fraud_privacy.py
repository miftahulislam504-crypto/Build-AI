#!/usr/bin/env python3
"""Checks the privacy rules of the fraud check network (Phase 8).

The network is only safe if its structure keeps the promises in the plan (M9). This reads the SQL and
the code and fails if one of them is broken:

  1. every fraud_* table is server-only: row level security on, everything revoked from the app's
     roles, no policy, no grant;
  2. the network tables (fraud_signals, fraud_events, and the appeal code and SMS-count tables) have no column that could hold a phone
     number, a name, an address, a plain shop id or a plain order id: hashes and counts only;
  3. only customer_network_flags may be called by a signed-in user, and it checks the shop owner and
     spends the shop's daily reveal limit (a scraper must not read the network through customers);
  4. the orders that are reported to the network (the SQL trigger) are the ones in
     supabase/functions/_shared/fraud/rules.ts;
  5. no Flutter or Edge Function code reads or writes a fraud_* table directly. Everything goes
     through the database functions.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "supabase" / "migrations"
RULES = ROOT / "supabase" / "functions" / "_shared" / "fraud" / "rules.ts"

errors: list[str] = []


def fail(message: str) -> None:
    errors.append(message)


def read_all_migrations() -> str:
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted(MIGRATIONS.glob("*.sql")))


def strip_sql_comments(text: str) -> str:
    return re.sub(r"--[^\n]*", "", text)


sql = strip_sql_comments(read_all_migrations())

# 1. server-only tables -------------------------------------------------------
tables = sorted(set(re.findall(r"create table public\.(fraud_\w+)", sql)))
if not tables:
    fail("no fraud_* table found in the migrations")
for table in tables:
    if not re.search(rf"alter table public\.{table}\s+enable row level security", sql):
        fail(f"{table}: row level security is not enabled")
    if not re.search(rf"revoke all on public\.{table}\s+from anon, authenticated", sql):
        fail(f"{table}: privileges are not revoked from anon and authenticated")
    if re.search(rf"create policy[^;]*on public\.{table}\b", sql):
        fail(f"{table}: has a policy, but the network tables are server-only")
    if re.search(rf"grant [^;]*on public\.{table}\b[^;]*to [^;]*(anon|authenticated)", sql):
        fail(f"{table}: is granted to the app's roles")

# 2. no identifying columns in the network tables -----------------------------
FORBIDDEN = re.compile(r"^(phone|phone_key|phone_number|name|customer_name|address|customer_address|shop_id|order_id|owner_id|user_id|email)$")
for table in ("fraud_signals", "fraud_events", "fraud_appeal_codes", "fraud_appeal_sms", "fraud_customer_reveals"):
    match = re.search(rf"create table public\.{table}\s*\((.*?)\n\);", sql, re.S)
    if not match:
        fail(f"{table}: definition not found")
        continue
    for line in match.group(1).split("\n"):
        column = re.match(r"\s*(\w+)\s+\w+", line)
        if column and FORBIDDEN.match(column.group(1)):
            fail(f"{table}: column '{column.group(1)}' could identify a person, a shop or an order")

# 3. only the owner-checked function is callable by signed-in users ----------
for fn, role in re.findall(r"grant execute on function public\.(\w+)\([^)]*\)\s+to\s+([\w, ]+);", sql):
    if fn.startswith("fraud_") and re.search(r"\b(authenticated|anon|public)\b", role):
        fail(f"function {fn} is callable by {role.strip()}; fraud_* functions are server-only")
# A later migration may replace the function; the last definition is the one that runs.
flag_matches = list(re.finditer(r"create (?:or replace )?function public\.customer_network_flags.*?\$\$;", sql, re.S))
if not flag_matches:
    fail("customer_network_flags was not found")
else:
    body = flag_matches[-1].group(0)
    if "owns_shop(p_shop_id)" not in body:
        fail("customer_network_flags does not check owns_shop(p_shop_id)")
    for needle, why in (
        ("fraud_customer_reveals", "it does not record which numbers a shop has been shown"),
        ("customer_reveal_daily_limit", "it does not use the daily reveal limit"),
        ("pg_advisory_xact_lock", "parallel calls could spend the same reveals twice"),
    ):
        if needle not in body:
            fail(f"customer_network_flags: {why} ({needle} missing)")

# 4. the trigger and rules.ts say the same thing -----------------------------
# A later migration may replace the trigger function; the last definition is the one that runs.
trigger_matches = list(re.finditer(r"create (?:or replace )?function public\.fraud_orders_after_update\(\).*?\$\$;", sql, re.S))
trigger = trigger_matches[-1] if trigger_matches else None
if not trigger:
    fail("fraud_orders_after_update was not found")
else:
    sql_rules: dict[str, set[str]] = {}
    for outcome, origins in re.findall(r"new\.status = '(\w+)' and old\.status in \(([^)]*)\)", trigger.group(0)):
        sql_rules[outcome] = set(re.findall(r"'(\w+)'", origins))
    ts = RULES.read_text(encoding="utf-8")
    block = re.search(r"COUNTED_FROM[^{]*\{(.*?)\n\};", ts, re.S)
    ts_rules: dict[str, set[str]] = {}
    if block:
        for outcome, origins in re.findall(r"(\w+):\s*\[([^\]]*)\]", block.group(1)):
            ts_rules[outcome] = set(re.findall(r'"(\w+)"', origins))
    if not sql_rules or sql_rules != ts_rules:
        fail(f"the trigger reports {sql_rules} but rules.ts says {ts_rules}")
    if "'playground'" not in trigger.group(0):
        fail("the trigger does not skip test chat orders")
    if "exception when others" not in trigger.group(0):
        fail("the trigger can stop an order from moving: it must catch its own errors")

# 5. nobody reads a fraud table directly -------------------------------------
DIRECT = re.compile(r"""\.from\(\s*['"]fraud_\w+['"]\s*\)""")
for folder, pattern in ((ROOT / "lib", "*.dart"), (ROOT / "supabase" / "functions", "*.ts")):
    for path in folder.rglob(pattern):
        if DIRECT.search(path.read_text(encoding="utf-8")):
            fail(f"{path.relative_to(ROOT)} reads a fraud_* table directly; use the database functions")

if errors:
    print("Fraud network privacy check FAILED:")
    for message in errors:
        print(f"  - {message}")
    sys.exit(1)
print(f"Fraud network privacy check passed ({len(tables)} server-only tables, rules match).")
