<?php

namespace App\Services;

/**
 * The rules of the service. Times are milliseconds since 1970 (UTC); prices
 * are in cents.
 */
final class Rules
{
    /** People can join this long before the start, to check their camera. */
    public const JOIN_EARLY_MS = 5 * 60_000;

    /** A token is for joining: ten minutes, or less near the end of the slot. */
    public const TOKEN_TTL_SECONDS = 600;

    /** The shortest token purpleUMe accepts. */
    public const MIN_TOKEN_TTL_SECONDS = 60;

    /**
     * The Checkout Session expires after 30 minutes (the shortest Stripe
     * allows). The slot is held a minute longer, so nobody else can take it
     * while the first client can still pay.
     */
    public const CHECKOUT_EXPIRES_SECONDS = 30 * 60;

    public const HOLD_MS = (self::CHECKOUT_EXPIRES_SECONDS + 60) * 1000;

    public const MIN_MINUTES = 15;

    public const MAX_MINUTES = 120;

    /** Stripe's minimum for USD is 50 cents. */
    public const MIN_PRICE = 50;

    public const MAX_PRICE = 100_000;

    /** Slots can be published up to this far ahead. */
    public const MAX_AHEAD_MS = 90 * 24 * 3600_000;

    public static function now(): int
    {
        return now()->getTimestampMs();
    }

    /** Checks a slot the consultant wants to publish. Returns an error message, or null. */
    public static function slotError(int $start, int $minutes, int $price, int $now): ?string
    {
        if ($start <= $now) {
            return 'The start must be in the future.';
        }
        if ($start > $now + self::MAX_AHEAD_MS) {
            return 'The start must be within 90 days.';
        }
        if ($minutes < self::MIN_MINUTES || $minutes > self::MAX_MINUTES) {
            return 'The length must be '.self::MIN_MINUTES.' to '.self::MAX_MINUTES.' minutes.';
        }
        if ($price < self::MIN_PRICE || $price > self::MAX_PRICE) {
            return 'The price must be from 0.50 to 1,000.00.';
        }

        return null;
    }

    /**
     * Whether a participant of this booking may get a token now, and for how
     * long. Only a paid booking, only from JOIN_EARLY_MS before the start
     * until the end. The token never outlives the slot: whoever leaves after
     * the end cannot come back with it.
     *
     * @return array{ok: true, ttl: int}|array{ok: false, status: int, error: string}
     */
    public static function tokenDecision(array $booking, int $now): array
    {
        if ($booking['status'] !== 'paid') {
            return ['ok' => false, 'status' => 403, 'error' => 'not_paid'];
        }
        if ($now < $booking['start'] - self::JOIN_EARLY_MS) {
            return ['ok' => false, 'status' => 403, 'error' => 'too_early'];
        }
        $left = intdiv($booking['end'] - $now, 1000);
        if ($left < self::MIN_TOKEN_TTL_SECONDS) {
            return ['ok' => false, 'status' => 409, 'error' => 'ended'];
        }

        return ['ok' => true, 'ttl' => min(self::TOKEN_TTL_SECONDS, $left)];
    }

    /** True when the booking keeps its slot from anybody else. */
    public static function holdsSlot(?array $booking, int $now): bool
    {
        return $booking !== null && ($booking['status'] === 'paid' || ($booking['status'] === 'pending' && $booking['holdUntil'] > $now));
    }
}
