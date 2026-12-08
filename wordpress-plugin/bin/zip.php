<?php

// Zips a folder so that it unpacks into a folder of the same name, as
// WordPress expects of a plugin zip. Used by build-zip.sh, so the build needs
// no zip command. Usage: php zip.php <folder> <file.zip>

declare(strict_types=1);

[, $folder, $target] = $argv + [null, null, null];
if (!is_string($folder) || !is_string($target) || !is_dir($folder)) {
    fwrite(STDERR, "usage: php zip.php <folder> <file.zip>\n");
    exit(2);
}

$folder = rtrim(str_replace(DIRECTORY_SEPARATOR, '/', (string) realpath($folder)), '/');
$prefix = basename($folder) . '/';
$files = [];
$iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($folder, FilesystemIterator::SKIP_DOTS));
foreach ($iterator as $file) {
    if ($file->isFile()) {
        $files[] = str_replace(DIRECTORY_SEPARATOR, '/', $file->getPathname());
    }
}
sort($files);

$zip = new ZipArchive();
if ($zip->open($target, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
    fwrite(STDERR, "cannot write $target\n");
    exit(1);
}
foreach ($files as $path) {
    $zip->addFile($path, $prefix . substr($path, strlen($folder) + 1));
}
$zip->close();
printf("%d files in %s\n", count($files), $target);
