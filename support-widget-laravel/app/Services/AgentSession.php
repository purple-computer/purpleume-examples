<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The agents' sign-in: one passcode (AGENT_PASSCODE) and a cookie signed with
 * it, holding the agent's own id and name. Replace it with your real sign-in
 * (Laravel's auth starter kits, for example).
 */
class AgentSession
{
    public const COOKIE = 'support-agent';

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
            // Strict: the cookie is never sent from another site's page.
            sameSite: Cookie::SAMESITE_STRICT,
        );
    }

    public function signOut(): Cookie
    {
        return Cookie::create(self::COOKIE, '', expire: 1, sameSite: Cookie::SAMESITE_STRICT);
    }

    /**
     * The signed-in agent, or null. Changing the passcode signs everyone out.
     *
     * @return array{identity: string, name: string}|null
     */
    public function agent(Request $request): ?array
    {
        $raw = $request->cookies->get(self::COOKIE);
        if (! is_string($raw) || ! preg_match('/^((\d+)\.([0-9a-f]{24})\.([\w-]*))\.([\w-]+)$/', $raw, $m)) {
            return null;
        }
        if ((int) $m[2] < time() || ! $this->same($m[5], $this->sign($m[1]))) {
            return null;
        }
        $name = base64_decode(strtr($m[4], '-_', '+/'), true);

        return ['identity' => "agent-{$m[3]}", 'name' => is_string($name) && $name !== '' ? $name : 'Support'];
    }

    /** Throws when AGENT_PASSCODE is missing or too short. */
    public function passcode(): string
    {
        if ($this->passcode === null || strlen($this->passcode) < 12) {
            throw new MissingSetting('Set AGENT_PASSCODE to at least 12 characters in .env (see .env.example).');
        }

        return $this->passcode;
    }

    private function sign(string $value): string
    {
        return self::b64(hash_hmac('sha256', "support-widget agent\n{$value}", $this->passcode(), true));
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
