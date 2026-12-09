<?php

namespace App\Http\Controllers;

use App\Services\Calls;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\ApiException;
use Purpleume\Exception\WebhookSignatureException;
use Purpleume\PurpleumeClient;
use Purpleume\Webhook;
use Purpleume\WebhookEvent;
use Throwable;

/**
 * POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
 * flagged video is still blurred or hidden by purpleUMe, and people can
 * still report each other.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, Calls $calls, PurpleumeClient $purpleume): Response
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

        // A delivery can arrive more than once, with the same event id.
        if (! $calls->once($event->id)) {
            return response()->noContent();
        }
        try {
            $this->handle($event, $calls, $purpleume);
        } catch (Throwable $e) {
            // Answering 500 makes purpleUMe deliver it again: let that one through.
            $calls->forget($event->id);
            throw $e;
        }

        return response()->noContent();
    }

    private function handle(WebhookEvent $event, Calls $calls, PurpleumeClient $purpleume): void
    {
        $data = $event->data;
        if ($event->type === 'moderation.flagged') {
            $room = $data['room']['name'] ?? null;
            $identity = $data['participant']['identity'] ?? null;
            $call = is_string($room) && $room !== '' ? $calls->get($room) : null;
            if ($call !== null && is_string($identity) && $identity !== '') {
                // This example's rule: flagged video ends the call. The flagged
                // person is removed and cannot come back into the room; then the
                // room is closed for the other person. Change it to suit your service.
                try {
                    self::ignoreNotFound(fn () => $purpleume->participants->remove($call->id, $identity, ban: true));
                    self::ignoreNotFound(fn () => $purpleume->rooms->close($call->id));
                } finally {
                    $calls->end($call->id, 'moderation', null);
                }
                Log::info($event->type, ['call' => $call->id, 'identity' => $identity, 'category' => $data['category'] ?? null, 'action' => $data['action'] ?? null]);
            }
        } elseif ($event->type === 'moderation.paused' || $event->type === 'moderation.resumed') {
            // The account's moderation stopped (the Free plan's monthly limit,
            // or a sign-up under review) or runs again. Meanwhile video is not
            // checked: see "Before you go live" in the README.
            Log::info($event->type, ['call' => $data['room']['name'] ?? null, 'reason' => $data['reason'] ?? null]);
        }
        // Other event types (and types added later) are accepted and ignored.
    }

    /** not_found: they had already left, or the room had already ended. */
    private static function ignoreNotFound(callable $request): void
    {
        try {
            $request();
        } catch (ApiException $e) {
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }
    }
}
