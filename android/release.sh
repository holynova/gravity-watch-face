#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
version=$(sed -n 's/^gravityVersion=//p' gradle.properties)
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
export PATH="$sdk/build-tools/${ANDROID_BUILD_TOOLS:-35.0.0}:$PATH"
keydir="${GRAVITY_SIGNING_DIR:-$HOME/.android/gravity-watch}"
key="$keydir/release.p12"
pass="$keydir/password"
if [[ "${1:-}" == "--init-key" ]]; then
    shift
    # Never silently generate another identity on a new machine.
    if [[ -e "$key" || -e "$pass" ]]; then
        echo "A signing identity already exists. Omit --init-key." >&2
        exit 1
    fi
    (
        umask 077
        mkdir -p "$keydir"
        openssl rand -hex 32 > "$pass"
        keytool -genkeypair -keystore "$key" -storetype PKCS12 -storepass:file "$pass" \
            -alias gravity-watch -keyalg RSA -keysize 3072 -validity 10000 \
            -dname 'CN=Gravity Watch, O=Xiaosang'
    )
fi
if [[ ! -s "$key" || ! -s "$pass" ]]; then
    echo "Restore the signing identity in $keydir. Use --init-key only for a first release." >&2
    exit 1
fi
(cd .. && pnpm run typecheck && node --test android/tests/*.test.mjs)
./gradlew "$@" testDebugUnitTest lintRelease assembleRelease
unsigned=app/build/outputs/apk/release/app-release-unsigned.apk
apk="GravityWatch-$version.apk"
mkdir -p releases
apksigner sign --ks "$key" --ks-key-alias gravity-watch --ks-pass "file:$pass" \
    --v4-signing-enabled false --out "releases/$apk" "$unsigned"
cd releases
apksigner verify --verbose --print-certs "$apk"
zipalign -c -P 16 4 "$apk"
permissions=$(aapt dump permissions "$apk")
echo "$permissions"
[[ "$permissions" != *android.permission.INTERNET* ]]
html=$(unzip -p "$apk" assets/index.html)
[[ "$html" != *umami.is* && "$html" != *xs-credit* && "$html" == *"Android $version"* ]]
shasum -a 256 "$apk" > "$apk.sha256"
shasum -a 256 -c "$apk.sha256"
