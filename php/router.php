<?php

// The whole backend: it serves the page, signs connection tokens and receives webhooks.
// Run it with PHP's built-in web server: php -S 127.0.0.1:3000 router.php

declare(strict_types=1);

require __DIR__ . '/vendor/autoload.php';

use Purpleume\AccessToken;
use Purpleume\Exception\ValidationException;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Grants;
use Purpleume\Webhook;
use Purpleume\WebhookEvent;

loadDotEnv(__DIR__ . '/.env');
$apiSecret = (string) getenv('PURPLEUME_API_SECRET');
$webhookSecret = (string) getenv('PURPLEUME_WEBHOOK_SECRET');

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);

$files = [
    '/' => ['public/index.html', 'text/html; charset=utf-8'],
    '/app.js' => ['public/app.js', 'text/javascript; charset=utf-8'],
    '/style.css' => ['public/style.css', 'text/css; charset=utf-8'],
];

try {
    if ($method === 'GET' && $path === '/token') {
        if ($apiSecret === '') {
            error_log('Set PURPLEUME_API_SECRET in .env (see .env.example).');
            respond(500, ['error' => 'the server has no API key']);
        } elseif (!fromThisComputer()) {
            respond(403, ['error' => 'this example answers this computer only']);
        } else {
            // purpleume:excerpt start
            // Tokens are signed locally, without a request to purpleUMe.
            // Whoever gets a token can join. In your application, check who is
            // signed in here and take the identity from the session, not the URL.
            $identity = $_GET['identity'] ?? '';
            $token = (new AccessToken($apiSecret))->mint(
                room: 'quickstart',
                identity: is_string($identity) ? $identity : '',
                ttl: 600, // seconds to join; people already in the call stay connected
                // Written out: a token without grants allows everything.
                grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
            );
            respond(200, ['token' => $token]);
            // purpleume:excerpt end
        }
    } elseif ($method === 'POST' && $path === '/webhooks/purpleume') {
        if ($webhookSecret === '') {
            error_log('Set PURPLEUME_WEBHOOK_SECRET in .env (see .env.example).');
            http_response_code(500);
        } else {
            // The signature covers the exact bytes, so verify the raw body.
            $event = Webhook::verify(
                (string) file_get_contents('php://input'),
                $_SERVER['HTTP_PURPLEUME_SIGNATURE'] ?? null,
                $webhookSecret,
            );
            if (firstDelivery($event->id)) {
                logEvent($event);
            }
            // Answer within 10 seconds; do slow work after responding.
            http_response_code(204);
        }
    } elseif ($method === 'GET' && isset($files[$path])) {
        header('Content-Type: ' . $files[$path][1]);
        readfile(__DIR__ . '/' . $files[$path][0]);
    } else {
        respond(404, ['error' => 'not found']);
    }
} catch (WebhookSignatureException) {
    http_response_code(400);
} catch (ValidationException $e) {
    respond(400, ['error' => $e->getMessage()]);
} catch (Throwable $e) {
    error_log((string) $e);
    respond(500, ['error' => 'internal error']);
}

/**
 * /token has no sign-in, so it answers this computer only. A request that came
 * through a tunnel or a proxy (ngrok, cloudflared, a reverse proxy) arrives
 * from 127.0.0.1 too; these headers give it away.
 */
function fromThisComputer(): bool
{
    $proxyHeaders = ['FORWARDED', 'X_FORWARDED_FOR', 'X_FORWARDED_HOST', 'X_REAL_IP', 'CF_CONNECTING_IP', 'TRUE_CLIENT_IP', 'VIA'];
    foreach ($proxyHeaders as $header) {
        if (isset($_SERVER['HTTP_' . $header])) {
            return false;
        }
    }
    $addr = preg_replace('/^::ffff:/', '', (string) ($_SERVER['REMOTE_ADDR'] ?? ''));

    return $addr === '::1' || str_starts_with((string) $addr, '127.');
}

/**
 * Deliveries can repeat. The built-in server runs every request afresh, so this
 * example remembers event ids in a file; in your application, store them in
 * your database (a unique index on the id is enough).
 */
function firstDelivery(string $eventId): bool
{
    $handle = fopen(sys_get_temp_dir() . '/purpleume-example-seen.txt', 'c+');
    if ($handle === false) {
        return true;
    }
    try {
        flock($handle, LOCK_EX);
        $seen = explode("\n", (string) stream_get_contents($handle));
        if (in_array($eventId, $seen, true)) {
            return false;
        }
        fseek($handle, 0, SEEK_END);
        fwrite($handle, $eventId . "\n");

        return true;
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

function logEvent(WebhookEvent $event): void
{
    $data = $event->data;
    $identity = $data['participant']['identity'] ?? '';
    error_log(match ($event->type) {
        'participant.joined', 'participant.left' => "{$event->type} {$identity}",
        'moderation.flagged' => "{$event->type} {$identity} {$data['category']} {$data['action']}",
        // The account's moderation stopped: video is not analysed until it resumes.
        'moderation.paused' => "{$event->type} {$data['reason']}, resumes at " . ($data['resumesAt'] ?? 'unknown'),
        'moderation.resumed' => "{$event->type} {$data['reason']}",
        default => $event->type, // new event types can appear
    });
}

/** @param array<string, string> $body */
function respond(int $status, array $body): void
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($body);
}

/**
 * Sets KEY=value lines of a .env file that are not already set in the
 * environment. It skips blank lines and lines that start with #.
 */
function loadDotEnv(string $file): void
{
    if (!is_readable($file)) {
        return;
    }
    foreach (file($file, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
        $line = trim($line);
        if ($line === '' || $line[0] === '#' || !str_contains($line, '=')) {
            continue;
        }
        [$key, $value] = array_map('trim', explode('=', $line, 2));
        if (getenv($key) === false) {
            putenv($key . '=' . trim($value, "\"'"));
        }
    }
}
