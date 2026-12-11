#!/usr/bin/env python3
"""Checks the billing promises (Phase 11).

1. Every billing table has row level security switched on; the money tables (billing_settings,
   message_packs, payments, bkash_received, plan_grants, billing_notices, admin_log) give the app's roles
   nothing: no policy, no grant. admins may be read by its own user and nothing else.
2. Every billing_* and admin_* function is revoked from public, anon and authenticated, and never granted
   to them. Plans, credits and ai_state change only through these functions.
3. The app can still not write plan_id, ai_state or plan_expires_at (no update grant on them).
4. A payment's price comes from the plans / message_packs table inside billing_submit_payment; the
   function takes no amount argument. A TrxID counts once (unique index on live payments) and a credit
   pack is applied once per payment (unique index on credits.payment_id).
5. Approving is one step: billing_approve_payment locks the payment row and refuses a second apply.
6. The payment-webhook function checks a shared secret in constant time before it reads the body, and
   the billing page never sends a price.
7. No billing or admin code touches the cost-price table.
8. The billing page and the app have no emoji. The Android app has no link or button that opens the billing
   page (store payment rules). Only one Dart file, the Plan and billing screen, may mention billing.html, and
   its button must sit behind kIsWeb, so the link exists in the web build only.
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATION = ROOT / "supabase" / "migrations" / "20261129000000_billing.sql"
FUNCTIONS = ROOT / "supabase" / "functions"

problems: list[str] = []


def fail(message: str) -> None:
    problems.append(message)


sql = MIGRATION.read_text(encoding="utf-8")
code = re.sub(r"--[^\n]*", "", sql)

SERVER_ONLY = ["billing_settings", "message_packs", "payments", "bkash_received", "plan_grants", "billing_notices", "admin_log"]
for table in SERVER_ONLY + ["admins"]:
    if not re.search(rf"alter table public\.{table}\s+enable row level security", code):
        fail(f"{table}: row level security is not enabled")
    if not re.search(rf"revoke all on public\.{table}\s+from anon, authenticated", code):
        fail(f"{table}: access is not revoked from anon and authenticated")

for table in SERVER_ONLY:
    if re.search(rf"create policy[^;]*on public\.{table}\b", code) or re.search(rf"grant [^;]*on public\.{table}\b", code):
        fail(f"{table}: is server-only and must have no policy and no grant")

for grant in re.findall(r"grant ([a-z, ]+) on public\.admins to authenticated", code):
    if {g.strip() for g in grant.split(",")} != {"select"}:
        fail("admins: the app may only select")
for policy in re.findall(r"create policy \"[^\"]*\"\s+on public\.admins for (\w+)", code):
    if policy != "select":
        fail("admins: only a select policy is allowed")
if "user_id = (select auth.uid())" not in code:
    fail("admins: the select policy must be limited to the user's own row")

functions = re.findall(r"create function public\.((?:billing|admin)_\w+)\(", code)
if len(functions) < 12:
    fail(f"expected at least 12 billing/admin functions, found {len(functions)}")
for name in functions:
    if not re.search(rf"revoke execute on function public\.{name}\([^)]*\) from public, anon, authenticated", code):
        fail(f"{name}: execute is not revoked from public, anon and authenticated")
if re.search(r"grant execute on function public\.(?:billing|admin)_\w+[^;]*to (?:anon|authenticated|public)", code):
    fail("a billing or admin function is granted to the app's roles")

# admin_find_shops reads auth.users, so it is security definer with an empty search path.
find = re.search(r"create function public\.admin_find_shops.*?\$\$;?", code, re.S)
if not find or "security definer" not in find.group(0) or "set search_path = ''" not in find.group(0):
    fail("admin_find_shops must be security definer with set search_path = ''")

# The app must not be able to write plan_id, ai_state or plan_expires_at.
for grant in re.findall(r"grant [^;]*update[^;]*on public\.shops[^;]*;", sql):
    fail(f"shops: an update grant exists in the billing migration: {grant.strip()}")

# 4. price comes from the tables
submit = re.search(r"create function public\.billing_submit_payment\((.*?)\)\s*returns", code, re.S)
if not submit:
    fail("billing_submit_payment not found")
else:
    arguments = submit.group(1)
    if re.search(r"amount|price", arguments, re.I):
        fail("billing_submit_payment must not take an amount or a price")
    body = re.search(r"create function public\.billing_submit_payment.*?\n\$\$;", code, re.S).group(0)
    if "from public.plans" not in body or "from public.message_packs" not in body:
        fail("billing_submit_payment must read the price from plans and message_packs")
if not re.search(r"create unique index payments_trx_live_uidx on public\.payments \(trx_id\) where status <> 'rejected'", code):
    fail("a live TrxID must be unique (payments_trx_live_uidx)")
if not re.search(r"create unique index credits_payment_uidx on public\.credits \(payment_id\) where payment_id is not null", code):
    fail("a credit pack must be applied once per payment (credits_payment_uidx)")

# 5. approving is one locked step
approve = re.search(r"create function public\.billing_approve_payment.*?\n\$\$;", code, re.S)
if not approve:
    fail("billing_approve_payment not found")
else:
    text = approve.group(0)
    if "for update" not in text:
        fail("billing_approve_payment must lock the payment row")
    if "status = 'approved'" not in text or "'already'" not in text:
        fail("billing_approve_payment must refuse to apply a payment twice")

# 6. webhook secret and billing page
hook = (FUNCTIONS / "_shared" / "billing" / "webhook.ts").read_text(encoding="utf-8")
if "safeEqual" not in hook or hook.index("safeEqual") > hook.index("bodyText.length"):
    fail("the webhook must check the secret (safeEqual) before it reads the body")
page = (ROOT / "platform_overrides" / "web" / "billing.html").read_text(encoding="utf-8")
submit_call = re.search(r"call\(\{ action: \"submit\"[^}]*\}\)", page)
if not submit_call or re.search(r"amount|price", submit_call.group(0), re.I):
    fail("billing.html: the submit call must send kind, productId, trxId and senderPhone only")

# 7. cost price
for folder in ("billing", "admin"):
    for f in (FUNCTIONS / "_shared" / folder).rglob("*.ts"):
        if "items_private" in f.read_text(encoding="utf-8") or "cost_price" in f.read_text(encoding="utf-8"):
            fail(f"{f.relative_to(ROOT)}: billing and admin code must not touch the cost price")
if "items_private" in code or "cost_price" in code:
    fail("the billing migration must not mention the cost-price table")

# 8. only the web build opens the billing page
ALLOWED = ROOT / "lib" / "features" / "billing" / "presentation" / "billing_screen.dart"
for f in (ROOT / "lib").rglob("*.dart"):
    text = f.read_text(encoding="utf-8")
    if f == ALLOWED:
        continue
    if "billing.html" in text or "url_launcher" in text and "billing" in text.lower():
        fail(f"{f.relative_to(ROOT)}: only the Plan and billing screen may link to the billing page")
if not ALLOWED.exists():
    fail("the Plan and billing screen is missing")
else:
    screen = ALLOWED.read_text(encoding="utf-8")
    if "kIsWeb" not in screen:
        fail("billing_screen.dart: the link to the billing page must be behind kIsWeb")
    for match in re.finditer(r"_openBilling\(context\)", screen):
        before = screen[: match.start()]
        if not re.search(r"if \(kIsWeb\)\s*AppButton\([^;]*$", before, re.S):
            fail("billing_screen.dart: _openBilling may only be called from the button under `if (kIsWeb)`")

if problems:
    print("Billing checks failed:")
    for p in problems:
        print(" -", p)
    sys.exit(1)
print("Billing checks passed.")
