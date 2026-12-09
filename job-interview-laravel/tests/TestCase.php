<?php

namespace Tests;

use App\Services\Keys;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'interviewer passcode for tests';

    public const WEBHOOK_SECRET = 'whsec_test_job_interview';

    public const RECORDER_SECRET = 'recorder secret for tests';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.webhook_secret' => self::WEBHOOK_SECRET,
            'services.interviewer.passcode' => self::PASSCODE,
            'services.recorder.url' => 'http://recorder.test',
            'services.recorder.secret' => self::RECORDER_SECRET,
        ]);
        $this->fakeApi();
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }

    /** Signs in as an interviewer and returns the cookie's value. */
    protected function signIn(string $name = 'Ada'): string
    {
        $res = $this->as(null)->postJson('/api/session', ['name' => $name, 'passcode' => self::PASSCODE])->assertOk();

        return $res->headers->getCookies()[0]->getValue();
    }

    /** The next request with this session cookie, or with none. */
    protected function as(?string $cookie): static
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(Keys::COOKIE, $cookie);
        }

        return $this;
    }

    /** Schedules an interview as $cookie and returns [id, candidate key]. */
    protected function schedule(string $cookie): array
    {
        $link = $this->as($cookie)->postJson('/api/interviews', ['candidateName' => 'Grace', 'position' => 'Engineer'])->assertOk()->json('candidateLink');
        preg_match('#^/i/([0-9a-f]{10})\#k=([\w-]+)$#', $link, $m);
        $this->assertCount(3, $m, $link);

        return [$m[1], $m[2]];
    }

    protected function tokenFor(?string $cookie, string $id, array $body = []): TestResponse
    {
        return $this->as($cookie)->postJson("/api/interviews/{$id}/token", $body);
    }
}
