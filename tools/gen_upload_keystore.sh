#!/usr/bin/env bash
# One-time helper for the Play Store release: creates the UPLOAD keystore (the key you sign the app bundle
# with; Google keeps the real app signing key when you use Play App Signing).
#
# Needs a JDK (Termux: pkg install openjdk-17).
# It asks you for a password. Keep the keystore file and the password somewhere safe: if you lose the upload
# key you must ask Google Play support to reset it. After running, add these GitHub secrets:
#   ANDROID_UPLOAD_KEYSTORE_BASE64   (printed below)
#   ANDROID_UPLOAD_STORE_PASSWORD    (the password you typed)
#   ANDROID_UPLOAD_KEY_ALIAS         (upload)
#   ANDROID_UPLOAD_KEY_PASSWORD      (the same password)
set -euo pipefail

OUT="${1:-upload.keystore}"
ALIAS="upload"

if [ -e "$OUT" ]; then
  echo "$OUT already exists. Remove it first or pass another path." >&2
  exit 1
fi

read -r -s -p "Choose a password (at least 8 characters): " PASS
echo
if [ "${#PASS}" -lt 8 ]; then
  echo "The password is too short." >&2
  exit 1
fi

keytool -genkeypair -v \
  -keystore "$OUT" \
  -alias "$ALIAS" \
  -storepass "$PASS" -keypass "$PASS" \
  -keyalg RSA -keysize 2048 -validity 36500 \
  -dname "CN=EZ Sales AI,O=EZ Sales AI,C=BD"

echo
echo "--- Fingerprints (for your records) ---"
keytool -list -v -keystore "$OUT" -alias "$ALIAS" -storepass "$PASS" | grep -E "SHA1|SHA256"
echo
echo "--- GitHub secret ANDROID_UPLOAD_KEYSTORE_BASE64 ---"
base64 -w0 "$OUT" 2>/dev/null || base64 "$OUT" | tr -d '\n'
echo
echo
echo "Alias is: $ALIAS"
echo "Keep $OUT and the password private and do not commit them."
