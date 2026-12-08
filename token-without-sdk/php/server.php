<?php
// The smallest token server: POST /token and GET /healthz.
// Run it with PHP's built-in server: php -S 0.0.0.0:8080 server.php

declare(strict_types=1);

require_once __DIR__ . '/issue.php';

function send(int $status, array $body): void
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo json_encode($body);
}

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET' && $path === '/healthz') {
    send(200, ['ok' => true]);
} elseif ($path !== '/token') {
    send(404, ['error' => 'Not found']);
} elseif ($method !== 'POST') {
    send(405, ['error' => 'Use POST']);
} else {
    $body = (string) file_get_contents('php://input', false, null, 0, 4096);
    [$status, $out] = issue($body, (string) getenv('PURPLEUME_API_SECRET'), (string) getenv('ROOM_PASSCODE'));
    send($status, $out);
}
