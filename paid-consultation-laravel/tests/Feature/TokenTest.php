<?php

namespace Tests\Feature;

use App\Services\Rules;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class TokenTest extends TestCase
{
    /** A paid booking for a 30-minute slot starting in $inMinutes. @return array{0: string, 1: string} booking and client */
    private function paid(int $inMinutes): array
    {
        [$booking, $client, $session] = $this->book($this->publish($inMinutes));
        $this->pay($booking, $session);

        return [$booking, $client];
    }

    public function test_tokens_only_for_a_paid_booking_from_five_minutes_before_the_start(): void
    {
        [$pending, $pendingClient] = $this->book($this->publish(3));
        $this->asClient($pendingClient)->postJson("/api/bookings/{$pending}/token?as=client")->assertForbidden()->assertJson(['error' => 'not_paid']);

        [$booking, $client] = $this->paid(60);
        $this->asClient($client)->postJson("/api/bookings/{$booking}/token?as=client")->assertForbidden()->assertJson(['error' => 'too_early']);

        $this->travel(56)->minutes();
        $token = $this->asClient($client)->postJson("/api/bookings/{$booking}/token?as=client")->assertOk()->json('token');
        $claims = decodeToken($token)->claims;
        $this->assertStringStartsWith('consultation-', $claims['room']);
        $this->assertSame('client', $claims['sub']);
        $this->assertSame('Kim', $claims['name']);
        $this->assertSame(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone']], $claims['grants']);
        $this->assertTrue($claims['moderation']);
        $this->assertSame(Rules::TOKEN_TTL_SECONDS, $claims['exp'] - $claims['iat']);

        $consultant = decodeToken($this->asConsultant()->postJson("/api/bookings/{$booking}/token?as=consultant")->json('token'))->claims;
        $this->assertSame($claims['room'], $consultant['room']);
        $this->assertSame('consultant', $consultant['sub']);
        // Someone else's browser gets nothing.
        $this->asClient('c-00000000-0000-0000-0000-000000000000')->postJson("/api/bookings/{$booking}/token?as=client")->assertNotFound();
    }

    public function test_the_token_never_outlives_the_slot(): void
    {
        [$booking, $client] = $this->paid(10);
        // 10 + 30 minutes: 3 minutes before the end the token lasts 3 minutes.
        $this->travel(37)->minutes();
        $claims = decodeToken($this->asClient($client)->postJson("/api/bookings/{$booking}/token?as=client")->json('token'))->claims;
        $this->assertLessThanOrEqual(180, $claims['exp'] - $claims['iat']);
        $this->travel(150)->seconds();
        $this->asClient($client)->postJson("/api/bookings/{$booking}/token?as=client")->assertStatus(409)->assertJson(['error' => 'ended']);
    }

    public function test_the_scheduler_closes_the_rooms_of_ended_consultations_once(): void
    {
        [$booking] = $this->paid(10);
        $this->travel(10)->minutes();
        $room = decodeToken($this->asConsultant()->postJson("/api/bookings/{$booking}/token?as=consultant")->json('token'))->claims['room'];

        $this->artisan('consultations:close-ended')->expectsOutput('0 room(s) closed');
        $this->travel(31)->minutes();
        $this->artisan('consultations:close-ended')->expectsOutput('1 room(s) closed');
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$room}", $this->api->requests[0]->url);
        $this->artisan('consultations:close-ended')->expectsOutput('0 room(s) closed');
        $this->assertCount(1, $this->api->requests);
    }

    public function test_an_empty_room_counts_as_closed_and_other_errors_are_tried_again(): void
    {
        [$a] = $this->paid(10);
        $this->travel(41)->minutes();
        $this->fakeApi(new Response(500, [], '{"error":{"code":"internal","message":"try again"}}'));
        $this->artisan('consultations:close-ended')->expectsOutput('0 room(s) closed');
        $this->fakeApi(new Response(404, [], '{"error":{"code":"not_found","message":"no such room"}}'));
        $this->artisan('consultations:close-ended')->expectsOutput('1 room(s) closed');
        $this->assertNotNull($a);
    }
}
