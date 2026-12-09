<?php

namespace Tests;

use App\Http\Controllers\PatientController;
use App\Services\ClinicianSession;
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

    public const WEBHOOK_SECRET = 'whsec_test_telehealth';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.webhook_secret' => self::WEBHOOK_SECRET,
            'services.clinic.passcode' => self::PASSCODE,
        ]);
        $this->fakeApi();
        // The pages render without the Vite build (npm run build).
        $this->withoutVite();
    }

    /** The next request is sent by the clinician, signed in. */
    protected function asClinician(): static
    {
        $this->resetCookies();
        $cookie = $this->app->make(ClinicianSession::class)->signIn(self::PASSCODE, Request::create('/'));

        return $this->withCredentials()->withUnencryptedCookie(ClinicianSession::COOKIE, $cookie->getValue());
    }

    /** The next request is sent by the patient with this cookie (set by their link). */
    protected function asPatient(?string $cookie): static
    {
        $this->resetCookies();
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(PatientController::COOKIE, $cookie);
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
