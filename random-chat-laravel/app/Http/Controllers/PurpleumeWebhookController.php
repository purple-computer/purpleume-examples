<?php

namespace App\Http\Controllers;

use App\Services\Matchmaker;
use App\Services\Removals;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;

/**
 * POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
 * flagged video is still blurred or blocked by purpleUMe, and people can
 * still report each other.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, Matchmaker $matchmaker, Removals $removals): Response
    {
        $secret = (string) config('services.purpleume.webhook_secret');
        if ($secret === '') {
            Log::error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');

            return response()->noContent(500);
        }

        // purpleume:excerpt start
        try {
            // The signature covers the exact bytes, so verify the raw body,
            // not $request->json().
            $event = Webhook::verify($request->getContent(), $request->header('Purpleume-Signature'), $secret);
        } catch (WebhookSignatureException) {
            return response()->noContent(400);
        }

        // A delivery can arrive twice. Removing and banning twice does no
        // harm, so this handler does not keep track of $event->id.
        $data = $event->data;
        if ($event->type === 'moderation.flagged') {
            $room = $data['room']['name'] ?? null;
            $identity = $data['participant']['identity'] ?? null;
            if (is_string($room) && $room !== '' && is_string($identity) && $identity !== '') {
                // This example's rule: whoever is flagged leaves the call and
                // is kept out of matching for a day. Change it to suit your service.
                $removals->removeAndBan($room, $identity, $matchmaker->call($identity)?->ip ?? '');
                Log::info($event->type, ['room' => $room, 'identity' => $identity, 'category' => $data['category'] ?? null, 'action' => $data['action'] ?? null]);
            }
        } elseif ($event->type === 'moderation.paused' || $event->type === 'moderation.resumed') {
            // The account's moderation stopped (the Free plan's monthly limit,
            // or a sign-up under review) or runs again. Meanwhile video is not
            // checked: see "Before you go live" in the README.
            Log::info($event->type, ['room' => $data['room']['name'] ?? null, 'reason' => $data['reason'] ?? null]);
        }
        // purpleume:excerpt end
        // Other event types (and types added later) are accepted and ignored.

        return response()->noContent();
    }
}
