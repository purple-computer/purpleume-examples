<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * Slots and bookings, kept in Laravel's cache as arrays (the cache
 * unserializes no classes).
 *
 * Keys, all under "pc:":
 *   pc:slots       every slot that has not ended long ago, by id
 *   pc:b:<id>      a booking
 *   pc:stripe:<id> a Stripe event id that was applied
 *
 * A booking is pending while the client is in Stripe Checkout and the slot is
 * held for them; paid when a verified Stripe webhook says so (nothing else
 * makes a booking paid); expired when the Checkout Session expired unpaid.
 *
 * Every change happens while holding one cache lock, so two clients can never
 * hold the same slot. Use a cache store whose locks every server process
 * shares: Redis here (CACHE_STORE=redis).
 */
class Bookings
{
    /** How long slots and bookings are kept after they end. */
    public const KEEP_MS = 7 * 24 * 3600_000;

    public function __construct(private Repository $cache)
    {
    }

    public static function isId(mixed $id): bool
    {
        return is_string($id) && Str::isUuid($id);
    }

    /** Adds a slot, unless it overlaps another one. */
    public function addSlot(int $start, int $minutes, int $price): ?array
    {
        return $this->locked(function () use ($start, $minutes, $price) {
            $slots = $this->allSlots();
            $slot = ['id' => (string) Str::uuid(), 'start' => $start, 'end' => $start + $minutes * 60_000, 'price' => $price, 'bookingId' => null];
            foreach ($slots as $other) {
                if ($slot['start'] < $other['end'] && $other['start'] < $slot['end']) {
                    return null;
                }
            }
            $slots[$slot['id']] = $slot;
            $this->saveSlots($slots);

            return $slot;
        });
    }

    /** Removes a slot that nobody holds or paid for: 'ok', 'missing' or 'booked'. */
    public function deleteSlot(string $id, int $now): string
    {
        return $this->locked(function () use ($id, $now) {
            $slots = $this->allSlots();
            if (! isset($slots[$id])) {
                return 'missing';
            }
            if (Rules::holdsSlot($this->bookingOf($slots[$id]), $now)) {
                return 'booked';
            }
            unset($slots[$id]);
            $this->saveSlots($slots);

            return 'ok';
        });
    }

    /** @return list<array{slot: array, booking: ?array}> slots that end after $from, earliest first */
    public function slots(int $from): array
    {
        $slots = array_filter($this->allSlots(), fn ($s) => $s['end'] > $from);
        usort($slots, fn ($a, $b) => $a['start'] <=> $b['start']);

        return array_map(fn ($s) => ['slot' => $s, 'booking' => $this->bookingOf($s)], $slots);
    }

    /** Holds a free slot for a new pending booking. Returns the booking, 'missing' or 'taken'. */
    public function hold(string $slotId, string $clientId, string $clientName, int $now): array|string
    {
        return $this->locked(function () use ($slotId, $clientId, $clientName, $now) {
            $slots = $this->allSlots();
            $slot = $slots[$slotId] ?? null;
            if ($slot === null || $slot['start'] <= $now) {
                return 'missing';
            }
            if (Rules::holdsSlot($this->bookingOf($slot), $now)) {
                return 'taken';
            }
            $booking = [
                'id' => (string) Str::uuid(),
                'slotId' => $slotId,
                'start' => $slot['start'],
                'end' => $slot['end'],
                'price' => $slot['price'],
                'status' => 'pending',
                'clientId' => $clientId,
                'clientName' => $clientName,
                'holdUntil' => $now + Rules::HOLD_MS,
                'checkoutSessionId' => null,
                'checkoutUrl' => null,
                // A new room for each booking, made by the server.
                'room' => 'consultation-'.Str::uuid(),
                'closed' => false,
            ];
            $this->save($booking);
            $slots[$slotId]['bookingId'] = $booking['id'];
            $this->saveSlots($slots);

            return $booking;
        });
    }

    public function setCheckout(string $bookingId, string $sessionId, string $url): void
    {
        $this->locked(function () use ($bookingId, $sessionId, $url) {
            if ($b = $this->booking($bookingId)) {
                $this->save([...$b, 'checkoutSessionId' => $sessionId, 'checkoutUrl' => $url]);
            }
        });
    }

    public function booking(string $id): ?array
    {
        $b = self::isId($id) ? $this->cache->get("pc:b:{$id}") : null;

        return is_array($b) ? $b : null;
    }

    /**
     * From the verified checkout.session.completed webhook only. Safe to call
     * twice. 'conflict' when someone else owns the slot by now (cannot happen
     * while the hold outlasts the Checkout Session; refund if it does).
     *
     * @return 'paid'|'already'|'missing'|'conflict'
     */
    public function markPaid(string $bookingId, ?string $sessionId, int $now): string
    {
        return $this->locked(function () use ($bookingId, $sessionId, $now) {
            $b = $this->booking($bookingId);
            if ($b === null || $sessionId === null || $b['checkoutSessionId'] !== $sessionId) {
                return 'missing';
            }
            if ($b['status'] === 'paid') {
                return 'already';
            }
            $slots = $this->allSlots();
            $slot = $slots[$b['slotId']] ?? null;
            $owner = $slot ? $this->bookingOf($slot) : null;
            if ($slot === null || ($owner !== null && $owner['id'] !== $b['id'] && Rules::holdsSlot($owner, $now))) {
                return 'conflict';
            }
            $this->save([...$b, 'status' => 'paid']);
            $slots[$b['slotId']]['bookingId'] = $b['id'];
            $this->saveSlots($slots);

            return 'paid';
        });
    }

    /** A pending booking whose Checkout Session expired (or was never created: null): the slot is free again. */
    public function release(string $bookingId, ?string $sessionId): void
    {
        $this->locked(function () use ($bookingId, $sessionId) {
            $b = $this->booking($bookingId);
            if ($b === null || $b['status'] !== 'pending' || $b['checkoutSessionId'] !== $sessionId) {
                return;
            }
            $this->save([...$b, 'status' => 'expired']);
            $slots = $this->allSlots();
            if (($slots[$b['slotId']]['bookingId'] ?? null) === $b['id']) {
                $slots[$b['slotId']]['bookingId'] = null;
                $this->saveSlots($slots);
            }
        });
    }

    /** @return list<array> paid bookings that have ended and whose room is not closed yet */
    public function dueToClose(int $now): array
    {
        $due = [];
        foreach ($this->allSlots() as $slot) {
            $b = $this->bookingOf($slot);
            if ($b !== null && $b['status'] === 'paid' && ! $b['closed'] && $b['end'] <= $now) {
                $due[] = $b;
            }
        }

        return $due;
    }

    public function markClosed(string $bookingId): void
    {
        $this->locked(function () use ($bookingId) {
            if ($b = $this->booking($bookingId)) {
                $this->save([...$b, 'closed' => true]);
            }
        });
    }

    /** Remembers a Stripe event id for a week. True when it was new. */
    public function firstTime(string $eventId): bool
    {
        return $this->cache->add("pc:stripe:{$eventId}", true, 7 * 24 * 3600);
    }

    public function forget(string $eventId): void
    {
        $this->cache->forget("pc:stripe:{$eventId}");
    }

    private function bookingOf(array $slot): ?array
    {
        return $slot['bookingId'] ? $this->booking($slot['bookingId']) : null;
    }

    /** @return array<string, array> */
    private function allSlots(): array
    {
        return $this->cache->get('pc:slots', []);
    }

    private function saveSlots(array $slots): void
    {
        // Slots that ended a week ago are dropped.
        $keep = Rules::now() - self::KEEP_MS;
        $this->cache->forever('pc:slots', array_filter($slots, fn ($s) => $s['end'] > $keep));
    }

    private function save(array $booking): void
    {
        $this->cache->put("pc:b:{$booking['id']}", $booking, intdiv(max(0, $booking['end'] - Rules::now()) + self::KEEP_MS, 1000));
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function locked(callable $fn): mixed
    {
        return $this->cache->lock('pc:lock', 5)->block(3, $fn);
    }
}
