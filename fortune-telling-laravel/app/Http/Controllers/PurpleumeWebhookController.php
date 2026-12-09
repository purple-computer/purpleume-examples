<?php

namespace App\Http\Controllers;

use App\Services\Billing;
use App\Services\Readings;
use App\Services\Sweeper;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;

/**
 * POST /api/webhooks/purpleume: participant.joined and participant.left
 * from purpleUMe. The minutes of a reading are counted from these: without
 * them nothing is counted, and every reading is released without a charge.
 */
class PurpleumeWebhookController extends Controller
{
    /** Event ids are remembered for a week, so that a repeated delivery is skipped. */
    private const EVENT_SECONDS = 7 * 24 * 3600;

    public function __invoke(Request $request, Readings $readings, Sweeper $sweeper): Response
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
        // Deliveries can repeat: an event id that was handled is skipped.
        if ($readings->seen("purpleume:{$event->id}")) {
            return response()->noContent();
        }

        $data = $event->data;
        if (($event->type === 'participant.joined' || $event->type === 'participant.left') && $event->created !== null) {
            $room = (string) ($data['room']['name'] ?? '');
            $identity = $data['participant']['identity'] ?? null;
            $sid = (string) ($data['participant']['sid'] ?? '');
            $id = Readings::idOfRoom($room);
            // Only the two identities the server puts in a reading's tokens count.
            if ($id !== null && $sid !== '' && in_array($identity, ['reader', 'client'], true) && $readings->get($id) !== null) {
                // Each event sets only fields of its own connection (sid), so a
                // left before its joined, or the same event twice, gives the same result.
                $readings->addPresence($id, Billing::presenceUpdate(
                    $event->type,
                    $event->created,
                    $sid,
                    $identity,
                    $event->type === 'participant.left' ? ($data['durationSeconds'] ?? null) : null,
                ));
                Log::info($event->type, ['reading' => $id, 'identity' => $identity, 'sid' => $sid]);
            }
        }
        // Other event types (and types added later) are accepted and ignored.
        // Remembered after it was applied: if applying failed, purpleUMe
        // delivers the event again and it is applied then.
        $readings->remember("purpleume:{$event->id}", self::EVENT_SECONDS);
        // purpleume:excerpt end
        $sweeper->soon();

        return response()->noContent();
    }
}
