<?php

declare(strict_types=1);

namespace RestPhp;

/** Escapes a value for HTML text and attributes. Every value from purpleUMe or a form goes through it. */
function e(mixed $value): string
{
    return htmlspecialchars((string) $value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/**
 * The client's address as the platform's proxy reports it, or the peer address.
 * On Render and Railway the service is reachable only through their proxy.
 *
 * @param array<string, mixed> $server $_SERVER
 */
function clientIp(array $server): string
{
    $forwarded = $server['HTTP_X_FORWARDED_FOR'] ?? '';
    if (is_string($forwarded) && $forwarded !== '') {
        return trim(explode(',', $forwarded)[0]);
    }

    return is_string($server['REMOTE_ADDR'] ?? null) ? $server['REMOTE_ADDR'] : '';
}

/** Reads KEY=value lines from a local .env file, for development. Variables already set win. */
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
            putenv("{$key}=" . trim($value, "\"'"));
        }
    }
}
