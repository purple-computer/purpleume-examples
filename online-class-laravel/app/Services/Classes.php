<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * Classes, sessions and who may speak, in Laravel's cache (Redis in
 * production, so every server process sees the same classes). Each fact is
 * its own key that expires with the class, so two requests at the same moment
 * never overwrite each other.
 */
class Classes
{
    /** How long a class and its sessions are kept. */
    public const CLASS_SECONDS = 6 * 3600;

    /** The teacher's identity. One teacher per class, and one room per class. */
    public const TEACHER_IDENTITY = 'teacher';

    /** Longest display name a student can give, in characters. */
    public const MAX_NAME_LENGTH = 40;

    // Letters and digits that are hard to mix up when read aloud or copied.
    private const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

    public function __construct(private Repository $cache)
    {
    }

    /** A class code to give to students, like "K7MQ2D". */
    public static function newCode(): string
    {
        $code = '';
        for ($i = 0; $i < 6; $i++) {
            $code .= self::CODE_ALPHABET[random_int(0, strlen(self::CODE_ALPHABET) - 1)];
        }

        return $code;
    }

    public static function isCode(mixed $s): bool
    {
        return is_string($s) && preg_match('/^[A-HJ-NP-Z2-9]{6}$/', $s) === 1;
    }

    /**
     * A student's display name as the class will see it: control characters
     * removed, spaces collapsed, at most MAX_NAME_LENGTH characters. Empty when
     * nothing usable is left. The page shows it as text, never as HTML.
     */
    public static function cleanName(mixed $input): string
    {
        if (! is_string($input) || ! mb_check_encoding($input, 'UTF-8')) {
            return '';
        }
        $text = class_exists(\Normalizer::class) ? (string) \Normalizer::normalize($input, \Normalizer::FORM_C) : $input;
        $text = trim((string) preg_replace('/\s+/u', ' ', (string) preg_replace('/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u', '', $text)));

        return trim(mb_substr($text, 0, self::MAX_NAME_LENGTH));
    }

    /** Starts a class with a new code and room name. Returns the code. */
    public function create(): string
    {
        $until = time() + self::CLASS_SECONDS;
        do {
            $code = self::newCode();
            // add() writes only when the key is free, so two classes never share a code.
        } while (! $this->cache->add("oc:class:{$code}", ['room' => 'class-'.Str::uuid(), 'until' => $until], self::CLASS_SECONDS));

        return $code;
    }

    /** @return array{room: string, until: int}|null the class, or null when there is none with this code (or it has ended) */
    public function get(string $code): ?array
    {
        $class = $this->cache->get("oc:class:{$code}");

        return is_array($class) && $class['until'] > time() ? $class : null;
    }

    /** Forgets the class. Its students and who was allowed to speak go with it, since they are keyed by its room. */
    public function end(string $code): void
    {
        $this->cache->forget("oc:class:{$code}");
    }

    /** Adds a student with a new identity. Others in the class see the identity, so it is not the cookie. */
    public function addStudent(string $code): ?string
    {
        $class = $this->get($code);
        if ($class === null) {
            return null;
        }
        $identity = 's-'.Str::uuid();
        $this->cache->put("oc:student:{$class['room']}:{$identity}", true, $class['until'] - time());

        return $identity;
    }

    public function isStudent(string $code, string $identity): bool
    {
        $class = $this->get($code);

        return $class !== null && $this->cache->get("oc:student:{$class['room']}:{$identity}") === true;
    }

    public function setAllowed(string $code, string $identity, bool $allowed): void
    {
        $class = $this->get($code);
        if ($class === null) {
            return;
        }
        $key = "oc:allowed:{$class['room']}:{$identity}";
        $allowed ? $this->cache->put($key, true, $class['until'] - time()) : $this->cache->forget($key);
    }

    public function isAllowed(string $code, string $identity): bool
    {
        $class = $this->get($code);

        return $class !== null && $this->cache->get("oc:allowed:{$class['room']}:{$identity}") === true;
    }

    /**
     * Starts a session and returns its id, the value of the cookie. The
     * cookie is a random id; the session itself stays on the server.
     *
     * @param array{role: string, code: string, identity: string, name?: string} $session
     */
    public function startSession(array $session): string
    {
        $id = (string) Str::uuid();
        $this->cache->put("oc:session:{$id}", $session, self::CLASS_SECONDS);

        return $id;
    }

    /** @return array{role: string, code: string, identity: string, name?: string}|null */
    public function session(mixed $id): ?array
    {
        if (! is_string($id) || ! Str::isUuid($id)) {
            return null;
        }
        $session = $this->cache->get("oc:session:{$id}");

        return is_array($session) ? $session : null;
    }

    public function endSession(mixed $id): void
    {
        if (is_string($id) && Str::isUuid($id)) {
            $this->cache->forget("oc:session:{$id}");
        }
    }
}
