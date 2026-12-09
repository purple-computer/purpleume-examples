<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * Interviews, their scorecards and recordings, in Laravel's cache (Redis in
 * production). Changes to one interview happen under a lock on it, so two
 * interviewers saving at the same moment do not overwrite each other.
 *
 * An interview is an array: id, room, candidateName, position, createdAt,
 * consentAt, recording {state, files, error?}, finishedAt, scorecards
 * {identity: {name, scores, notes, updatedAt}}. Times are in milliseconds.
 */
class Interviews
{
    public const CRITERIA = ['Communication', 'Problem solving', 'Role knowledge', 'Collaboration'];

    /** How long an interview is kept. */
    private const KEEP_SECONDS = 30 * 86400;

    public function __construct(private Repository $cache)
    {
    }

    /** Schedules an interview. The room is made here, never by the browser. */
    public function create(string $candidateName, string $position): array
    {
        $id = bin2hex(random_bytes(5));
        $interview = [
            'id' => $id,
            'room' => "interview-{$id}",
            'candidateName' => $candidateName,
            'position' => $position,
            'createdAt' => self::now(),
            'consentAt' => null,
            'recording' => ['state' => 'off', 'files' => []],
            'finishedAt' => null,
            'scorecards' => [],
        ];
        $this->cache->put("interview:{$id}", $interview, self::KEEP_SECONDS);
        $this->cache->lock('interviews:list', 5)->block(5, function () use ($id) {
            // The newest 200 are listed.
            $ids = array_slice([$id, ...$this->cache->get('interviews:list', [])], 0, 200);
            $this->cache->put('interviews:list', $ids, self::KEEP_SECONDS);
        });

        return $interview;
    }

    public function get(mixed $id): ?array
    {
        return is_string($id) && preg_match('/^[0-9a-f]{10}$/', $id) === 1 ? $this->cache->get("interview:{$id}") : null;
    }

    /** The interview of a room name, or null. */
    public function ofRoom(mixed $room): ?array
    {
        return is_string($room) && preg_match('/^interview-([0-9a-f]{10})$/', $room, $m) === 1 ? $this->get($m[1]) : null;
    }

    /** Newest first. */
    public function list(): array
    {
        return array_values(array_filter(array_map(fn ($id) => $this->get($id), $this->cache->get('interviews:list', []))));
    }

    /**
     * Changes an interview under its lock: $change gets the interview and
     * returns it changed. Returns the stored interview, or null when there is none.
     *
     * @param callable(array): array $change
     */
    public function update(string $id, callable $change): ?array
    {
        return $this->cache->lock("interview-lock:{$id}", 5)->block(5, function () use ($id, $change) {
            $interview = $this->get($id);
            if ($interview === null) {
                return null;
            }
            $interview = $change($interview);
            $this->cache->put("interview:{$id}", $interview, self::KEEP_SECONDS);

            return $interview;
        });
    }

    /** True the first time an event id is seen: deliveries can repeat. */
    public function firstDelivery(string $eventId): bool
    {
        return $this->cache->add("webhook-event:{$eventId}", true, 7 * 86400);
    }

    /** A scorecard from the browser, checked: known criteria, whole scores 1 to 5, notes up to 5,000 characters. */
    public static function cleanScorecard(mixed $input, string $name): ?array
    {
        if (! is_array($input) || ! is_string($input['notes'] ?? null) || mb_strlen($input['notes']) > 5000) {
            return null;
        }
        $scores = $input['scores'] ?? null;
        if (! is_array($scores) || ($scores !== [] && array_is_list($scores))) {
            return null;
        }
        $clean = [];
        foreach ($scores as $criterion => $value) {
            if (! in_array($criterion, self::CRITERIA, true) || ! is_int($value) || $value < 1 || $value > 5) {
                return null;
            }
            $clean[$criterion] = $value;
        }

        return ['name' => $name, 'scores' => (object) $clean, 'notes' => $input['notes'], 'updatedAt' => self::now()];
    }

    /** The average of each criterion over the interviewers who scored it. */
    public static function summary(array $interview): array
    {
        $out = [];
        foreach (self::CRITERIA as $criterion) {
            $given = [];
            foreach ($interview['scorecards'] as $card) {
                $scores = (array) $card['scores'];
                if (isset($scores[$criterion])) {
                    $given[] = $scores[$criterion];
                }
            }
            $out[$criterion] = ['average' => $given ? round(array_sum($given) / count($given), 1) : null, 'count' => count($given)];
        }

        return $out;
    }

    /** Trimmed text of 1 to $max characters without control characters, or null. */
    public static function cleanText(mixed $value, int $max): ?string
    {
        $text = is_string($value) ? trim($value) : '';

        return $text !== '' && mb_strlen($text) <= $max && preg_match('/[\x00-\x1f\x7f]/', $text) !== 1 ? $text : null;
    }

    public static function now(): int
    {
        return (int) floor(microtime(true) * 1000);
    }

    public static function newIdentity(): string
    {
        return 'interviewer-'.Str::uuid();
    }
}
