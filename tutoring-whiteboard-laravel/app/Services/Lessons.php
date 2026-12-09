<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;

/**
 * The lessons, their student links and the students' browsers, in Laravel's
 * cache (Redis in production). purpleUMe has no room objects to create: the
 * room starts when the first of the two joins with a token for it.
 *
 * Keys (all expire with the lesson):
 *   tw:lesson:<room>      the lesson: tutor, link key, times
 *   tw:tutor:<id>         the rooms a tutor opened
 *   tw:link:<sha256 key>  the room of a student link
 *   tw:student:<sha256>   the room of a student's browser (its cookie)
 */
class Lessons
{
    /** How long a lesson and its link work: the length of a lesson, with some margin. */
    public const LESSON_SECONDS = 3 * 3600;

    public function __construct(private Repository $cache)
    {
    }

    /** A new lesson for this tutor, with its room and its student link key. */
    public function open(array $tutor): array
    {
        $now = now()->getTimestamp();
        $lesson = [
            'room' => 'lesson-'.bin2hex(random_bytes(6)),
            'tutor' => $tutor['id'],
            'tutorName' => $tutor['name'],
            // Only the tutor's page shows it; the server looks links up by their hash.
            'key' => self::randomKey(),
            'createdAt' => $now,
            'expiresAt' => $now + self::LESSON_SECONDS,
        ];
        $ttl = self::LESSON_SECONDS;
        $this->cache->put("tw:lesson:{$lesson['room']}", $lesson, $ttl);
        $this->cache->put('tw:link:'.hash('sha256', $lesson['key']), $lesson['room'], $ttl);
        $this->cache->lock('tw:lock', 5)->block(3, function () use ($tutor, $lesson, $ttl) {
            $rooms = $this->cache->get("tw:tutor:{$tutor['id']}", []);
            $rooms[] = $lesson['room'];
            $this->cache->put("tw:tutor:{$tutor['id']}", $rooms, $ttl);
        });

        return $lesson;
    }

    /** The lesson, or null when there is none or it has ended. */
    public function find(string $room): ?array
    {
        $lesson = $this->cache->get("tw:lesson:{$room}");

        return is_array($lesson) && $lesson['expiresAt'] > now()->getTimestamp() ? $lesson : null;
    }

    /** The tutor's lessons that are still open, newest first. */
    public function forTutor(string $tutorId): array
    {
        $lessons = array_filter(array_map(fn ($room) => $this->find($room), $this->cache->get("tw:tutor:{$tutorId}", [])));

        return array_reverse(array_values($lessons));
    }

    /**
     * Opens a student link: the lesson, and a new session for this browser
     * (a random value for its cookie), or null for a link that does not work.
     *
     * @return array{0: array, 1: string}|null
     */
    public function startStudent(string $key): ?array
    {
        if (! preg_match('/^[\w-]{20,64}$/', $key)) {
            return null;
        }
        $room = $this->cache->get('tw:link:'.hash('sha256', $key));
        $lesson = is_string($room) ? $this->find($room) : null;
        if ($lesson === null) {
            return null;
        }
        $session = self::randomKey();
        $this->cache->put('tw:student:'.hash('sha256', $session), $lesson['room'], $lesson['expiresAt'] - now()->getTimestamp());

        return [$lesson, $session];
    }

    /** The room a student's session belongs to, or null. */
    public function studentRoom(mixed $session): ?string
    {
        if (! is_string($session) || ! preg_match('/^[\w-]{20,64}$/', $session)) {
            return null;
        }
        $room = $this->cache->get('tw:student:'.hash('sha256', $session));

        return is_string($room) ? $room : null;
    }

    private static function randomKey(): string
    {
        return rtrim(strtr(base64_encode(random_bytes(24)), '+/', '-_'), '=');
    }
}
