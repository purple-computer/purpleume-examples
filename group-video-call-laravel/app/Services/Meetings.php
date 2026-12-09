<?php

namespace App\Services;

/**
 * Meeting links and the attendee cookie, without a database. Both are signed
 * with keys derived from the API key secret, so only this server can make
 * them and the browser can change nothing in them.
 */
class Meetings
{
    /** How long the attendee cookie lasts. */
    public const SESSION_SECONDS = 12 * 3600;

    // Letters and digits that are hard to mix up when read aloud.
    private const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

    public function __construct(#[\SensitiveParameter] private string $apiSecret)
    {
    }

    /** A new meeting id, like "k7mq2dxp4a-3f9c0a1b2c3d": a random part and a MAC of it. */
    public function newId(): string
    {
        $random = '';
        for ($i = 0; $i < 10; $i++) {
            $random .= self::ALPHABET[random_int(0, strlen(self::ALPHABET) - 1)];
        }

        return "{$random}-{$this->tag($random)}";
    }

    /** The room of a meeting id this server made, or null for any other value. */
    public function roomOf(mixed $id): ?string
    {
        if (! is_string($id) || preg_match('/^([a-km-np-z2-9]{10})-([0-9a-f]{12})$/', $id, $m) !== 1) {
            return null;
        }

        return hash_equals($this->tag($m[1]), $m[2]) ? "meet-{$m[1]}" : null;
    }

    /**
     * The cookie's value: the attendee (meeting, identity, name) as base64url
     * JSON with its expiry, and a MAC.
     *
     * @param array{meeting: string, identity: string, name: string} $attendee
     */
    public function seal(array $attendee, ?int $now = null): string
    {
        $data = self::base64url(json_encode([...$attendee, 'exp' => ($now ?? time()) + self::SESSION_SECONDS]));

        return "{$data}.{$this->mac($data)}";
    }

    /**
     * The attendee in a cookie's value, or null when it is missing, changed or expired.
     *
     * @return array{meeting: string, identity: string, name: string, exp: int}|null
     */
    public function unseal(mixed $value, ?int $now = null): ?array
    {
        if (! is_string($value) || preg_match('/^([\w-]+)\.([\w-]+)$/', $value, $m) !== 1 || ! hash_equals($this->mac($m[1]), $m[2])) {
            return null;
        }
        $attendee = json_decode(base64_decode(strtr($m[1], '-_', '+/')), true);

        return is_array($attendee) && ($attendee['exp'] ?? 0) > ($now ?? time()) ? $attendee : null;
    }

    /** A display name: trimmed, without control characters, at most 40 characters. */
    public static function cleanName(mixed $value): string
    {
        if (! is_string($value)) {
            return '';
        }

        return mb_substr(trim((string) preg_replace('/[\p{Cc}\p{Cf}]/u', '', $value)), 0, 40);
    }

    /** Compares two passcodes by their digests, so the time taken says nothing about the passcode. */
    public static function samePasscode(mixed $given, string $expected): bool
    {
        return is_string($given) && hash_equals(hash('sha256', $expected), hash('sha256', $given));
    }

    private function tag(string $random): string
    {
        return substr(hash_hmac('sha256', "group-video-call-laravel meeting\n{$random}", $this->apiSecret), 0, 12);
    }

    private function mac(string $data): string
    {
        return self::base64url(hash_hmac('sha256', "group-video-call-laravel session\n{$data}", $this->apiSecret, true));
    }

    private static function base64url(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }
}
