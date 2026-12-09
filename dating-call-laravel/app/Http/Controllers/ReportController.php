<?php

namespace App\Http\Controllers;

use App\Services\Calls;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/**
 * POST /api/report {"id": "..."}: the user reports the person they are (or
 * just were) in a call with. The server takes that person from the stored
 * call, not from the browser, so nobody can report someone they did not talk to.
 */
class ReportController extends Controller
{
    /** How long the two cannot call each other after a report. Your app may unmatch them for good. */
    public const BLOCK_SECONDS = 30 * 24 * 3600;

    public function __invoke(Request $request, Calls $calls, PurpleumeClient $purpleume): Response|JsonResponse
    {
        $me = $request->attributes->get('user');
        $id = CallController::callId($request);
        $call = $id === null ? null : $calls->get($id);
        $peer = $call?->peerOf($me);
        if ($peer === null) {
            return response()->json(['error' => 'no such call'], 404);
        }

        // The two cannot call each other any more. This comes first, so that
        // it holds even if the request below fails.
        $calls->block($me, $peer, self::BLOCK_SECONDS);
        try {
            // Out of the room now, and kept out of it until their token expires.
            $purpleume->participants->remove($call->id, $peer, ban: true);
        } catch (ApiException $e) {
            // not_found: they had already left.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        } finally {
            // After the removal, so that their page hears "removed" from the
            // room before it hears "ended" from the server.
            $calls->end($call->id, 'reported', $me);
        }

        // A real service keeps reports in a database and reviews them. Here
        // they go to the log.
        Log::info('report', ['call' => $call->id, 'reporter' => $me, 'reported' => $peer]);

        return response()->noContent();
    }
}
