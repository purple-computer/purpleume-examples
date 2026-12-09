<?php

namespace Tests\Feature;

use App\Http\Controllers\MeetingController;
use App\Services\Meetings;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

use function Purpleume\decodeToken;

class MeetingTest extends TestCase
{
    private function newMeeting(): string
    {
        return $this->postJson('/api/meetings', ['passcode' => self::HOST_PASSCODE])->assertOk()->json('id');
    }

    /** Joins $id as $name and returns the cookie's value. */
    private function joinAs(string $id, string $name): string
    {
        $res = $this->postJson("/api/meetings/{$id}/join", ['name' => $name])->assertNoContent();
        $cookie = $res->headers->getCookies()[0];
        $this->assertSame(MeetingController::COOKIE, $cookie->getName());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());

        return $cookie->getValue();
    }

    private function tokenWith(string $id, ?string $cookie): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(MeetingController::COOKIE, $cookie);
        }

        return $this->postJson("/api/meetings/{$id}/token");
    }

    public function test_healthz_and_the_pages_are_served(): void
    {
        $this->withoutVite();
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('New meeting');
        $this->get('/m/'.$this->newMeeting())->assertOk()->assertSee('Join the meeting');
        $this->get('/m/k7mq2dxp4a-000000000000')->assertNotFound();
    }

    public function test_only_the_host_passcode_creates_a_meeting(): void
    {
        $this->postJson('/api/meetings', ['passcode' => 'wrong'])->assertForbidden();
        $this->postJson('/api/meetings', [])->assertForbidden();
        $res = $this->postJson('/api/meetings', ['passcode' => self::HOST_PASSCODE])->assertOk();
        $this->assertSame('/m/'.$res->json('id'), $res->json('path'));
        $this->assertNotNull($this->app->make(Meetings::class)->roomOf($res->json('id')));
    }

    public function test_the_passcode_cannot_be_guessed_quickly(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->postJson('/api/meetings', ['passcode' => "guess {$i}"])->assertForbidden();
        }
        $this->postJson('/api/meetings', ['passcode' => self::HOST_PASSCODE])->assertTooManyRequests();
    }

    public function test_without_a_long_enough_passcode_nobody_creates_meetings(): void
    {
        config(['services.host.passcode' => 'short']);
        $this->postJson('/api/meetings', ['passcode' => 'short'])->assertServerError()->assertJson(['error' => 'Set HOST_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_the_token_is_for_the_meetings_room_with_the_name_from_the_lobby(): void
    {
        $id = $this->newMeeting();
        $cookie = $this->joinAs($id, '  Ada  ');
        $claims = decodeToken($this->tokenWith($id, $cookie)->assertOk()->json('token'))->claims;

        $this->assertSame($this->app->make(Meetings::class)->roomOf($id), $claims['room']);
        $this->assertMatchesRegularExpression('/^u-[0-9a-f-]{36}$/', $claims['sub']);
        $this->assertSame('Ada', $claims['name']);
        $this->assertSame(MeetingController::TOKEN_TTL, $claims['exp'] - $claims['iat']);
        $this->assertSame('global', $claims['region']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone', 'screen'], 'message' => false], $claims['grants']);

        // The same person after a reload: the same identity.
        $again = decodeToken($this->tokenWith($id, $cookie)->json('token'))->claims;
        $this->assertSame($claims['sub'], $again['sub']);
        // Another person: another identity.
        $other = decodeToken($this->tokenWith($id, $this->joinAs($id, 'Grace'))->json('token'))->claims;
        $this->assertNotSame($claims['sub'], $other['sub']);
    }

    public function test_no_token_without_the_cookie_with_a_forged_one_or_for_another_meeting(): void
    {
        $id = $this->newMeeting();
        $other = $this->newMeeting();
        $this->tokenWith($id, null)->assertUnauthorized();
        $this->tokenWith($id, 'eyJ4IjoxfQ.forged')->assertUnauthorized();
        $this->tokenWith($id, $this->joinAs($other, 'Ada'))->assertForbidden();
        $this->tokenWith('k7mq2dxp4a-000000000000', $this->joinAs($id, 'Ada'))->assertNotFound();
    }

    public function test_a_name_is_needed_and_only_for_a_real_meeting(): void
    {
        $id = $this->newMeeting();
        $this->postJson("/api/meetings/{$id}/join", ['name' => " \u{200B} "])->assertStatus(400);
        $this->postJson("/api/meetings/{$id}/join", [])->assertStatus(400);
        $this->postJson('/api/meetings/k7mq2dxp4a-000000000000/join', ['name' => 'Ada'])->assertNotFound();
    }

    public function test_without_the_api_secret_the_api_says_what_to_set(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $this->app->forgetInstance(Meetings::class);
        $this->postJson('/api/meetings', ['passcode' => self::HOST_PASSCODE])->assertServerError()->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
