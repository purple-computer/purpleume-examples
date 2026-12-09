<?php

namespace App\Services;

use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * Who a viewer is. Viewers are anonymous here: each gets a random id in a
 * cookie on the first visit, and that is all the server knows about them.
 */
class Viewers
{
    public const COOKIE = 'live-stage-viewer';

    public function __construct(#[\SensitiveParameter] private string $apiSecret)
    {
    }

    /** A cookie value this application made: "c-" and a UUID. */
    public static function isCookieValue(mixed $value): bool
    {
        return is_string($value) && preg_match('/^c-[0-9a-f-]{36}$/', $value) === 1;
    }

    public static function newCookieValue(): string
    {
        return 'c-'.Str::uuid();
    }

    /** A viewer's id as this application makes it (see idOf). */
    public static function isId(mixed $value): bool
    {
        return is_string($value) && preg_match('/^v-[0-9a-f]{32}$/', $value) === 1;
    }

    /**
     * The viewer's id, and their identity in the room, for a cookie value.
     * Everyone in the room can see identities, so the identity is an HMAC of
     * the cookie value, not the value itself: with the cookie value, someone
     * could raise a hand or leave the stage as this viewer.
     */
    public function idOf(string $cookieValue): string
    {
        return 'v-'.substr(hash_hmac('sha256', "live-stage viewer\n{$cookieValue}", $this->apiSecret), 0, 32);
    }

    /**
     * The client's IP address as the hosting platform reports it, or "" on
     * your computer, where everyone shares the loopback address. Which
     * proxies are trusted is set in bootstrap/app.php.
     */
    public static function ip(Request $request): string
    {
        $ip = (string) $request->ip();

        return $ip === '::1' || preg_match('/^(::ffff:)?127\./i', $ip) === 1 ? '' : $ip;
    }
}
