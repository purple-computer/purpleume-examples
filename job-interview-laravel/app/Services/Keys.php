<?php

namespace App\Services;

use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * This application's own keys, derived from the API key secret: the
 * interviewers' session cookie and the key of the candidate's link. Nothing
 * else needs configuring, and nothing of either is stored.
 */
class Keys
{
    public const COOKIE = 'job-interview-session';

    public const SESSION_SECONDS = 12 * 3600;

    public function __construct(#[\SensitiveParameter] private string $apiSecret)
    {
    }

    /** The key in the candidate's link: an HMAC of the interview id. */
    public function candidateKey(string $interviewId): string
    {
        return $this->mac('candidate', $interviewId);
    }

    public function isCandidateKey(string $interviewId, mixed $given): bool
    {
        return is_string($given) && hash_equals($this->candidateKey($interviewId), $given);
    }

    /** The cookie of a signed-in interviewer: identity, name and expiry, with a MAC. */
    public function sessionCookie(string $identity, string $name, Request $request): Cookie
    {
        $until = time() + self::SESSION_SECONDS;
        $body = "{$identity}.".self::base64url($name).".{$until}";

        return Cookie::create(self::COOKIE, "{$body}.{$this->mac('session', $body)}", expire: $until,
            secure: $request->isSecure(), httpOnly: true, sameSite: Cookie::SAMESITE_LAX);
    }

    /**
     * The signed-in interviewer of a request, or null.
     *
     * @return array{id: string, name: string}|null
     */
    public function interviewerOf(Request $request): ?array
    {
        $value = $request->cookies->get(self::COOKIE);
        if (! is_string($value) || preg_match('/^(interviewer-[0-9a-f-]{36})\.([\w-]+)\.(\d+)\.([\w-]{43})$/', $value, $m) !== 1 || (int) $m[3] < time()) {
            return null;
        }
        if (! hash_equals($this->mac('session', "{$m[1]}.{$m[2]}.{$m[3]}"), $m[4])) {
            return null;
        }

        return ['id' => $m[1], 'name' => (string) base64_decode(strtr($m[2], '-_', '+/'))];
    }

    /** Compares two strings by their MACs, so the time taken says nothing about either. */
    public function same(string $given, string $expected): bool
    {
        return hash_equals($this->mac('compare', $expected), $this->mac('compare', $given));
    }

    private function mac(string $kind, string $data): string
    {
        return self::base64url(hash_hmac('sha256', "job-interview-laravel\n{$kind}\n{$data}", $this->apiSecret, true));
    }

    private static function base64url(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }
}
