<?php

declare(strict_types=1);

namespace App;

use Purpleume\AccessToken;
use Purpleume\Exception\ApiException;
use Purpleume\Exception\ConnectionException;
use Purpleume\Exception\ValidationException;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;
use Purpleume\Token;

/**
 * The routes. handle() takes the request as plain values and returns the
 * answer, so that the tests can call it without a web server; public/index.php
 * does the I/O.
 *
 * The recipe is remove(): participants->remove() disconnects someone, and the
 * removal row makes token() refuse them a new token for that room for a while.
 */
final class App
{
    public const MAX_MINUTES = 24 * 60;

    /**
     * @param PurpleumeClient|null   $client       the REST client, null when PURPLEUME_API_SECRET is missing
     * @param AccessToken|null       $accessToken  signs connection tokens, null when PURPLEUME_API_SECRET is missing
     * @param \Closure(string): void $log          writes one line to the log
     */
    public function __construct(
        private readonly ?PurpleumeClient $client,
        private readonly ?AccessToken $accessToken,
        private readonly Removals $removals,
        #[\SensitiveParameter] private readonly string $hostPasscode,
        #[\SensitiveParameter] private readonly string $roomPasscode,
        private readonly \Closure $log,
    ) {
    }

    /**
     * @return array{int, array<string, string>, string} status, headers, body
     */
    public function handle(string $method, string $path, ?string $authorization, string $body): array
    {
        if ($path === '/healthz') {
            return self::json(200, ['ok' => true]);
        }
        try {
            if ($method === 'POST' && $path === '/api/token') {
                return $this->token(self::input($body));
            }
            if (preg_match('#^/api/rooms/([^/]+)/(participants|remove)$#', $path, $m) === 1) {
                $room = rawurldecode($m[1]);
                if ($error = $this->checkHost($authorization)) {
                    return $error;
                }
                return match ([$method, $m[2]]) {
                    ['GET', 'participants'] => $this->participants($room),
                    ['POST', 'remove'] => $this->remove($room, self::input($body)),
                    default => self::json(405, ['error' => 'Method not allowed']),
                };
            }

            return self::json(404, ['error' => 'Not found']);
        } catch (ConfigError $e) {
            ($this->log)($e->getMessage());

            return self::json(500, ['error' => $e->getMessage()]);
        } catch (ValidationException $e) {
            // A bad room name or identity, caught before any request.
            return self::json(400, ['error' => "{$e->errorCode}: {$e->getMessage()}"]);
        } catch (ApiException $e) {
            // purpleUMe refused: pass on its code. Its 5xx becomes 502.
            return self::json($e->status >= 500 ? 502 : $e->status, ['error' => "{$e->errorCode}: {$e->getMessage()}"]);
        } catch (ConnectionException $e) {
            return self::json(502, ['error' => 'purpleUMe could not be reached.']);
        }
    }

    // purpleume:excerpt start
    /**
     * Takes a participant out of the room, and keeps them out of it for
     * `minutes` (0 to remove only): token() refuses them until then.
     *
     * @param array<string, mixed> $in {"identity": "...", "minutes": 10}
     */
    private function remove(string $room, array $in): array
    {
        $identity = \is_string($in['identity'] ?? null) ? $in['identity'] : '';
        $minutes = $in['minutes'] ?? 10;
        if (!Token::isValidRoom($room) || !Token::isValidIdentity($identity)) {
            return self::json(400, ['error' => 'Choose a room and a participant']);
        }
        if (!\is_int($minutes) || $minutes < 0 || $minutes > self::MAX_MINUTES) {
            return self::json(400, ['error' => 'minutes: 0 to ' . self::MAX_MINUTES]);
        }
        // The row first, so that a token request that arrives a moment later is refused.
        if ($minutes > 0) {
            $this->removals->add($room, $identity, time() + 60 * $minutes);
        }
        try {
            // DELETE /v1/rooms/{room}/participants/{identity}
            $this->client()->participants->remove($room, $identity);
        } catch (ApiException $e) {
            $this->removals->delete($room, $identity);
            if ($e->errorCode === 'not_found') {
                return self::json(404, ['error' => 'Not in the room any more']);
            }
            throw $e;
        }
        $this->audit('remove', ['room' => $room, 'identity' => $identity, 'minutes' => $minutes]);

        return [204, ['Cache-Control' => 'no-store'], ''];
    }
    // purpleume:excerpt end

    /** Who is in the room, for the host page. */
    private function participants(string $room): array
    {
        $rows = [];
        try {
            foreach ($this->client()->participants->listAll($room) as $p) {
                $rows[] = ['identity' => $p['identity'], 'name' => $p['name'] ?? '', 'joinedAt' => $p['joinedAt'] ?? ''];
            }
        } catch (ApiException $e) {
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
            // Nobody is in the room, so it is not open.
        }

        return self::json(200, ['participants' => $rows]);
    }

    /**
     * A token for the join page, unless this name was removed from the room
     * a short while ago.
     *
     * @param array<string, mixed> $in {"room", "name", "passcode"}
     */
    private function token(array $in): array
    {
        // Who: whoever knows ROOM_PASSCODE. Which room: any valid name. Decide
        // both from your own sign-in and data in your application.
        if (!self::same(\is_string($in['passcode'] ?? null) ? $in['passcode'] : '', self::passcode($this->roomPasscode, 'ROOM_PASSCODE'))) {
            return self::json(401, ['error' => 'Wrong passcode']);
        }
        $room = \is_string($in['room'] ?? null) ? trim($in['room']) : '';
        $name = \is_string($in['name'] ?? null) ? trim($in['name']) : '';
        if (!Token::isValidRoom($room)) {
            return self::json(400, ['error' => 'Type a room name of letters, digits and dashes']);
        }
        // The same name gives the same identity, so a removal shows when they
        // come back. In your application the identity is your user id.
        $identity = substr(trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($name)), '-'), 0, 32);
        if ($identity === '') {
            return self::json(400, ['error' => 'Type a name with letters or digits']);
        }
        $until = $this->removals->until($room, $identity);
        if ($until !== null) {
            return self::json(403, ['error' => 'removed', 'until' => $until * 1000]);
        }
        $token = $this->accessToken()->mint(
            room: $room,
            identity: $identity,
            name: mb_substr($name, 0, 64),
            ttl: 600, // seconds to join; people already in the call stay connected
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false),
        );

        return self::json(200, ['token' => $token, 'identity' => $identity]);
    }

    /**
     * Who may remove people. The passcode stands in for your sign-in: in your
     * application, load the signed-in user and check they host this room.
     *
     * @return array{int, array<string, string>, string}|null an answer when the caller may not
     */
    private function checkHost(?string $authorization): ?array
    {
        $given = str_starts_with((string) $authorization, 'Bearer ') ? substr((string) $authorization, 7) : '';
        if (!self::same($given, self::passcode($this->hostPasscode, 'HOST_PASSCODE'))) {
            return self::json(401, ['error' => 'Wrong passcode']);
        }

        return null;
    }

    private function client(): PurpleumeClient
    {
        return $this->client ?? throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
    }

    private function accessToken(): AccessToken
    {
        return $this->accessToken ?? throw new ConfigError('Set PURPLEUME_API_SECRET (see .env.example).');
    }

    private static function passcode(string $value, string $name): string
    {
        if (\strlen($value) < 12) {
            throw new ConfigError("Set {$name} to 12 or more characters (see .env.example).");
        }

        return $value;
    }

    /** Compares in constant time; hashing first makes both sides the same length. */
    private static function same(string $given, string $want): bool
    {
        return hash_equals(hash('sha256', $want), hash('sha256', $given));
    }

    /** @return array<string, mixed> */
    private static function input(string $body): array
    {
        $in = json_decode($body, true);

        return \is_array($in) ? $in : [];
    }

    /**
     * One JSON line per removal. In your application, insert a row with who
     * removed whom and why, so support can answer "why was I removed".
     *
     * @param array<string, mixed> $details
     */
    private function audit(string $action, array $details): void
    {
        ($this->log)(json_encode(['action' => $action] + $details + ['at' => gmdate('c')], JSON_UNESCAPED_SLASHES));
    }

    /** @return array{int, array<string, string>, string} */
    private static function json(int $status, mixed $body): array
    {
        return [$status, ['Content-Type' => 'application/json', 'Cache-Control' => 'no-store'], (string) json_encode($body, JSON_UNESCAPED_SLASHES)];
    }
}
