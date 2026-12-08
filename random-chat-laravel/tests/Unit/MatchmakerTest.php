<?php

namespace Tests\Unit;

use App\Services\Call;
use App\Services\Matchmaker;
use App\Services\MatchResult;
use App\Services\Visitors;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Support\Sleep;
use Tests\TestCase;

/** The queue on the array cache store, which has locks too. */
class MatchmakerTest extends TestCase
{
    private Matchmaker $m;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeSecond();
        $this->m = $this->app->make(Matchmaker::class);
    }

    private function peerOf(MatchResult $r): ?string
    {
        return $r->isMatched() ? $r->peer : null;
    }

    public function test_the_first_person_waits_the_second_is_paired_with_them_both_see_the_same_room(): void
    {
        $this->assertEquals(MatchResult::waiting(), $this->m->match('a', '1.1.1.1'));
        $b = $this->m->match('b', '2.2.2.2');
        $this->assertSame('a', $this->peerOf($b));
        $this->assertMatchesRegularExpression('/^random-[0-9a-f-]{36}$/', $b->room);
        $this->assertEquals(MatchResult::matched($b->room, 'b'), $this->m->match('a', '1.1.1.1'));
        $this->assertEquals(new Call($b->room, 'b', '2.2.2.2', '1.1.1.1'), $this->m->call('a'));
        $this->assertEquals(new Call($b->room, 'a', '1.1.1.1', '2.2.2.2'), $this->m->call('b'));
    }

    public function test_four_people_make_two_pairs_in_the_order_they_came_and_nobody_is_in_two_rooms(): void
    {
        $this->m->match('a', '');
        $b = $this->m->match('b', '');
        $this->m->match('c', '');
        $d = $this->m->match('d', '');
        $this->assertSame('a', $this->peerOf($b));
        $this->assertSame('c', $this->peerOf($d));
        $this->assertNotSame($this->m->call('a')->room, $this->m->call('c')->room);
    }

    public function test_an_odd_third_person_waits_until_someone_else_comes(): void
    {
        $this->m->match('a', '');
        $this->m->match('b', '');
        $this->assertEquals(MatchResult::waiting(), $this->m->match('c', ''));
        $this->assertEquals(MatchResult::waiting(), $this->m->match('c', ''));
        $this->assertSame('c', $this->peerOf($this->m->match('d', '')));
    }

    public function test_after_next_the_two_are_not_paired_again_at_once_but_each_meets_someone_new(): void
    {
        $this->m->match('a', '');
        $this->m->match('b', '');
        // Both press Next (or one leaves and the other follows).
        $this->m->leave('a');
        $this->m->leave('b');
        $this->assertEquals(MatchResult::waiting(), $this->m->match('a', ''));
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
        $this->assertSame('a', $this->peerOf($this->m->match('x', '')));
        $this->assertSame('b', $this->peerOf($this->m->match('y', '')));
    }

    public function test_the_same_two_can_meet_again_once_the_recent_window_is_over(): void
    {
        $this->m->match('a', '');
        $this->m->match('b', '');
        $this->m->leave('a');
        $this->m->leave('b');
        $this->travel(Matchmaker::RECENT_SECONDS + 1)->seconds();
        $this->m->match('a', '');
        $this->assertSame('a', $this->peerOf($this->m->match('b', '')));
    }

    public function test_someone_who_stopped_asking_is_not_paired_they_closed_the_page(): void
    {
        $this->m->match('gone', '');
        $this->travel(Matchmaker::WAITING_TTL_SECONDS + 1)->seconds();
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
    }

    public function test_leaving_takes_a_person_out_of_the_queue(): void
    {
        $this->m->match('a', '');
        $this->m->leave('a');
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
    }

    public function test_a_banned_identity_or_ip_address_is_refused_and_the_ban_ends(): void
    {
        $this->m->ban('a', '9.9.9.9', 60);
        $this->assertEquals(MatchResult::banned(), $this->m->match('a', '1.1.1.1'));
        $this->assertEquals(MatchResult::banned(), $this->m->match('other-id', '9.9.9.9'));
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
        $this->travel(61)->seconds();
        // b stopped asking for 61 s, so it asks again and waits; then a is let in.
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
        $this->assertSame('b', $this->peerOf($this->m->match('a', '1.1.1.1')));
    }

    public function test_an_unknown_ip_address_is_never_banned_for_everyone(): void
    {
        $this->m->ban('a', '', 60);
        $this->assertEquals(MatchResult::waiting(), $this->m->match('b', ''));
    }

    public function test_while_another_request_holds_the_queue_a_match_waits_for_it_instead_of_reading_a_stale_queue(): void
    {
        // The waiting passes on the test clock, not in real time.
        Sleep::fake(syncWithCarbon: true);
        $this->m->match('a', '');
        $lock = cache()->lock('rc:lock', 5);
        $this->assertTrue($lock->get());
        try {
            $this->m->match('b', '');
            $this->fail('match() must not run while the queue is locked');
        } catch (LockTimeoutException) {
            // The controller answers 503 and the page asks again.
        } finally {
            $lock->release();
        }
        $this->assertSame('a', $this->peerOf($this->m->match('b', '')));
    }

    public function test_loopback_addresses_are_not_used_for_bans_or_limits(): void
    {
        foreach (['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1'] as $ip) {
            $this->assertTrue(Visitors::isLoopback($ip), $ip);
        }
        foreach (['', '10.0.0.1', '203.0.113.7', '2001:db8::1', '::ffff:203.0.113.7', '1127.0.0.1'] as $ip) {
            $this->assertFalse(Visitors::isLoopback($ip), $ip);
        }
    }
}
