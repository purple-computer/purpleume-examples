<?php

namespace Tests\Feature;

use App\Services\Interviews;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Purpleume\Http\Response;
use Purpleume\Webhook;
use Tests\TestCase;

class RecordingTest extends TestCase
{
    private function consented(): array
    {
        $ada = $this->signIn();
        [$id, $key] = $this->schedule($ada);
        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => $key, 'consent' => true])->assertOk();

        return [$ada, $id];
    }

    private function state(string $id): array
    {
        return $this->app->make(Interviews::class)->get($id)['recording'];
    }

    public function test_recording_waits_for_consent_then_asks_the_recorder(): void
    {
        Http::fake(['recorder.test/record' => Http::response(['ok' => true])]);
        $ada = $this->signIn();
        [$id, $key] = $this->schedule($ada);
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertStatus(409);
        Http::assertNothingSent();

        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => $key, 'consent' => true]);
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertOk()->assertJson(['state' => 'starting']);
        Http::assertSent(fn (Request $r) => $r->url() === 'http://recorder.test/record'
            && $r->header('Authorization') === ['Bearer '.self::RECORDER_SECRET]
            && $r['room'] === "interview-{$id}");
        // A second press while it starts does not ask again.
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertJson(['state' => 'starting']);
        Http::assertSentCount(1);
    }

    public function test_a_recorder_that_does_not_answer_is_reported(): void
    {
        Http::fake(['recorder.test/record' => Http::response('nope', 401)]);
        [$ada, $id] = $this->consented();
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertStatus(502)->assertJsonPath('error', 'the recorder did not start: the recorder answered 401: nope');
        $this->assertSame('failed', $this->state($id)['state']);
    }

    public function test_without_the_recorder_settings_recording_says_what_to_set(): void
    {
        config(['services.recorder.secret' => 'short']);
        $this->app->forgetInstance(\App\Services\Recorder::class);
        [$ada, $id] = $this->consented();
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertServerError();
        $this->as($ada)->getJson("/api/interviews/{$id}")->assertJsonPath('recorderReady', false);
    }

    public function test_the_recorders_report_needs_its_secret_and_lists_the_files(): void
    {
        [$ada, $id] = $this->consented();
        $report = ['room' => "interview-{$id}", 'files' => ['candidate-camera.mkv', 'candidate-microphone.mkv']];
        $this->postJson('/api/recordings', $report)->assertUnauthorized();
        $this->postJson('/api/recordings', $report, ['Authorization' => 'Bearer wrong secret here'])->assertUnauthorized();
        $auth = ['Authorization' => 'Bearer '.self::RECORDER_SECRET];
        $this->postJson('/api/recordings', ['room' => "interview-{$id}", 'files' => ['../etc/passwd']], $auth)->assertStatus(400);
        $this->postJson('/api/recordings', ['room' => 'interview-ffffffffff', 'files' => []], $auth)->assertNotFound();
        $this->postJson('/api/recordings', $report, $auth)->assertOk();
        $this->assertSame(['state' => 'done', 'files' => $report['files']], $this->state($id));
        $this->as($ada)->getJson("/api/interviews/{$id}/summary")->assertJsonPath('recording.files', $report['files']);

        $this->postJson('/api/recordings', ['room' => "interview-{$id}", 'files' => [], 'error' => 'disk full'], $auth)->assertOk();
        $this->assertSame(['state' => 'failed', 'files' => [], 'error' => 'disk full'], $this->state($id));
    }

    public function test_remove_takes_someone_else_out_without_a_ban(): void
    {
        $ada = $this->signIn();
        [$id] = $this->schedule($ada);
        $this->as($ada)->postJson("/api/interviews/{$id}/remove", ['identity' => "candidate-{$id}"])->assertOk();
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/interview-{$id}/participants/candidate-{$id}", $this->api->requests[0]->url);

        $me = $this->as($ada)->getJson('/api/session')->json('id');
        foreach ([$me, 'recorder', 'bad identity', ''] as $bad) {
            $this->as($ada)->postJson("/api/interviews/{$id}/remove", ['identity' => $bad])->assertStatus(400);
        }
        $this->as(null)->postJson("/api/interviews/{$id}/remove", ['identity' => "candidate-{$id}"])->assertUnauthorized();
        $this->assertCount(1, $this->api->requests);

        $this->fakeApi(new Response(404, [], json_encode(['error' => ['code' => 'not_found', 'message' => 'not in the room']])));
        $this->as($ada)->postJson("/api/interviews/{$id}/remove", ['identity' => "candidate-{$id}"])->assertNotFound();
    }

    /** Delivers $event signed with $secret, as purpleUMe does. */
    private function deliver(array $event, string $secret = self::WEBHOOK_SECRET)
    {
        $body = json_encode($event);

        return $this->call('POST', '/api/webhooks/purpleume', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PURPLEUME_SIGNATURE' => Webhook::sign($body, $secret, time()),
        ], content: $body);
    }

    public function test_the_webhook_marks_the_recorder_joined_and_the_interview_finished_once(): void
    {
        Http::fake(['recorder.test/record' => Http::response(['ok' => true])]);
        [$ada, $id] = $this->consented();
        $this->as($ada)->postJson("/api/interviews/{$id}/record")->assertOk();

        $joined = ['id' => 'evt_1', 'type' => 'participant.joined', 'created' => time(), 'data' => ['room' => ['name' => "interview-{$id}"], 'participant' => ['identity' => 'recorder']]];
        $this->deliver($joined)->assertOk()->assertJson(['note' => 'recorder joined']);
        $this->assertSame('recording', $this->state($id)['state']);

        $finished = ['id' => 'evt_2', 'type' => 'room.finished', 'created' => 1_800_000_000, 'data' => ['room' => ['name' => "interview-{$id}"]]];
        $this->deliver($finished)->assertOk()->assertJson(['note' => 'finished']);
        $this->assertSame(1_800_000_000_000, $this->app->make(Interviews::class)->get($id)['finishedAt']);
        // No more tokens for it.
        $this->tokenFor($ada, $id)->assertStatus(410);
        // A repeat delivery is applied once.
        $this->deliver($finished)->assertOk()->assertJson(['note' => 'duplicate']);
    }

    public function test_a_wrong_signature_changes_nothing(): void
    {
        $ada = $this->signIn();
        [$id] = $this->schedule($ada);
        $finished = ['id' => 'evt_3', 'type' => 'room.finished', 'created' => time(), 'data' => ['room' => ['name' => "interview-{$id}"]]];
        $this->deliver($finished, 'whsec_someone_else')->assertStatus(400);
        $this->call('POST', '/api/webhooks/purpleume', content: json_encode($finished))->assertStatus(400);
        $this->assertNull($this->app->make(Interviews::class)->get($id)['finishedAt']);
        $this->deliver(['id' => 'evt_4', 'type' => 'something.new', 'data' => []])->assertOk()->assertJson(['note' => 'ignored']);
    }

    public function test_without_the_signing_secret_webhooks_are_not_accepted(): void
    {
        config(['services.purpleume.webhook_secret' => '']);
        $this->deliver(['id' => 'evt_5', 'type' => 'room.finished', 'data' => []])->assertStatus(500);
    }
}
