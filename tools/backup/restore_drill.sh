#!/usr/bin/env bash
# The restore drill (R-08): proves that a backup can really be restored, and how long it takes.
# A backup nobody has restored is only a hope. Run this after the first backup and then every month.
#
#   SCRATCH_URL='postgresql://postgres:postgres@localhost:5432/postgres' \
#   BACKUP_PASSPHRASE='the phrase used for the backup (only if it was encrypted)' \
#   bash tools/backup/restore_drill.sh ./backup-20260101-120000
#
# SCRATCH_URL must be an EMPTY, throwaway PostgreSQL (a local one, or a second free Supabase project), never the
# real project. The pgvector extension must be available there. The drill creates a database called restore_drill,
# restores into it, compares the row counts with manifest.txt and reports the time taken.
set -euo pipefail

DIR="${1:?Give the backup folder, for example ./backup-20260101-120000}"
: "${SCRATCH_URL:?Set SCRATCH_URL to a throwaway PostgreSQL (see the top of this file).}"
command -v pg_restore >/dev/null || { echo "pg_restore is not installed."; exit 1; }

case "$SCRATCH_URL" in
  *supabase.co*|*supabase.com*) echo "SCRATCH_URL looks like a Supabase host. Use a throwaway database, never the real project."; exit 1 ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

for f in public.dump auth.dump; do
  if [ -f "$DIR/$f" ]; then cp "$DIR/$f" "$WORK/$f"
  elif [ -f "$DIR/$f.gpg" ]; then
    : "${BACKUP_PASSPHRASE:?The backup is encrypted: set BACKUP_PASSPHRASE.}"
    gpg --batch --yes --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" -d -o "$WORK/$f" "$DIR/$f.gpg"
  else echo "Missing $f in $DIR"; exit 1; fi
done

# Same server and login as SCRATCH_URL, but the database restore_drill (works with or without ?options at the end).
TARGET="$(printf '%s' "$SCRATCH_URL" | sed -E 's#^(postgres(ql)?://[^/]+/)[^?]*#\1restore_drill#')"
psql "$SCRATCH_URL" -q -c "drop database if exists restore_drill" -c "create database restore_drill"
# Supabase keeps extensions in their own schema, and the tables refer to it (extensions.vector).
psql "$TARGET" -q -c "create schema if not exists extensions" \
  -c "create extension if not exists vector with schema extensions" \
  -c "create extension if not exists pgcrypto with schema extensions"

START=$(date +%s)
# The sign-in schema first (public refers to auth.users). Errors about Supabase-only roles or extensions are expected
# on a plain PostgreSQL, so the restore continues past them and the row counts decide the result.
pg_restore --no-owner --no-privileges -d "$TARGET" "$WORK/auth.dump" 2>"$WORK/auth.log" || true
pg_restore --no-owner --no-privileges -d "$TARGET" "$WORK/public.dump" 2>"$WORK/public.log" || true
SECONDS_TAKEN=$(( $(date +%s) - START ))

fail=0
while IFS== read -r key value; do
  case "$key" in
    exact.*)
      table="${key#exact.}"
      got="$(psql "$TARGET" -At -c "select count(*) from public.$table" 2>/dev/null || echo missing)"
      if [ "$got" = "$value" ]; then echo "ok    $table: $got rows"
      else echo "FAIL  $table: backup had $value, restored $got"; fail=1; fi ;;
  esac
done < "$DIR/manifest.txt"

TABLES="$(psql "$TARGET" -At -c "select count(*) from information_schema.tables where table_schema = 'public'")"
echo "Restored $TABLES tables in ${SECONDS_TAKEN}s (this is the time to plan for if you must restore for real)."
[ "$TABLES" -gt 0 ] || { echo "FAIL  nothing was restored"; fail=1; }
if [ "$fail" -ne 0 ]; then
  echo "First restore messages (some are normal on a plain PostgreSQL):"
  head -n 8 "$WORK/auth.log" "$WORK/public.log" 2>/dev/null || true
fi
psql "$SCRATCH_URL" -q -c "drop database if exists restore_drill" >/dev/null || true
[ "$fail" -eq 0 ] && echo "RESTORE DRILL PASSED" || { echo "RESTORE DRILL FAILED"; exit 1; }
