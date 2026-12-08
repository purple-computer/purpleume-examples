<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The waiting queue, the current calls and the bans, kept in Laravel's cache.
 *
 * Keys, all under "rc:":
 *   rc:q          the waiting visitors, oldest first
 *   rc:t:<id>     the visitor's ticket: waiting, or matched with a room and a peer;
 *                 it expires when the visitor stops asking
 *   rc:c:<id>     the visitor's last call (room, peer, IP addresses)
 *   rc:r:<id>     the people this visitor was paired with recently
 *   rc:b:<key>    a ban, "id:<id>" or "ip:<address>"
 *
 * Every change to the queue happens while holding one cache lock, so two
 * people who ask at the same moment can never both take the same waiting
 * person. Use a cache store that supports atomic locks across processes:
 * Redis here (CACHE_STORE=redis). The file and array stores do not share the
 * lock between servers.
 */
class Matchmaker
{
    /** A waiting visitor who has not asked for this long has left. */
    public const WAITING_TTL_SECONDS = 15;

    /** Two people who were paired are not paired again for this long. */
    public const RECENT_SECONDS = 300;

    /** How long a call is remembered, so that it can still be reported. */
    public const CALL_SECONDS = 2 * 3600;

    /** How many people in the queue are looked at for one match. */
    public const SCAN = 50;

    /** How long someone who was reported or flagged stays out of matching. */
    public const BAN_SECONDS = 24 * 3600;

    /** A cache repository whose store has locks (Redis; array in the tests). */
    public function __construct(private Repository $cache)
    {
    }

    /**
     * Pairs the visitor with someone waiting, or puts them in the queue. The
     * page calls it again and again while it waits, and each call also says
     * the visitor is still there.
     *
     * @throws \Illuminate\Contracts\Cache\LockTimeoutException when the queue stays locked for 3 seconds
     */
    public function match(string $id, string $ip): MatchResult
    {
        if ($this->isBanned($id, $ip)) {
            return MatchResult::banned();
        }

        return $this->locked(function () use ($id, $ip): MatchResult {
            $ticket = $this->cache->get("rc:t:{$id}");
            if (($ticket['state'] ?? null) === 'matched') {
                $this->cache->put("rc:t:{$id}", $ticket, self::WAITING_TTL_SECONDS);

                return MatchResult::matched($ticket['room'], $ticket['peer']);
            }

            $queue = $this->cache->get('rc:q', []);
            foreach (array_slice($queue, 0, self::SCAN) as $other) {
                if ($other === $id) {
                    continue;
                }
                $theirs = $this->cache->get("rc:t:{$other}");
                if (($theirs['state'] ?? null) !== 'waiting') {
                    // They stopped asking: they closed the page.
                    $queue = array_values(array_diff($queue, [$other]));

                    continue;
                }
                if ($this->wereRecent($id, $other) || $this->wereRecent($other, $id)) {
                    continue;
                }

                $room = 'random-'.Str::uuid();
                $this->cache->forever('rc:q', array_values(array_diff($queue, [$id, $other])));
                $this->cache->put("rc:t:{$other}", ['state' => 'matched', 'room' => $room, 'peer' => $id], self::WAITING_TTL_SECONDS);
                $this->cache->put("rc:t:{$id}", ['state' => 'matched', 'room' => $room, 'peer' => $other], self::WAITING_TTL_SECONDS);
                // Plain arrays: the cache unserializes no PHP classes (config/cache.php).
                $this->cache->put("rc:c:{$id}", ['room' => $room, 'peer' => $other, 'peerIp' => $theirs['ip'], 'ip' => $ip], self::CALL_SECONDS);
                $this->cache->put("rc:c:{$other}", ['room' => $room, 'peer' => $id, 'peerIp' => $ip, 'ip' => $theirs['ip']], self::CALL_SECONDS);
                $this->remember($id, $other);
                $this->remember($other, $id);

                return MatchResult::matched($room, $other);
            }

            if (! in_array($id, $queue, true)) {
                $queue[] = $id;
            }
            $this->cache->forever('rc:q', $queue);
            $this->cache->put("rc:t:{$id}", ['state' => 'waiting', 'ip' => $ip], self::WAITING_TTL_SECONDS);

            return MatchResult::waiting();
        });
    }

    /** Takes the visitor out of the queue and out of their match. */
    public function leave(string $id): void
    {
        $this->locked(function () use ($id): void {
            $this->cache->forever('rc:q', array_values(array_diff($this->cache->get('rc:q', []), [$id])));
            $this->cache->forget("rc:t:{$id}");
        });
    }

    /** The call the visitor was last matched into, for a while after it ends. */
    public function call(string $id): ?Call
    {
        $call = $this->cache->get("rc:c:{$id}");

        return is_array($call) ? new Call($call['room'], $call['peer'], $call['peerIp'], $call['ip']) : null;
    }

    /** Keeps an identity, and an IP address when known, out of matching. */
    public function ban(string $id, string $ip, int $seconds = self::BAN_SECONDS): void
    {
        $this->cache->put("rc:b:id:{$id}", true, $seconds);
        if ($ip !== '') {
            $this->cache->put("rc:b:ip:{$ip}", true, $seconds);
        }
    }

    private function isBanned(string $id, string $ip): bool
    {
        return $this->cache->has("rc:b:id:{$id}") || ($ip !== '' && $this->cache->has("rc:b:ip:{$ip}"));
    }

    private function remember(string $id, string $other): void
    {
        $recent = $this->cache->get("rc:r:{$id}", []);
        $recent[$other] = now()->getTimestamp() + self::RECENT_SECONDS;
        $this->cache->put("rc:r:{$id}", $recent, self::RECENT_SECONDS);
    }

    private function wereRecent(string $id, string $other): bool
    {
        $until = $this->cache->get("rc:r:{$id}", [])[$other] ?? 0;

        return $until > now()->getTimestamp();
    }

    /**
     * Runs $work holding the queue's lock. The lock frees itself after 5
     * seconds if a process dies while holding it.
     *
     * @template T
     *
     * @param  callable(): T  $work
     * @return T
     */
    private function locked(callable $work): mixed
    {
        return $this->cache->lock('rc:lock', 5)->block(3, $work);
    }
}
