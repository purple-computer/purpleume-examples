#!/usr/bin/env bash
# Builds build/purpleume-video-rooms.zip: the plugin with its PHP libraries
# (vendor/) and the browser SDK, ready to upload in WordPress. Also leaves the
# unpacked folder in build/purpleume-video-rooms.
#
# Needs PHP 8.3 with the zip extension, Composer and npm. Set PHP or COMPOSER_CMD
# to use other commands, for example COMPOSER_CMD="php composer.phar".
set -euo pipefail

cd "$(dirname "$0")/.."
PHP="${PHP:-php}"
COMPOSER_CMD="${COMPOSER_CMD:-composer}"
SLUG=purpleume-video-rooms
OUT="build/$SLUG"

# The browser SDK, at the exact version in package-lock.json.
npm ci --no-audit --no-fund

rm -rf "$OUT" "build/$SLUG.zip"
mkdir -p "$OUT"
# The plugin's own files, without anything a previous build or PHPStan added.
(cd "$SLUG" && tar --exclude=./vendor --exclude=./assets/vendor --exclude=./phpstan.neon -cf - .) | (cd "$OUT" && tar -xf -)

mkdir -p "$OUT/assets/vendor/purpleume-rtc"
cp node_modules/@purpleume/rtc/dist/index.js node_modules/@purpleume/rtc/LICENSE node_modules/@purpleume/rtc/NOTICE "$OUT/assets/vendor/purpleume-rtc/"
cp ../LICENSE ../NOTICE "$OUT/"

# The PHP SDK, at the exact version in composer.lock, without the tools.
$COMPOSER_CMD install --working-dir="$OUT" --no-dev --classmap-authoritative --no-interaction --no-progress

"$PHP" bin/zip.php "$OUT" "build/$SLUG.zip"
echo "Built build/$SLUG.zip"
