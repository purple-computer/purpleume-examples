<?php

namespace App\Services;

use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * Who a visitor is. People are anonymous here: each gets a random id in a
 * cookie on the first visit, and that is all the server knows about them.
 */
class Visitors
{
    public const COOKIE = 'random-chat-id';

    public function __construct(#[\SensitiveParameter] private string $apiSecret)
    {
    }

    /** A cookie value this application made: "u-" and a UUID. */
    public static function isCookieValue(mixed $value): bool
    {
        return is_string($value) && preg_match('/^u-[0-9a-f-]{36}$/', $value) === 1;
    }

    public static function newCookieValue(): string
    {
        return 'u-'.Str::uuid();
    }

    /**
     * The identity shown in the room for a cookie value.
     *
     * The identity is not the cookie value itself: the other person in the call
     * sees the identity, and with the cookie value they could act as this
     * visitor (leave their match, report as them). The identity is an HMAC of
     * the cookie value, so it cannot be turned back into the cookie.
     */
    public function identityOf(string $cookieValue): string
    {
        $mac = hash_hmac('sha256', "random-chat identity\n{$cookieValue}", $this->apiSecret);

        return 'v-'.substr($mac, 0, 32);
    }

    /**
     * The client's IP address as the hosting platform reports it, or "" on
     * your computer, where everyone shares the loopback address. Which
     * proxies are trusted is set in bootstrap/app.php.
     */
    public static function ip(Request $request): string
    {
        $ip = (string) $request->ip();

        return self::isLoopback($ip) ? '' : $ip;
    }

    /** True for 127.0.0.0/8 and ::1, also written as IPv4-mapped IPv6. */
    public static function isLoopback(string $ip): bool
    {
        return $ip === '::1' || preg_match('/^(::ffff:)?127\./i', $ip) === 1;
    }
}
