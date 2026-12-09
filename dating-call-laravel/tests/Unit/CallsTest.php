<?php

namespace Tests\Unit;

use App\Services\Call;
use App\Services\Calls;
use Tests\TestCase;

/** The calls in the cache (the array store here): ringing, answering, ending, blocks. */
class CallsTest extends TestCase
{
    private function calls(): Calls
    {
        return $this->app->make(Calls::class);
    }

    public function test_a_call_rings_for_the_person_called_and_only_they_can_answer(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->assertInstanceOf(Call::class, $call);
        $this->assertMatchesRegularExpression('/^call-[0-9a-f-]{36}$/', $call->id);
        $this->assertSame(Call::RINGING, $this->calls()->poll('sam')->state);

        $this->assertNull($this->calls()->accept($call->id, 'alex'));
        $this->assertSame(Call::ACTIVE, $this->calls()->accept($call->id, 'sam')->state);
        // Answering twice does nothing more.
        $this->assertNull($this->calls()->accept($call->id, 'sam'));
    }

    public function test_every_call_gets_a_new_room(): void
    {
        $first = $this->calls()->start('alex', 'sam');
        $this->calls()->end($first->id, 'canceled', 'alex');
        $second = $this->calls()->start('sam', 'alex');
        $this->assertNotSame($first->id, $second->id);
    }

    public function test_the_room_prefix_can_be_set(): void
    {
        $call = (new Calls(cache()->store(), 'e2e-dating'))->start('alex', 'sam');
        $this->assertStringStartsWith('e2e-dating-', $call->id);
    }

    public function test_nobody_answering_for_30_seconds_is_a_missed_call(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->travel(15)->seconds();
        $this->calls()->poll('alex');
        $this->travel(16)->seconds();
        $this->assertSame('missed', $this->calls()->get($call->id)->reason);
    }

    public function test_a_caller_who_closed_the_page_cancels_the_ringing(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->travel(Calls::GONE_SECONDS + 1)->seconds();
        $this->assertSame('canceled', $this->calls()->poll('sam')->reason);
        $this->assertSame(Call::ENDED, $this->calls()->get($call->id)->state);
    }

    public function test_a_call_where_one_person_stops_asking_ends_as_lost(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->calls()->accept($call->id, 'sam');
        for ($i = 0; $i < 3; $i++) {
            $this->travel(10)->seconds();
            $this->calls()->poll('alex');
        }
        $this->assertSame('lost', $this->calls()->get($call->id)->reason);
    }

    public function test_someone_in_a_call_is_busy(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->assertSame('busy', $this->calls()->start('sam', 'alex'));
        $this->calls()->end($call->id, 'declined', 'sam');
        $this->assertInstanceOf(Call::class, $this->calls()->start('sam', 'alex'));
    }

    public function test_a_block_works_both_ways_and_runs_out(): void
    {
        $this->calls()->block('alex', 'sam', 60);
        $this->assertSame('blocked', $this->calls()->start('alex', 'sam'));
        $this->assertSame('blocked', $this->calls()->start('sam', 'alex'));
        $this->travel(61)->seconds();
        $this->assertInstanceOf(Call::class, $this->calls()->start('sam', 'alex'));
    }

    public function test_ending_keeps_the_first_reason(): void
    {
        $call = $this->calls()->start('alex', 'sam');
        $this->calls()->accept($call->id, 'sam');
        $this->calls()->end($call->id, 'hung_up', 'sam');
        $ended = $this->calls()->end($call->id, 'reported', 'alex');
        $this->assertSame('hung_up', $ended->reason);
        $this->assertSame('sam', $ended->endedBy);
    }

    public function test_a_webhook_event_id_is_handled_once_unless_forgotten(): void
    {
        $this->assertTrue($this->calls()->once('evt_1'));
        $this->assertFalse($this->calls()->once('evt_1'));
        $this->calls()->forget('evt_1');
        $this->assertTrue($this->calls()->once('evt_1'));
    }
}
