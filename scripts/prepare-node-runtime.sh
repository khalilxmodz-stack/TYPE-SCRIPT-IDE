#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_MOBILE_VERSION="24.22.1-0"
NODE_MOBILE_URL="https://github.com/fogtape/nodejs-mobile/releases/download/v$NODE_MOBILE_VERSION/nodejs-mobile-android-$NODE_MOBILE_VERSION.zip"
NODE_MOBILE_SHA256="d6fd9f610fe5d81fede8f0d400c5a62723247725a19831835f15abf4f0604250"
NPM_VERSION="11.21.3"
ISOMORPHIC_GIT_VERSION="1.47.3"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ZIP="$TMP/nodejs-mobile-android.zip"

curl --fail --location --retry 3 --retry-delay 2 "$NODE_MOBILE_URL" --output "$ZIP"
echo "$NODE_MOBILE_SHA256  $ZIP" | sha256sum --check

unzip -Z1 "$ZIP" | grep -qx "bin/armeabi-v7a/libnode.so"
unzip -Z1 "$ZIP" | grep -qx "bin/arm64-v8a/libnode.so"
unzip -Z1 "$ZIP" | grep -qx "include/node/node.h"

JNI="$ROOT/app/src/main/jniLibs"
HEADERS="$ROOT/app/src/main/cpp/node/include/node"
ASSETS="$ROOT/app/src/main/assets/node-runtime"

mkdir -p "$JNI/armeabi-v7a" "$JNI/arm64-v8a" "$HEADERS" "$ASSETS"
unzip -p "$ZIP" "bin/armeabi-v7a/libnode.so" > "$JNI/armeabi-v7a/libnode.so"
unzip -p "$ZIP" "bin/arm64-v8a/libnode.so" > "$JNI/arm64-v8a/libnode.so"

unzip -q "$ZIP" "include/node/*" -d "$TMP/headers"
cp -a "$TMP/headers/include/node/." "$HEADERS/"

npm install --prefix "$TMP/npm-runtime" --no-save --ignore-scripts --no-audit --no-fund "npm@$NPM_VERSION"
mkdir -p "$TMP/npm-runtime-assets"
cp -a "$TMP/npm-runtime/node_modules" "$TMP/npm-runtime-assets/node_modules"
(
  cd "$TMP/npm-runtime-assets"
  zip -q -r "$ASSETS/npm-bundle.zip" node_modules
)

npm install --prefix "$TMP/git-runtime" --no-save --ignore-scripts --no-audit --no-fund "isomorphic-git@$ISOMORPHIC_GIT_VERSION"
mkdir -p "$TMP/git-runtime-assets"
cp -a "$TMP/git-runtime/node_modules" "$TMP/git-runtime-assets/node_modules"
(
  cd "$TMP/git-runtime-assets"
  zip -q -r "$ASSETS/git-bundle.zip" node_modules
)

cat > "$ASSETS/runtime-info.json" <<EOF
{
  "node": "24.22.1",
  "mobileBuild": "24.22.1-0",
  "npm": "$NPM_VERSION",
  "isomorphicGit": "$ISOMORPHIC_GIT_VERSION",
  "flavor": "full",
  "source": "fogtape/nodejs-mobile",
  "archiveSha256": "$NODE_MOBILE_SHA256"
}
EOF

test -s "$JNI/armeabi-v7a/libnode.so"
test -s "$JNI/arm64-v8a/libnode.so"
test -s "$HEADERS/node.h"
test -s "$ASSETS/npm-bundle.zip"
test -s "$ASSETS/git-bundle.zip"
echo "Prepared Node.js $NODE_MOBILE_VERSION, npm $NPM_VERSION, isomorphic-git $ISOMORPHIC_GIT_VERSION, and ARMv7/ARM64 libnode.so."
