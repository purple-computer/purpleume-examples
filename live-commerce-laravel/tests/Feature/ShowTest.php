<?php

namespace Tests\Feature;

use App\Http\Controllers\ShowController;
use App\Services\Visitors;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class ShowTest extends TestCase
{
    private function notFound(): Response
    {
        return new Response(404, ['content-type' => 'application/json'], json_encode(['error' => ['code' => 'not_found', 'message' => 'room not found']]));
    }

    public function test_healthz_and_the_page_are_served(): void
    {
        $this->withoutVite();
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('Live shopping')->assertSee('Cast-iron teapot, 0.8 l');
    }

    public function test_the_host_gets_camera_and_microphone_and_viewers_only_comments(): void
    {
        $host = decodeToken($this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/token')->assertOk()->json('token'))->claims;
        $this->assertSame('shop-test', $host['room']);
        $this->assertMatchesRegularExpression('/^host-[0-9a-f-]{13}$/', $host['sub']);
        $this->assertSame('Ana', $host['name']);
        $this->assertSame(ShowController::TOKEN_TTL, $host['exp'] - $host['iat']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => true], $host['grants']);

        $viewer = $this->as($this->joinAs('Bo'), 'POST', '/api/token')->assertOk();
        $this->assertSame('viewer', $viewer->json('role'));
        $claims = decodeToken($viewer->json('token'))->claims;
        $this->assertMatchesRegularExpression('/^viewer-/', $claims['sub']);
        $this->assertEquals(['publish' => false, 'subscribe' => true, 'sources' => [], 'message' => true], $claims['grants']);
    }

    public function test_no_token_without_a_session_or_with_a_forged_one(): void
    {
        $this->as(null, 'POST', '/api/token')->assertUnauthorized();
        $cookie = $this->joinAs('Bo');
        [$data, $mac] = explode('.', $cookie);
        $forged = rtrim(strtr(base64_encode(json_encode(['id' => 'x', 'name' => 'Bo', 'role' => 'host', 'exp' => time() + 99])), '+/', '-_'), '=');
        $this->as("{$forged}.{$mac}", 'POST', '/api/token')->assertUnauthorized();
    }

    public function test_a_name_is_needed_and_a_wrong_passcode_is_refused_and_counted(): void
    {
        $this->postJson('/api/join', ['name' => '  '])->assertStatus(400);
        for ($i = 0; $i < 10; $i++) {
            $this->postJson('/api/join', ['name' => 'Eve', 'passcode' => "guess {$i}"])->assertForbidden()->assertJson(['error' => 'wrong host passcode']);
        }
        $this->postJson('/api/join', ['name' => 'Eve', 'passcode' => 'guess again'])->assertTooManyRequests();
        // Watching needs no passcode and is not limited.
        $this->postJson('/api/join', ['name' => 'Eve'])->assertOk()->assertJson(['role' => 'viewer']);
    }

    public function test_without_a_long_enough_host_passcode_nobody_hosts(): void
    {
        config(['services.host.passcode' => 'short']);
        $this->postJson('/api/join', ['name' => 'Ana', 'passcode' => 'short'])->assertServerError()->assertJson(['error' => 'Set HOST_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_show_now_sends_the_card_from_the_catalog_to_everyone_and_late_viewers_read_it(): void
    {
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'teapot'])->assertOk();
        $this->assertSame([['id' => 'teapot', 'name' => 'Cast-iron teapot, 0.8 l', 'price' => 6800, 'currency' => 'usd', 'stock' => 12, 'sold' => 0]], $this->sentCards());
        $this->as($this->joinAs('Bo'), 'GET', '/api/show')->assertOk()->assertJsonPath('card.id', 'teapot');
        $this->as(null, 'GET', '/api/show')->assertUnauthorized();
    }

    public function test_viewers_cannot_show_products_and_unknown_products_are_refused(): void
    {
        $this->as($this->joinAs('Bo'), 'POST', '/api/show', ['productId' => 'teapot'])->assertForbidden();
        $this->as(null, 'POST', '/api/show', ['productId' => 'teapot'])->assertUnauthorized();
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'nope'])->assertNotFound();
        $this->assertCount(0, $this->api->requests);
    }

    public function test_a_purchase_updates_the_stock_and_sold_count_on_every_card(): void
    {
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'mug'])->assertOk();
        $viewer = $this->joinAs('Bo');
        $res = $this->as($viewer, 'POST', '/api/buy', ['productId' => 'mug'])->assertOk();
        $this->assertMatchesRegularExpression('/^ord_/', $res->json('order.id'));
        $this->assertMatchesRegularExpression('/^viewer-/', $res->json('order.buyer'));
        $this->assertSame(2400, $res->json('order.amount'));
        $last = $this->sentCards()[1];
        $this->assertSame([29, 1], [$last['stock'], $last['sold']]);
    }

    public function test_only_the_product_on_screen_can_be_bought_and_never_more_than_the_stock(): void
    {
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'tray'])->assertOk();
        $viewer = $this->joinAs('Bo');
        $this->as($viewer, 'POST', '/api/buy', ['productId' => 'mug'])->assertStatus(409);
        $this->as(null, 'POST', '/api/buy', ['productId' => 'tray'])->assertUnauthorized();
        // Eight trays, ten orders: eight go through.
        $codes = [];
        for ($i = 0; $i < 10; $i++) {
            $codes[] = $this->as($viewer, 'POST', '/api/buy', ['productId' => 'tray'])->status();
        }
        $this->assertSame([200, 200, 200, 200, 200, 200, 200, 200, 409, 409], $codes);
        $this->as($viewer, 'GET', '/api/show')->assertJsonPath('card.stock', 0)->assertJsonPath('card.sold', 8);
    }

    public function test_the_room_not_being_open_yet_does_not_stop_show_now_or_buy(): void
    {
        $this->fakeApi($this->notFound(), $this->notFound());
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'mug'])->assertOk();
        $this->as($this->joinAs('Bo'), 'POST', '/api/buy', ['productId' => 'mug'])->assertOk();
    }

    public function test_other_rest_errors_are_not_hidden(): void
    {
        $this->fakeApi(new Response(401, ['content-type' => 'application/json'], json_encode(['error' => ['code' => 'unauthorized', 'message' => 'bad key']])));
        $this->as($this->joinAs('Ana', self::HOST_PASSCODE), 'POST', '/api/show', ['productId' => 'mug'])->assertServerError();
    }

    public function test_the_cookie_is_http_only_and_same_site(): void
    {
        $cookie = $this->postJson('/api/join', ['name' => 'Bo'])->headers->getCookies()[0];
        $this->assertSame(Visitors::COOKIE, $cookie->getName());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());
    }

    public function test_without_the_api_secret_the_api_says_what_to_set(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $this->postJson('/api/join', ['name' => 'Bo'])->assertServerError()->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
