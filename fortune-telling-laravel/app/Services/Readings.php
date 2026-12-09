<?php

namespace App\Services;

use Illuminate\Cache\Repository;
use Illuminate\Support\Str;

/**
 * Readings, the presences the webhooks reported and the reader's
 * availability, in Laravel's cache. Use Redis (CACHE_STORE=redis): its locks
 * are shared by every PHP worker and server, so of two requests that change
 * a reading at once, one waits for the other.
 *
 * A reading is an array. Its status:
 *   pending     the client is in Stripe Checkout
 *   authorized  Stripe holds the most the reading can cost (a verified webhook said so)
 *   settling    the charge is being sent to Stripe
 *   charged     the minutes were captured
 *   released    nothing to charge, the hold was cancelled
 *   expired     Checkout expired without payment
 */
class Readings
{
    /** Readings are kept this long, then the cache forgets them. */
    private const KEEP_SECONDS = 60 * 24 * 3600;

    public function __construct(private Repository $cache)
    {
    }

    public static function newId(): string
    {
        return (string) Str::uuid();
    }

    /** The room of a reading. The webhook finds the reading from the room name. */
    public static function roomOf(string $id): string
    {
        return "reading-{$id}";
    }

    public static function idOfRoom(string $room): ?string
    {
        return preg_match('/^reading-([0-9a-f-]{36})$/', $room, $m) === 1 ? $m[1] : null;
    }

    public static function isId(mixed $id): bool
    {
        return is_string($id) && preg_match('/^[0-9a-f-]{36}$/', $id) === 1;
    }

    public function create(array $reading): void
    {
        $this->put($reading);
        $this->index(function (array $ids) use ($reading) {
            array_unshift($ids['recent'], $reading['id']);
            $ids['recent'] = array_slice($ids['recent'], 0, 100);

            return $ids;
        });
    }

    public function get(string $id): ?array
    {
        return $this->cache->get("ft:reading:{$id}");
    }

    /** The newest readings, for the reader's page. */
    public function recent(int $limit): array
    {
        return array_values(array_filter(array_map(fn ($id) => $this->get($id), array_slice($this->ids()['recent'], 0, $limit))));
    }

    /** Readings that are authorized or settling: the ones the sweep looks at. */
    public function active(): array
    {
        return array_values(array_filter(array_map(fn ($id) => $this->get($id), $this->ids()['active'])));
    }

    public function setCheckout(string $id, string $sessionId, string $url): void
    {
        $this->change($id, fn ($r) => [...$r, 'checkoutSessionId' => $sessionId, 'checkoutUrl' => $url]);
    }

    /**
     * pending -> authorized, from the verified Stripe webhook only. Safe to
     * call twice. Returns authorized, already or missing.
     */
    public function authorize(string $id, string $paymentIntentId, int $now): string
    {
        $result = 'missing';
        $this->change($id, function ($r) use ($paymentIntentId, $now, &$result) {
            if ($r['status'] !== 'pending') {
                $result = $r['paymentIntentId'] === $paymentIntentId ? 'already' : 'missing';

                return null;
            }
            $result = 'authorized';

            return [...$r, 'status' => 'authorized', 'paymentIntentId' => $paymentIntentId, 'authorizedAt' => $now];
        });

        return $result;
    }

    /** pending -> expired, when its Checkout Session expired. */
    public function expire(string $id, string $sessionId): void
    {
        $this->change($id, fn ($r) => $r['status'] === 'pending' && $r['checkoutSessionId'] === $sessionId ? [...$r, 'status' => 'expired'] : null);
    }

    /** Sets the end of an authorized reading, once. False when it had ended already. */
    public function end(string $id, string $reason, int $now): bool
    {
        $done = false;
        $this->change($id, function ($r) use ($reason, $now, &$done) {
            if ($r['status'] !== 'authorized' || $r['endedAt'] !== null) {
                return null;
            }
            $done = true;

            return [...$r, 'endedAt' => $now, 'endReason' => $reason];
        });

        return $done;
    }

    /**
     * authorized and ended -> settling, with the minutes to charge, in one
     * step: of two callers at once, one gets the reading, the other null. A
     * reading whose minutes were set before keeps them.
     */
    public function claimSettle(string $id, int $minutes): ?array
    {
        $claimed = null;
        $this->change($id, function ($r) use ($minutes, &$claimed) {
            if ($r['status'] !== 'authorized' || $r['endedAt'] === null) {
                return null;
            }

            return $claimed = [...$r, 'status' => 'settling', 'billedMinutes' => $r['billedMinutes'] ?? $minutes];
        });

        return $claimed;
    }

    /** settling -> charged or released. */
    public function settled(string $id, string $status, int $amount): void
    {
        $this->change($id, fn ($r) => $r['status'] === 'settling' ? [...$r, 'status' => $status, 'amount' => $amount] : null);
    }

    /** settling -> authorized again, so that the next sweep tries again. */
    public function settleFailed(string $id): void
    {
        $this->change($id, fn ($r) => $r['status'] === 'settling' ? [...$r, 'status' => 'authorized'] : null);
    }

    /** Merges one webhook's fields into a connection of the reading's room. */
    public function addPresence(string $id, array $update): void
    {
        $this->locked("ft:lock:{$id}", function () use ($id, $update) {
            $all = $this->cache->get("ft:presence:{$id}", []);
            $all[$update['sid']] = [...($all[$update['sid']] ?? []), ...$update];
            $this->cache->put("ft:presence:{$id}", $all, self::KEEP_SECONDS);
        });
    }

    public function presences(string $id): array
    {
        return array_values($this->cache->get("ft:presence:{$id}", []));
    }

    /** The reader's page says "I am here" every 10 seconds; 0 means away. */
    public function readerHeartbeat(int $until): void
    {
        $this->cache->forever('ft:reader-until', $until);
    }

    public function readerAvailableUntil(): int
    {
        return (int) $this->cache->get('ft:reader-until', 0);
    }

    /** True when $key was remembered and has not expired. */
    public function seen(string $key): bool
    {
        return $this->cache->has("ft:seen:{$key}");
    }

    /** Remembers $key for $seconds: a webhook delivery that arrives again is skipped. */
    public function remember(string $key, int $seconds): void
    {
        $this->cache->put("ft:seen:{$key}", 1, $seconds);
    }

    /** True at most once every $seconds, whoever asks. */
    public function every(string $key, int $seconds): bool
    {
        return $this->cache->add("ft:every:{$key}", 1, $seconds);
    }

    /** Applies $change to the reading under its lock. $change returns the new reading, or null to leave it. */
    private function change(string $id, callable $change): void
    {
        $this->locked("ft:lock:{$id}", function () use ($id, $change) {
            $r = $this->get($id);
            if ($r === null) {
                return;
            }
            $next = $change($r);
            if ($next === null) {
                return;
            }
            $this->put($next);
            $wasActive = in_array($r['status'], ['authorized', 'settling'], true);
            $isActive = in_array($next['status'], ['authorized', 'settling'], true);
            if ($wasActive !== $isActive) {
                $this->index(function (array $ids) use ($id, $isActive) {
                    $ids['active'] = array_values(array_diff($ids['active'], [$id]));
                    if ($isActive) {
                        $ids['active'][] = $id;
                    }

                    return $ids;
                });
            }
        });
    }

    private function put(array $reading): void
    {
        $this->cache->put("ft:reading:{$reading['id']}", $reading, self::KEEP_SECONDS);
    }

    /** @return array{recent: list<string>, active: list<string>} */
    private function ids(): array
    {
        return $this->cache->get('ft:ids', ['recent' => [], 'active' => []]);
    }

    private function index(callable $change): void
    {
        $this->locked('ft:lock:ids', fn () => $this->cache->forever('ft:ids', $change($this->ids())));
    }

    private function locked(string $name, callable $run): void
    {
        // Waits up to 5 seconds for another request that holds the lock.
        $this->cache->lock($name, 10)->block(5, $run);
    }
}
