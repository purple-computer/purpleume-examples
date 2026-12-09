<?php

namespace Tests\Feature;

use App\Services\Viewers;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class ViewerTest extends TestCase
{
    /** Joins as a new viewer: [cookie value, viewer id, answer]. */
    private function join(string $name = 'Ada'): array
    {
        $res = $this->postWith([], '/api/join', ['name' => $name])->assertOk();
        $cookie = $res->headers->getCookies()[0];
        $this->assertSame(Viewers::COOKIE, $cookie->getName());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());

        return [$cookie->getValue(), decodeToken($res->json('token'))->claims['sub'], $res->json()];
    }

    /** Raises the hand and lets the host bring the viewer on stage. */
    private function bringOnStage(string $cookie, string $id): void
    {
        $this->asViewer($cookie, '/api/hand', ['raised' => true])->assertOk()->assertJson(['state' => 'raised']);
        $this->asHost($this->hostCookie(), '/api/host/bring', ['viewer' => $id])->assertNoContent();
    }

    public function test_healthz_and_the_pages(): void
    {
        $this->withoutVite();
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('Live stage');
        $this->get('/host')->assertOk()->assertSee('Host passcode');
    }

    public function test_a_viewer_gets_a_view_only_token_for_the_room_chosen_by_the_server(): void
    {
        [$cookie, $id, $answer] = $this->join("  Ada\u{0007}  Lovelace ");
        $this->assertSame('audience', $answer['state']);
        $claims = decodeToken($answer['token'])->claims;
        $this->assertSame('live-stage', $claims['room']);
        $this->assertMatchesRegularExpression('/^v-[0-9a-f]{32}$/', $id);
        // The identity others see is not the cookie value.
        $this->assertStringNotContainsString(substr($cookie, 2), $id);
        $this->assertSame('Ada Lovelace', $claims['name']);
        $this->assertSame(600, $claims['exp'] - $claims['iat']);
        $this->assertEquals(['publish' => false, 'subscribe' => true, 'sources' => [], 'message' => false], $claims['grants']);
        $this->assertArrayNotHasKey('moderation', $claims);

        // The same cookie: the same viewer and name.
        $again = decodeToken($this->asViewer($cookie, '/api/token')->assertOk()->json('token'))->claims;
        $this->assertSame([$id, 'Ada Lovelace'], [$again['sub'], $again['name']]);
    }

    public function test_room_name_changes_the_room(): void
    {
        config(['services.stage.room' => 'other-show']);
        $this->assertSame('other-show', decodeToken($this->join()[2]['token'])->claims['room']);
    }

    public function test_without_a_cookie_only_join_answers(): void
    {
        foreach (['/api/token', '/api/hand', '/api/me', '/api/leave-stage'] as $path) {
            $this->postWith([], $path)->assertNotFound()->assertJson(['error' => 'join first']);
            $this->asViewer('c-made-up', $path)->assertNotFound();
        }
    }

    public function test_on_stage_the_token_can_publish_with_its_own_identity_and_moderation(): void
    {
        [$cookie, $id] = $this->join();
        $this->bringOnStage($cookie, $id);
        $this->asViewer($cookie, '/api/me')->assertJson(['state' => 'stage']);

        $res = $this->asViewer($cookie, '/api/token')->assertOk()->assertJson(['state' => 'stage']);
        $claims = decodeToken($res->json('token'))->claims;
        $this->assertMatchesRegularExpression('/^'.preg_quote($id).'\.stage-[0-9a-f]{8}$/', $claims['sub']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
        $this->assertTrue($claims['moderation']);
    }

    public function test_send_back_removes_the_stage_identity_with_a_ban_and_the_next_token_is_view_only(): void
    {
        [$cookie, $id] = $this->join();
        $this->bringOnStage($cookie, $id);
        $stageIdentity = decodeToken($this->asViewer($cookie, '/api/token')->json('token'))->claims['sub'];

        $this->asHost($this->hostCookie(), '/api/host/send-back', ['viewer' => $id])->assertNoContent();
        $this->assertCount(1, $this->api->requests);
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/live-stage/participants/{$stageIdentity}?ban=true", $this->api->requests[0]->url);

        $claims = decodeToken($this->asViewer($cookie, '/api/token')->assertJson(['state' => 'audience'])->json('token'))->claims;
        $this->assertSame([$id, false], [$claims['sub'], $claims['grants']['publish']]);
        // Not on stage any more: a second send back calls nothing.
        $this->asHost($this->hostCookie(), '/api/host/send-back', ['viewer' => $id])->assertNoContent();
        $this->assertCount(1, $this->api->requests);
    }

    public function test_a_guest_can_leave_the_stage_even_after_leaving_the_room(): void
    {
        [$cookie, $id] = $this->join();
        $this->bringOnStage($cookie, $id);
        // not_found: the guest had already left the room.
        $this->fakeApi(new Response(404, ['content-type' => 'application/json'], json_encode(['error' => ['code' => 'not_found', 'message' => 'no such participant']])));
        $this->asViewer($cookie, '/api/leave-stage')->assertNoContent();
        $this->asViewer($cookie, '/api/me')->assertJson(['state' => 'audience']);
    }

    public function test_other_errors_of_the_rest_api_are_not_hidden(): void
    {
        [$cookie, $id] = $this->join();
        $this->bringOnStage($cookie, $id);
        $this->fakeApi(new Response(401, ['content-type' => 'application/json'], json_encode(['error' => ['code' => 'unauthorized', 'message' => 'bad key']])));
        $this->asViewer($cookie, '/api/leave-stage')->assertServerError();
    }

    public function test_viewer_requests_are_limited_per_viewer_and_per_ip_address(): void
    {
        [$cookie] = $this->join();
        for ($i = 0; $i < 20; $i++) {
            $this->asViewer($cookie, '/api/hand', ['raised' => true], '203.0.113.9')->assertOk();
        }
        $this->asViewer($cookie, '/api/hand', ['raised' => true], '203.0.113.9')->assertTooManyRequests()->assertJson(['error' => 'too many requests, slow down']);
        // Another viewer is not slowed down by the first.
        [$other] = $this->join('Grace');
        $this->asViewer($other, '/api/hand', ['raised' => true], '203.0.113.9')->assertOk();
    }

    public function test_without_the_api_secret_the_api_says_what_to_set(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $this->postWith([], '/api/join', ['name' => 'Ada'])->assertServerError()->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
