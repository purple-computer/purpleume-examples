<?php

namespace Tests;

use App\Http\Controllers\ClassController;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const TEACHER_PASSCODE = 'correct horse';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.teacher.passcode' => self::TEACHER_PASSCODE,
        ]);
        $this->fakeApi();
    }

    /** Sends a request with the session cookie $cookie, or without one. */
    protected function as(?string $cookie, string $method, string $path, array $body = [], array $server = []): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        $this->serverVariables = $server;
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(ClassController::COOKIE, $cookie);
        }

        return $this->json($method, $path, $body);
    }

    /** The session cookie a response sets. */
    protected function cookieOf(TestResponse $response): string
    {
        foreach ($response->headers->getCookies() as $cookie) {
            if ($cookie->getName() === ClassController::COOKIE) {
                return (string) $cookie->getValue();
            }
        }
        $this->fail('no session cookie');
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
