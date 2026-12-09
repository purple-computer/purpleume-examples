<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The visitor's session: their name and role in a signed, HTTP-only cookie.
 * The key is derived from the API key secret, so nothing else needs
 * configuring. Replace it with your own sign-in; what matters is that the
 * routes read who the visitor is from here, never from the request body.
 */
class Visitors
{
    public const COOKIE = 'live-commerce-laravel';

    public const SESSION_SECONDS = 12 * 3600;

    public function __construct(
        #[\SensitiveParameter] private string $apiSecret,
        #[\SensitiveParameter] private ?string $hostPasscode,
    ) {
    }

    /**
     * True when the passcode is HOST_PASSCODE. Without the variable, or with
     * one shorter than 12 characters, nobody can host.
     */
    public function isHostPasscode(string $given): bool
    {
        $want = (string) $this->hostPasscode;
        if (strlen($want) < 12) {
            throw new MissingSetting('Set HOST_PASSCODE to at least 12 characters in .env (see .env.example).');
        }

        return hash_equals(hash('sha256', $want), hash('sha256', $given));
    }

    /**
     * The cookie for a session.
     *
     * @param array{id: string, name: string, role: string} $session
     */
    public function cookie(array $session, Request $request, ?int $now = null): Cookie
    {
        $until = ($now ?? time()) + self::SESSION_SECONDS;
        $data = self::base64url(json_encode([...$session, 'exp' => $until]));

        return Cookie::create(self::COOKIE, "{$data}.{$this->mac($data)}", expire: $until, secure: $request->isSecure(), httpOnly: true, sameSite: Cookie::SAMESITE_LAX);
    }

    /**
     * The session of a request, or null when the cookie is missing, changed or expired.
     *
     * @return array{id: string, name: string, role: string, exp: int}|null
     */
    public function session(Request $request, ?int $now = null): ?array
    {
        $value = $request->cookies->get(self::COOKIE);
        if (! is_string($value) || preg_match('/^([\w-]+)\.([\w-]+)$/', $value, $m) !== 1 || ! hash_equals($this->mac($m[1]), $m[2])) {
            return null;
        }
        $session = json_decode(base64_decode(strtr($m[1], '-_', '+/')), true);

        return is_array($session) && ($session['exp'] ?? 0) > ($now ?? time()) ? $session : null;
    }

    /** The identity in the room: the role first, so that pages can tell the host. */
    public static function identityOf(array $session): string
    {
        return "{$session['role']}-{$session['id']}";
    }

    private function mac(string $data): string
    {
        return self::base64url(hash_hmac('sha256', "live-commerce-laravel session\n{$data}", $this->apiSecret, true));
    }

    private static function base64url(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }
}
