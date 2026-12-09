<?php

namespace App\Http\Controllers;

use App\Services\Interviews;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;

/**
 * POST /api/webhooks/purpleume: the recorder joined (participant.joined), and
 * the interview ended (room.finished). Optional: without it everything works
 * except that interviews are not marked finished.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, Interviews $interviews): JsonResponse
    {
        $secret = (string) config('services.purpleume.webhook_secret');
        if ($secret === '') {
            Log::error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');

            return response()->json(['error' => 'webhooks are not set up'], 500);
        }
        try {
            // The signature covers the exact bytes: verify the raw body.
            $event = Webhook::verify($request->getContent(), $request->header('Purpleume-Signature'), $secret);
        } catch (WebhookSignatureException) {
            return response()->json(['error' => 'invalid signature'], 400);
        }
        // Deliveries can repeat with the same id: each is applied once.
        if (! $interviews->firstDelivery($event->id)) {
            return response()->json(['note' => 'duplicate']);
        }

        $interview = $interviews->ofRoom($event->data['room']['name'] ?? null);
        $note = 'ignored';
        if ($interview !== null && $event->type === 'room.finished') {
            // Everyone has left: the interview is over, and no more tokens are
            // given for it. The recorder, if it was there, reports its files.
            $interviews->update($interview['id'], fn ($i) => [...$i, 'finishedAt' => ($event->created ?? time()) * 1000]);
            $note = 'finished';
        } elseif ($interview !== null && $event->type === 'participant.joined'
            && ($event->data['participant']['identity'] ?? null) === InterviewController::RECORDER_IDENTITY) {
            $interviews->update($interview['id'], function ($i) {
                if ($i['recording']['state'] === 'starting') {
                    $i['recording']['state'] = 'recording';
                }

                return $i;
            });
            $note = 'recorder joined';
        }

        return response()->json(['note' => $note]);
    }
}
