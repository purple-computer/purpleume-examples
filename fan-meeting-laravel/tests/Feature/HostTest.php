<?php

namespace Tests\Feature;

use App\Services\HostSession;
use Tests\TestCase;

use function Purpleume\decodeToken;

class HostTest extends TestCase
{
    public function test_the_staff_routes_need_the_passcode(): void
    {
        foreach ([['post', '/api/host/token'], ['get', '/api/host/state'], ['get', '/api/host/tickets'], ['post', '/api/host/tickets'], ['post', '/api/host/control']] as [$method, $path]) {
            $this->anonymous()->{$method.'Json'}($path)->assertUnauthorized();
        }
        // A cookie signed with another passcode does not count.
        $this->anonymous()->withCredentials()->withUnencryptedCookie(HostSession::COOKIE, (time() + 60).'.forged')->getJson('/api/host/state')->assertUnauthorized();

        $this->anonymous()->postJson('/api/host', ['passcode' => 'wrong'])->assertForbidden();
        $res = $this->anonymous()->postJson('/api/host', ['passcode' => self::PASSCODE])->assertOk();
        $cookie = $res->getCookie(HostSession::COOKIE, decrypt: false);
        $this->assertTrue($cookie->isHttpOnly());
        $this->anonymous()->withCredentials()->withUnencryptedCookie(HostSession::COOKIE, $cookie->getValue())->getJson('/api/host/state')->assertOk();
    }

    public function test_sign_in_is_rate_limited(): void
    {
        for ($i = 0; $i < 5; $i++) {
            $this->anonymous()->postJson('/api/host', ['passcode' => 'wrong'])->assertForbidden();
        }
        $this->anonymous()->postJson('/api/host', ['passcode' => self::PASSCODE])->assertStatus(429);
    }

    public function test_a_short_passcode_is_a_setting_to_fix(): void
    {
        config(['services.host.passcode' => 'short']);
        $this->anonymous()->postJson('/api/host', ['passcode' => 'short'])->assertStatus(500)
            ->assertJson(['error' => 'Set HOST_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_the_talents_token(): void
    {
        $claims = decodeToken($this->asHost()->postJson('/api/host/token')->assertOk()->json('token'))->claims;
        $this->assertSame(self::ROOM, $claims['room']);
        $this->assertSame('talent', $claims['sub']);
        $this->assertSame(300, $claims['exp'] - $claims['iat']);
        $this->assertSame(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
    }

    public function test_issuing_and_listing_tickets(): void
    {
        $this->asHost()->postJson('/api/host/tickets', ['count' => 0, 'turnSeconds' => 60])->assertStatus(422);
        $this->asHost()->postJson('/api/host/tickets', ['count' => 2, 'turnSeconds' => 5])->assertStatus(422);
        $this->asHost()->postJson('/api/host/tickets', ['count' => 2, 'turnSeconds' => 60])->assertOk()->assertExactJson(['issued' => 2]);

        $tickets = $this->asHost()->getJson('/api/host/tickets')->assertOk()->json('tickets');
        $this->assertCount(2, $tickets);
        $this->assertMatchesRegularExpression('#^http://localhost(:\d+)?/\?code=[0-9a-f-]{36}$#', $tickets[0]['link']);
        $this->assertSame('unused', $tickets[0]['status']);
    }

    public function test_pause_resume_and_end_this_turn_now(): void
    {
        [$a, $b] = $this->queueFans(60, 'Ann', 'Ben');
        $this->asHost()->postJson('/api/host/control', ['action' => 'end'])->assertNotFound();
        $this->asHost()->postJson('/api/host/control', ['action' => 'pause'])->assertExactJson(['paused' => true]);
        $this->asHost()->getJson('/api/host/state')->assertJson(['current' => null, 'paused' => true])->assertJsonCount(2, 'queued');

        $this->asHost()->postJson('/api/host/control', ['action' => 'resume'])->assertExactJson(['paused' => false]);
        $this->asHost()->getJson('/api/host/state')->assertJson(['current' => ['id' => $a->id, 'name' => 'Ann', 'status' => 'called']]);

        $this->asHost()->postJson('/api/host/control', ['action' => 'end'])->assertExactJson(['ended' => $a->id]);
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertStringEndsWith("/participants/fan-{$a->id}?ban=true", $this->api->requests[0]->url);
        $this->asHost()->getJson('/api/host/state')->assertJson(['current' => ['id' => $b->id, 'status' => 'called']]);

        $this->asHost()->postJson('/api/host/control', ['action' => 'nap'])->assertStatus(400);
    }
}
