<?php

namespace Tests;

use App\Services\AgentSession;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\Request;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'a passcode for the tests';

    /** One of ALLOWED_ORIGINS in phpunit.xml. */
    public const SITE = 'https://shop.example.com';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.widget.agent_passcode' => self::PASSCODE,
        ]);
        $this->fakeApi();
        // The pages render without the Vite build (npm run build).
        $this->withoutVite();
    }

    /** POST from the widget on $origin. */
    protected function widget(string $path, array $body = [], string $origin = self::SITE): TestResponse
    {
        $this->resetCookies();

        return $this->withHeaders(['Origin' => $origin])->postJson("/api/visitor/{$path}", $body);
    }

    /** The next request is sent by an agent, signed in with this name. */
    protected function asAgent(string $name = 'Mia'): static
    {
        $this->resetCookies();
        $cookie = $this->app->make(AgentSession::class)->signIn(self::PASSCODE, $name, Request::create('/'));

        return $this->withCredentials()->withUnencryptedCookie(AgentSession::COOKIE, $cookie->getValue());
    }

    protected function resetCookies(): void
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        $this->defaultHeaders = [];
    }

    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
