#!/usr/bin/env bash
# The checks of this example in CI and on your own computer: every PHP file
# parses, PHPStan (level 8, with the WordPress stubs) passes, and the zip that
# you upload to WordPress builds with the plugin's main file in it.
# Needs PHP 8.3 with the sodium and zip extensions, Composer and npm.
set -euo pipefail
cd "$(dirname "$0")"

find purpleume-video-rooms -name '*.php' -not -path '*/vendor/*' -print0 | xargs -0 -n1 php -l >/dev/null

(cd purpleume-video-rooms && composer install --no-interaction --no-progress && vendor/bin/phpstan analyse --no-progress --memory-limit=1G)

bash bin/build-zip.sh
php -r '$z = new ZipArchive(); if ($z->open("build/purpleume-video-rooms.zip") !== true || $z->locateName("purpleume-video-rooms/purpleume-video-rooms.php") === false) { fwrite(STDERR, "the zip has no plugin main file\n"); exit(1); }'
echo "build/purpleume-video-rooms.zip is ready"
