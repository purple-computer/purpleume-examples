<?php

namespace Tests\Feature;

use App\Services\Call;
use App\Services\Calls;
use Purpleume\AccessToken;
use Tests\TestCase;

use function Purpleume\decodeToken;

class CallApiTest extends TestCase
{
    public function test_the_pages_and_the_health_check_answer(): void
    {
        $this->withoutVite();
        $this->get('/')->assertOk()->assertSee('Sign in as Alex')->assertSee('Sign in as Sam');
        $this->withUnencryptedCookie('dating-call-user', 'alex')->get('/')->assertOk()->assertSee('Signed in as Alex')->assertSee('data-call="sam"', false);
        $this->get('/healthz')->assertOk();
    }

    public function test_signing_in_sets_the_cookie_only_for_a_known_user(): void
    {
        $this->post('/sign-in', ['user' => 'sam'])->assertRedirect('/')->assertCookie('dating-call-user', 'sam', false);
        $this->post('/sign-in', ['user' => 'mallory'])->assertRedirect('/')->assertCookieMissing('dating-call-user');
    }

    public function test_the_api_needs_a_signed_in_user(): void
    {
        $this->as(null, 'GET', '/api/call')->assertUnauthorized();
        $this->as('mallory', 'POST', '/api/token', ['id' => 'call-x'])->assertUnauthorized();
    }

    public function test_you_can_only_call_your_matches(): void
    {
        $this->as('alex', 'POST', '/api/call', ['to' => 'alex'])->assertForbidden();
        $this->as('alex', 'POST', '/api/call', ['to' => 'mallory'])->assertForbidden();
        $this->as('alex', 'POST', '/api/call', [])->assertForbidden();
    }

    public function test_a_call_rings_on_the_other_side_and_is_answered(): void
    {
        $id = $this->callSam(answer: false);
        $this->as('alex', 'GET', '/api/call')->assertJsonPath('call.direction', 'outgoing')->assertJsonPath('call.state', 'ringing');
        $this->as('sam', 'GET', '/api/call')
            ->assertJsonPath('call.id', $id)
            ->assertJsonPath('call.direction', 'incoming')
            ->assertJsonPath('call.peer', ['id' => 'alex', 'name' => 'Alex']);
        // Only the person called can answer.
        $this->as('alex', 'POST', '/api/call/accept', ['id' => $id])->assertStatus(409);
        $this->as('sam', 'POST', '/api/call/accept', ['id' => $id])->assertOk()->assertJsonPath('call.state', 'active');
    }

    public function test_calling_someone_who_is_in_a_call_is_busy(): void
    {
        $this->callSam(answer: false);
        $this->as('sam', 'POST', '/api/call', ['to' => 'alex'])->assertStatus(409)->assertExactJson(['error' => 'busy']);
    }

    public function test_ending_is_cancel_decline_or_hang_up_by_the_state(): void
    {
        $id = $this->callSam(answer: false);
        $this->as('alex', 'POST', '/api/call/end', ['id' => $id])->assertJsonPath('call.reason', 'canceled')->assertJsonPath('call.endedByMe', true);

        $id = $this->callSam(answer: false);
        $this->as('sam', 'POST', '/api/call/end', ['id' => $id])->assertJsonPath('call.reason', 'declined');
        $this->as('alex', 'GET', '/api/call')->assertJsonPath('call.reason', 'declined')->assertJsonPath('call.endedByMe', false);

        $id = $this->callSam();
        $this->as('sam', 'POST', '/api/call/end', ['id' => $id])->assertJsonPath('call.reason', 'hung_up');
    }

    public function test_a_token_is_only_for_the_two_people_of_an_answered_call(): void
    {
        $id = $this->callSam(answer: false);
        // Not answered yet.
        $this->as('alex', 'POST', '/api/token', ['id' => $id])->assertStatus(409)->assertExactJson(['error' => 'the call is ringing']);
        $this->as('sam', 'POST', '/api/call/accept', ['id' => $id]);

        $token = $this->as('sam', 'POST', '/api/token', ['id' => $id])->assertOk()->json('token');
        $claims = decodeToken($token)->claims;
        $this->assertSame($id, $claims['room']);
        $this->assertSame('sam', $claims['sub']);
        $this->assertSame('Sam', $claims['name']);
        $this->assertTrue($claims['moderation']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
        $this->assertSame(600, $claims['exp'] - $claims['iat']);
        $this->assertSame((new AccessToken(self::API_SECRET))->keyId, decodeToken($token)->header['kid']);

        // Someone else's call, a made-up id, or a call that ended.
        $other = $this->app->make(Calls::class)->start('robin', 'kai');
        $this->as('alex', 'POST', '/api/token', ['id' => $other->id])->assertNotFound();
        $this->as('alex', 'POST', '/api/token', ['id' => 'call-00000000-0000-0000-0000-000000000000'])->assertNotFound();
        $this->as('alex', 'POST', '/api/token', ['id' => '../x'])->assertNotFound();
        $this->as('alex', 'POST', '/api/call/end', ['id' => $id]);
        $this->as('alex', 'POST', '/api/token', ['id' => $id])->assertStatus(409);
    }

    public function test_too_many_requests_from_one_user_are_refused(): void
    {
        for ($i = 0; $i < 150; $i++) {
            $this->as('alex', 'GET', '/api/call')->assertOk();
        }
        $this->as('alex', 'GET', '/api/call')->assertStatus(429)->assertExactJson(['error' => 'too many requests, slow down']);
        // Someone else is not affected.
        $this->as('sam', 'GET', '/api/call')->assertOk();
    }

    public function test_without_the_api_secret_the_answer_says_what_to_set(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $id = $this->callSam();
        $this->as('alex', 'POST', '/api/token', ['id' => $id])->assertStatus(500)->assertExactJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }

    public function test_a_call_ended_by_the_server_is_described_from_each_side(): void
    {
        $id = $this->callSam();
        $call = $this->app->make(Calls::class)->end($id, 'reported', 'sam');
        $this->assertSame(Call::ENDED, $call->state);
        $this->as('sam', 'GET', '/api/call')->assertJsonPath('call.endedByMe', true);
        $this->as('alex', 'GET', '/api/call')->assertJsonPath('call.reason', 'reported')->assertJsonPath('call.endedByMe', false);
    }
}
