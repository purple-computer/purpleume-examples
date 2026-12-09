<?php

namespace Tests\Unit;

use App\Services\Billing;
use PHPUnit\Framework\TestCase;

class BillingTest extends TestCase
{
    private const T = 1_800_000_000_000; // a moment, in milliseconds

    private static function joined(string $who, string $sid, int $s): array
    {
        return Billing::presenceUpdate('participant.joined', intdiv(self::T, 1000) + $s, $sid, $who);
    }

    private static function left(string $who, string $sid, int $s, ?int $duration = null): array
    {
        return Billing::presenceUpdate('participant.left', intdiv(self::T, 1000) + $s, $sid, $who, $duration);
    }

    /** Merges updates per sid, as the store does. */
    private static function merge(array ...$updates): array
    {
        $all = [];
        foreach ($updates as $u) {
            $all[$u['sid']] = [...($all[$u['sid']] ?? []), ...$u];
        }

        return array_values($all);
    }

    public function test_time_together_is_the_overlap_of_the_two(): void
    {
        $p = self::merge(self::joined('reader', 'r1', 0), self::joined('client', 'c1', 20), self::left('client', 'c1', 200), self::left('reader', 'r1', 300));
        $this->assertSame(180, Billing::togetherSeconds($p, self::T + 1_000_000));
    }

    public function test_order_and_repeats_do_not_change_the_result(): void
    {
        $events = [self::joined('reader', 'r1', 0), self::joined('client', 'c1', 20), self::left('client', 'c1', 200, 180), self::left('reader', 'r1', 300, 300)];
        $expected = Billing::togetherSeconds(self::merge(...$events), self::T + 1_000_000);
        $this->assertSame($expected, Billing::togetherSeconds(self::merge(...array_reverse($events)), self::T + 1_000_000));
        $this->assertSame($expected, Billing::togetherSeconds(self::merge(...$events, ...$events), self::T + 1_000_000));
    }

    public function test_a_left_without_its_joined_uses_the_duration(): void
    {
        $p = self::merge(self::joined('reader', 'r1', 0), self::left('client', 'c1', 200, 100));
        $this->assertSame(100, Billing::togetherSeconds($p, self::T + 1_000_000));
    }

    public function test_two_connections_of_the_same_person_count_once(): void
    {
        $p = self::merge(
            self::joined('reader', 'r1', 0),
            self::joined('client', 'c1', 0),
            self::joined('client', 'c2', 50), // a second tab
            self::left('client', 'c1', 100),
            self::left('client', 'c2', 120),
            self::left('reader', 'r1', 300),
        );
        $this->assertSame(120, Billing::togetherSeconds($p, self::T + 1_000_000));
    }

    public function test_a_connection_still_in_the_room_counts_until_now(): void
    {
        $p = self::merge(self::joined('reader', 'r1', 0), self::joined('client', 'c1', 10));
        $this->assertSame(50, Billing::togetherSeconds($p, self::T + 60_000));
    }

    public function test_minutes_free_seconds_rounding_and_cap(): void
    {
        $this->assertSame(0, Billing::billableMinutes(29, 10));
        $this->assertSame(1, Billing::billableMinutes(30, 10));
        $this->assertSame(1, Billing::billableMinutes(60, 10));
        $this->assertSame(2, Billing::billableMinutes(61, 10));
        $this->assertSame(10, Billing::billableMinutes(3600, 10));
    }

    private static function reading(array $over = []): array
    {
        return [...['status' => 'authorized', 'maxMinutes' => 10, 'pricePerMinute' => 150, 'authorizedAt' => self::T, 'endedAt' => null, 'billedMinutes' => null], ...$over];
    }

    public function test_when_a_reading_ends(): void
    {
        $this->assertSame(['kind' => 'none'], Billing::decide(self::reading(), [], self::T + 60_000));
        $this->assertSame('no_show', Billing::decide(self::reading(), [], self::T + Billing::NO_SHOW_MS)['reason']);

        $both = self::merge(self::joined('reader', 'r1', 0), self::joined('client', 'c1', 0));
        $this->assertSame(['kind' => 'end', 'reason' => 'limit', 'closeRoom' => true], Billing::decide(self::reading(), $both, self::T + 600_000));

        $gone = self::merge(self::joined('reader', 'r1', 0), self::left('reader', 'r1', 60));
        $this->assertSame(['kind' => 'none'], Billing::decide(self::reading(), $gone, self::T + 60_000 + Billing::EMPTY_END_MS - 1));
        $this->assertSame('empty', Billing::decide(self::reading(), $gone, self::T + 60_000 + Billing::EMPTY_END_MS)['reason']);

        $alone = self::merge(self::joined('reader', 'r1', 0));
        $this->assertSame('overtime', Billing::decide(self::reading(), $alone, self::T + 600_000 + Billing::OVERTIME_MS)['reason']);
    }

    public function test_when_an_ended_reading_is_charged(): void
    {
        $ended = self::reading(['endedAt' => self::T + 200_000]);
        $stillIn = self::merge(self::joined('reader', 'r1', 0), self::joined('client', 'c1', 0), self::left('client', 'c1', 200));
        // Waits for the reader's participant.left, at most SETTLE_WAIT_MS.
        $this->assertSame(['kind' => 'none'], Billing::decide($ended, $stillIn, self::T + 200_000 + 1000));
        $this->assertSame(['kind' => 'settle', 'minutes' => 4, 'amount' => 600], Billing::decide($ended, $stillIn, self::T + 200_000 + Billing::SETTLE_WAIT_MS));

        // Time after the end does not count.
        $all = self::merge(...[...$stillIn, self::left('reader', 'r1', 500)]);
        $this->assertSame(['kind' => 'settle', 'minutes' => 4, 'amount' => 600], Billing::decide($ended, $all, self::T + 500_000));

        // Minutes decided before are kept.
        $this->assertSame(['kind' => 'settle', 'minutes' => 2, 'amount' => 300], Billing::decide([...$ended, 'billedMinutes' => 2], $all, self::T + 500_000));
    }

    public function test_who_may_join(): void
    {
        $this->assertSame('not_authorized', Billing::joinDecision(['status' => 'pending', 'endedAt' => null]));
        $this->assertSame('ok', Billing::joinDecision(['status' => 'authorized', 'endedAt' => null]));
        $this->assertSame('ended', Billing::joinDecision(['status' => 'authorized', 'endedAt' => 1]));
        $this->assertSame('ended', Billing::joinDecision(['status' => 'charged', 'endedAt' => 1]));
    }

    public function test_the_price_setting(): void
    {
        $this->assertSame(150, Billing::parsePrice('150'));
        $this->assertIsString(Billing::parsePrice(''));
        $this->assertIsString(Billing::parsePrice('1.5'));
        $this->assertIsString(Billing::parsePrice('0'));
    }
}
