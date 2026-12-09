<?php

namespace Tests;

use App\Http\Middleware\SignedIn;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const WEBHOOK_SECRET = 'whsec_test_dating_call';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.webhook_secret' => self::WEBHOOK_SECRET,
        ]);
        $this->fakeApi();
    }

    /** Sends $method $path as the signed-in user $user (or signed out with null). */
    protected function as(?string $user, string $method, string $path, array $body = [], array $server = []): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        $this->serverVariables = $server;
        if ($user !== null) {
            $this->withCredentials()->withUnencryptedCookie(SignedIn::COOKIE, $user);
        }

        return $this->json($method, $path, $body);
    }

    /** Alex calls Sam, and Sam answers when $answer. Returns the call's id. */
    protected function callSam(bool $answer = true): string
    {
        $id = $this->as('alex', 'POST', '/api/call', ['to' => 'sam'])->assertOk()->json('call.id');
        if ($answer) {
            $this->as('sam', 'POST', '/api/call/accept', ['id' => $id])->assertOk();
        }

        return $id;
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
