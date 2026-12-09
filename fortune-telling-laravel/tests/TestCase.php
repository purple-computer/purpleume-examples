<?php

namespace Tests;

use App\Http\Middleware\IdentifyClient;
use App\Services\ReaderSession;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\PurpleumeClient;
use Purpleume\Webhook;
use Stripe\ApiRequestor;
use Stripe\HttpClient\CurlClient;
use Tests\Support\FakeStripe;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const WEBHOOK_SECRET = 'whsec_test_fortune_telling';

    public const STRIPE_WEBHOOK_SECRET = 'whsec_test_stripe_fortune_telling';

    public const PASSCODE = 'correct horse battery';

    protected FakeTransport $api;

    protected FakeStripe $stripe;

    /** The cookie value of the client in these tests. */
    protected string $client = 'c-00000000-0000-4000-8000-000000000001';

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.webhook_secret' => self::WEBHOOK_SECRET,
            'services.stripe.secret' => 'sk_test_fake',
            'services.stripe.webhook_secret' => self::STRIPE_WEBHOOK_SECRET,
            'services.stripe.api_base' => null,
            'services.stripe.currency' => 'usd',
            'services.reading.price_per_minute' => '150',
            'services.reading.passcode' => self::PASSCODE,
            'services.reading.cron_secret' => null,
        ]);
        $this->api = new FakeTransport();
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));
        $this->stripe = new FakeStripe();
        ApiRequestor::setHttpClient($this->stripe);
        $this->travelTo(now()->startOfSecond());
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(CurlClient::instance());
        parent::tearDown();
    }

    /** Sends a request as the client with this cookie value (or none), or as the signed-in reader. */
    protected function as(?string $who, string $method, string $uri, array $data = []): TestResponse
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
        if ($who === 'reader') {
            $cookie = ReaderSession::signIn(request(), self::PASSCODE);
            $this->withUnencryptedCookie(ReaderSession::COOKIE, $cookie->getValue());
        } elseif ($who !== null) {
            $this->withUnencryptedCookie(IdentifyClient::COOKIE, $who);
        }

        return $this->withCredentials()->json($method, $uri, $data);
    }

    /** Delivers a purpleUMe event signed with $secret, as purpleUMe does. */
    protected function deliverPurpleume(array $event, string $secret = self::WEBHOOK_SECRET): TestResponse
    {
        $body = json_encode($event);

        return $this->call('POST', '/api/webhooks/purpleume', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_PURPLEUME_SIGNATURE' => Webhook::sign($body, $secret, time()),
        ], content: $body);
    }

    /** Delivers a Stripe event signed with $secret, the way Stripe signs (t=..., v1=...). */
    protected function deliverStripe(array $event, string $secret = self::STRIPE_WEBHOOK_SECRET): TestResponse
    {
        $body = json_encode($event);
        $t = time();
        $signature = "t={$t},v1=".hash_hmac('sha256', "{$t}.{$body}", $secret);

        return $this->call('POST', '/api/webhooks/stripe', server: [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_STRIPE_SIGNATURE' => $signature,
        ], content: $body);
    }

    /** Stripe's webhook for a hold on the card that waits to be captured. */
    protected function holdPlaced(string $readingId, int $amount = 1500, string $id = 'evt_hold_1', string $currency = 'usd'): array
    {
        return [
            'id' => $id,
            'object' => 'event',
            'type' => 'payment_intent.amount_capturable_updated',
            'data' => ['object' => [
                'id' => 'pi_test_1',
                'object' => 'payment_intent',
                'status' => 'requires_capture',
                'currency' => $currency,
                'amount_capturable' => $amount,
                'metadata' => ['readingId' => $readingId],
            ]],
        ];
    }

    /** A participant.joined or participant.left event of purpleUMe. */
    protected function presence(string $type, string $room, string $identity, string $sid, int $created, ?int $duration = null): array
    {
        $data = ['room' => ['name' => $room], 'participant' => ['sid' => $sid, 'identity' => $identity]];
        if ($duration !== null) {
            $data['durationSeconds'] = $duration;
        }

        return ['id' => "evt_{$type}_{$sid}", 'type' => $type, 'created' => $created, 'data' => $data];
    }

    /** The reader is signed in and available, and the client started a reading of $minutes. */
    protected function startReading(int $minutes = 10): string
    {
        $this->as('reader', 'POST', '/api/reader/availability', ['available' => true])->assertOk();

        return $this->as($this->client, 'POST', '/api/readings', ['name' => 'Aiko', 'minutes' => $minutes])->assertCreated()->json('readingId');
    }

    /** A reading that Stripe holds the payment for. */
    protected function paidReading(int $minutes = 10): string
    {
        $id = $this->startReading($minutes);
        $this->deliverStripe($this->holdPlaced($id, $minutes * 150))->assertNoContent();

        return $id;
    }

    /** The claims of a token, without checking the signature (the SDK's own tests do that). */
    protected static function claims(string $token): array
    {
        return json_decode(base64_decode(strtr(explode('.', $token)[1], '-_', '+/')), true);
    }
}
