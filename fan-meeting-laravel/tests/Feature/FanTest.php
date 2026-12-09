<?php

namespace Tests\Feature;

use App\Http\Controllers\FanController;
use Purpleume\AccessToken;
use Tests\TestCase;

use function Purpleume\decodeToken;

class FanTest extends TestCase
{
    public function test_the_pages_and_the_health_check_answer(): void
    {
        $this->withoutVite();
        $this->get('/')->assertOk()->assertSee('Join the queue');
        $this->anonymous()->get('/talent')->assertOk()->assertSee('Passcode');
        $this->asHost()->get('/talent')->assertOk()->assertSee('Start the event');
        $this->get('/healthz')->assertOk();
    }

    public function test_a_ticket_joins_the_queue_once(): void
    {
        [$t] = $this->meeting()->issue(1, 30);

        $this->anonymous()->postJson('/api/redeem', ['code' => '00000000-0000-4000-8000-000000000000', 'name' => 'Ann'])
            ->assertNotFound()->assertExactJson(['error' => 'This ticket is not valid.']);
        $this->anonymous()->postJson('/api/redeem', ['code' => $t->code, 'name' => " \u{200B}\n "])->assertStatus(400);

        $res = $this->anonymous()->postJson('/api/redeem', ['code' => $t->code, 'name' => "  Ann\u{0007}  Lee  "])->assertOk();
        $cookie = $res->getCookie(FanController::TICKET_COOKIE, decrypt: false);
        $this->assertSame($t->code, $cookie->getValue());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());

        // Opened again: still one place in the queue, the first name kept.
        $this->anonymous()->postJson('/api/redeem', ['code' => $t->code, 'name' => 'Someone else'])->assertOk();
        $this->assertCount(1, $this->meeting()->queued());
        $this->assertSame('Ann Lee', $this->meeting()->queued()[0]->name);
    }

    public function test_no_token_before_the_turn_and_the_fans_token_at_it(): void
    {
        [$a, $b] = $this->queueFans(30, 'Ann', 'Ben');
        $this->anonymous()->postJson('/api/token')->assertUnauthorized();

        // The first poll calls Ann. Ben waits as number 1 of the queue behind her turn.
        $this->fanTurn($a)->assertOk()->assertJson(['status' => 'called', 'name' => 'Ann', 'endsAt' => 0]);
        $this->fanTurn($b)->assertOk()->assertJson(['status' => 'queued', 'position' => 1]);
        $this->asFan($b)->postJson('/api/token')->assertForbidden()->assertExactJson(['error' => 'It is not your turn.']);

        $token = $this->asFan($a)->postJson('/api/token')->assertOk()->json('token');
        $decoded = decodeToken($token);
        $claims = $decoded->claims;
        $this->assertSame(self::ROOM, $claims['room']);
        $this->assertSame("fan-{$a->id}", $claims['sub']);
        $this->assertSame('Ann', $claims['name']);
        $this->assertSame(60, $claims['exp'] - $claims['iat']);
        $this->assertSame(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
        $this->assertTrue($claims['moderation']);
        // Signed locally with the key that comes from the API secret.
        $this->assertSame((new AccessToken(self::API_SECRET))->keyId, $decoded->header['kid']);
    }

    public function test_a_used_ticket_cannot_be_redeemed_again(): void
    {
        [$a] = $this->queueFans(15, 'Ann');
        $this->fakeApi(self::inRoom('talent', "fan-{$a->id}"));
        $this->fanTurn($a); // called
        $this->travel(3)->seconds();
        $this->fanTurn($a); // live
        $this->travel(16)->seconds();
        $this->fanTurn($a)->assertJson(['status' => 'used']);

        $this->anonymous()->postJson('/api/redeem', ['code' => $a->code, 'name' => 'Ann'])->assertStatus(410);
        $this->asFan($a)->postJson('/api/token')->assertForbidden();
    }
}
