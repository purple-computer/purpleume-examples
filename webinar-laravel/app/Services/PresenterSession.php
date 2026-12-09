<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The presenters' sign-in: one passcode (PRESENTER_PASSCODE) and a cookie signed with
 * it, holding the presenter's own id and name. Replace it with your real sign-in
 * (Laravel's auth starter kits, for example).
 */
class PresenterSession
{
    public const COOKIE = 'webinar-presenter';

    private const SESSION_SECONDS = 12 * 3600;

    public function __construct(private ?string $passcode)
    {
    }

    /** The cookie for a right passcode, or null. */
    public function signIn(mixed $given, string $name, Request $request): ?Cookie
    {
        if (! is_string($given) || ! $this->same($given, $this->passcode())) {
            return null;
        }
        $until = time() + self::SESSION_SECONDS;
        $value = $until.'.'.bin2hex(random_bytes(12)).'.'.self::b64($name);

        return Cookie::create(
            self::COOKIE,
            "{$value}.{$this->sign($value)}",
            expire: $until,
            secure: $request->isSecure(),
            httpOnly: true,
            // Lax: another site's form or script cannot post with it.
            sameSite: Cookie::SAMESITE_LAX,
        );
    }

    public function signOut(): Cookie
    {
        return Cookie::create(self::COOKIE, '', expire: 1, sameSite: Cookie::SAMESITE_LAX);
    }

    /**
     * The signed-in presenter, or null. Changing the passcode signs everyone out.
     *
     * @return array{id: string, name: string}|null
     */
    public function presenter(Request $request): ?array
    {
        $raw = $request->cookies->get(self::COOKIE);
        if (! is_string($raw) || ! preg_match('/^((\d+)\.([0-9a-f]{24})\.([\w-]*))\.([\w-]+)$/', $raw, $m)) {
            return null;
        }
        if ((int) $m[2] < time() || ! $this->same($m[5], $this->sign($m[1]))) {
            return null;
        }
        $name = base64_decode(strtr($m[4], '-_', '+/'), true);

        return ['id' => $m[3], 'name' => is_string($name) && $name !== '' ? $name : 'Presenter'];
    }

    /** Throws when PRESENTER_PASSCODE is missing or too short. */
    public function passcode(): string
    {
        if ($this->passcode === null || strlen($this->passcode) < 12) {
            throw new MissingSetting('Set PRESENTER_PASSCODE to at least 12 characters in .env (see .env.example).');
        }

        return $this->passcode;
    }

    private function sign(string $value): string
    {
        return self::b64(hash_hmac('sha256', "webinar presenter\n{$value}", $this->passcode(), true));
    }

    private static function b64(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }

    /** Compares digests, so the time taken says nothing about the passcode. */
    private function same(string $a, string $b): bool
    {
        return hash_equals(hash('sha256', $a), hash('sha256', $b));
    }
}
