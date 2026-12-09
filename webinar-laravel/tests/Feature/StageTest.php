<?php

namespace Tests\Feature;

use Purpleume\Http\Response;
use Tests\TestCase;

class StageTest extends TestCase
{
    private function question(string $attendee = 'attendee-0123456789ab'): array
    {
        return ['key' => "{$attendee}:q1", 'text' => 'What about pricing?', 'asker' => 'Ana'];
    }

    public function test_a_presenter_approves_once_and_the_server_sends_it_to_the_room(): void
    {
        $res = $this->asPresenter()->postJson('/api/stage', $this->question())->assertOk()->assertJson(['sent' => true]);
        $this->assertSame(0, $res->json('question.votes'));
        $this->assertCount(1, $this->api->requests);
        $req = $this->api->requests[0];
        $this->assertSame('POST', $req->method);
        $this->assertSame('https://api.purpleume.com/v1/rooms/'.self::ROOM.'/messages', $req->url);
        $body = json_decode($req->body, true);
        $this->assertSame('stage', $body['topic']);
        $this->assertSame('What about pricing?', json_decode($body['payload'], true)['text']);

        // A second approval (another presenter) sends nothing.
        $this->asPresenter('Leo')->postJson('/api/stage', $this->question())->assertOk()->assertJson(['sent' => false]);
        $this->assertCount(1, $this->api->requests);

        $this->asAttendee($this->join())->getJson('/api/stage')->assertOk()->assertJsonPath('questions.0.key', 'attendee-0123456789ab:q1');
    }

    public function test_only_presenters_approve_and_keys_are_checked(): void
    {
        $this->asAttendee($this->join())->postJson('/api/stage', $this->question())->assertForbidden();
        $this->asAttendee(null)->postJson('/api/stage', $this->question())->assertUnauthorized();
        foreach (['presenter-x:q1', 'attendee-1:', 'nope', ''] as $key) {
            $this->asPresenter()->postJson('/api/stage', ['key' => $key, 'text' => 'x'])->assertStatus(422);
        }
        $this->asPresenter()->postJson('/api/stage', ['key' => 'attendee-1:q', 'text' => '   '])->assertStatus(422);
        $this->assertCount(0, $this->api->requests);
    }

    public function test_one_upvote_per_identity(): void
    {
        $this->asPresenter()->postJson('/api/stage', $this->question())->assertOk();
        $ana = $this->join('Ana');
        $ben = $this->join('Ben');
        $this->asAttendee($ana)->postJson('/api/vote', ['key' => 'attendee-0123456789ab:q1'])->assertOk()->assertJson(['votes' => 1]);
        $this->asAttendee($ana)->postJson('/api/vote', ['key' => 'attendee-0123456789ab:q1'])->assertStatus(409);
        $this->asAttendee($ben)->postJson('/api/vote', ['key' => 'attendee-0123456789ab:q1'])->assertOk()->assertJson(['votes' => 2]);
        $this->asAttendee($ben)->postJson('/api/vote', ['key' => 'attendee-0123456789ab:nope'])->assertNotFound();

        $last = json_decode(end($this->api->requests)->body, true);
        $this->assertSame('votes', $last['topic']);
        $this->assertSame(['key' => 'attendee-0123456789ab:q1', 'votes' => 2], json_decode($last['payload'], true));
        $this->asAttendee($ana)->getJson('/api/stage')->assertJsonPath('questions.0.votes', 2);
    }

    public function test_a_room_that_is_not_open_keeps_the_stage(): void
    {
        $this->fakeApi(new Response(404, [], json_encode(['error' => ['code' => 'not_found', 'message' => 'room not found']])));
        $this->asPresenter()->postJson('/api/stage', $this->question())->assertOk()->assertJson(['sent' => true]);
        $this->asPresenter()->getJson('/api/stage')->assertJsonCount(1, 'questions');
    }
}
