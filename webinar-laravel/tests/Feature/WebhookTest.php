<?php

namespace Tests\Feature;

use Purpleume\Webhook;
use Tests\TestCase;

class WebhookTest extends TestCase
{
    private function deliver(array $event, string $secret = self::WEBHOOK_SECRET, ?string $body = null)
    {
        $signed = json_encode($event);

        return $this->call('POST', '/api/webhooks/purpleume', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PURPLEUME_SIGNATURE' => Webhook::sign($signed, $secret, time()),
        ], content: $body ?? $signed);
    }

    private function event(string $id, string $type, int $at, string $identity = 'attendee-0123456789ab', string $room = self::ROOM): array
    {
        return ['id' => $id, 'type' => $type, 'created' => $at, 'data' => ['room' => ['name' => $room], 'participant' => ['identity' => $identity, 'name' => 'Ana']]];
    }

    public function test_joins_and_leaves_add_up_to_minutes(): void
    {
        $this->deliver($this->event('evt_1', 'participant.joined', 1_800_000_000))->assertNoContent();
        $this->deliver($this->event('evt_2', 'participant.left', 1_800_000_600))->assertNoContent();
        // Repeated delivery, another room, another type: nothing changes.
        $this->deliver($this->event('evt_2', 'participant.left', 1_800_000_600))->assertNoContent();
        $this->deliver($this->event('evt_3', 'participant.joined', 1_800_000_000, room: 'other'))->assertNoContent();
        $this->deliver(['id' => 'evt_4', 'type' => 'room.started', 'created' => 1_800_000_000, 'data' => ['room' => ['name' => self::ROOM]]])->assertNoContent();
        $this->deliver($this->event('evt_5', 'participant.joined', 1_800_001_000))->assertNoContent();

        $page = $this->asPresenter()->get('/attendance')->assertOk();
        $page->assertSee('Ana')->assertSee('2027-01-15 08:00 UTC')->assertSee('<td>10</td>', false)->assertSee('here now');
        $this->asAttendee($this->join())->get('/attendance')->assertRedirect('/presenter');
    }

    public function test_a_bad_signature_or_a_changed_body_is_refused(): void
    {
        $this->deliver($this->event('evt_1', 'participant.joined', 1_800_000_000), 'whsec_other')->assertStatus(400);
        $this->deliver($this->event('evt_1', 'participant.joined', 1_800_000_000), body: json_encode($this->event('evt_1', 'participant.joined', 1_800_000_001)))->assertStatus(400);
        $this->asPresenter()->get('/attendance')->assertSee('Nothing yet');
    }

    public function test_without_a_webhook_secret_it_answers_500(): void
    {
        config(['services.purpleume.webhook_secret' => '']);
        $this->deliver($this->event('evt_1', 'participant.joined', 1_800_000_000))->assertStatus(500);
    }
}
