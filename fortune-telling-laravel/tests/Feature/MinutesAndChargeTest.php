<?php

namespace Tests\Feature;

use App\Services\Billing;
use App\Services\Readings;
use App\Services\Sweeper;
use Tests\TestCase;

class MinutesAndChargeTest extends TestCase
{
    private function sweep(): array
    {
        return $this->as(null, 'GET', '/api/cron/sweep')->assertOk()->json('done');
    }

    /** The reader and the client were together for $seconds, then both left. */
    private function together(string $id, int $seconds): void
    {
        $room = "reading-{$id}";
        $t = now()->timestamp;
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'reader', 'pa_r', $t))->assertNoContent();
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'client', 'pa_c', $t))->assertNoContent();
        $this->travel($seconds)->seconds();
        $this->deliverPurpleume($this->presence('participant.left', $room, 'client', 'pa_c', $t + $seconds, $seconds))->assertNoContent();
        $this->deliverPurpleume($this->presence('participant.left', $room, 'reader', 'pa_r', $t + $seconds, $seconds))->assertNoContent();
    }

    public function test_the_page_shows_the_minutes_from_the_webhooks(): void
    {
        $id = $this->paidReading();
        $room = "reading-{$id}";
        $t = now()->timestamp;
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'reader', 'pa_r', $t));
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'client', 'pa_c', $t + 5));
        // Someone else's identity in the room, or another room: not counted.
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'intruder', 'pa_x', $t));
        $this->deliverPurpleume($this->presence('participant.joined', 'reading-00000000-0000-4000-8000-00000000ffff', 'client', 'pa_y', $t));
        $this->travel(95)->seconds();

        $this->as($this->client, 'GET', "/api/readings/{$id}?as=client")->assertOk()->assertJson([
            'status' => 'authorized',
            'togetherSeconds' => 90,
            'minutesSoFar' => 2,
            'inRoom' => ['reader', 'client'],
            'ended' => false,
        ]);
        $this->assertCount(2, $this->app->make(Readings::class)->presences($id));
    }

    public function test_a_wrong_signature_is_refused_and_nothing_is_counted(): void
    {
        $id = $this->paidReading();
        $this->deliverPurpleume($this->presence('participant.joined', "reading-{$id}", 'reader', 'pa_r', now()->timestamp), 'whsec_someone_else')->assertStatus(400);
        $this->call('POST', '/api/webhooks/purpleume', content: json_encode($this->presence('participant.joined', "reading-{$id}", 'reader', 'pa_r', now()->timestamp)))->assertStatus(400);
        $this->assertSame([], $this->app->make(Readings::class)->presences($id));
    }

    public function test_ending_closes_the_room_and_charges_the_minutes_used_once(): void
    {
        $id = $this->paidReading();
        $this->together($id, 150);

        $this->as($this->client, 'POST', "/api/readings/{$id}/end?as=client")->assertOk()->assertJson(['ended' => true]);
        $this->as('reader', 'POST', "/api/readings/{$id}/end?as=reader")->assertOk()->assertJson(['ended' => false]);
        $close = array_values(array_filter($this->api->requests, fn ($r) => $r->method === 'DELETE'));
        $this->assertSame("https://api.purpleume.com/v1/rooms/reading-{$id}", $close[0]->url);
        // No token after the end.
        $this->as($this->client, 'POST', "/api/readings/{$id}/token?as=client")->assertStatus(409);

        $this->sweep();
        $this->sweep();
        $captures = $this->stripe->to('#/capture$#');
        $this->assertCount(1, $captures);
        $this->assertSame('/v1/payment_intents/pi_test_1/capture', $captures[0]['path']);
        $this->assertSame(450, $captures[0]['params']['amount_to_capture']); // 150 s: 3 minutes at 1.50
        $this->as($this->client, 'GET', "/api/readings/{$id}?as=client")->assertJson(['status' => 'charged', 'billedMinutes' => 3, 'amount' => 450, 'ended' => true]);
    }

    public function test_a_reading_cancelled_before_anyone_joined_releases_the_hold(): void
    {
        $id = $this->paidReading();
        $this->as($this->client, 'POST', "/api/readings/{$id}/end?as=client")->assertOk();
        $this->sweep();
        $this->assertCount(0, $this->stripe->to('#/capture$#'));
        $this->assertCount(1, $this->stripe->to('#/pi_test_1/cancel$#'));
        $this->assertSame('released', $this->app->make(Readings::class)->get($id)['status']);
    }

    public function test_the_free_seconds_cost_nothing(): void
    {
        $id = $this->paidReading();
        $this->together($id, 20);
        $this->as('reader', 'POST', "/api/readings/{$id}/end?as=reader")->assertOk();
        $this->sweep();
        $this->assertSame('released', $this->app->make(Readings::class)->get($id)['status']);
    }

    public function test_the_sweep_ends_a_reading_whose_minutes_are_used_up(): void
    {
        $id = $this->paidReading(10);
        $room = "reading-{$id}";
        $t = now()->timestamp;
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'reader', 'pa_r', $t));
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'client', 'pa_c', $t));
        $this->travel(600)->seconds();

        $this->assertSame(["{$id}:ended:limit"], $this->sweep());
        $this->assertCount(1, array_filter($this->api->requests, fn ($r) => $r->method === 'DELETE'));
        // The room was closed: the participant.left events arrive, and the ten minutes are charged.
        $this->deliverPurpleume($this->presence('participant.left', $room, 'reader', 'pa_r', $t + 601, 601));
        $this->deliverPurpleume($this->presence('participant.left', $room, 'client', 'pa_c', $t + 601, 601));
        $this->sweep();
        $this->assertSame(1500, $this->stripe->to('#/capture$#')[0]['params']['amount_to_capture']);
    }

    public function test_a_late_participant_left_is_waited_for_a_minute_at_most(): void
    {
        $id = $this->paidReading();
        $room = "reading-{$id}";
        $t = now()->timestamp;
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'reader', 'pa_r', $t));
        $this->deliverPurpleume($this->presence('participant.joined', $room, 'client', 'pa_c', $t));
        $this->travel(100)->seconds();
        $this->as('reader', 'POST', "/api/readings/{$id}/end?as=reader")->assertOk();

        $this->assertSame([], $this->sweep());
        $this->travel(Billing::SETTLE_WAIT_MS / 1000)->seconds();
        $this->sweep();
        $this->assertSame(300, $this->stripe->to('#/capture$#')[0]['params']['amount_to_capture']);
    }

    public function test_a_failed_capture_is_tried_again_with_the_same_minutes(): void
    {
        $id = $this->paidReading();
        $this->together($id, 150);
        $this->as('reader', 'POST', "/api/readings/{$id}/end?as=reader");
        $this->stripe->failNextCapture = true;
        $this->sweep();
        $this->assertSame('authorized', $this->app->make(Readings::class)->get($id)['status']);
        $this->sweep();
        $captures = $this->stripe->to('#/capture$#');
        $this->assertCount(2, $captures);
        $this->assertSame($captures[0]['params'], $captures[1]['params']);
        $this->assertSame('charged', $this->app->make(Readings::class)->get($id)['status']);
    }

    public function test_of_two_sweeps_only_one_charges(): void
    {
        $id = $this->paidReading();
        $this->together($id, 150);
        $this->as('reader', 'POST', "/api/readings/{$id}/end?as=reader");
        $readings = $this->app->make(Readings::class);
        // The other sweep claimed it first.
        $this->assertNotNull($readings->claimSettle($id, 3));
        $this->assertNull($readings->claimSettle($id, 3));
        $this->assertSame([], $this->app->make(Sweeper::class)->sweep(now()->getTimestampMs()));
        $this->assertCount(0, $this->stripe->to('#/capture$#'));
    }

    public function test_the_cron_endpoint_takes_the_secret_when_it_is_set(): void
    {
        config(['services.reading.cron_secret' => 'a-long-random-cron-secret']);
        $this->as(null, 'GET', '/api/cron/sweep')->assertStatus(401);
        $this->withHeader('Authorization', 'Bearer a-long-random-cron-secret')->getJson('/api/cron/sweep')->assertOk();
    }

    public function test_the_reader_sees_paid_readings_only(): void
    {
        $paid = $this->paidReading();
        $this->startReading(); // still in Checkout
        $this->as(null, 'GET', '/api/reader/readings')->assertStatus(401);
        $list = $this->as('reader', 'GET', '/api/reader/readings')->assertOk()->json('readings');
        $this->assertSame([$paid], array_column($list, 'id'));
    }
}
