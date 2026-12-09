<?php

namespace Tests\Feature;

use Purpleume\Webhook;
use Tests\TestCase;

use function Purpleume\decodeToken;

class WebhookTest extends TestCase
{
    private function deliver(array $event, string $secret = self::WEBHOOK_SECRET)
    {
        $body = json_encode($event);

        return $this->call('POST', '/api/webhooks/purpleume', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PURPLEUME_SIGNATURE' => Webhook::sign($body, $secret, time()),
        ], content: $body);
    }

    /** A visit in progress. @return array{0: string, 1: string} its id and room */
    private function visit(): array
    {
        $this->asClinician();
        $res = $this->postJson('/api/clinic/visits', ['patientName' => 'Ana']);
        $id = $res->json('id');
        $this->resetCookies();
        $cookie = $this->get(parse_url($res->json('link'), PHP_URL_PATH))->getCookie('telehealth-patient', false)->getValue();
        $this->asPatient($cookie)->postJson('/api/visit/wait');
        $room = decodeToken($this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->json('token'))->claims['room'];

        return [$id, $room];
    }

    public function test_room_started_and_finished_give_the_visit_its_times(): void
    {
        [, $room] = $this->visit();
        $this->deliver(['id' => 'evt_1', 'type' => 'room.started', 'created' => 1_800_000_000, 'data' => ['room' => ['name' => $room]]])->assertNoContent();
        $this->deliver(['id' => 'evt_2', 'type' => 'room.finished', 'created' => 1_800_000_900, 'data' => ['room' => ['name' => $room], 'usage' => ['durationSeconds' => 900]]])->assertNoContent();

        $visit = $this->asClinician()->getJson('/api/clinic/visits')->json('visits.0');
        $this->assertSame(1_800_000_000_000, $visit['startedAt']);
        $this->assertSame(1_800_000_900_000, $visit['finishedAt']);
    }

    public function test_a_repeated_delivery_is_applied_once(): void
    {
        [, $room] = $this->visit();
        $this->deliver(['id' => 'evt_1', 'type' => 'room.started', 'created' => 1_800_000_000, 'data' => ['room' => ['name' => $room]]]);
        // The same id again, with another time: ignored.
        $this->deliver(['id' => 'evt_1', 'type' => 'room.started', 'created' => 1_700_000_000, 'data' => ['room' => ['name' => $room]]])->assertNoContent();
        $this->assertSame(1_800_000_000_000, $this->asClinician()->getJson('/api/clinic/visits')->json('visits.0.startedAt'));
    }

    public function test_a_wrong_signature_is_refused(): void
    {
        [, $room] = $this->visit();
        $event = ['id' => 'evt_1', 'type' => 'room.started', 'created' => 1_800_000_000, 'data' => ['room' => ['name' => $room]]];
        $this->deliver($event, 'whsec_someone_else')->assertStatus(400);
        $this->call('POST', '/api/webhooks/purpleume', content: json_encode($event))->assertStatus(400);
        $this->assertNull($this->asClinician()->getJson('/api/clinic/visits')->json('visits.0.startedAt'));
    }

    public function test_other_events_and_other_rooms_are_accepted_and_ignored(): void
    {
        $this->deliver(['id' => 'evt_a', 'type' => 'participant.joined', 'data' => ['room' => ['name' => 'visit-x']]])->assertNoContent();
        $this->deliver(['id' => 'evt_b', 'type' => 'room.started', 'data' => ['room' => ['name' => 'someone-else']]])->assertNoContent();
        $this->deliver(['id' => 'evt_c', 'type' => 'something.new', 'data' => []])->assertNoContent();
    }

    public function test_without_the_signing_secret_webhooks_are_not_accepted(): void
    {
        config(['services.purpleume.webhook_secret' => '']);
        $this->deliver(['id' => 'evt_1', 'type' => 'room.started', 'data' => []])->assertStatus(500);
    }
}
