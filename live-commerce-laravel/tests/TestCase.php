<?php

namespace Tests;

use App\Services\Visitors;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const HOST_PASSCODE = 'host passcode for tests';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.host.passcode' => self::HOST_PASSCODE,
            'services.show.room' => 'shop-test',
        ]);
        $this->fakeApi();
    }

    /** Joins with $name (and the passcode for the host) and returns the cookie's value. */
    protected function joinAs(string $name, string $passcode = ''): string
    {
        $this->forgetCookies();
        $res = $this->postJson('/api/join', ['name' => $name, 'passcode' => $passcode])->assertOk();

        return $res->headers->getCookies()[0]->getValue();
    }

    /** Sends $method $path as the visitor with this cookie value, or without one. */
    protected function as(?string $cookie, string $method, string $path, array $body = []): TestResponse
    {
        $this->forgetCookies();
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(Visitors::COOKIE, $cookie);
        }

        return $this->json($method, $path, $body);
    }

    private function forgetCookies(): void
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }

    /** The product cards sent to the room, in order. */
    protected function sentCards(): array
    {
        return array_map(function ($request) {
            $body = json_decode($request->body, true);
            $this->assertSame('https://api.purpleume.com/v1/rooms/shop-test/messages', $request->url);
            $this->assertSame('product', $body['topic']);
            $this->assertArrayNotHasKey('to', $body);

            return json_decode($body['payload'], true);
        }, $this->api->requests);
    }
}
