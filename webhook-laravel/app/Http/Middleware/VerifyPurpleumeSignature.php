<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;
use Symfony\Component\HttpFoundation\Response;

/**
 * Lets a request through only if purpleUMe signed it. The verified event is
 * put on the request as the attribute "purpleume_event".
 */
class VerifyPurpleumeSignature
{
    // purpleume:excerpt start
    public function handle(Request $request, Closure $next): Response
    {
        $secret = (string) config('services.purpleume.webhook_secret');
        if ($secret === '') {
            Log::error('Set PURPLEUME_WEBHOOK_SECRET (see .env.example); webhooks are refused until then.');

            return response()->noContent(500);
        }

        try {
            // getContent() is the body exactly as it arrived. Do not verify
            // $request->all() or $request->json() encoded again: other spacing
            // and key order give other bytes, and the signature fails. The SDK
            // checks the HMAC of "<t>.<body>" against every v1 in constant
            // time, and that t is at most 5 minutes from our clock.
            $event = Webhook::verify($request->getContent(), $request->header('Purpleume-Signature'), $secret);
        } catch (WebhookSignatureException $e) {
            Log::warning("Rejected a delivery: {$e->getMessage()}");

            return response()->noContent(400);
        }

        $request->attributes->set('purpleume_event', $event);

        return $next($request);
    }
    // purpleume:excerpt end
}
