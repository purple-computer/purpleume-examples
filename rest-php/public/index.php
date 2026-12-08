<?php

// The front controller: every request comes here (FrankenPHP's php_server, or
// PHP's built-in server with this file as the router).

declare(strict_types=1);

require __DIR__ . '/../vendor/autoload.php';

use Purpleume\AccessToken;
use Purpleume\Exception\ValidationException;
use Purpleume\PurpleumeClient;
use RestPhp\App;
use RestPhp\Console;
use RestPhp\Lockout;

RestPhp\loadDotEnv(__DIR__ . '/../.env');
$apiSecret = (string) getenv('PURPLEUME_API_SECRET');
$passcode = (string) getenv('ADMIN_PASSCODE');

$configError = null;
$console = null;
if ($apiSecret === '') {
    $configError = 'Set PURPLEUME_API_SECRET (see .env.example).';
} elseif (strlen($passcode) < 12) {
    $configError = 'Set ADMIN_PASSCODE to at least 12 characters (see .env.example).';
} else {
    try {
        // The API key secret stays here, on the server: the pages never contain it.
        $console = new Console(new PurpleumeClient($apiSecret, userAgent: 'purpleume-examples-rest-php'), new AccessToken($apiSecret));
    } catch (ValidationException) {
        $configError = 'PURPLEUME_API_SECRET is not an API key secret (pum_sk_...).';
    }
}

$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

$session = [];
if ($path !== '/healthz') {
    // Strict: the browser does not send the cookie with a request that another
    // site starts. Secure whenever the page came over HTTPS (Render and Railway
    // end HTTPS in their proxy and say so in X-Forwarded-Proto).
    $https = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    session_start(['cookie_httponly' => true, 'cookie_samesite' => 'Strict', 'cookie_secure' => $https, 'use_strict_mode' => true, 'gc_maxlifetime' => 8 * 3600]);
    $session = $_SESSION;
}

$app = new App($console, $passcode, new Lockout(sys_get_temp_dir()), $configError);
$response = $app->handle($method, $path, $_GET, $_POST, $session, RestPhp\clientIp($_SERVER));

if ($path !== '/healthz') {
    $regenerate = $session['_regenerate'] ?? false;
    unset($session['_regenerate']);
    $_SESSION = $session;
    if ($regenerate) {
        session_regenerate_id(true);
    }
    session_write_close();
}

http_response_code($response->status);
header('Cache-Control: no-store');
header('X-Frame-Options: DENY');
foreach ($response->headers as $name => $value) {
    header("{$name}: {$value}");
}
echo $response->body;
