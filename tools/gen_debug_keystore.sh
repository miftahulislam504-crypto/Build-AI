#!/usr/bin/env bash
# One-time helper: creates a stable Android signing keystore, so every CI build is signed with
# the same key. Without it, each APK has a new key and Android refuses to install it over the
# previous version (you would have to uninstall first and lose local data).
#
# Needs a JDK (Termux: pkg install openjdk-17).
# After running, copy the printed base64 into the GitHub secret ANDROID_DEBUG_KEYSTORE_BASE64.
set -euo pipefail

OUT="${1:-debug.keystore}"

if [ -e "$OUT" ]; then
  echo "$OUT already exists. Remove it first or pass another path." >&2
  exit 1
fi

keytool -genkeypair -v \
  -keystore "$OUT" \
  -alias androiddebugkey \
  -storepass android -keypass android \
  -keyalg RSA -keysize 2048 -validity 36500 \
  -dname "CN=Android Debug,O=EZ Sales AI,C=BD"

echo
echo "--- Fingerprints (for your records) ---"
keytool -list -v -keystore "$OUT" -alias androiddebugkey -storepass android -keypass android | grep -E "SHA1|SHA256"
echo
echo "--- GitHub secret ANDROID_DEBUG_KEYSTORE_BASE64 ---"
base64 -w0 "$OUT" 2>/dev/null || base64 "$OUT" | tr -d '\n'
echo
echo
echo "Keep $OUT private and do not commit it."
