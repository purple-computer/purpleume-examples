<?php

namespace Tests;

use App\Services\People;
use App\Services\PresenterSession;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\Request;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'a passcode for the tests';

    public const WEBHOOK_SECRET = 'whsec_test_webinar';

    public const ROOM = 'webinar-test';

    protected FakeTransport $api;

    /** @var array<string, string> presenter name => cookie value */
    private array $presenters = [];

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.webhook_secret' => self::WEBHOOK_SECRET,
            'services.webinar.presenter_passcode' => self::PASSCODE,
            'services.webinar.room' => self::ROOM,
        ]);
        $this->fakeApi();
        // The pages render without the Vite build (npm run build).
        $this->withoutVite();
    }

    /** The next request is sent by this presenter, signed in. */
    protected function asPresenter(string $name = 'Mia'): static
    {
        $this->resetCookies();
        $this->presenters[$name] ??= $this->app->make(PresenterSession::class)->signIn(self::PASSCODE, $name, Request::create('/'))->getValue();

        return $this->withCredentials()->withUnencryptedCookie(PresenterSession::COOKIE, $this->presenters[$name]);
    }

    /** Joins as a new attendee; returns their cookie. */
    protected function join(string $name = 'Ana'): string
    {
        $this->resetCookies();

        return $this->postJson('/api/attendee', ['name' => $name])->assertOk()
            ->getCookie(People::ATTENDEE_COOKIE, decrypt: false)->getValue();
    }

    /** The next request is sent by the attendee with this cookie. */
    protected function asAttendee(?string $cookie): static
    {
        $this->resetCookies();
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(People::ATTENDEE_COOKIE, $cookie);
        }

        return $this;
    }

    protected function resetCookies(): void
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
}
