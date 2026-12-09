<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;

/** The attendance report, from participant.joined and participant.left, in Laravel's cache. */
class Attendance
{
    private const KEEP_SECONDS = 30 * 24 * 3600;

    private const MAX_ENTRIES = 5000;

    public function __construct(private Repository $cache)
    {
    }

    /** Applies an event once (deliveries can repeat). Returns false for a repeat. */
    public function record(string $eventId, string $kind, string $identity, string $name, int $at): bool
    {
        return $this->cache->lock('wb:lock', 5)->block(3, function () use ($eventId, $kind, $identity, $name, $at) {
            if (! $this->cache->add("wb:evt:{$eventId}", true, self::KEEP_SECONDS)) {
                return false;
            }
            $entries = $this->cache->get('wb:attendance', []);
            $entries[] = ['kind' => $kind, 'identity' => $identity, 'name' => $name, 'at' => $at];
            $this->cache->put('wb:attendance', array_slice($entries, -self::MAX_ENTRIES), self::KEEP_SECONDS);

            return true;
        });
    }

    /**
     * Who came, when, and for how long. Events can arrive out of order, so
     * they are sorted first (a join before a leave at the same second).
     *
     * @return list<array{identity: string, name: string, firstJoined: int, seconds: int, present: bool}>
     */
    public function summary(): array
    {
        $entries = $this->cache->get('wb:attendance', []);
        usort($entries, fn ($a, $b) => [$a['at'], $a['kind'] === 'joined' ? 0 : 1] <=> [$b['at'], $b['kind'] === 'joined' ? 0 : 1]);
        $people = [];
        $since = [];
        foreach ($entries as $e) {
            $id = $e['identity'];
            $people[$id] ??= ['identity' => $id, 'name' => $e['name'], 'firstJoined' => $e['at'], 'seconds' => 0, 'present' => false];
            if ($e['name'] !== '') {
                $people[$id]['name'] = $e['name'];
            }
            if ($e['kind'] === 'joined') {
                $since[$id] = $e['at'];
                $people[$id]['present'] = true;
            } else {
                if (isset($since[$id])) {
                    $people[$id]['seconds'] += $e['at'] - $since[$id];
                }
                unset($since[$id]);
                $people[$id]['present'] = false;
            }
        }

        return array_values($people);
    }
}
