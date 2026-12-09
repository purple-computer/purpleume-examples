<?php

namespace App\Services;

/**
 * The rules of a paid reading, without any I/O, so that they can be tested:
 * who was in the room when (from purpleUMe's participant webhooks), how many
 * minutes that makes, and what to do with a reading next.
 *
 * A presence is one connection of one participant, as the webhooks told it:
 * ['sid' => ..., 'identity' => 'reader'|'client', 'joinedAt' => ms,
 * 'leftAt' => ms, 'joinedHint' => ms]. A participant who reconnects gets a
 * new sid. Every field is set by one kind of event only, so events can
 * arrive in any order and twice without one undoing another.
 *
 * Times are milliseconds since 1970 (UTC). Amounts are in the smallest unit
 * of the currency (cents).
 */
final class Billing
{
    /** The first seconds together are free: time to check the picture and sound. */
    public const FREE_SECONDS = 30;

    /** A reading ends this long after the room emptied, unless someone comes back. */
    public const EMPTY_END_MS = 2 * 60_000;

    /** An authorized reading that nobody joined is released after this. */
    public const NO_SHOW_MS = 60 * 60_000;

    /** On top of the minutes bought: the longest a reading can stay open. */
    public const OVERTIME_MS = 30 * 60_000;

    /**
     * After a reading ends, the server waits this long for the last
     * participant.left events before it charges, unless they are all in.
     */
    public const SETTLE_WAIT_MS = 60_000;

    /** The longest reading a client can buy at once, in minutes. */
    public const MINUTE_CHOICES = [10, 20, 30];

    /**
     * The fields one participant.joined or participant.left event sets.
     * Applying the same event twice sets the same values.
     *
     * @param  int  $created  the event's `created`, in Unix seconds
     */
    public static function presenceUpdate(string $type, int $created, string $sid, string $identity, int|float|null $durationSeconds = null): array
    {
        $at = $created * 1000;
        if ($type === 'participant.joined') {
            return ['sid' => $sid, 'identity' => $identity, 'joinedAt' => $at];
        }
        $update = ['sid' => $sid, 'identity' => $identity, 'leftAt' => $at];
        if ($durationSeconds !== null && $durationSeconds >= 0) {
            // Deliveries are not ordered: until participant.joined arrives,
            // the join time is the leave time minus the duration.
            $update['joinedHint'] = $at - (int) round($durationSeconds * 1000);
        }

        return $update;
    }

    /**
     * The times $role was in the room, until $cut, merged: two connections
     * of the same person at once (a second tab, a reconnect) count once. A
     * connection that has not left yet counts until $cut.
     *
     * @return list<array{int, int}>
     */
    public static function presentIntervals(array $presences, string $role, int $cut): array
    {
        $raw = [];
        foreach ($presences as $p) {
            if ($p['identity'] !== $role) {
                continue;
            }
            $start = $p['joinedAt'] ?? $p['joinedHint'] ?? null;
            if ($start === null) {
                continue;
            }
            $end = min($p['leftAt'] ?? $cut, $cut);
            if ($end > $start) {
                $raw[] = [$start, $end];
            }
        }
        usort($raw, fn ($a, $b) => $a[0] <=> $b[0]);
        $merged = [];
        foreach ($raw as [$s, $e]) {
            $last = count($merged) - 1;
            if ($last >= 0 && $s <= $merged[$last][1]) {
                $merged[$last][1] = max($merged[$last][1], $e);
            } else {
                $merged[] = [$s, $e];
            }
        }

        return $merged;
    }

    /** Seconds during which the reader and the client were both in the room, until $cut. */
    public static function togetherSeconds(array $presences, int $cut): int
    {
        $a = self::presentIntervals($presences, 'reader', $cut);
        $b = self::presentIntervals($presences, 'client', $cut);
        $ms = 0;
        $i = $j = 0;
        while ($i < count($a) && $j < count($b)) {
            $start = max($a[$i][0], $b[$j][0]);
            $end = min($a[$i][1], $b[$j][1]);
            if ($end > $start) {
                $ms += $end - $start;
            }
            if ($a[$i][1] < $b[$j][1]) {
                $i++;
            } else {
                $j++;
            }
        }

        return intdiv($ms, 1000);
    }

    /** True when every connection that joined has also left. */
    public static function everyoneLeft(array $presences): bool
    {
        if ($presences === []) {
            return false;
        }
        foreach ($presences as $p) {
            if (! isset($p['leftAt'])) {
                return false;
            }
        }

        return true;
    }

    /**
     * The minutes to charge for $seconds together: every minute that was
     * started, once past FREE_SECONDS, and never more than the client
     * authorized. 0-29 s: 0, 30-60 s: 1, 61-120 s: 2, ...
     */
    public static function billableMinutes(int $seconds, int $maxMinutes): int
    {
        if ($seconds < self::FREE_SECONDS) {
            return 0;
        }

        return min((int) ceil($seconds / 60), $maxMinutes);
    }

    /**
     * What to do with a reading now:
     *   ['kind' => 'none']
     *   ['kind' => 'end', 'reason' => ..., 'closeRoom' => bool]
     *   ['kind' => 'settle', 'minutes' => int, 'amount' => int]  (0 minutes: release the hold)
     */
    public static function decide(array $reading, array $presences, int $now): array
    {
        if ($reading['status'] !== 'authorized' || $reading['authorizedAt'] === null) {
            return ['kind' => 'none'];
        }

        if ($reading['endedAt'] === null) {
            if (self::togetherSeconds($presences, $now) >= $reading['maxMinutes'] * 60) {
                return ['kind' => 'end', 'reason' => 'limit', 'closeRoom' => true];
            }
            if ($presences === []) {
                return $now - $reading['authorizedAt'] >= self::NO_SHOW_MS
                    ? ['kind' => 'end', 'reason' => 'no_show', 'closeRoom' => false]
                    : ['kind' => 'none'];
            }
            if (self::everyoneLeft($presences) && $now - max(array_column($presences, 'leftAt')) >= self::EMPTY_END_MS) {
                return ['kind' => 'end', 'reason' => 'empty', 'closeRoom' => false];
            }
            if ($now - $reading['authorizedAt'] >= $reading['maxMinutes'] * 60_000 + self::OVERTIME_MS) {
                return ['kind' => 'end', 'reason' => 'overtime', 'closeRoom' => true];
            }

            return ['kind' => 'none'];
        }

        if (! self::everyoneLeft($presences) && $presences !== [] && $now - $reading['endedAt'] < self::SETTLE_WAIT_MS) {
            return ['kind' => 'none'];
        }
        // Nothing after the end counts: the room was closed then, and no new
        // token is given for an ended reading.
        $minutes = $reading['billedMinutes'] ?? self::billableMinutes(self::togetherSeconds($presences, $reading['endedAt']), $reading['maxMinutes']);

        return ['kind' => 'settle', 'minutes' => $minutes, 'amount' => $minutes * $reading['pricePerMinute']];
    }

    /** Whether a participant of this reading may get a token now: ok, not_authorized or ended. */
    public static function joinDecision(array $reading): string
    {
        if ($reading['status'] === 'pending' || $reading['status'] === 'expired') {
            return 'not_authorized';
        }
        if ($reading['status'] !== 'authorized' || $reading['endedAt'] !== null) {
            return 'ended';
        }

        return 'ok';
    }

    /** PRICE_PER_MINUTE as a number, or the message that says what is wrong with it. */
    public static function parsePrice(mixed $value): int|string
    {
        $value = trim((string) $value);
        if ($value === '') {
            return 'Set PRICE_PER_MINUTE in .env (see .env.example).';
        }
        if (preg_match('/^\d{1,6}$/', $value) !== 1 || (int) $value < 1 || (int) $value > 100_000) {
            return 'PRICE_PER_MINUTE must be a whole number from 1 to 100000, in the smallest unit of the currency (cents).';
        }

        return (int) $value;
    }
}
