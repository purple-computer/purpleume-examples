<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Support\Facades\Log;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Exception\UnexpectedValueException;
use Stripe\StripeClient;
use Stripe\Webhook;

/**
 * Stripe: a hold on the client's card before the reading, and a charge for
 * the minutes after it.
 */
class Payments
{
    /** The Checkout Session expires after 30 minutes, the shortest Stripe allows. */
    public const CHECKOUT_EXPIRES_SECONDS = 30 * 60;

    /** Stripe event ids are remembered for a week, so that a repeated delivery is skipped. */
    private const EVENT_SECONDS = 7 * 24 * 3600;

    private ?StripeClient $client = null;

    public function __construct(private Readings $readings)
    {
    }

    public function stripe(): StripeClient
    {
        if ($this->client !== null) {
            return $this->client;
        }
        $key = (string) config('services.stripe.secret');
        if ($key === '') {
            throw new MissingSetting('Set STRIPE_SECRET_KEY in .env (see .env.example).');
        }
        $options = ['api_key' => $key];
        // STRIPE_API_BASE is for tests against a stand-in for Stripe only.
        if (($base = (string) config('services.stripe.api_base')) !== '') {
            $options['api_base'] = $base;
        }

        return $this->client = new StripeClient($options);
    }

    public static function currency(): string
    {
        return (string) config('services.stripe.currency', 'usd');
    }

    /**
     * A Checkout Session that puts a hold on the client's card for the most
     * the reading can cost (its minutes times the price), without charging it
     * yet (capture_method: manual). After the reading the server charges only
     * the minutes that were used, and releases the rest.
     *
     * @return array{id: string, url: string}
     */
    public function createCheckout(array $reading, string $origin, int $now): array
    {
        $session = $this->stripe()->checkout->sessions->create([
            'mode' => 'payment',
            // Cards only: a hold on a card is in place when Checkout finishes.
            'payment_method_types' => ['card'],
            'line_items' => [[
                'quantity' => $reading['maxMinutes'],
                'price_data' => [
                    'currency' => $reading['currency'],
                    'unit_amount' => $reading['pricePerMinute'],
                    'product_data' => ['name' => 'Video reading, per minute (only the minutes used are charged)'],
                ],
            ]],
            'payment_intent_data' => [
                'capture_method' => 'manual',
                // Comes back in the webhook, with the PaymentIntent.
                'metadata' => ['readingId' => $reading['id']],
            ],
            'client_reference_id' => $reading['id'],
            'metadata' => ['readingId' => $reading['id']],
            'expires_at' => intdiv($now, 1000) + self::CHECKOUT_EXPIRES_SECONDS,
            'success_url' => "{$origin}/reading/{$reading['id']}",
            'cancel_url' => "{$origin}/reading/{$reading['id']}",
        ], [
            // Asking twice for the same reading gives the same session.
            'idempotency_key' => "checkout-{$reading['id']}",
        ]);
        if (! is_string($session->url) || $session->url === '') {
            throw new \RuntimeException('Stripe returned a Checkout Session without a URL');
        }

        return ['id' => $session->id, 'url' => $session->url];
    }

    /**
     * Charges the minutes of an ended reading, or releases the hold when
     * there is nothing to charge. The idempotency key makes a retry after a
     * network error safe: Stripe answers it with the first result.
     *
     * @return 'charged'|'released'
     */
    public function settle(array $reading, int $amount): string
    {
        if (($intent = $reading['paymentIntentId'] ?? null) === null) {
            throw new \RuntimeException("reading {$reading['id']} has no PaymentIntent");
        }
        if ($amount > 0) {
            $this->stripe()->paymentIntents->capture($intent, ['amount_to_capture' => $amount], ['idempotency_key' => "capture-{$reading['id']}"]);

            return 'charged';
        }
        $this->stripe()->paymentIntents->cancel($intent, [], ['idempotency_key' => "cancel-{$reading['id']}"]);

        return 'released';
    }

    /**
     * Verifies a Stripe webhook delivery on the exact bytes of its body and
     * applies it. Returns the HTTP status to answer with.
     *
     * Only a verified payment_intent.amount_capturable_updated for the
     * reading's own hold, of the full amount in the reading's currency, makes
     * a reading authorized. checkout.session.expired marks an unpaid reading
     * expired. A repeated event id is skipped; other event types are accepted
     * and ignored.
     */
    public function handleWebhook(string $rawBody, ?string $signature, string $secret, int $now): int
    {
        try {
            // Verifying needs the webhook secret only, not the API key.
            $event = Webhook::constructEvent($rawBody, (string) $signature, $secret);
        } catch (SignatureVerificationException|UnexpectedValueException) {
            return 400;
        }

        $key = "stripe:{$event->id}";
        if ($this->readings->seen($key)) {
            return 200;
        }
        $note = $this->apply($event, $now);
        // Remembered after it was applied: if applying failed, Stripe
        // delivers the event again and it is applied then.
        $this->readings->remember($key, self::EVENT_SECONDS);
        Log::info('stripe webhook', ['type' => $event->type, 'id' => $event->id, 'result' => $note]);

        return 200;
    }

    private function apply(\Stripe\Event $event, int $now): string
    {
        $object = $event->data->object;
        if ($event->type === 'payment_intent.amount_capturable_updated') {
            $id = $object->metadata['readingId'] ?? null;
            $reading = Readings::isId($id) ? $this->readings->get($id) : null;
            if ($reading === null) {
                return 'missing';
            }
            if ($object->status !== 'requires_capture'
                || $object->currency !== $reading['currency']
                || $object->amount_capturable < $reading['maxMinutes'] * $reading['pricePerMinute']) {
                Log::error('hold does not match the reading', ['reading' => $reading['id'], 'intent' => $object->id]);

                return 'not_authorized';
            }

            return $this->readings->authorize($reading['id'], $object->id, $now);
        }
        if ($event->type === 'checkout.session.expired') {
            $id = $object->metadata['readingId'] ?? null;
            if (Readings::isId($id)) {
                $this->readings->expire($id, $object->id);

                return 'expired';
            }
        }

        return 'ignored';
    }
}
