<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The reader's mock sign-in: one passcode, CONSULTANT_PASSCODE, and a cookie
 * signed with it. Changing the passcode signs the reader out. Replace it
 * with your real sign-in (see the README).
 */
class ReaderSession
{
    public const COOKIE = 'fortune-telling-reader';

    private const SESSION_SECONDS = 12 * 3600;

    private static function passcode(): string
    {
        $passcode = (string) config('services.reading.passcode');
        if (strlen($passcode) < 12) {
            throw new MissingSetting('Set CONSULTANT_PASSCODE to at least 12 characters in .env (see .env.example).');
        }

        return $passcode;
    }

    private static function sign(string $value): string
    {
        return rtrim(strtr(base64_encode(hash_hmac('sha256', $value, self::passcode(), true)), '+/', '-_'), '=');
    }

    /** Compares digests, so that the time taken says nothing about the passcode. */
    private static function same(string $a, string $b): bool
    {
        return hash_equals(hash('sha256', $a), hash('sha256', $b));
    }

    /** The cookie that signs the reader in, or null when the passcode is wrong. */
    public static function signIn(Request $request, string $given): ?Cookie
    {
        if (! self::same($given, self::passcode())) {
            return null;
        }
        $expires = time() + self::SESSION_SECONDS;

        return Cookie::create(self::COOKIE, $expires.'.'.self::sign("reader.{$expires}"), $expires, secure: $request->isSecure(), httpOnly: true, sameSite: Cookie::SAMESITE_LAX);
    }

    public static function signOut(): Cookie
    {
        return Cookie::create(self::COOKIE, '', 1, httpOnly: true, sameSite: Cookie::SAMESITE_LAX);
    }

    /** True when the request carries a valid reader cookie. */
    public static function isReader(Request $request): bool
    {
        $value = (string) $request->cookies->get(self::COOKIE, '');
        if (preg_match('/^(\d+)\.([\w-]+)$/', $value, $m) !== 1 || (int) $m[1] < time()) {
            return false;
        }

        return self::same($m[2], self::sign("reader.{$m[1]}"));
    }
}
