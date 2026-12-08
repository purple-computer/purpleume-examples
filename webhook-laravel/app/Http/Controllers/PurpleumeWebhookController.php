<?php

namespace App\Http\Controllers;

use App\Services\EventInbox;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Purpleume\WebhookEvent;

/**
 * POST /api/webhooks/purpleume, after VerifyPurpleumeSignature. It records the
 * event id and queues the work, then answers 204 at once.
 */
class PurpleumeWebhookController extends Controller
{
    public function __invoke(Request $request, EventInbox $inbox): Response
    {
        /** @var WebhookEvent $event */
        $event = $request->attributes->get('purpleume_event');

        // False for a repeated delivery. Either way the answer is 2xx, so
        // purpleUMe stops retrying.
        $inbox->accept($event->payload, 'webhook');

        return response()->noContent();
    }
}
