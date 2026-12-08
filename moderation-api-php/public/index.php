<?php

// The front controller: every request comes here. FrankenPHP runs it in the
// Docker image; on your computer, composer start runs PHP's built-in server.

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use App\App;
use Purpleume\PurpleumeClient;

loadDotEnv(__DIR__ . '/../.env');

$log = static function (string $line): void {
    file_put_contents('php://stderr', $line . "\n");
};

$secret = env('PURPLEUME_API_SECRET');
// The REST client with the API key secret. It never leaves this server.
$client = $secret !== '' ? new PurpleumeClient($secret) : null;

$app = new App($client, env('ADMIN_PASSCODE'), $log);

$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$authorization = $_SERVER['HTTP_AUTHORIZATION'] ?? null;
$body = (string) file_get_contents('php://input', false, null, 0, 16 * 1024);

[$status, $headers, $out] = $app->handle(
    $_SERVER['REQUEST_METHOD'] ?? 'GET',
    $path,
    $_GET,
    \is_string($authorization) ? $authorization : null,
    $body,
    (string) ($_SERVER['REMOTE_ADDR'] ?? ''),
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

    return \is_string($v) ? $v : '';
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
