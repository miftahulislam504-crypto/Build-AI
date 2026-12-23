#!/usr/bin/env bash
# Applies every migration to a throwaway database and runs the isolation, replay and race tests.
# Needs PostgreSQL 15+ with pgvector, and a superuser reachable through the usual PG* variables.
#   PGHOST=/tmp PGUSER=postgres bash tools/audit/db/run.sh
# Exit code 1 means a test failed that is not a known finding ("KNOWN R-xx").
set -euo pipefail
cd "$(dirname "$0")"
DB="${AUDIT_DB:-ez_audit}"
MIG=../../../supabase/migrations
P="psql -X -q -v ON_ERROR_STOP=1"

$P -d postgres -c "set client_min_messages = warning" -c "drop database if exists $DB"
$P -d postgres -c "create database $DB encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8' template template0"
$P -d postgres -c "alter database $DB set search_path = \"\$user\", public, extensions"
$P -d "$DB" -f supabase_stub.sql >/dev/null 2>&1
for f in "$MIG"/*.sql; do
  PGOPTIONS="-c client_min_messages=warning" $P -1 -d "$DB" -f "$f" >/dev/null
done
echo "migrations: $(ls "$MIG"/*.sql | wc -l) applied"

$P -d "$DB" -f setup.sql >/dev/null
$P -d "$DB" -f isolation.sql >/dev/null
$P -d "$DB" -f replay.sql >/dev/null
$P -d "$DB" -f fixes.sql >/dev/null
$P -d "$DB" -f integrity.sql >/dev/null
$P -d "$DB" -f reliability.sql >/dev/null
$P -d "$DB" -f courier.sql >/dev/null
$P -d "$DB" -f release5.sql >/dev/null
$P -d "$DB" -f release6.sql >/dev/null

# Races: the first session holds its lock for a moment while the second one arrives.
as_a="set role authenticated; set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';"
$P -d "$DB" -c "insert into public.orders (id, shop_id, source, status, lines, subtotal, total) values
  ('aaaaaaaa-0000-0000-0000-0000000000e2', 'aaaaaaaa-0000-0000-0000-00000000000a', 'manual', 'pending',
   '[{\"item_id\":\"aaaaaaaa-0000-0000-0000-0000000000a1\",\"quantity\":1,\"unit_price\":1450}]', 1450, 1450);
  update public.items set stock = 10 where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'"
confirm="select public.set_order_status('aaaaaaaa-0000-0000-0000-0000000000e2', 'confirmed')"
$P -d "$DB" -c "begin; $as_a $confirm; select pg_sleep(1); commit;" >/dev/null &
sleep 0.3
$P -d "$DB" -c "$as_a $confirm" >/dev/null 2>&1 || true
wait
$P -d "$DB" -c "select t.ok('race: two confirms take stock once', (select stock = 9 from public.items where id = 'aaaaaaaa-0000-0000-0000-0000000000a1'))" >/dev/null

# Two replies race for the last slot of the day.
$P -d "$DB" -c "delete from public.usage; delete from public.credits where shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
  insert into public.usage (shop_id, day, ai_replies) values ('aaaaaaaa-0000-0000-0000-00000000000a', current_date, 29)"
reply="select public.ai_consume_reply('aaaaaaaa-0000-0000-0000-00000000000a', current_date, 30)"
$P -d "$DB" -c "begin; $reply; select pg_sleep(1); commit;" >/dev/null &
sleep 0.3
$P -d "$DB" -c "$reply" >/dev/null
wait
$P -d "$DB" -c "select t.ok('race: last reply slot is used once', (select ai_replies = 30 and credit_replies = 0 from public.usage where shop_id = 'aaaaaaaa-0000-0000-0000-00000000000a'))" >/dev/null

$P -d "$DB" -At -c "select case when ok then 'pass ' else 'FAIL ' end || name from t.results order by id"
$P -d "$DB" -At -c "select format('%s checks, %s passed, %s known findings, %s unexpected failures', count(*),
  count(*) filter (where ok), count(*) filter (where not ok and name like 'KNOWN%'),
  count(*) filter (where not ok and name not like 'KNOWN%')) from t.results"
bad=$($P -d "$DB" -At -c "select count(*) from t.results where not ok and name not like 'KNOWN%'")
[ "$bad" = "0" ]
