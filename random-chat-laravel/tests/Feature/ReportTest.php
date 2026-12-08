<?php

namespace Tests\Feature;

use App\Services\Matchmaker;
use App\Services\Visitors;
use Purpleume\Http\Response;
use Tests\TestCase;

class ReportTest extends TestCase
{
    /** @return array{0: string, 1: string, 2: string} the cookies of a and b, and their room */
    private function pair(): array
    {
        $a = Visitors::newCookieValue();
        $b = Visitors::newCookieValue();
        $this->postAs($a, '/api/match');
        $this->postAs($b, '/api/match');
        $room = $this->app->make(Matchmaker::class)->call($this->app->make(Visitors::class)->identityOf($a))->room;

        return [$a, $b, $room];
    }

    public function test_a_report_removes_and_bans_the_other_person_and_the_browser_names_nobody(): void
    {
        [$a, $b, $room] = $this->pair();
        $peer = $this->app->make(Visitors::class)->identityOf($b);

        $this->postAs($a, '/api/report')->assertNoContent();

        $this->assertCount(1, $this->api->requests);
        $request = $this->api->requests[0];
        $this->assertSame('DELETE', $request->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$room}/participants/{$peer}?ban=true", $request->url);
        // The reported person cannot be matched again for a day.
        $this->postAs($b, '/api/match')->assertForbidden();
        $this->travel(Matchmaker::BAN_SECONDS + 1)->seconds();
        $this->postAs($b, '/api/match')->assertOk();
    }

    public function test_someone_who_had_already_left_is_still_banned(): void
    {
        $this->fakeApi(new Response(404, [], '{"error":{"code":"not_found","message":"no such participant"}}'));
        [$a, $b] = $this->pair();
        $this->postAs($a, '/api/report')->assertNoContent();
        $this->postAs($b, '/api/match')->assertForbidden();
    }

    public function test_without_a_match_there_is_nobody_to_report(): void
    {
        $this->postJson('/api/report')->assertNotFound();
        $a = Visitors::newCookieValue();
        $this->postAs($a, '/api/match');
        $this->postAs($a, '/api/report')->assertNotFound();
        $this->assertCount(0, $this->api->requests);
    }

    public function test_reports_are_limited(): void
    {
        [$a] = $this->pair();
        for ($i = 0; $i < 5; $i++) {
            $this->postAs($a, '/api/report')->assertNoContent();
        }
        $this->postAs($a, '/api/report')->assertStatus(429);
    }
}
