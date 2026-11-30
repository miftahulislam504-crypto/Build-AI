#!/usr/bin/env bash
# Downloads Noto Sans Bengali (static weights) into assets/fonts.
# Inter is already committed. CI runs this before building.
set -euo pipefail

cd "$(dirname "$0")/.."
DEST="assets/fonts"
mkdir -p "$DEST"

WEIGHTS=(Regular Medium SemiBold Bold)

# Tried in order until one works.
BASES=(
  "https://github.com/notofonts/notofonts.github.io/raw/main/fonts/NotoSansBengali/hinted/ttf"
  "https://github.com/notofonts/notofonts.github.io/raw/main/fonts/NotoSansBengali/full/ttf"
  "https://cdn.jsdelivr.net/gh/notofonts/notofonts.github.io/fonts/NotoSansBengali/hinted/ttf"
  "https://raw.githubusercontent.com/google/fonts/main/ofl/notosansbengali/static"
)

is_font() {
  # TrueType (00010000), OpenType/CFF (OTTO) or Apple "true" signature, and not tiny.
  local f="$1"
  [ -s "$f" ] || return 1
  [ "$(stat -c%s "$f" 2>/dev/null || wc -c <"$f")" -gt 50000 ] || return 1
  local magic
  magic="$(head -c 4 "$f" | od -An -tx1 | tr -d ' \n')"
  case "$magic" in
    00010000|4f54544f|74727565) return 0 ;;
    *) return 1 ;;
  esac
}

for w in "${WEIGHTS[@]}"; do
  out="$DEST/NotoSansBengali-$w.ttf"
  if is_font "$out"; then
    echo "ok (cached): $out"
    continue
  fi
  rm -f "$out"
  done_one=0
  for base in "${BASES[@]}"; do
    if curl -fsSL --retry 2 --connect-timeout 15 "$base/NotoSansBengali-$w.ttf" -o "$out" && is_font "$out"; then
      echo "ok: $out"
      done_one=1
      break
    fi
    rm -f "$out"
  done
  if [ "$done_one" -ne 1 ]; then
    echo "ERROR: could not download NotoSansBengali-$w.ttf" >&2
    echo "Download Noto Sans Bengali from https://fonts.google.com/noto/specimen/Noto+Sans+Bengali" >&2
    echo "and place the static files (Regular, Medium, SemiBold, Bold) in $DEST/." >&2
    exit 1
  fi
done
