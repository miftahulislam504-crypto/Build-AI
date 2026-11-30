#!/usr/bin/env python3
"""Makes the Android release build sign with the upload key in android/key.properties.

Run after tools/bootstrap_platforms.py (which creates the android folder) and only for a store release.
Flutter's template signs a release build with the debug key; this swaps that for a "release" signing
config that reads android/key.properties (storeFile, storePassword, keyAlias, keyPassword).

It handles both Gradle files Flutter can generate (build.gradle.kts and build.gradle). If it cannot find
the places it expects, it STOPS with an error instead of leaving a store build signed with the debug key.
"""
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "android" / "app"

KTS_PROPS = '''val keystoreProperties = java.util.Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(java.io.FileInputStream(keystorePropertiesFile))
}

'''
KTS_SIGNING = '''    signingConfigs {
        create("release") {
            keyAlias = keystoreProperties["keyAlias"] as String
            keyPassword = keystoreProperties["keyPassword"] as String
            storeFile = file(keystoreProperties["storeFile"] as String)
            storePassword = keystoreProperties["storePassword"] as String
        }
    }

'''
GROOVY_PROPS = '''def keystoreProperties = new java.util.Properties()
def keystorePropertiesFile = rootProject.file('key.properties')
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(new java.io.FileInputStream(keystorePropertiesFile))
}

'''
GROOVY_SIGNING = '''    signingConfigs {
        release {
            keyAlias keystoreProperties['keyAlias']
            keyPassword keystoreProperties['keyPassword']
            storeFile file(keystoreProperties['storeFile'])
            storePassword keystoreProperties['storePassword']
        }
    }

'''


def patch(path: pathlib.Path, props: str, signing: str, old_sign: str, new_sign: str) -> bool:
    text = path.read_text(encoding="utf-8")
    if "keystoreProperties" in text:
        print(f"{path.name}: already patched.")
        return True
    if "android {" not in text or "buildTypes {" not in text or old_sign not in text:
        print(f"ERROR: {path.name} does not look like Flutter's template (need 'android {{', 'buildTypes {{' and "
              f"'{old_sign}'). Add the release signing config by hand (see docs/RELEASE.md).", file=sys.stderr)
        return False
    text = text.replace("android {", props + "android {", 1)
    marker = "    buildTypes {" if "    buildTypes {" in text else "buildTypes {"
    text = text.replace(marker, signing + "    buildTypes {", 1)
    text = text.replace(old_sign, new_sign, 1)
    path.write_text(text, encoding="utf-8")
    print(f"{path.name}: release signing patched.")
    return True


def main() -> int:
    kts = APP / "build.gradle.kts"
    groovy = APP / "build.gradle"
    if kts.exists():
        ok = patch(kts, KTS_PROPS, KTS_SIGNING, 'signingConfig = signingConfigs.getByName("debug")',
                   'signingConfig = signingConfigs.getByName("release")')
    elif groovy.exists():
        ok = patch(groovy, GROOVY_PROPS, GROOVY_SIGNING, "signingConfig signingConfigs.debug",
                   "signingConfig signingConfigs.release")
    else:
        print("ERROR: android/app has no build.gradle(.kts). Run tools/bootstrap_platforms.py first.", file=sys.stderr)
        return 1
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
