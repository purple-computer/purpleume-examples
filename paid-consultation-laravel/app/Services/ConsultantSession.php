<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The consultant's sign-in: one passcode (CONSULTANT_PASSCODE) and a cookie
 * signed with it. It stands in for your real sign-in (Laravel's auth starter
 * kits, for example).
 */
class ConsultantSession
{
    public const COOKIE = 'paid-consultation-consultant';

    private const SESSION_SECONDS = 12 * 3600;

    public function __construct(private ?string $passcode)
    {
    }

    /** The cookie for a right passcode, or null. */
    public function signIn(mixed $given, Request $request): ?Cookie
    {
        if (! is_string($given) || ! $this->same($given, $this->passcode())) {
            return null;
        }
        $until = time() + self::SESSION_SECONDS;

        return Cookie::create(
            self::COOKIE,
            "{$until}.{$this->sign((string) $until)}",
            expire: $until,
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        );
    }

    /** A cookie that removes the sign-in. */
    public function signOut(): Cookie
    {
        return Cookie::create(self::COOKIE, '', expire: 1, sameSite: Cookie::SAMESITE_LAX);
    }

    /** True for a valid consultant cookie. Changing the passcode signs everyone out. */
    public function check(Request $request): bool
    {
        $value = $request->cookies->get(self::COOKIE);
        if (! is_string($value) || ! preg_match('/^(\d+)\.([\w-]+)$/', $value, $m) || (int) $m[1] < time()) {
            return false;
        }

        return $this->same($m[2], $this->sign($m[1]));
    }

    /** Throws when CONSULTANT_PASSCODE is missing or too short. */
    public function passcode(): string
    {
        if ($this->passcode === null || strlen($this->passcode) < 12) {
            throw new MissingSetting('Set CONSULTANT_PASSCODE to at least 12 characters in .env (see .env.example).');
        }

        return $this->passcode;
    }

    private function sign(string $value): string
    {
        return rtrim(strtr(base64_encode(hash_hmac('sha256', "paid-consultation consultant\n{$value}", $this->passcode(), true)), '+/', '-_'), '=');
    }

    /** Compares digests, so the time taken says nothing about the passcode. */
    private function same(string $a, string $b): bool
    {
        return hash_equals(hash('sha256', $a), hash('sha256', $b));
    }
}
