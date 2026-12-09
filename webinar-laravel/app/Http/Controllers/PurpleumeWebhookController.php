<?php

namespace App\Http\Controllers;

use App\Services\Attendance;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;

/**
 * POST /api/webhooks/purpleume: participant.joined and participant.left, for
 * the attendance report. Optional: the webinar works without it.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, Attendance $attendance): Response
    {
        $secret = (string) config('services.purpleume.webhook_secret');
        if ($secret === '') {
            Log::error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');

            return response()->noContent(500);
        }

        try {
            // The signature covers the exact bytes, so verify the raw body,
            // not $request->json().
            $event = Webhook::verify($request->getContent(), $request->header('Purpleume-Signature'), $secret);
        } catch (WebhookSignatureException) {
            return response()->noContent(400);
        }

        $room = $event->data['room']['name'] ?? null;
        $identity = $event->data['participant']['identity'] ?? null;
        if (in_array($event->type, ['participant.joined', 'participant.left'], true)
            && $room === config('services.webinar.room') && is_string($identity)) {
            // A delivery can arrive twice: each event id is applied once.
            $attendance->record(
                $event->id,
                $event->type === 'participant.joined' ? 'joined' : 'left',
                $identity,
                (string) ($event->data['participant']['name'] ?? ''),
                $event->created ?? now()->getTimestamp(),
            );
        }
        // Other rooms and event types, and types added later, are accepted and ignored.

        return response()->noContent();
    }
}
