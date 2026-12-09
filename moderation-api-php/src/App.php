<?php

declare(strict_types=1);

namespace App;

use Purpleume\Exception\ApiException;
use Purpleume\Exception\ConnectionException;
use Purpleume\PurpleumeClient;

/**
 * The routes. handle() takes the request as plain values and returns the answer,
 * so that the tests can call it without a web server; public/index.php does the I/O.
 */
final class App
{
    /**
     * @param PurpleumeClient|null $client   the REST client, null when PURPLEUME_API_SECRET is missing
     * @param string               $passcode ADMIN_PASSCODE
     * @param \Closure(string): void $log    writes one line to the log
     */
    public function __construct(
        private readonly ?PurpleumeClient $client,
        #[\SensitiveParameter] private readonly string $passcode,
        private readonly \Closure $log,
    ) {
    }

    /**
     * @param array<string, mixed> $query
     *
     * @return array{int, array<string, string>, string} status, headers, body
     */
    public function handle(string $method, string $path, array $query, ?string $authorization, string $body, string $ip = ''): array
    {
        // For the platform's health check. Answers without the passcode and
        // without calling purpleUMe.
        if ($path === '/healthz') {
            return $method === 'GET' ? self::json(200, ['ok' => true]) : self::json(405, ['error' => 'method not allowed']);
        }

        $route = self::route($method, $path);
        if ($route === null) {
            return self::json(404, ['error' => 'not_found']);
        }

        // Everything else is for staff with the passcode.
        if (\strlen($this->passcode) < 12) {
            return $this->configError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example).');
        }
        if (!Rules::authorized($authorization, $this->passcode)) {
            [$status, $headers, $out] = self::json(401, ['error' => 'unauthorized']);

            return [$status, $headers + ['WWW-Authenticate' => 'Bearer'], $out];
        }
        if ($this->client === null) {
            return $this->configError('Set PURPLEUME_API_SECRET (see .env.example).');
        }

        try {
            return match ($route[0]) {
                'getSettings' => self::json(200, self::settingsOut($this->client->moderation->getSettings())),
                'updateSettings' => $this->updateSettings($body, $ip),
                'listIncidents' => $this->listIncidents($query),
                'remove' => $this->remove($route[1], $route[2], $query, $ip),
            };
        } catch (ApiException $e) {
            // purpleUMe refused: pass on its code (not_found, forbidden,
            // payment_method_required, ...). Its 5xx becomes 502.
            return self::json($e->status >= 500 ? 502 : $e->status, ['error' => $e->errorCode, 'message' => $e->getMessage(), 'requestId' => $e->requestId]);
        } catch (ConnectionException $e) {
            return self::json(502, ['error' => $e->errorCode, 'message' => 'purpleUMe could not be reached.']);
        }
    }

    /**
     * @return array{string, string, string}|null the handler and the path's room and identity
     */
    private static function route(string $method, string $path): ?array
    {
        if ($path === '/moderation/settings') {
            return match ($method) {
                'GET' => ['getSettings', '', ''],
                'PATCH' => ['updateSettings', '', ''],
                default => null,
            };
        }
        if ($path === '/moderation/incidents' && $method === 'GET') {
            return ['listIncidents', '', ''];
        }
        if ($method === 'DELETE' && preg_match('#^/rooms/([^/]+)/participants/([^/]+)$#', $path, $m) === 1) {
            return ['remove', rawurldecode($m[1]), rawurldecode($m[2])];
        }

        return null;
    }

    /**
     * Changes the fields that are sent and answers with the settings as they are
     * now. They apply to rooms in progress too.
     */
    private function updateSettings(string $body, string $ip): array
    {
        try {
            $decoded = json_decode($body, true, 16, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            return self::json(400, ['error' => 'Send a JSON object.']);
        }
        $patch = Rules::settingsPatch($decoded);
        if (\is_string($patch)) {
            return self::json(400, ['error' => $patch]);
        }
        $settings = $this->client->moderation->updateSettings($patch);
        $this->audit('update_settings', ['patch' => $patch], $ip);

        return self::json(200, self::settingsOut($settings));
    }

    /**
     * One page of incidents, newest first. Pass nextCursor back as ?cursor= for
     * the next page; it is null on the last one.
     *
     * @param array<string, mixed> $query
     */
    private function listIncidents(array $query): array
    {
        $q = Rules::incidentQuery($query);
        if (\is_string($q)) {
            return self::json(400, ['error' => $q]);
        }
        $page = $this->client->moderation->listIncidents(...$q);
        $data = array_map(static function (array $i): array {
            // Keep {} as {} in the JSON we send on.
            foreach (['room', 'participant', 'track'] as $k) {
                $i[$k] = (object) ($i[$k] ?? []);
            }

            return $i;
        }, $page->data);

        return self::json(200, ['data' => $data, 'nextCursor' => $page->nextCursor]);
    }

    // purpleume:excerpt start
    /**
     * Takes a participant out of the room. With ?ban=true the identity also
     * cannot join this room again until the tokens it holds expire.
     *
     * @param array<string, mixed> $query
     */
    private function remove(string $room, string $identity, array $query, string $ip): array
    {
        if (!Rules::validRoom($room) || !Rules::validIdentity($identity)) {
            return self::json(404, ['error' => 'not_found']);
        }
        $region = \is_string($query['region'] ?? null) && $query['region'] !== '' ? $query['region'] : null;
        if ($region !== null && !\Purpleume\Token::isValidRegion($region)) {
            return self::json(400, ['error' => 'region: that is not a region.']);
        }
        $ban = \in_array($query['ban'] ?? '', ['true', '1'], true);
        $this->client->participants->remove($room, $identity, region: $region, ban: $ban);
        $this->audit($ban ? 'ban' : 'remove', ['room' => $room, 'identity' => $identity, 'region' => $region], $ip);

        return [204, ['Cache-Control' => 'no-store'], ''];
    }
    // purpleume:excerpt end

    /**
     * Keeps {} as {} for the per-category maps, which PHP decodes to [].
     *
     * @param array<string, mixed> $settings
     *
     * @return array<string, mixed>
     */
    private static function settingsOut(array $settings): array
    {
        foreach (['actions', 'thresholds'] as $k) {
            if (\array_key_exists($k, $settings)) {
                $settings[$k] = (object) $settings[$k];
            }
        }

        return $settings;
    }

    private function configError(string $message): array
    {
        ($this->log)($message);

        return self::json(500, ['error' => $message]);
    }

    /**
     * Writes what a caller changed to the log, as one JSON line. Keep this in a
     * database in your service, with who did it and why (see the README).
     *
     * @param array<string, mixed> $details
     */
    private function audit(string $action, array $details, string $ip): void
    {
        ($this->log)(json_encode(['event' => 'admin_action', 'action' => $action] + $details + ['ip' => $ip, 'at' => gmdate('c')], JSON_UNESCAPED_SLASHES));
    }

    /**
     * @return array{int, array<string, string>, string}
     */
    private static function json(int $status, mixed $body): array
    {
        return [$status, ['Content-Type' => 'application/json', 'Cache-Control' => 'no-store'], json_encode($body, JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION)];
    }
}
