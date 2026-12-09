<?php

namespace Tests;

use App\Http\Controllers\BookingController;
use App\Services\ConsultantSession;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\Request;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Stripe\ApiRequestor;
use Tests\Support\FakeStripe;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'a passcode for the tests';

    public const STRIPE_WEBHOOK_SECRET = 'whsec_test_paid_consultation';

    protected FakeTransport $api;

    protected FakeStripe $stripe;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.consultant.passcode' => self::PASSCODE,
            'services.stripe.secret' => 'sk_test_made_up',
            'services.stripe.webhook_secret' => self::STRIPE_WEBHOOK_SECRET,
            'services.stripe.currency' => 'usd',
        ]);
        $this->fakeApi();
        // The pages render without the Vite build (npm run build).
        $this->withoutVite();
        // stripe-php sends its requests through this client: no network.
        $this->stripe = new FakeStripe();
        ApiRequestor::setHttpClient($this->stripe);
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(null);
        parent::tearDown();
    }

    protected function asConsultant(): static
    {
        $this->resetCookies();
        $cookie = $this->app->make(ConsultantSession::class)->signIn(self::PASSCODE, Request::create('/'));

        return $this->withCredentials()->withUnencryptedCookie(ConsultantSession::COOKIE, $cookie->getValue());
    }

    protected function asClient(?string $id): static
    {
        $this->resetCookies();
        if ($id !== null) {
            $this->withCredentials()->withUnencryptedCookie(BookingController::CLIENT_COOKIE, $id);
        }

        return $this;
    }

    protected function resetCookies(): void
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
    }

    /** Publishes a slot starting $inMinutes from now, as the consultant. Returns its id. */
    protected function publish(int $inMinutes, int $minutes = 30, int $price = 3000): string
    {
        $start = now()->addMinutes($inMinutes)->toIso8601ZuluString('millisecond');

        return $this->asConsultant()->postJson('/api/consultant/slots', ['start' => $start, 'minutes' => $minutes, 'price' => $price])->assertCreated()->json('id');
    }

    /** Books a slot as a new client. @return array{0: string, 1: string, 2: string} booking id, client id, Checkout Session id */
    protected function book(string $slotId, string $name = 'Kim'): array
    {
        $this->asClient(null);
        $res = $this->postJson('/api/bookings', ['slotId' => $slotId, 'name' => $name])->assertCreated();
        $client = $res->getCookie(BookingController::CLIENT_COOKIE, false)->getValue();
        $session = basename($res->json('checkoutUrl'));

        return [$res->json('bookingId'), $client, $session];
    }

    /** Delivers a Stripe event signed like Stripe does. */
    protected function stripeEvent(string $id, string $type, array $object, string $secret = self::STRIPE_WEBHOOK_SECRET): TestResponse
    {
        $body = json_encode(['id' => $id, 'object' => 'event', 'type' => $type, 'data' => ['object' => $object]]);
        $t = time();
        $signature = "t={$t},v1=".hash_hmac('sha256', "{$t}.{$body}", $secret);
        $this->resetCookies();

        return $this->call('POST', '/api/webhooks/stripe', server: ['CONTENT_TYPE' => 'application/json', 'HTTP_STRIPE_SIGNATURE' => $signature], content: $body);
    }

    protected function pay(string $bookingId, string $session, string $eventId = 'evt_paid'): TestResponse
    {
        return $this->stripeEvent($eventId, 'checkout.session.completed', [
            'id' => $session, 'object' => 'checkout.session', 'payment_status' => 'paid', 'metadata' => ['bookingId' => $bookingId],
        ]);
    }

    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }
}
