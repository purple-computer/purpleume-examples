<?php

namespace Tests\Feature;

use App\Services\Matchmaker;
use App\Services\MatchResult;
use App\Services\Visitors;
use Purpleume\Webhook;
use Tests\TestCase;

class WebhookTest extends TestCase
{
    /** Delivers $event signed with $secret, as purpleUMe does. */
    private function deliver(array $event, string $secret = self::WEBHOOK_SECRET)
    {
        $body = json_encode($event);

        return $this->call('POST', '/api/webhooks/purpleume', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PURPLEUME_SIGNATURE' => Webhook::sign($body, $secret, time()),
        ], content: $body);
    }

    private function flagged(string $room, string $identity): array
    {
        return [
            'id' => 'evt_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
            'type' => 'moderation.flagged',
            'created' => time(),
            'data' => [
                'room' => ['name' => $room],
                'participant' => ['identity' => $identity],
                'category' => 'sexual',
                'action' => 'block',
            ],
        ];
    }

    public function test_a_flagged_participant_is_removed_and_banned(): void
    {
        $this->deliver($this->flagged('random-1', 'v-flagged'))->assertNoContent();
        $this->assertSame('https://api.purpleume.com/v1/rooms/random-1/participants/v-flagged?ban=true', $this->api->requests[0]->url);
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertEquals(MatchResult::banned(), $this->app->make(Matchmaker::class)->match('v-flagged', ''));
    }

    public function test_the_ip_address_of_a_flagged_visitor_is_banned_with_them(): void
    {
        $a = Visitors::newCookieValue();
        $this->postAs($a, '/api/match', ['REMOTE_ADDR' => '203.0.113.7']);
        $this->postAs(Visitors::newCookieValue(), '/api/match', ['REMOTE_ADDR' => '198.51.100.1']);
        $identity = $this->app->make(Visitors::class)->identityOf($a);
        $room = $this->app->make(Matchmaker::class)->call($identity)->room;

        $this->deliver($this->flagged($room, $identity))->assertNoContent();
        // A new cookie from the same address does not get back in.
        $this->assertEquals(MatchResult::banned(), $this->app->make(Matchmaker::class)->match('v-new', '203.0.113.7'));
    }

    public function test_a_wrong_signature_is_refused_and_nothing_happens(): void
    {
        $this->deliver($this->flagged('random-1', 'v-flagged'), 'whsec_someone_else')->assertStatus(400);
        $this->call('POST', '/api/webhooks/purpleume', content: json_encode($this->flagged('random-1', 'v-flagged')))->assertStatus(400);
        $this->assertCount(0, $this->api->requests);
    }

    public function test_paused_resumed_and_unknown_events_are_accepted(): void
    {
        foreach (['moderation.paused', 'moderation.resumed', 'participant.joined', 'something.new'] as $type) {
            $this->deliver(['id' => "evt_{$type}", 'type' => $type, 'data' => ['reason' => 'free_plan_limit']])->assertNoContent();
        }
        $this->assertCount(0, $this->api->requests);
    }

    public function test_without_the_signing_secret_webhooks_are_not_accepted(): void
    {
        config(['services.purpleume.webhook_secret' => '']);
        $this->deliver($this->flagged('random-1', 'v-flagged'))->assertStatus(500);
        $this->assertCount(0, $this->api->requests);
    }
}
