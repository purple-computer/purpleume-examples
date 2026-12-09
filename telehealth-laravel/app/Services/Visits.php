<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The visits, their links and the patients' sessions, kept in Laravel's cache.
 *
 * Keys, all under "th:":
 *   th:visits      the ids of the visits, newest first
 *   th:v:<id>      a visit (see Visit)
 *   th:k:<hash>    the visit of a link key; only the SHA-256 of the key is kept
 *   th:r:<room>    the visit of a room name, for the webhook
 *
 * Every change happens while holding one cache lock, so a patient is admitted
 * once and a link opened twice leaves one session. Use a cache store whose
 * locks every server process shares: Redis here (CACHE_STORE=redis).
 */
class Visits
{
    /** A waiting patient whose page has not asked for this long has left the waiting room. */
    public const WAITING_SECONDS = 15;

    /** How long a visit is kept. */
    public const KEEP_SECONDS = 7 * 24 * 3600;

    /** How many visits the lobby lists. */
    public const LIST = 50;

    public function __construct(private Repository $cache)
    {
    }

    public static function now(): int
    {
        return now()->getTimestampMs();
    }

    /**
     * A new visit with a room of its own. Returns the visit and the key of the
     * patient's link, which is not kept: give it to the patient now.
     *
     * @return array{0: Visit, 1: string}
     */
    public function create(string $patientName): array
    {
        $key = Str::random(32);
        $visit = new Visit(
            id: (string) Str::uuid(),
            // A new room for each visit. purpleUMe has nothing to create in
            // advance: the room starts when the first of the two joins.
            room: 'visit-'.Str::uuid(),
            patientName: $patientName,
            state: 'scheduled',
            createdAt: self::now(),
        );

        $this->locked(function () use ($visit, $key) {
            $this->save($visit);
            $this->cache->put('th:k:'.hash('sha256', $key), $visit->id, self::KEEP_SECONDS);
            $this->cache->put("th:r:{$visit->room}", $visit->id, self::KEEP_SECONDS);
            $ids = $this->cache->get('th:visits', []);
            array_unshift($ids, $visit->id);
            $this->cache->put('th:visits', array_slice($ids, 0, self::LIST), self::KEEP_SECONDS);
        });

        return [$visit, $key];
    }

    public function find(string $id): ?Visit
    {
        $a = $this->cache->get("th:v:{$id}");

        return is_array($a) ? $this->current(Visit::fromArray($a)) : null;
    }

    public function findByRoom(string $room): ?Visit
    {
        $id = $this->cache->get("th:r:{$room}");

        return is_string($id) ? $this->find($id) : null;
    }

    /** @return list<Visit> newest first */
    public function all(): array
    {
        return array_values(array_filter(array_map(fn ($id) => $this->find($id), $this->cache->get('th:visits', []))));
    }

    /**
     * The patient opened their link: a new patient session for the visit,
     * which ends the one before. A forwarded link does not let two people in.
     * Null when the key is wrong or the visit is finished.
     */
    public function openLink(string $key): ?string
    {
        $id = $this->cache->get('th:k:'.hash('sha256', $key));
        if (! is_string($id)) {
            return null;
        }

        return $this->locked(function () use ($id) {
            $visit = $this->find($id);
            if ($visit === null || $visit->state === 'finished') {
                return null;
            }
            $session = Str::random(40);
            // A patient who was waiting goes back to the device check.
            $this->save($visit->with(patientSession: $session, state: $visit->state === 'waiting' ? 'scheduled' : $visit->state));

            return "{$visit->id}.{$session}";
        });
    }

    /** The visit of a patient cookie ("<visit id>.<session>"), when it is the newest session. */
    public function forPatient(mixed $cookie): ?Visit
    {
        if (! is_string($cookie) || ! preg_match('/^([0-9a-f-]{36})\.(\w{40})$/', $cookie, $m)) {
            return null;
        }
        $visit = $this->find($m[1]);

        return $visit !== null && $visit->patientSession !== null && hash_equals($visit->patientSession, $m[2]) ? $visit : null;
    }

    /** The waiting page asks every two seconds: in the waiting room, or still there. */
    public function wait(Visit $visit): Visit
    {
        return $this->locked(function () use ($visit) {
            $now = $this->find($visit->id);
            if ($now === null || ($now->state !== 'scheduled' && $now->state !== 'waiting')) {
                return $now ?? $visit;
            }
            $now = $now->with(state: 'waiting', seenAt: self::now());
            $this->save($now);

            return $now;
        });
    }

    /** The patient pressed "Leave the waiting room". */
    public function leaveWaiting(Visit $visit): void
    {
        $this->locked(function () use ($visit) {
            $now = $this->find($visit->id);
            if ($now?->state === 'waiting') {
                $this->save($now->with(state: 'scheduled', seenAt: null));
            }
        });
    }

    /**
     * Admits the patient: only a visit whose patient is in the waiting room
     * now. Returns the visit, or why not.
     */
    public function admit(string $id): Visit|string
    {
        return $this->locked(function () use ($id) {
            $visit = $this->find($id);
            if ($visit === null) {
                return 'no such visit';
            }
            if ($visit->state !== 'waiting') {
                return 'The patient is not in the waiting room.';
            }
            $visit = $visit->with(state: 'admitted');
            $this->save($visit);

            return $visit;
        });
    }

    /** End visit: the link stops working and no more tokens are given. */
    public function finish(string $id): ?Visit
    {
        return $this->locked(function () use ($id) {
            $visit = $this->find($id);
            if ($visit === null) {
                return null;
            }
            $visit = $visit->with(state: 'finished', patientSession: null);
            $this->save($visit);

            return $visit;
        });
    }

    /** room.started and room.finished: when the call really began and ended. */
    public function recordRoom(string $room, string $what, int $at): ?Visit
    {
        return $this->locked(function () use ($room, $what, $at) {
            $visit = $this->findByRoom($room);
            if ($visit === null) {
                return null;
            }
            // The first start, and the last end: a room can start again when
            // someone rejoins after both had left.
            $visit = $what === 'started'
                ? $visit->with(startedAt: $visit->startedAt ?? $at)
                : $visit->with(finishedAt: max($at, $visit->finishedAt ?? 0));
            $this->save($visit);

            return $visit;
        });
    }

    /** A waiting patient whose page stopped asking is no longer waiting. */
    private function current(Visit $visit): Visit
    {
        if ($visit->state === 'waiting' && ($visit->seenAt ?? 0) < self::now() - self::WAITING_SECONDS * 1000) {
            return $visit->with(state: 'scheduled', seenAt: null);
        }

        return $visit;
    }

    private function save(Visit $visit): void
    {
        $this->cache->put("th:v:{$visit->id}", $visit->toArray(), self::KEEP_SECONDS);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     *
     * @throws \Illuminate\Contracts\Cache\LockTimeoutException when the lock stays taken for 3 seconds
     */
    private function locked(callable $fn): mixed
    {
        return $this->cache->lock('th:lock', 5)->block(3, $fn);
    }
}
