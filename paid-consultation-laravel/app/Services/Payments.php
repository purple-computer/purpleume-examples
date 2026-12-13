<?php

namespace App\Services;

use App\Exceptions\MissingSetting;
use Illuminate\Support\Facades\Log;
use Stripe\Exception\SignatureVerificationException;
use Stripe\Exception\UnexpectedValueException;
use Stripe\StripeClient;
use Stripe\Webhook;

/** Stripe Checkout and the Stripe webhook: the only place where a booking becomes paid. */
class Payments
{
    private ?StripeClient $client = null;

    public function __construct(private Bookings $bookings)
    {
    }

    public static function currency(): string
    {
        return strtolower((string) (config('services.stripe.currency') ?: 'usd'));
    }

    private function stripe(): StripeClient
    {
        $key = (string) config('services.stripe.secret');
        if ($key === '') {
            throw new MissingSetting('Set STRIPE_SECRET_KEY in .env (see .env.example).');
        }

        $options = ['api_key' => $key];
        // STRIPE_API_BASE is for tests against a stand-in for Stripe only.
        if (($base = (string) config('services.stripe.api_base')) !== '') {
            $options['api_base'] = $base;
        }

        return $this->client ??= new StripeClient($options);
    }

    /**
     * A Checkout Session for one booking. The booking id goes in the metadata
     * and comes back in the webhook. The page Stripe sends the client back to
     * only shows the status: it does not confirm anything.
     *
     * @return array{id: string, url: string}
     */
    public function createCheckout(array $booking, string $origin, int $now): array
    {
        $minutes = intdiv($booking['end'] - $booking['start'], 60_000);
        $session = $this->stripe()->checkout->sessions->create([
            'mode' => 'payment',
            // Cards only: the payment is complete when Checkout finishes. Methods
            // that settle later would also need checkout.session.async_payment_succeeded.
            'payment_method_types' => ['card'],
            'line_items' => [[
                'quantity' => 1,
                'price_data' => [
                    'currency' => self::currency(),
                    'unit_amount' => $booking['price'],
                    'product_data' => ['name' => "Video consultation, {$minutes} minutes"],
                ],
            ]],
            'client_reference_id' => $booking['id'],
            'metadata' => ['bookingId' => $booking['id']],
            // The slot is held a little longer than this (Rules::HOLD_MS).
            'expires_at' => intdiv($now, 1000) + Rules::CHECKOUT_EXPIRES_SECONDS,
            'success_url' => "{$origin}/booking/{$booking['id']}",
            'cancel_url' => "{$origin}/booking/{$booking['id']}",
        ], [
            // Asking twice for the same booking gives the same session.
            'idempotency_key' => "checkout-{$booking['id']}",
        ]);
        if (! is_string($session->url) || $session->url === '') {
            throw new \RuntimeException('Stripe returned a Checkout Session without a URL');
        }

        return ['id' => $session->id, 'url' => $session->url];
    }

    /**
     * Verifies a Stripe webhook delivery on the exact bytes of its body and
     * applies it. Only a verified checkout.session.completed with
     * payment_status paid makes a booking paid; checkout.session.expired frees
     * the slot; a repeated event id is skipped; other event types are
     * accepted and ignored. Returns the HTTP status to answer with.
     */
    public function handleWebhook(string $rawBody, ?string $signature, string $secret, int $now): int
    {
        try {
            // Verifying needs the webhook secret only, not the API key.
            $event = Webhook::constructEvent($rawBody, (string) $signature, $secret);
        } catch (SignatureVerificationException|UnexpectedValueException) {
            return 400;
        }
        if (! $this->bookings->firstTime($event->id)) {
            return 200;
        }

        try {
            $note = $this->apply($event, $now);
        } catch (\Throwable $e) {
            // Not applied: forget the id, so that Stripe's next delivery is applied.
            $this->bookings->forget($event->id);
            throw $e;
        }
        Log::info('stripe webhook', ['type' => $event->type, 'id' => $event->id, 'result' => $note]);

        return 200;
    }

    private function apply(\Stripe\Event $event, int $now): string
    {
        $session = $event->data->object;
        $bookingId = $session->metadata['bookingId'] ?? null;
        if (! Bookings::isId($bookingId)) {
            return 'ignored';
        }
        if ($event->type === 'checkout.session.completed' && $session->payment_status === 'paid') {
            $note = $this->bookings->markPaid($bookingId, $session->id, $now);
            if ($note === 'conflict') {
                // Someone else owns the slot. Cannot happen while the hold
                // outlasts the Checkout Session; if it does, refund the payment.
                Log::error('paid_for_taken_slot', ['booking' => $bookingId, 'session' => $session->id]);
            }

            return $note;
        }
        if ($event->type === 'checkout.session.expired') {
            $this->bookings->release($bookingId, $session->id);

            return 'released';
        }

        return 'ignored';
    }
}
