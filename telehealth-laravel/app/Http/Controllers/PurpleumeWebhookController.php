<?php

namespace App\Http\Controllers;

use App\Services\Visits;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;

/**
 * POST /api/webhooks/purpleume: room.started and room.finished, to show when
 * each visit's call really began and ended. Optional: the visits work without it.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, Visits $visits): Response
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

        // A delivery can arrive twice: each event id is applied once.
        if (! Cache::add("th:evt:{$event->id}", true, Visits::KEEP_SECONDS)) {
            return response()->noContent();
        }

        $room = $event->data['room']['name'] ?? null;
        if (is_string($room) && ($event->type === 'room.started' || $event->type === 'room.finished')) {
            $at = ($event->created ?? time()) * 1000;
            $visits->recordRoom($room, $event->type === 'room.started' ? 'started' : 'finished', $at);
            Log::info($event->type, ['room' => $room]);
        }
        // Other event types (and types added later) are accepted and ignored.

        return response()->noContent();
    }
}
