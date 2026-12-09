<?php

namespace App\Http\Controllers;

use App\Services\Payments;
use App\Services\Rules;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;

/**
 * POST /api/webhooks/stripe: events from Stripe. This is the only place where
 * a booking becomes paid; the page Stripe sends the client back to only shows
 * the status.
 */
class StripeWebhookController extends Controller
{
    public function __invoke(Request $request, Payments $payments): Response
    {
        $secret = (string) config('services.stripe.webhook_secret');
        if ($secret === '') {
            Log::error('Set STRIPE_WEBHOOK_SECRET to receive Stripe webhooks (see the README).');

            return response()->noContent(500);
        }

        // The signature covers the exact bytes, so verify the raw body, not $request->json().
        $status = $payments->handleWebhook($request->getContent(), $request->header('Stripe-Signature'), $secret, Rules::now());

        return response()->noContent($status === 200 ? 204 : $status);
    }
}
