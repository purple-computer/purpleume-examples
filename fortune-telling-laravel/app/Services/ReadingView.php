<?php

namespace App\Services;

/** What the pages are told about a reading. */
final class ReadingView
{
    /** The reading page, for either side. */
    public static function page(array $r, array $presences, string $role, int $now): array
    {
        $seconds = Billing::togetherSeconds($presences, $r['endedAt'] ?? $now);
        $inRoom = [];
        foreach (['reader', 'client'] as $who) {
            foreach ($presences as $p) {
                if ($p['identity'] === $who && ! isset($p['leftAt']) && ($p['joinedAt'] ?? 0) <= $now) {
                    $inRoom[] = $who;
                    break;
                }
            }
        }

        return [
            'id' => $r['id'],
            'status' => $r['status'],
            'clientName' => $r['clientName'],
            'maxMinutes' => $r['maxMinutes'],
            'pricePerMinute' => $r['pricePerMinute'],
            'currency' => $r['currency'],
            // As the webhooks told it so far.
            'togetherSeconds' => $seconds,
            'minutesSoFar' => Billing::billableMinutes($seconds, $r['maxMinutes']),
            'ended' => self::ended($r),
            'endReason' => $r['endReason'],
            'billedMinutes' => $r['billedMinutes'],
            'amount' => $r['amount'],
            'inRoom' => $r['endedAt'] === null ? $inRoom : [],
            // For a client whose payment is not finished: back to Stripe Checkout.
            'checkoutUrl' => $role === 'client' && $r['status'] === 'pending' ? $r['checkoutUrl'] : null,
            'now' => $now,
        ];
    }

    /** A reading in the reader's list. */
    public static function listItem(array $r): array
    {
        return [
            'id' => $r['id'],
            'status' => $r['status'],
            'clientName' => $r['clientName'],
            'maxMinutes' => $r['maxMinutes'],
            'createdAt' => $r['createdAt'],
            'ended' => self::ended($r),
            'billedMinutes' => $r['billedMinutes'],
        ];
    }

    private static function ended(array $r): bool
    {
        return $r['endedAt'] !== null || ! in_array($r['status'], ['pending', 'authorized'], true);
    }
}
