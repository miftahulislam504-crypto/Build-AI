#!/usr/bin/env bash
# Release 5 (H1, H5): times the main queries and loads the hot database paths, on a large made-up dataset.
#   PGHOST=/tmp PGUSER=postgres bash tools/perf/run.sh                       # the current migrations
#   PGHOST=/tmp PGUSER=postgres bash tools/perf/run.sh /path/to/old/migrations   # old migrations first, then the current ones
# Needs PostgreSQL 15+ with pgvector, pgbench, and a superuser through the usual PG* variables. It creates and drops
# the databases ez_perf_old and ez_perf. Numbers depend on the machine and have no network in them: compare the
# two columns with each other, not with the app on a phone.
#
# The data: 100 small shops and one busy one (20,000 orders, 8,000 items, 8,000 customers, 40 messages in each of
# 2,000 chats) and 600,000 model runs over 180 days.
set -euo pipefail
cd "$(dirname "$0")"
P="psql -X -q -v ON_ERROR_STOP=1"
SECONDS_PER_RUN="${PERF_SECONDS:-8}"

build() { # <migrations dir> <database>
  $P -d postgres -c "set client_min_messages = warning" -c "drop database if exists $2"
  $P -d postgres -c "create database $2 template template0 encoding 'UTF8' lc_collate 'C.UTF-8' lc_ctype 'C.UTF-8'"
  $P -d postgres -c "alter database $2 set search_path = \"\$user\", public, extensions"
  $P -d "$2" -f ../audit/db/supabase_stub.sql >/dev/null 2>&1
  for f in "$1"/*.sql; do PGOPTIONS="-c client_min_messages=warning" $P -1 -d "$2" -f "$f" >/dev/null; done
  $P -d "$2" -f seed.sql >/dev/null
}

load() { # <database> <script> <clients>
  printf '  %-34s %3s clients: ' "$2" "$3"
  pgbench -n -f "$2" -c "$3" -j 4 -T "$SECONDS_PER_RUN" "$1" 2>&1 | grep -E '^tps|latency average' | tr '\n' ' ' | sed 's/ (without initial connection time)//; s/latency average = /avg /'
  echo
}

report() { # <database> <label>
  echo "== $2"
  $P -At -d "$1" -f bench.sql | grep '|' || true
  echo "-- load"
  load "$1" load_dashboard.sql 1
  load "$1" load_dashboard.sql 16
  load "$1" load_one_shop.sql 16
  load "$1" load_one_shop.sql 64
  load "$1" load_many_shops.sql 64
}

if [ $# -ge 1 ]; then build "$1" ez_perf_old; report ez_perf_old "OLD: $1"; fi
build ../../supabase/migrations ez_perf
report ez_perf "CURRENT: supabase/migrations"
$P -d postgres -c "drop database if exists ez_perf_old" -c "drop database if exists ez_perf"
