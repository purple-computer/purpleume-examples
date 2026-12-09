<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The calls, the blocks and the webhook event ids, kept in Laravel's cache.
 *
 * Keys, all under "dc:":
 *   dc:c:<id>        a call (see Call), kept for two hours so that it can still be reported
 *   dc:u:<user>      the id of the user's latest call
 *   dc:b:<a>|<b>     <a> blocked <b>: the two cannot call each other
 *   dc:e:<event id>  a webhook event that was handled
 *
 * Starting, answering and ending a call happen while holding one cache lock,
 * so two people calling each other at the same moment get one call, not two.
 * Use a cache store whose locks are shared by every server process: Redis
 * here (CACHE_STORE=redis).
 *
 * In your application this is the part of your backend that rings the other
 * person. Most apps already have a way to reach a user's phone or browser
 * (push notifications, Laravel Reverb); the page here asks once a second.
 */
class Calls
{
    /** How long a call rings before it counts as missed. */
    public const RING_SECONDS = 30;

    /** A person in a call who has not asked about it for this long has left. */
    public const GONE_SECONDS = 20;

    /** How long a call is kept, so that it can still be reported after it ended. */
    public const KEEP_SECONDS = 2 * 3600;

    /** A cache repository whose store has locks (Redis; array in the tests). */
    public function __construct(private Repository $cache, private string $roomPrefix = 'call')
    {
    }

    /**
     * Starts ringing $callee, unless one of the two is already in a call that
     * is not over, or one blocked the other.
     *
     * @return Call|string the new call, or "busy" or "blocked"
     */
    public function start(string $caller, string $callee): Call|string
    {
        if ($this->isBlocked($caller, $callee)) {
            return 'blocked';
        }

        return $this->locked(function () use ($caller, $callee) {
            foreach ([$caller, $callee] as $user) {
                $call = $this->latest($user);
                if ($call !== null && $call->state !== Call::ENDED) {
                    return 'busy';
                }
            }
            $now = self::now();
            // The room name: new for every call, and made by the server.
            $call = new Call("{$this->roomPrefix}-".Str::uuid(), $caller, $callee, Call::RINGING, $now, $now);
            $this->save($call);
            $this->cache->put("dc:u:{$caller}", $call->id, self::KEEP_SECONDS);
            $this->cache->put("dc:u:{$callee}", $call->id, self::KEEP_SECONDS);

            return $call;
        });
    }

    /**
     * The user's latest call (also for a while after it ended, so that the
     * page can say why), and a note that the user is still there.
     */
    public function poll(string $user): ?Call
    {
        return $this->locked(function () use ($user) {
            $call = $this->latest($user);
            if ($call === null || $call->state === Call::ENDED) {
                return $call;
            }
            if ($call->caller === $user) {
                $call->callerSeen = self::now();
            } else {
                $call->calleeSeen = self::now();
            }
            $this->save($call);

            return $call;
        });
    }

    public function get(string $id): ?Call
    {
        return $this->read($id);
    }

    /** The person called answers. Null unless the call was ringing for them. */
    public function accept(string $id, string $user): ?Call
    {
        return $this->locked(function () use ($id, $user) {
            $call = $this->read($id);
            if ($call === null || $call->state !== Call::RINGING || $call->callee !== $user) {
                return null;
            }
            $call->state = Call::ACTIVE;
            $call->calleeSeen = self::now();
            $this->save($call);

            return $call;
        });
    }

    /** Ends the call, unless it has ended already. Returns it as it is now. */
    public function end(string $id, string $reason, ?string $by): ?Call
    {
        return $this->locked(function () use ($id, $reason, $by) {
            $call = $this->read($id);
            if ($call !== null && $call->state !== Call::ENDED) {
                $call->state = Call::ENDED;
                $call->reason = $reason;
                $call->endedBy = $by;
                $this->save($call);
            }

            return $call;
        });
    }

    /** Keeps $blocker and $blocked from calling each other. */
    public function block(string $blocker, string $blocked, int $seconds): void
    {
        $this->cache->put("dc:b:{$blocker}|{$blocked}", true, $seconds);
    }

    public function isBlocked(string $a, string $b): bool
    {
        return $this->cache->has("dc:b:{$a}|{$b}") || $this->cache->has("dc:b:{$b}|{$a}");
    }

    /** True the first time a webhook event id is seen within a day. */
    public function once(string $eventId): bool
    {
        return $this->cache->add("dc:e:{$eventId}", true, 24 * 3600);
    }

    /** Forgets an event id of once(), so that the next delivery is handled again. */
    public function forget(string $eventId): void
    {
        $this->cache->forget("dc:e:{$eventId}");
    }

    private function latest(string $user): ?Call
    {
        $id = $this->cache->get("dc:u:{$user}");

        return is_string($id) ? $this->read($id) : null;
    }

    /** The call, ended first if it has run out (see Call::expiry). */
    private function read(string $id): ?Call
    {
        $stored = $this->cache->get("dc:c:{$id}");
        if (! is_array($stored)) {
            return null;
        }
        $call = Call::fromArray($stored);
        if (($reason = $call->expiry(self::now())) !== null) {
            $call->state = Call::ENDED;
            $call->reason = $reason;
            $this->save($call);
        }

        return $call;
    }

    private function save(Call $call): void
    {
        $ttl = max(1, self::KEEP_SECONDS - intdiv(self::now() - $call->created, 1000));
        $this->cache->put("dc:c:{$call->id}", $call->toArray(), $ttl);
    }

    /**
     * @template T
     *
     * @param  callable(): T  $run
     * @return T
     *
     * @throws \Illuminate\Contracts\Cache\LockTimeoutException when the calls stay locked for 3 seconds
     */
    private function locked(callable $run): mixed
    {
        return $this->cache->lock('dc:lock', 5)->block(3, $run);
    }

    private static function now(): int
    {
        return (int) now()->getTimestampMs();
    }
}
