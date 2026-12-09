<?php

namespace Tests\Feature;

use Purpleume\Http\Response;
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

    private function flagged(string $room, string $identity, string $id = 'evt_01JCM4T8Z2Q0V7N3K5R9XB6DYE'): array
    {
        return [
            'id' => $id,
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

    public function test_flagged_video_removes_the_person_with_ban_closes_the_room_and_ends_the_call(): void
    {
        $id = $this->callSam();
        $this->deliver($this->flagged($id, 'alex'))->assertNoContent();

        $this->assertCount(2, $this->api->requests);
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$id}/participants/alex?ban=true", $this->api->requests[0]->url);
        $this->assertSame('DELETE', $this->api->requests[1]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$id}", $this->api->requests[1]->url);
        $this->as('sam', 'GET', '/api/call')->assertJsonPath('call.reason', 'moderation');
    }

    public function test_a_repeated_delivery_is_handled_once(): void
    {
        $id = $this->callSam();
        $this->deliver($this->flagged($id, 'alex'))->assertNoContent();
        $this->deliver($this->flagged($id, 'alex'))->assertNoContent();
        $this->assertCount(2, $this->api->requests);
    }

    public function test_a_failed_delivery_is_handled_again_next_time(): void
    {
        $id = $this->callSam();
        $this->fakeApi(new Response(500, [], '{"error":{"code":"internal","message":"try again"}}'));
        $this->deliver($this->flagged($id, 'alex'))->assertStatus(500);
        $this->fakeApi();
        $this->deliver($this->flagged($id, 'alex'))->assertNoContent();
        $this->assertCount(2, $this->api->requests);
    }

    public function test_rooms_that_are_not_calls_are_left_alone(): void
    {
        $this->deliver($this->flagged('someone-elses-room', 'alex'))->assertNoContent();
        $this->assertCount(0, $this->api->requests);
    }

    public function test_a_wrong_signature_is_refused_and_nothing_happens(): void
    {
        $id = $this->callSam();
        $this->deliver($this->flagged($id, 'alex'), 'whsec_someone_else')->assertStatus(400);
        $this->call('POST', '/api/webhooks/purpleume', content: json_encode($this->flagged($id, 'alex')))->assertStatus(400);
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
        $this->deliver($this->flagged('call-1', 'alex'))->assertStatus(500);
        $this->assertCount(0, $this->api->requests);
    }
}
