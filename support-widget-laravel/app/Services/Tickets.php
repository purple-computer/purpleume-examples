<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The queue of visitors, kept in Laravel's cache as arrays (the cache
 * unserializes no classes).
 *
 * A ticket is one visitor's call:
 *   { id, keyHash, name, page, origin, state, createdAt, agent, agentName }
 * state is "waiting" until an agent answers, then "accepted", then "ended".
 *
 * Keys, all under "sw:":
 *   sw:t:<id>   a ticket; it expires when nobody needs it any more
 *   sw:q        the ids of the waiting tickets, oldest first
 *
 * Answering happens while holding one cache lock, so two agents cannot answer
 * the same visitor. Use a cache store whose locks every server process
 * shares: Redis here (CACHE_STORE=redis).
 */
class Tickets
{
    /** A waiting visitor whose widget has not asked for this long has left. */
    public const WAIT_SECONDS = 30;

    /** How long an answered call is kept, so that both sides can reconnect. */
    public const CALL_SECONDS = 2 * 3600;

    /** How long an ended call is remembered, so that the widget learns it ended. */
    public const ENDED_SECONDS = 600;

    /** At most this many people wait at once; the next ones are told to try later. */
    public const MAX_WAITING = 50;

    public function __construct(private Repository $cache)
    {
    }

    public static function roomOf(string $ticketId): string
    {
        return "support-{$ticketId}";
    }

    public static function hashKey(string $key): string
    {
        return hash('sha256', $key);
    }

    /**
     * Puts a visitor in the queue. Returns the ticket and the key only this
     * widget holds, or null when the queue is full.
     *
     * @return array{0: array, 1: string}|null
     */
    public function create(string $name, string $page, string $origin): ?array
    {
        return $this->locked(function () use ($name, $page, $origin) {
            $waiting = $this->waiting();
            if (count($waiting) >= self::MAX_WAITING) {
                return null;
            }
            $key = Str::random(32);
            $ticket = [
                'id' => (string) Str::uuid(),
                'keyHash' => self::hashKey($key),
                'name' => $name,
                'page' => $page,
                'origin' => $origin,
                'state' => 'waiting',
                'createdAt' => now()->getTimestampMs(),
                'agent' => '',
                'agentName' => '',
            ];
            $this->cache->put("sw:t:{$ticket['id']}", $ticket, self::WAIT_SECONDS);
            $this->cache->forever('sw:q', [...array_column($waiting, 'id'), $ticket['id']]);

            return [$ticket, $key];
        });
    }

    public function get(string $id): ?array
    {
        $t = Str::isUuid($id) ? $this->cache->get("sw:t:{$id}") : null;

        return is_array($t) ? $t : null;
    }

    /** The ticket when the key is the one its widget got. A waiting ticket lives on. */
    public function forVisitor(mixed $id, mixed $key): ?array
    {
        if (! is_string($id) || ! is_string($key) || ($t = $this->get($id)) === null || ! hash_equals($t['keyHash'], self::hashKey($key))) {
            return null;
        }
        if ($t['state'] === 'waiting') {
            $this->cache->put("sw:t:{$id}", $t, self::WAIT_SECONDS);
        }

        return $t;
    }

    /** @return list<array> waiting tickets, oldest first */
    public function waiting(): array
    {
        $out = [];
        foreach ($this->cache->get('sw:q', []) as $id) {
            $t = $this->get($id);
            if ($t !== null && $t['state'] === 'waiting') {
                $out[] = $t;
            }
        }

        return $out;
    }

    /**
     * Gives a waiting ticket to an agent. Null when it was not waiting
     * (someone else answered, or the visitor left).
     */
    public function accept(string $id, string $agent, string $agentName): ?array
    {
        return $this->locked(function () use ($id, $agent, $agentName) {
            $t = $this->get($id);
            if ($t === null || $t['state'] !== 'waiting') {
                return null;
            }
            $t = [...$t, 'state' => 'accepted', 'agent' => $agent, 'agentName' => $agentName];
            $this->cache->put("sw:t:{$id}", $t, self::CALL_SECONDS);
            $this->cache->forever('sw:q', array_values(array_diff(array_column($this->waiting(), 'id'), [$id])));

            return $t;
        });
    }

    /** Marks the ticket ended. Returns the ticket as it was before. */
    public function end(string $id): ?array
    {
        return $this->locked(function () use ($id) {
            $t = $this->get($id);
            if ($t === null) {
                return null;
            }
            $this->cache->put("sw:t:{$id}", [...$t, 'state' => 'ended'], self::ENDED_SECONDS);
            $this->cache->forever('sw:q', array_values(array_diff(array_column($this->waiting(), 'id'), [$id])));

            return $t;
        });
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function locked(callable $fn): mixed
    {
        return $this->cache->lock('sw:lock', 5)->block(3, $fn);
    }
}
