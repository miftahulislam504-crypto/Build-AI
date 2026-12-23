#!/usr/bin/env bash
# A backup of the database (R-08). Run it on your own computer or on a server you trust; the files hold customers'
# names, phone numbers and addresses, so keep them private.
#
#   DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres' \
#   BACKUP_PASSPHRASE='a long secret phrase' \
#   bash tools/backup/backup.sh [output-folder]
#
# DATABASE_URL: Supabase dashboard, Connect, "Session pooler" (port 5432). Use the postgres user.
# BACKUP_PASSPHRASE: optional. When set (and gpg is installed) each file is encrypted and the plain file removed.
#
# It writes, into a folder named backup-YYYYMMDD-HHMMSS:
#   public.dump   the app's data and tables      (pg_dump custom format, restores with pg_restore)
#   auth.dump     the sign-in users and their sessions
#   manifest.txt  when, how large, and a row count for every table (the restore drill compares against it)
# Photos and files in Storage are NOT in a database dump. Download them from the dashboard (Storage) or with the
# Supabase CLI: supabase storage cp -r ss:///<bucket> ./folder  (see docs/runbooks/backup-restore.md).
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL to the Session pooler connection string (see the top of this file).}"
command -v pg_dump >/dev/null || { echo "pg_dump is not installed. Install the PostgreSQL client tools (version 15 or newer)."; exit 1; }

OUT="${1:-./backup-$(date +%Y%m%d-%H%M%S)}"
# The result is written to the database, so the watchdog can say when the last backup failed or is old.
# If the database cannot be reached, nothing can be written; the "older than 8 days" check still catches that.
record() {
  psql "$DATABASE_URL" -q -c "insert into public.backup_runs (ok, bytes) values ($1, $2)" >/dev/null 2>&1 \
    || echo "Note: the result was not recorded, so the watchdog does not know about this run."
}
on_exit() {
  local code=$?
  if [ "$code" -ne 0 ]; then record false 0; fi
}
trap on_exit EXIT

mkdir -p "$OUT"
chmod 700 "$OUT"

echo "Dumping the public schema..."
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --schema=public --file="$OUT/public.dump"
echo "Dumping the auth schema..."
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges --schema=auth --file="$OUT/auth.dump"

# Row counts: the restore drill compares a restored copy with these numbers.
{
  echo "backup_taken_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "public.dump_bytes=$(wc -c < "$OUT/public.dump")"
  echo "auth.dump_bytes=$(wc -c < "$OUT/auth.dump")"
  psql "$DATABASE_URL" -At -F '=' -c "
    select 'rows.' || relname, n_live_tup
      from pg_stat_user_tables where schemaname = 'public' order by relname" 2>/dev/null || true
  psql "$DATABASE_URL" -At -c "select 'exact.shops=' || count(*) from public.shops" 2>/dev/null || true
  psql "$DATABASE_URL" -At -c "select 'exact.orders=' || count(*) from public.orders" 2>/dev/null || true
  psql "$DATABASE_URL" -At -c "select 'exact.items=' || count(*) from public.items" 2>/dev/null || true
  psql "$DATABASE_URL" -At -c "select 'exact.messages=' || count(*) from public.messages" 2>/dev/null || true
} > "$OUT/manifest.txt"

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  command -v gpg >/dev/null || { echo "BACKUP_PASSPHRASE is set but gpg is not installed."; exit 1; }
  for f in public.dump auth.dump; do
    gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" --symmetric --cipher-algo AES256 -o "$OUT/$f.gpg" "$OUT/$f"
    rm -f "$OUT/$f"
  done
  echo "Files are encrypted (.gpg). Keep the passphrase somewhere other than the backup."
else
  echo "Not encrypted (no BACKUP_PASSPHRASE). Keep this folder private."
fi

record true "$(cat "$OUT"/*.dump* | wc -c | tr -d ' ')"
echo "Done: $OUT"
ls -l "$OUT"
