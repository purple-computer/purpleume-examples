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

    public const WEBHOOK_SECRET = 'whsec_test_random_chat';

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

    /**
     * Sends POST $path as the visitor with this cookie value, or as a new
     * visitor without one.
     */
    protected function postAs(?string $cookie, string $path, array $server = []): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        $this->serverVariables = $server;
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(Visitors::COOKIE, $cookie);
        }

        return $this->postJson($path);
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
