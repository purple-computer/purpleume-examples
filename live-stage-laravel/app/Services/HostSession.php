<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The host's sign-in, a stand-in for your own: one shared passcode
 * (HOST_PASSCODE) and a signed cookie that lasts 12 hours. The key is derived
 * from the API key secret and the passcode, so changing either signs every
 * host out. Replace it with your own sign-in (Laravel's starter kits, for
 * example).
 */
class HostSession
{
    public const COOKIE = 'live-stage-host';

    public const SESSION_SECONDS = 12 * 3600;

    public function __construct(
        #[\SensitiveParameter] private string $apiSecret,
        #[\SensitiveParameter] private ?string $passcode,
    ) {
    }

    /** Throws when HOST_PASSCODE is missing or too short, with what to do. */
    public function passcode(): string
    {
        if ($this->passcode === null || $this->passcode === '') {
            throw new MissingSetting('Set HOST_PASSCODE in .env (see .env.example).');
        }
        if (strlen($this->passcode) < 12) {
            throw new MissingSetting('HOST_PASSCODE must be at least 12 characters.');
        }

        return $this->passcode;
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
            sameSite: Cookie::SAMESITE_STRICT,
        );
    }

    /** True for a valid, unexpired host cookie. */
    public function check(Request $request): bool
    {
        $value = $request->cookies->get(self::COOKIE);
        if (! is_string($value) || preg_match('/^(\d+)\.([\w-]+)$/', $value, $m) !== 1 || (int) $m[1] < time()) {
            return false;
        }

        return $this->same($m[2], $this->sign($m[1]));
    }

    private function sign(string $until): string
    {
        $key = hash_hmac('sha256', "live-stage-host:{$this->passcode()}", $this->apiSecret, true);

        return rtrim(strtr(base64_encode(hash_hmac('sha256', "host:{$until}", $key, true)), '+/', '-_'), '=');
    }

    /** Compares digests, so the time taken says nothing about the passcode. */
    private function same(string $a, string $b): bool
    {
        return hash_equals(hash('sha256', $b), hash('sha256', $a));
    }
}
