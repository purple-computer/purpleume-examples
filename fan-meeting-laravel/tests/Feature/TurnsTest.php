<?php

namespace Tests\Feature;

use App\Services\Meeting;
use Purpleume\Http\Response;
use Tests\TestCase;

class TurnsTest extends TestCase
{
    public function test_the_countdown_starts_only_when_the_fan_is_in_the_room(): void
    {
        [$a] = $this->queueFans(20, 'Ann');
        $this->fakeApi(self::inRoom('talent'), self::inRoom('talent', "fan-{$a->id}"));

        $this->fanTurn($a)->assertJson(['status' => 'called', 'endsAt' => 0]);
        // Not in the room yet: still called.
        $this->fanTurn($a)->assertJson(['status' => 'called', 'endsAt' => 0]);
        // At most one look every two seconds.
        $this->assertCount(1, $this->api->requests);

        $this->travel(2)->seconds();
        $start = Meeting::now();
        $this->fanTurn($a)->assertJson(['status' => 'live', 'endsAt' => $start + 20_000]);

        // One message on the topic "turn", from the server, with the end time.
        $this->assertCount(3, $this->api->requests);
        [, , $message] = $this->api->requests;
        $this->assertSame('POST', $message->method);
        $this->assertSame('https://api.purpleume.com/v1/rooms/'.self::ROOM.'/messages', $message->url);
        $body = json_decode($message->body, true);
        $this->assertSame('turn', $body['topic']);
        $this->assertSame(['fan' => "fan-{$a->id}", 'endsAt' => $start + 20_000], json_decode($body['payload'], true));

        // Later polls do not send it again.
        $this->travel(5)->seconds();
        $this->fanTurn($a)->assertJson(['status' => 'live']);
        $this->assertCount(3, $this->api->requests);
    }

    public function test_time_up_removes_the_fan_with_a_ban_and_calls_the_next(): void
    {
        [$a, $b] = $this->queueFans(15, 'Ann', 'Ben');
        $this->fakeApi(self::inRoom('talent', "fan-{$a->id}"));
        $this->fanTurn($a);
        $this->travel(2)->seconds();
        $this->fanTurn($a)->assertJson(['status' => 'live']);

        $this->travel(14)->seconds();
        $this->fanTurn($b)->assertJson(['status' => 'queued']);
        $this->travel(1)->seconds();
        $this->fanTurn($b)->assertJson(['status' => 'called', 'position' => 0]);
        $this->fanTurn($a)->assertJson(['status' => 'used']);

        $remove = $this->api->requests[2];
        $this->assertSame('DELETE', $remove->method);
        $this->assertSame('https://api.purpleume.com/v1/rooms/'.self::ROOM."/participants/fan-{$a->id}?ban=true", $remove->url);
    }

    public function test_a_fan_who_had_already_left_still_ends_the_turn(): void
    {
        [$a, $b] = $this->queueFans(15, 'Ann', 'Ben');
        $this->fakeApi(
            self::inRoom("fan-{$a->id}"),
            new Response(204), // the message
            new Response(404, [], '{"error":{"code":"not_found","message":"no such participant"}}'),
        );
        $this->fanTurn($a);
        $this->travel(2)->seconds();
        $this->fanTurn($a);
        $this->travel(16)->seconds();
        $this->fanTurn($b)->assertJson(['status' => 'called']);
    }

    public function test_a_no_show_keeps_the_ticket_and_the_next_fan_is_called(): void
    {
        [$a, $b] = $this->queueFans(30, 'Ann', 'Ben');
        // The room is empty: the REST API answers not_found.
        $empty = fn () => new Response(404, [], '{"error":{"code":"not_found","message":"no such room"}}');
        $this->fakeApi(...array_map(fn () => $empty(), range(1, 30)));

        $this->fanTurn($a)->assertJson(['status' => 'called']);
        $this->travel(Meeting::JOIN_WINDOW_MS / 1000 + 1)->seconds();
        $this->fanTurn($a)->assertJson(['status' => 'unused']);
        $this->fanTurn($b)->assertJson(['status' => 'called']);

        // Ann queues again with the same ticket.
        $this->asFan($a)->postJson('/api/redeem', ['code' => $a->code, 'name' => 'Ann'])->assertOk();
        $this->fanTurn($a)->assertJson(['status' => 'queued', 'position' => 1]);
    }

    public function test_the_page_hides_no_one_without_a_ticket(): void
    {
        $this->anonymous()->getJson('/api/turn')->assertUnauthorized()->assertExactJson(['error' => 'redeem a ticket first']);
    }
}
