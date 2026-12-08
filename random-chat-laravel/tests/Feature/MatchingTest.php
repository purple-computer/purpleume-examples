<?php

namespace Tests\Feature;

use App\Services\Matchmaker;
use App\Services\Visitors;
use Purpleume\AccessToken;
use Tests\TestCase;

use function Purpleume\decodeToken;

class MatchingTest extends TestCase
{
    public function test_the_page_and_the_health_check_answer(): void
    {
        $this->withoutVite()->get('/')->assertOk()->assertSee('Random video chat');
        $this->get('/healthz')->assertOk();
    }

    public function test_a_new_visitor_gets_a_cookie_and_waits(): void
    {
        $res = $this->postAs(null, '/api/match');
        $res->assertOk()->assertExactJson(['status' => 'waiting']);
        $this->assertTrue(Visitors::isCookieValue($res->getCookie(Visitors::COOKIE, decrypt: false)?->getValue()));
    }

    public function test_two_visitors_are_paired_and_each_gets_a_token_for_the_same_room_and_their_own_identity_only(): void
    {
        $a = Visitors::newCookieValue();
        $b = Visitors::newCookieValue();
        $this->postAs($a, '/api/match')->assertExactJson(['status' => 'waiting']);
        $tb = $this->postAs($b, '/api/match')->assertOk()->assertJsonPath('status', 'matched')->json('token');
        $ta = $this->postAs($a, '/api/match')->assertOk()->assertJsonPath('status', 'matched')->json('token');

        $visitors = $this->app->make(Visitors::class);
        $claimsA = decodeToken($ta)->claims;
        $claimsB = decodeToken($tb)->claims;
        $this->assertSame($claimsA['room'], $claimsB['room']);
        $this->assertMatchesRegularExpression('/^random-/', $claimsA['room']);
        $this->assertSame($visitors->identityOf($a), $claimsA['sub']);
        $this->assertSame($visitors->identityOf($b), $claimsB['sub']);
        // The identity the other person sees does not give away the cookie.
        $this->assertStringNotContainsString(substr($a, 2), $claimsA['sub']);
        $this->assertTrue($claimsA['moderation']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => true], $claimsA['grants']);
        $this->assertSame(600, $claimsA['exp'] - $claimsA['iat']);
        // Signed with the key that comes from the API secret.
        $this->assertSame((new AccessToken(self::API_SECRET))->keyId, decodeToken($ta)->header['kid']);
    }

    public function test_a_token_is_only_for_the_room_of_your_own_match(): void
    {
        $this->postAs(null, '/api/token')->assertNotFound()->assertExactJson(['error' => 'no match']);
        $a = Visitors::newCookieValue();
        $this->postAs($a, '/api/match');
        $this->postAs($a, '/api/token')->assertNotFound();

        $b = Visitors::newCookieValue();
        $this->postAs($b, '/api/match');
        $room = $this->app->make(Matchmaker::class)->call($this->app->make(Visitors::class)->identityOf($a))->room;
        $token = $this->postAs($a, '/api/token')->assertOk()->json('token');
        $this->assertSame($room, decodeToken($token)->claims['room']);
    }

    public function test_a_banned_visitor_is_refused(): void
    {
        $a = Visitors::newCookieValue();
        $this->app->make(Matchmaker::class)->ban($this->app->make(Visitors::class)->identityOf($a), '');
        $this->postAs($a, '/api/match')->assertForbidden()->assertExactJson(['status' => 'banned']);
    }

    public function test_leave_takes_the_visitor_out_of_the_queue(): void
    {
        $a = Visitors::newCookieValue();
        $this->postAs($a, '/api/match');
        $this->postAs($a, '/api/leave')->assertNoContent();
        $this->postAs(Visitors::newCookieValue(), '/api/match')->assertExactJson(['status' => 'waiting']);
    }

    public function test_too_many_requests_from_one_visitor_are_refused(): void
    {
        $a = Visitors::newCookieValue();
        for ($i = 0; $i < 90; $i++) {
            $this->postAs($a, '/api/match')->assertOk();
        }
        $this->postAs($a, '/api/match')->assertStatus(429)->assertExactJson(['error' => 'too many requests, slow down']);
        // Someone else is not affected.
        $this->postAs(Visitors::newCookieValue(), '/api/match')->assertOk();
    }

    public function test_without_the_api_secret_the_answer_says_what_to_set(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $this->postAs(null, '/api/match')->assertStatus(500)->assertExactJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
