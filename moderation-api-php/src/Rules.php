<?php

declare(strict_types=1);

namespace App;

use Purpleume\Token;

/**
 * Checks of what a caller sends, without any I/O, so that they can be tested.
 * The server passes on to purpleUMe only what these allow.
 */
final class Rules
{
    public const CATEGORIES = ['sexual', 'violence', 'dangerous'];
    public const ACTIONS = ['notify', 'blur', 'block', 'disconnect'];

    // allowDistillation is left out on purpose: it is not offered on customer
    // traffic yet (see the moderation docs).
    private const BOOLEANS = ['enabled', 'allowTokenOverride', 'allowRemoteProcessing', 'allowExternalProcessing'];
    private const KNOWN = [...self::BOOLEANS, 'mode', 'failMode', 'actions', 'thresholds', 'sources'];

    /**
     * True when the Authorization header is "Bearer <passcode>". hash_equals takes
     * the same time whatever is sent.
     */
    public static function authorized(?string $header, string $passcode): bool
    {
        if ($header === null || !str_starts_with($header, 'Bearer ') || strlen($header) === 7) {
            return false;
        }

        return hash_equals(hash('sha256', $passcode), hash('sha256', substr($header, 7)));
    }

    public static function validRoom(string $s): bool
    {
        return Token::isValidRoom($s);
    }

    public static function validIdentity(string $s): bool
    {
        return Token::isValidIdentity($s);
    }

    /**
     * The query of GET /moderation/incidents as named arguments of
     * $client->moderation->listIncidents(), or an error message.
     *
     * @param array<string, mixed> $query
     *
     * @return array<string, mixed>|string
     */
    public static function incidentQuery(array $query): array|string
    {
        $q = ['limit' => 50];
        $room = self::str($query, 'room');
        if ($room !== '') {
            if (!Token::isValidRoom($room)) {
                return 'room: that is not a room name.';
            }
            $q['room'] = $room;
        }
        $since = self::str($query, 'since');
        if ($since !== '') {
            $t = \DateTimeImmutable::createFromFormat(\DateTimeInterface::RFC3339, $since)
                ?: \DateTimeImmutable::createFromFormat(\DateTimeInterface::RFC3339_EXTENDED, $since);
            if ($t === false) {
                return 'since: that is not a time (use RFC 3339, for example 2026-12-01T00:00:00Z).';
            }
            $q['since'] = $t;
        }
        $cursor = self::str($query, 'cursor');
        if ($cursor !== '') {
            if (strlen($cursor) > 512) {
                return 'cursor: that is not a cursor.';
            }
            $q['cursor'] = $cursor;
        }
        $limit = self::str($query, 'limit');
        if ($limit !== '') {
            if (preg_match('/^[0-9]{1,3}$/', $limit) !== 1 || (int) $limit < 1 || (int) $limit > 200) {
                return 'limit: a whole number from 1 to 200.';
            }
            $q['limit'] = (int) $limit;
        }
        $region = self::str($query, 'region');
        if ($region !== '') {
            if (!Token::isValidRegion($region)) {
                return 'region: that is not a region.';
            }
            $q['region'] = $region;
        }

        return $q;
    }

    /**
     * Turns the body of PATCH /moderation/settings into a patch for
     * $client->moderation->updateSettings(): only known fields with valid values,
     * or an error message, so that nothing half-checked is sent.
     *
     * @return array<string, mixed>|string
     */
    public static function settingsPatch(mixed $body): array|string
    {
        if (!\is_array($body) || ($body !== [] && array_is_list($body))) {
            return 'Send a JSON object.';
        }
        foreach (array_keys($body) as $key) {
            if (!\in_array($key, self::KNOWN, true)) {
                return "Unknown setting: {$key}.";
            }
        }
        $patch = [];
        foreach (self::BOOLEANS as $key) {
            if (\array_key_exists($key, $body)) {
                if (!\is_bool($body[$key])) {
                    return "{$key} must be true or false.";
                }
                $patch[$key] = $body[$key];
            }
        }
        if (\array_key_exists('mode', $body)) {
            if (!\in_array($body['mode'], ['auto', 'fixed'], true)) {
                return 'mode must be auto or fixed.';
            }
            $patch['mode'] = $body['mode'];
        }
        if (\array_key_exists('failMode', $body)) {
            if (!\in_array($body['failMode'], ['open', 'closed'], true)) {
                return 'failMode must be open or closed.';
            }
            $patch['failMode'] = $body['failMode'];
        }
        if (\array_key_exists('actions', $body)) {
            $actions = self::perCategory($body['actions'], fn (mixed $v): bool => \in_array($v, self::ACTIONS, true));
            if ($actions === null) {
                return 'actions: for each of sexual, violence, dangerous, one of notify, blur, block, disconnect.';
            }
            $patch['actions'] = $actions;
        }
        if (\array_key_exists('thresholds', $body)) {
            $thresholds = self::perCategory($body['thresholds'], fn (mixed $v): bool => (\is_int($v) || \is_float($v)) && $v >= 0.5 && $v <= 0.99);
            if ($thresholds === null) {
                return 'thresholds: for each of sexual, violence, dangerous, a number from 0.5 to 0.99.';
            }
            $patch['thresholds'] = $thresholds;
        }
        if (\array_key_exists('sources', $body)) {
            $s = $body['sources'];
            if (!\is_array($s) || !array_is_list($s)) {
                return 'sources: a list of camera and screen.';
            }
            foreach ($s as $v) {
                if (!\in_array($v, ['camera', 'screen'], true)) {
                    return 'sources: a list of camera and screen.';
                }
            }
            if (\count(array_unique($s)) !== \count($s)) {
                return 'sources: a list of camera and screen.';
            }
            $patch['sources'] = $s;
        }
        if ($patch === []) {
            return 'Nothing to change.';
        }

        return $patch;
    }

    /**
     * @return array<string, mixed>|null
     */
    private static function perCategory(mixed $v, \Closure $ok): ?array
    {
        if (!\is_array($v) || $v === [] || array_is_list($v)) {
            return null;
        }
        foreach ($v as $k => $value) {
            if (!\in_array($k, self::CATEGORIES, true) || !$ok($value)) {
                return null;
            }
        }

        return $v;
    }

    /**
     * @param array<string, mixed> $a
     */
    private static function str(array $a, string $key): string
    {
        return isset($a[$key]) && \is_string($a[$key]) ? $a[$key] : '';
    }
}
