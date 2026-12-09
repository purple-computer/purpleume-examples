<?php

// The front controller. FrankenPHP (the Docker image) serves the files in this
// folder as they are and sends every other path here; on your computer,
// composer start runs PHP's built-in server with this file as the router.

declare(strict_types=1);

if (PHP_SAPI === 'cli-server' && is_file(__DIR__ . parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH))) {
    return false; // the built-in server sends index.html, app.js, ... itself
}

require __DIR__ . '/../vendor/autoload.php';

use App\App;
use App\Removals;
use Purpleume\AccessToken;
use Purpleume\PurpleumeClient;

loadDotEnv(__DIR__ . '/../.env');

$log = static function (string $line): void {
    file_put_contents('php://stderr', $line . "\n");
};

// The API key secret stays here, on the server: the pages never contain it.
$secret = env('PURPLEUME_API_SECRET');
$app = new App(
    $secret !== '' ? new PurpleumeClient($secret, userAgent: 'purpleume-examples-recipe-kick-participant-php') : null,
    $secret !== '' ? new AccessToken($secret) : null,
    new Removals(sys_get_temp_dir() . '/purpleume-kick-recipe-removals.json'),
    env('HOST_PASSCODE'),
    env('ROOM_PASSCODE'),
    $log,
);

$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
if ($path === '/') {
    // The join page, for FrankenPHP and the built-in server alike.
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/index.html');
    return;
}
$authorization = $_SERVER['HTTP_AUTHORIZATION'] ?? null;
$body = (string) file_get_contents('php://input', false, null, 0, 16 * 1024);

[$status, $headers, $out] = $app->handle(
    $_SERVER['REQUEST_METHOD'] ?? 'GET',
    $path,
    \is_string($authorization) ? $authorization : null,
    $body,
);

http_response_code($status);
foreach ($headers as $name => $value) {
    header("{$name}: {$value}");
}
echo $out;

/**
 * A variable of the environment, wherever the web server put it.
 */
function env(string $key): string
{
    $v = $_SERVER[$key] ?? $_ENV[$key] ?? getenv($key);

    return \is_string($v) ? trim($v) : '';
}

/**
 * Sets the variables of a .env file that are not set already. On a host, set
 * them in its environment instead.
 */
function loadDotEnv(string $path): void
{
    if (!is_file($path)) {
        return;
    }
    foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || !str_contains($line, '=')) {
            continue;
        }
        [$key, $value] = array_map('trim', explode('=', $line, 2));
        if (getenv($key) === false) {
            putenv("{$key}=" . trim($value, "\"'"));
        }
    }
}
