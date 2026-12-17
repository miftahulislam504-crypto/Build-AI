#!/usr/bin/env python3
"""Creates the android/ and web/ folders (they are not committed) and applies EZ Sales AI patches.

Run from anywhere:  python3 tools/bootstrap_platforms.py
Needs `flutter` on PATH. Safe to run repeatedly.
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OVERRIDES = ROOT / "platform_overrides"
APP_NAME = "EZ Sales AI"
MIN_SDK = 24

# Deep link used to return from the browser after Google sign-in or email confirmation.
# Keep in sync with lib/core/config/app_config.dart and the Supabase redirect URL allow-list.
OAUTH_SCHEME = "com.buildai.app"
OAUTH_HOST = "login-callback"


def run(cmd):
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=ROOT, check=True)


def create_platforms():
    if (ROOT / "android").is_dir() and (ROOT / "web").is_dir():
        print("android/ and web/ already exist, skipping flutter create")
        return

    # flutter create must never touch our own sources, so back them up and restore.
    keep = ["lib", "test", "pubspec.yaml", "analysis_options.yaml", "README.md", ".gitignore"]
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for name in keep:
            src = ROOT / name
            if src.is_dir():
                shutil.copytree(src, tmp / name)
            elif src.is_file():
                shutil.copy2(src, tmp / name)

        run([
            "flutter", "create",
            "--platforms=android,web",
            "--org", "com.buildai",
            "--project-name", "build_ai",
            "--no-pub",
            ".",
        ])

        for name in keep:
            saved = tmp / name
            if not saved.exists():
                continue
            dest = ROOT / name
            if saved.is_dir():
                shutil.rmtree(dest, ignore_errors=True)
                shutil.copytree(saved, dest)
            else:
                shutil.copy2(saved, dest)


def patch_android():
    manifest = ROOT / "android/app/src/main/AndroidManifest.xml"
    text = manifest.read_text(encoding="utf-8")

    text = re.sub(r'android:label="[^"]*"', f'android:label="{APP_NAME}"', text, count=1)

    if "android.permission.INTERNET" not in text:
        text = re.sub(
            r"(<manifest[^>]*>)",
            r'\1\n    <uses-permission android:name="android.permission.INTERNET"/>',
            text,
            count=1,
        )

    if OAUTH_HOST not in text:
        deep_link = (
            '            <meta-data android:name="flutter_deeplinking_enabled" android:value="false" />\n'
            "            <intent-filter>\n"
            '                <action android:name="android.intent.action.VIEW" />\n'
            '                <category android:name="android.intent.category.DEFAULT" />\n'
            '                <category android:name="android.intent.category.BROWSABLE" />\n'
            f'                <data android:scheme="{OAUTH_SCHEME}" android:host="{OAUTH_HOST}" />\n'
            "            </intent-filter>\n"
        )
        # Put it inside the first <activity> (MainActivity). flutter_deeplinking_enabled=false
        # keeps go_router from treating the sign-in callback as a page; Supabase reads it itself.
        match = re.search(r"</activity>", text)
        if match:
            line_start = text.rfind("\n", 0, match.start()) + 1
            text = text[:line_start] + deep_link + text[line_start:]
        else:
            print("WARNING: no <activity> found in AndroidManifest.xml; add the sign-in deep link by hand.")
    manifest.write_text(text, encoding="utf-8")

    patched = False
    for name, pattern, repl in [
        ("build.gradle.kts", r"minSdk\s*=\s*[^\n]+", f"minSdk = {MIN_SDK}"),
        ("build.gradle", r"minSdkVersion\s+[^\n]+", f"minSdkVersion {MIN_SDK}"),
    ]:
        gradle = ROOT / "android/app" / name
        if gradle.exists():
            g = gradle.read_text(encoding="utf-8")
            new = re.sub(pattern, repl, g, count=1)
            if new != g:
                gradle.write_text(new, encoding="utf-8")
                patched = True
            else:
                patched = patched or (repl in g)
    if not patched:
        print("WARNING: could not set minSdk in android/app/build.gradle(.kts); set it to 23 or higher by hand.")

    res_src = OVERRIDES / "android/res"
    if res_src.is_dir():
        for icon in res_src.rglob("*.png"):
            dest = ROOT / "android/app/src/main/res" / icon.relative_to(res_src)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(icon, dest)


def patch_web():
    web = ROOT / "web"

    index = web / "index.html"
    html = index.read_text(encoding="utf-8")
    html = re.sub(r"<title>.*?</title>", f"<title>{APP_NAME}</title>", html, count=1, flags=re.S)
    html = re.sub(
        r'(<meta name="description" content=")[^"]*(")',
        r"\1EZ Sales AI - AI sales agent for your business.\2",
        html,
        count=1,
    )
    html = re.sub(
        r'(<meta name="apple-mobile-web-app-title" content=")[^"]*(")',
        rf"\g<1>{APP_NAME}\2",
        html,
        count=1,
    )
    index.write_text(html, encoding="utf-8")

    manifest = web / "manifest.json"
    data = json.loads(manifest.read_text(encoding="utf-8"))
    data.update({
        "name": APP_NAME,
        "short_name": APP_NAME,
        "description": "AI sales agent dashboard for Messenger and WhatsApp businesses.",
        "background_color": "#FFFFFF",
        "theme_color": "#000000",
    })
    manifest.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    web_src = OVERRIDES / "web"
    if web_src.is_dir():
        # fb-connected.html is the plain page Facebook's login sends the browser back to.
        for pattern in ("*.png", "*.html"):
            for f in web_src.rglob(pattern):
                dest = web / f.relative_to(web_src)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, dest)


def main():
    if shutil.which("flutter") is None:
        print("flutter was not found on PATH", file=sys.stderr)
        return 1
    create_platforms()
    patch_android()
    patch_web()
    print("Platform folders ready.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
