<?php

namespace Tests\Feature;

use App\Services\Tickets;
use Tests\TestCase;

use function Purpleume\decodeToken;

class WidgetTest extends TestCase
{
    public function test_only_allowed_sites_and_this_server_may_use_the_widget(): void
    {
        $this->widget('call', ['name' => 'Ana'], 'https://evil.example')->assertForbidden();
        $this->resetCookies();
        $this->postJson('/api/visitor/call', ['name' => 'Ana'])->assertForbidden();
        $this->widget('call', ['name' => 'Ana'], 'https://www.example.com')->assertOk();
        // This server's own pages (the demo page).
        $this->widget('call', ['name' => 'Ana'], rtrim((string) config('app.url'), '/'))->assertOk();
        $this->widget('call', ['name' => 'Ana'])->assertOk()
            ->assertHeader('Access-Control-Allow-Origin', self::SITE);
    }

    public function test_the_preflight_answers_allowed_sites_only(): void
    {
        $preflight = fn (string $origin) => $this->withHeaders([
            'Origin' => $origin,
            'Access-Control-Request-Method' => 'POST',
            'Access-Control-Request-Headers' => 'content-type',
        ])->options('/api/visitor/call');
        $preflight(self::SITE)->assertHeader('Access-Control-Allow-Origin', self::SITE);
        $this->resetCookies();
        $preflight('https://evil.example')->assertHeaderMissing('Access-Control-Allow-Origin');
    }

    public function test_a_visitor_waits_and_gets_a_token_once_an_agent_answers(): void
    {
        $call = $this->widget('call', ['name' => "Ana\u{0007}", 'page' => self::SITE.'/pricing'])->assertOk()->json();
        $this->widget('wait', $call)->assertJson(['status' => 'waiting', 'position' => 1]);
        // Without the key, nothing.
        $this->widget('wait', ['ticket' => $call['ticket'], 'key' => 'guess'])->assertNotFound();

        $queue = $this->asAgent()->getJson('/api/agent/queue')->assertOk()->json('waiting');
        $this->assertSame(['Ana', self::SITE.'/pricing', self::SITE], [$queue[0]['name'], $queue[0]['page'], $queue[0]['site']]);

        $answer = $this->asAgent()->postJson('/api/agent/accept', ['id' => $call['ticket']])->assertOk()->json();
        $agent = decodeToken($answer['token'])->claims;
        $visitor = decodeToken($this->widget('wait', $call)->assertJson(['status' => 'accepted', 'agentName' => 'Mia'])->json('token'))->claims;

        $this->assertSame(Tickets::roomOf($call['ticket']), $agent['room']);
        $this->assertSame($agent['room'], $visitor['room']);
        $this->assertSame("visitor-{$call['ticket']}", $visitor['sub']);
        $this->assertStringStartsWith('agent-', $agent['sub']);
        $this->assertSame(['camera', 'microphone'], $visitor['grants']['sources']);
        $this->assertSame(['camera', 'microphone', 'screen'], $agent['grants']['sources']);
        $this->assertFalse($visitor['grants']['message']);
        $this->assertSame(600, $visitor['exp'] - $visitor['iat']);
    }

    public function test_two_agents_cannot_answer_the_same_visitor(): void
    {
        $call = $this->widget('call', ['name' => 'Ana'])->json();
        $this->asAgent('Mia')->postJson('/api/agent/accept', ['id' => $call['ticket']])->assertOk();
        $this->asAgent('Leo')->postJson('/api/agent/accept', ['id' => $call['ticket']])->assertStatus(409);
        $this->assertCount(0, $this->asAgent()->getJson('/api/agent/queue')->json('waiting'));
    }

    public function test_a_visitor_who_stops_asking_leaves_the_queue(): void
    {
        $call = $this->widget('call', ['name' => 'Ana'])->json();
        $this->travel(Tickets::WAIT_SECONDS + 1)->seconds();
        $this->assertCount(0, $this->asAgent()->getJson('/api/agent/queue')->json('waiting'));
        $this->asAgent()->postJson('/api/agent/accept', ['id' => $call['ticket']])->assertStatus(409);
    }

    public function test_hanging_up_closes_the_room_of_an_answered_call(): void
    {
        $waiting = $this->widget('call', ['name' => 'Ben'])->json();
        $this->widget('end', $waiting)->assertOk();
        // Not answered yet: there is no room to close.
        $this->assertCount(0, $this->api->requests);

        $call = $this->widget('call', ['name' => 'Ana'])->json();
        $this->asAgent()->postJson('/api/agent/accept', ['id' => $call['ticket']]);
        $this->widget('end', $call)->assertOk();
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame('https://api.purpleume.com/v1/rooms/'.Tickets::roomOf($call['ticket']), $this->api->requests[0]->url);
        $this->widget('wait', $call)->assertJson(['status' => 'ended']);
    }

    public function test_calls_from_one_address_are_limited(): void
    {
        for ($i = 0; $i < 5; $i++) {
            $this->widget('call', ['name' => 'Ana'])->assertOk();
        }
        $this->widget('call', ['name' => 'Ana'])->assertStatus(429);
    }
}
