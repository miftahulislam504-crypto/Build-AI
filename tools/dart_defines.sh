#!/usr/bin/env bash
# Prints one --dart-define flag per line for every Supabase value found in the environment.
# Usage:  mapfile -t DEFINES < <(bash tools/dart_defines.sh)
#         flutter build web --release "${DEFINES[@]}"
set -euo pipefail

NAMES=(
  SUPABASE_URL
  SUPABASE_ANON_KEY
)

for name in "${NAMES[@]}"; do
  printf -- '--dart-define=%s=%s\n' "$name" "${!name:-}"
done
