<?php

namespace Tests;

use App\Services\HostSession;
use App\Services\Viewers;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const HOST_PASSCODE = 'correct horse battery';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.host.passcode' => self::HOST_PASSCODE,
        ]);
        $this->fakeApi();
    }

    /**
     * Sends POST $path with these cookies (name => value) and nothing else,
     * from $ip.
     */
    protected function postWith(array $cookies, string $path, ?array $body = null, string $ip = '127.0.0.1'): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        $this->serverVariables = ['REMOTE_ADDR' => $ip];
        foreach ($cookies as $name => $value) {
            $this->withCredentials()->withUnencryptedCookie($name, $value);
        }

        return $this->postJson($path, $body ?? []);
    }

    protected function asViewer(string $cookie, string $path, ?array $body = null, string $ip = '127.0.0.1'): TestResponse
    {
        return $this->postWith([Viewers::COOKIE => $cookie], $path, $body, $ip);
    }

    protected function asHost(string $cookie, string $path, ?array $body = null): TestResponse
    {
        return $this->postWith([HostSession::COOKIE => $cookie], $path, $body);
    }

    /** Signs in as the host and returns the cookie's value. */
    protected function hostCookie(): string
    {
        $res = $this->postWith([], '/api/host/sign-in', ['passcode' => self::HOST_PASSCODE])->assertNoContent();

        return $res->headers->getCookies()[0]->getValue();
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
